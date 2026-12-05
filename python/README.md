# Python activity processing and analytics

## Data ownership and boundaries

PostgreSQL and the Express business API own organization and task records. The Python service is stateless: the business API sends an authorized tenant snapshot, and this service returns derived metrics. It does not choose a tenant, query the database, or save authoritative project/task data.

## Streaming CSV package

The package reads one CSV record at a time. Working memory is proportional to the number of unique assignees, not the number of task rows. Input requires these columns:

`task_id, organization_id, assignee_id, status, created_at, completed_at, due_at`

Timestamps must be ISO-8601 and timezone-aware. Allowed statuses: `open`, `in_progress`, `completed`, and `cancelled`. Cancelled tasks are excluded from overdue counts. The JSON summary includes row counts, the overdue count, per-assignee counts, and mean completion cycle time in hours.

Run:

```powershell
python -m venv .venv
.\.venv\Scripts\Activate.ps1
python -m pip install -e ".[dev]"
worksphere-report --input samples\activity.csv --overdue-csv samples\output\overdue.csv --summary-json samples\output\summary.json --as-of 2026-12-03T00:00:00Z
pytest
python benchmarks\benchmark_processing.py --rows 100000
```

The CLI validates input as it streams; malformed records return a non-zero exit with a row-specific message. The summary JSON is atomically replaced only after successful processing. The overdue CSV is streamed directly.

## FastAPI analytics API

Start with `WORKSPHERE_ANALYTICS_TOKEN` set to a high-entropy secret of at least 32 characters:

```powershell
$env:WORKSPHERE_ANALYTICS_TOKEN = "<locally-generated-secret-at-least-32-characters>"
uvicorn worksphere_analytics.api:app --host 127.0.0.1 --port 8000
```

Swagger UI is at `/docs`; the generated OpenAPI JSON is at `/openapi.json`.

| Method | Path | Purpose | Authorization |
|---|---|---|---|
| GET | `/healthz` | Process liveness | None |
| GET | `/readyz` | Configuration readiness | None |
| POST | `/v1/analytics/project-health` | Completion, overdue, cycle time, and project health metrics for a bounded snapshot | `X-Service-Token` |
| POST | `/v1/analytics/workload` | Assignment, completion, and overdue counts by assignee | `X-Service-Token` |

Requests are limited to 10,000 rows, reject unknown fields, and require timezone-aware task timestamps. Validation errors avoid echoing submitted values. The shared service token is a minimum viable service-to-service control; production should additionally use a private network and managed secret distribution or mutual TLS.

Project-health metric definitions:

- **Completion rate:** completed tasks divided by all tasks; zero for an empty project.
- **Overdue rate:** open or in-progress tasks with a due timestamp before calculation time divided by all tasks.
- **Average cycle time:** mean hours from creation to completion for completed tasks with completion timestamps.
- **Health score:** `100 × clamp(completion_rate − overdue_rate, 0, 1)`.

## Tests and benchmark evidence

Tests cover streaming report generation, malformed CSV headers/records, service authentication, schema errors, health/readiness routes, request IDs, and returned metrics. Benchmark output depends on the local machine and is not committed as a passing performance claim; run the command above to measure it.

Current limitations: no database integration in this service, no asynchronous export queue, and only project-health/workload API endpoints are implemented. The parent platform must authorize and scope snapshot data before calling these endpoints.
