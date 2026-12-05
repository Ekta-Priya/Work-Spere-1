from __future__ import annotations

import asyncio

import httpx
from worksphere_analytics.api import app

SERVICE_TOKEN = "test-service-token-that-is-at-least-32-characters"

async def _request(method, path, *, headers=None, json=None):
    transport = httpx.ASGITransport(app=app)
    async with httpx.AsyncClient(transport=transport, base_url="http://test") as client:
        return await client.request(method, path, headers=headers, json=json)


def request(method, path, *, headers=None, json=None):
    return asyncio.run(_request(method, path, headers=headers, json=json))


def setup_function():
    import os

    os.environ["WORKSPHERE_ANALYTICS_TOKEN"] = SERVICE_TOKEN


def test_health_and_readiness():
    assert request("GET", "/healthz").json() == {"status": "ok"}
    assert request("GET", "/readyz").status_code == 200


def test_project_health_requires_service_authentication():
    payload = {"organization_id": "org-a", "tasks": []}
    assert request("POST", "/v1/analytics/project-health", json=payload).status_code == 401
    assert (
        request(
            "POST",
            "/v1/analytics/project-health",
            json=payload,
            headers={"X-Service-Token": "incorrect"},
        ).status_code
        == 401
    )


def test_project_health_metrics_and_request_id():
    response = request(
        "POST",
        "/v1/analytics/project-health",
        headers={"X-Service-Token": SERVICE_TOKEN, "X-Request-ID": "test-run-12"},
        json={
            "organization_id": "org-a",
            "tasks": [
                {
                    "status": "completed",
                    "created_at": "2026-01-01T00:00:00Z",
                    "completed_at": "2026-01-01T12:00:00Z",
                },
                {
                    "status": "in_progress",
                    "created_at": "2026-01-01T00:00:00Z",
                    "due_at": "2026-01-02T00:00:00Z",
                },
            ],
        },
    )
    assert response.status_code == 200
    assert response.headers["X-Request-ID"] == "test-run-12"
    assert response.json()["metrics"]["total_tasks"] == 2
    assert response.json()["metrics"]["completed_tasks"] == 1
    assert response.json()["metrics"]["average_cycle_time_hours"] == 12.0
    assert "health_score" in response.json()["metrics"]


def test_validation_error_is_useful_without_echoing_input():
    response = request(
        "POST",
        "/v1/analytics/project-health",
        headers={"X-Service-Token": SERVICE_TOKEN},
        json={"organization_id": "org-a", "tasks": [{"status": "secret-value"}]},
    )
    assert response.status_code == 422
    assert response.json()["error"]["code"] == "VALIDATION_ERROR"
    assert "secret-value" not in response.text


def test_workload_is_scoped_by_service_supplied_tenant():
    response = request(
        "POST",
        "/v1/analytics/workload",
        headers={"X-Service-Token": SERVICE_TOKEN},
        json={
            "organization_id": "org-a",
            "tasks": [
                {"assignee_id": "user-1", "status": "open", "is_overdue": True},
                {"assignee_id": "user-1", "status": "completed"},
            ],
        },
    )
    assert response.status_code == 200
    assert response.json()["organization_id"] == "org-a"
    assert response.json()["assignees"]["user-1"] == {
        "assigned": 2,
        "completed": 1,
        "overdue": 1,
    }


def test_project_health_rejects_timezone_naive_timestamps():
    response = request(
        "POST",
        "/v1/analytics/project-health",
        headers={"X-Service-Token": SERVICE_TOKEN},
        json={
            "organization_id": "org-a",
            "tasks": [{"status": "open", "created_at": "2026-01-01T00:00:00"}],
        },
    )
    assert response.status_code == 422
    assert "timezone" in response.text
