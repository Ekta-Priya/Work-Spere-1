"""Authenticated FastAPI analytics service.

This service calculates metrics from an authorized snapshot supplied by the
Express system of record. It does not own or persist task or organization data.
"""

from __future__ import annotations

import hmac
import logging
import os
import re
from contextlib import asynccontextmanager
from datetime import datetime, timezone
from typing import Annotated, AsyncIterator
from uuid import uuid4

from fastapi import Depends, FastAPI, HTTPException, Request, Security
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from fastapi.security import APIKeyHeader
from pydantic import BaseModel, ConfigDict, Field, model_validator

logger = logging.getLogger("worksphere.analytics")
service_token_header = APIKeyHeader(name="X-Service-Token", auto_error=False)


class TaskSnapshot(BaseModel):
    model_config = ConfigDict(extra="forbid")

    status: str = Field(pattern=r"^(open|in_progress|completed|cancelled)$")
    created_at: datetime
    due_at: datetime | None = None
    completed_at: datetime | None = None

    @model_validator(mode="after")
    def validate_timestamps(self) -> "TaskSnapshot":
        if self.created_at.tzinfo is None or self.created_at.utcoffset() is None:
            raise ValueError("timestamps must include a timezone")
        for timestamp in (self.due_at, self.completed_at):
            if timestamp is not None and (
                timestamp.tzinfo is None or timestamp.utcoffset() is None
            ):
                raise ValueError("timestamps must include a timezone")
        if self.completed_at is not None and self.completed_at < self.created_at:
            raise ValueError("completed_at cannot precede created_at")
        if self.status == "completed" and self.completed_at is None:
            raise ValueError("completed tasks need completed_at")
        if self.status != "completed" and self.completed_at is not None:
            raise ValueError("only completed tasks may have completed_at")
        return self


class ProjectSnapshot(BaseModel):
    model_config = ConfigDict(extra="forbid")

    organization_id: str = Field(min_length=1, max_length=100)
    tasks: list[TaskSnapshot] = Field(max_length=10000)


class WorkloadTask(BaseModel):
    model_config = ConfigDict(extra="forbid")

    assignee_id: str | None = Field(default=None, max_length=100)
    status: str = Field(pattern=r"^(open|in_progress|completed|cancelled)$")
    is_overdue: bool = False


class WorkloadSnapshot(BaseModel):
    model_config = ConfigDict(extra="forbid")

    organization_id: str = Field(min_length=1, max_length=100)
    tasks: list[WorkloadTask] = Field(max_length=10000)


async def require_service_token(
    supplied_token: Annotated[str | None, Security(service_token_header)],
) -> None:
    expected_token = os.getenv("WORKSPHERE_ANALYTICS_TOKEN", "")
    if len(expected_token) < 32 or supplied_token is None:
        raise HTTPException(status_code=401, detail="Invalid service credentials")
    if not hmac.compare_digest(supplied_token, expected_token):
        raise HTTPException(status_code=401, detail="Invalid service credentials")


@asynccontextmanager
async def lifespan(_: FastAPI) -> AsyncIterator[None]:
    logger.info("analytics service started")
    yield
    logger.info("analytics service stopped")


app = FastAPI(
    title="WorkSphere Analytics API",
    version="1.0.0",
    description=(
        "Stateless analytics over tenant-scoped snapshots provided by the WorkSphere "
        "business API. Task and organization records remain owned by Express/PostgreSQL."
    ),
    lifespan=lifespan,
)


@app.middleware("http")
async def request_context(request: Request, call_next):
    supplied_id = request.headers.get("X-Request-ID", "")
    request_id = supplied_id if re.fullmatch(r"[A-Za-z0-9._-]{1,80}", supplied_id) else str(uuid4())
    response = await call_next(request)
    response.headers["X-Request-ID"] = request_id
    return response


@app.exception_handler(RequestValidationError)
async def validation_error_handler(
    request: Request, exc: RequestValidationError
) -> JSONResponse:
    del request
    return JSONResponse(
        status_code=422,
        content={
            "error": {
                "code": "VALIDATION_ERROR",
                "message": "The request does not match the analytics schema.",
                "fields": [
                    {"field": ".".join(str(item) for item in error["loc"]), "message": error["msg"]}
                    for error in exc.errors()
                ],
            }
        },
    )


@app.get("/healthz", tags=["Operations"])
async def health() -> dict[str, str]:
    return {"status": "ok"}


@app.get("/readyz", tags=["Operations"])
async def readiness() -> dict[str, str]:
    if len(os.getenv("WORKSPHERE_ANALYTICS_TOKEN", "")) < 32:
        raise HTTPException(status_code=503, detail="Analytics service is not configured")
    return {"status": "ready"}


@app.post("/v1/analytics/project-health", tags=["Analytics"])
async def project_health(
    snapshot: ProjectSnapshot,
    _: Annotated[None, Depends(require_service_token)],
) -> dict[str, object]:
    now = datetime.now(timezone.utc)
    total = len(snapshot.tasks)
    completed = [task for task in snapshot.tasks if task.status == "completed"]
    overdue = [
        task
        for task in snapshot.tasks
        if task.status not in {"completed", "cancelled"}
        and task.due_at is not None
        and task.due_at < now
    ]
    cycle_hours = [
        (task.completed_at - task.created_at).total_seconds() / 3600
        for task in completed
        if task.completed_at is not None
    ]
    completion_rate = round(len(completed) / total, 4) if total else 0.0
    overdue_rate = round(len(overdue) / total, 4) if total else 0.0
    health_score = round(100 * max(0.0, min(1.0, completion_rate - overdue_rate)), 2)
    return {
        "organization_id": snapshot.organization_id,
        "calculated_at": now.isoformat(),
        "metrics": {
            "total_tasks": total,
            "completed_tasks": len(completed),
            "overdue_tasks": len(overdue),
            "completion_rate": completion_rate,
            "overdue_rate": overdue_rate,
            "average_cycle_time_hours": (
                round(sum(cycle_hours) / len(cycle_hours), 2) if cycle_hours else None
            ),
            "health_score": health_score,
        },
        "definitions": {
            "completion_rate": "completed tasks / all tasks; zero when no tasks exist",
            "overdue_rate": "open or in-progress tasks with due_at earlier than calculation time / all tasks",
            "average_cycle_time_hours": "mean elapsed hours from created_at to completed_at for completed tasks with completion timestamps",
            "health_score": "100 * clamp(completion_rate - overdue_rate, 0, 1)",
        },
    }


@app.post("/v1/analytics/workload", tags=["Analytics"])
async def workload(
    snapshot: WorkloadSnapshot,
    _: Annotated[None, Depends(require_service_token)],
) -> dict[str, object]:
    counts: dict[str, dict[str, int]] = {}
    for task in snapshot.tasks:
        assignee_id = task.assignee_id
        if not assignee_id:
            continue
        metrics = counts.setdefault(assignee_id, {"assigned": 0, "completed": 0, "overdue": 0})
        metrics["assigned"] += 1
        if task.status == "completed":
            metrics["completed"] += 1
        elif task.is_overdue and task.status != "cancelled":
            metrics["overdue"] += 1
    return {"organization_id": snapshot.organization_id, "assignees": counts}
