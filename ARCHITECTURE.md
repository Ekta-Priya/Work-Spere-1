# WorkSphere architecture

WorkSphere separates tenant-authorized business operations from stateless analytics and offline exports.

| Component | Responsibility | Implemented behavior |
|---|---|---|
| Next.js App Router | Browser UX | Login, registration, dashboard, responsive navigation and API client |
| Express API | Authentication and business operations | Access/refresh sessions, membership and role checks, teams/invitations, projects/milestones, tasks/subtasks, comments, notifications/activity, OpenAPI |
| PostgreSQL | Authoritative business records | Tenant-scoped organizations, memberships, projects, tasks, comments, sessions, events, jobs/outbox; schema in `database/migrations/` |
| Redis | Optional project-list cache | Best-effort cache; PostgreSQL remains authoritative and readiness does not depend on Redis |
| Notification worker | Background delivery | Claims outbox work with `SKIP LOCKED`, leases, bounded exponential retries, terminal failure state, provider idempotency key |
| FastAPI analytics | Snapshot analytics | Authenticated project-health and workload calculations; stateless |
| Python report package | Offline exports | Streaming CSV validation, overdue-task CSV, assignee summary, CLI |
| Caddy / Docker Compose | Local/proxy deployment scaffolding | Compose services and HTTPS reverse-proxy configuration are present but not runtime-validated |

```mermaid
flowchart LR
  Browser[Next.js browser app] -->|HTTPS / access token| API[Express API]
  API -->|tenant-checked transactions| PG[(PostgreSQL)]
  API -. optional cache .-> Redis[(Redis)]
  PG -->|notification outbox| Worker[Notification worker]
  Worker -->|HTTPS + idempotency key| Email[Configured email provider]
  API -. authorized snapshot + service token .-> Analytics[FastAPI analytics]
  Operator[Authorized operator] --> CSV[Streaming Python CLI]
```

PostgreSQL and Express are authoritative for business data. The analytics process receives only snapshots prepared by the business API and does not make authorization decisions about an end user. The CLI works on operator-supplied CSV files and is not connected to the database.

## Data integrity and access boundaries

- Organization membership is checked before tenant routes. Auditors cannot write; role-specific task rules are enforced server-side.
- Composite foreign keys keep project, task, assignee, comment, and activity relationships within one organization.
- Task updates compare an expected version under a row lock and commit the task, activity record, and deduplicated outbox entry together.
- Refresh-token hashes, invitation token hashes, and notification idempotency keys are persisted instead of reusable secrets.
- Redis is an optional cache only; PostgreSQL is the source of truth.

Details: [database design](database/README.md), [API contract](API_DOCUMENTATION.md), [security notes](SECURITY.md), and [environment variables](ENVIRONMENT_VARIABLES.md).

## Limits

This is not a production deployment. PostgreSQL schema and targeted SQL have been checked with embedded PGlite; the API has not been exercised against a networked PostgreSQL service. Redis behavior, provider delivery, Docker/Compose, browser E2E, cloud infrastructure, observability, and backup/restore remain unverified. In particular, do not claim the Caddy profile establishes a complete production setup without secrets, domain/DNS, certificates, and operational checks.
