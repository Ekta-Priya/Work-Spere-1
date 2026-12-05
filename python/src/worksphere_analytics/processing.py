"""Incremental task-export processing with bounded per-row memory use."""

from __future__ import annotations

import csv
import json
import logging
import tempfile
from collections import defaultdict
from dataclasses import asdict, dataclass
from datetime import datetime, timezone
from pathlib import Path
from typing import IO, TextIO

logger = logging.getLogger(__name__)

REQUIRED_COLUMNS = {
    "task_id",
    "organization_id",
    "assignee_id",
    "status",
    "created_at",
    "completed_at",
    "due_at",
}
OVERDUE_COLUMNS = (
    "task_id",
    "organization_id",
    "assignee_id",
    "status",
    "created_at",
    "due_at",
)


class ExportError(ValueError):
    """Raised when an export row or header does not match the report contract."""


@dataclass(frozen=True)
class ExportSummary:
    processed_tasks: int
    completed_tasks: int
    overdue_tasks: int
    average_cycle_time_hours: float | None
    as_of: str
    assignees: dict[str, dict[str, int]]


def _parse_timestamp(value: str, column: str, row_number: int) -> datetime | None:
    if not value:
        return None
    try:
        parsed = datetime.fromisoformat(value.replace("Z", "+00:00"))
    except ValueError as exc:
        raise ExportError(f"row {row_number}: {column} must be an ISO-8601 timestamp") from exc
    if parsed.tzinfo is None:
        raise ExportError(f"row {row_number}: {column} must include a timezone")
    return parsed.astimezone(timezone.utc)


def _atomic_json_write(destination: Path, payload: dict[str, object]) -> None:
    destination.parent.mkdir(parents=True, exist_ok=True)
    temporary_name: str | None = None
    try:
        with tempfile.NamedTemporaryFile(
            "w", encoding="utf-8", dir=destination.parent, delete=False
        ) as temporary:
            temporary_name = temporary.name
            json.dump(payload, temporary, indent=2, sort_keys=True)
            temporary.write("\n")
        Path(temporary_name).replace(destination)
    finally:
        if temporary_name is not None:
            Path(temporary_name).unlink(missing_ok=True)


def process_export(
    source: IO[str],
    overdue_csv: Path,
    summary_json: Path,
    *,
    as_of: datetime | None = None,
) -> ExportSummary:
    """Stream task rows, write overdue tasks, and summarize by assignee.

    The input is consumed one row at a time. Memory use is proportional to the
    number of distinct assignees and not the number of exported tasks.
    """
    report_time = as_of or datetime.now(timezone.utc)
    if report_time.tzinfo is None:
        raise ValueError("as_of must include a timezone")
    report_time = report_time.astimezone(timezone.utc)

    reader = csv.DictReader(source)
    if reader.fieldnames is None:
        raise ExportError("CSV header is required")
    missing_columns = REQUIRED_COLUMNS.difference(reader.fieldnames)
    if missing_columns:
        raise ExportError(f"CSV is missing required columns: {', '.join(sorted(missing_columns))}")

    overdue_csv.parent.mkdir(parents=True, exist_ok=True)
    summary_path = Path(summary_json)
    summary_path.parent.mkdir(parents=True, exist_ok=True)
    output_path = Path(overdue_csv)
    task_count = 0
    completed_count = 0
    overdue_count = 0
    total_cycle_seconds = 0.0
    cycle_count = 0
    assignee_counts: dict[str, dict[str, int]] = defaultdict(
        lambda: {"tasks": 0, "completed": 0, "overdue": 0}
    )

    with output_path.open("w", newline="", encoding="utf-8") as output:
        writer = csv.DictWriter(output, fieldnames=OVERDUE_COLUMNS)
        writer.writeheader()
        for row_number, row in enumerate(reader, start=2):
            task_id = (row.get("task_id") or "").strip()
            organization_id = (row.get("organization_id") or "").strip()
            assignee_id = (row.get("assignee_id") or "").strip()
            status = (row.get("status") or "").strip().lower()
            if not task_id or not organization_id or not assignee_id:
                raise ExportError(
                    f"row {row_number}: task_id, organization_id, and assignee_id are required"
                )
            if status not in {"open", "in_progress", "completed", "cancelled"}:
                raise ExportError(f"row {row_number}: unsupported status")

            created_at = _parse_timestamp(row.get("created_at") or "", "created_at", row_number)
            completed_at = _parse_timestamp(
                row.get("completed_at") or "", "completed_at", row_number
            )
            due_at = _parse_timestamp(row.get("due_at") or "", "due_at", row_number)
            if created_at is None:
                raise ExportError(f"row {row_number}: created_at is required")
            if completed_at is not None and completed_at < created_at:
                raise ExportError(f"row {row_number}: completed_at cannot precede created_at")
            if status == "completed" and completed_at is None:
                raise ExportError(f"row {row_number}: completed tasks need completed_at")
            if status != "completed" and completed_at is not None:
                raise ExportError(f"row {row_number}: only completed tasks may have completed_at")

            task_count += 1
            assignee = assignee_counts[assignee_id]
            assignee["tasks"] += 1
            if status == "completed":
                completed_count += 1
                assignee["completed"] += 1
                assert completed_at is not None
                total_cycle_seconds += (completed_at - created_at).total_seconds()
                cycle_count += 1
            elif status != "cancelled" and due_at is not None and due_at < report_time:
                overdue_count += 1
                assignee["overdue"] += 1
                writer.writerow(
                    {
                        "task_id": task_id,
                        "organization_id": organization_id,
                        "assignee_id": assignee_id,
                        "status": status,
                        "created_at": row["created_at"],
                        "due_at": row["due_at"],
                    }
                )

    result = ExportSummary(
        processed_tasks=task_count,
        completed_tasks=completed_count,
        overdue_tasks=overdue_count,
        average_cycle_time_hours=(
            round(total_cycle_seconds / cycle_count / 3600, 2) if cycle_count else None
        ),
        as_of=report_time.isoformat(),
        assignees=dict(assignee_counts),
    )
    _atomic_json_write(summary_path, asdict(result))
    logger.info(
        "activity export processed",
        extra={"processed_tasks": task_count, "overdue_tasks": overdue_count},
    )
    return result
