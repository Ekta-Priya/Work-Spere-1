# Test and validation report

## Latest verified checks

| Area | Result |
|---|---:|
| Express API / PostgreSQL SQL tests | 16 passed |
| Next.js frontend tests | 6 passed |
| Python processor and FastAPI tests | 12 passed |
| TypeScript API build | Passed |
| Python 100,000-row streaming benchmark | 2.885 seconds; 0.30 MiB peak traced allocations on the recorded local run |

The API suite includes auth/session, tenant access, role checks, teams/projects/milestones/tasks/subtasks, comments, workflow rules, attachments, signed webhooks, notification ownership/read state, optimistic-version conflicts, invitations, worker retry policy, API documentation, and embedded PostgreSQL tests. PGlite executes the schema migration, tenant and cross-project constraints, team-to-project memberships, notification access, and task status/version update SQL. This does not substitute for integration against a separate PostgreSQL server or test of transaction/locking behavior across networked clients.

The frontend tests cover selected login behavior; a complete browser E2E suite is not present. Python tests cover CSV parsing/report generation, API authentication, health/readiness, analytics calculations, request IDs, validation, and workload grouping.

## Reproduce

From the workspace root in PowerShell:

```powershell
npm --prefix api ci
npm --prefix api test
npm --prefix api run build
npm --prefix web ci
npm --prefix web test
npm --prefix web run typecheck
npm --prefix web run build
python -m pip install -e "python[dev]"
python -m pytest python\tests -q
```

Root convenience commands: `npm run test`, `npm run build`, `npm run typecheck`, and `npm run test:python`.

## Not yet verified

- Migration and API behavior against a standalone PostgreSQL server, including concurrent transactions and `FOR UPDATE SKIP LOCKED`.
- Redis runtime cache behavior or cache invalidation.
- Live email-provider delivery, retry lifecycle, and worker shutdown against real infrastructure.
- Docker/Compose builds, container startup, and Caddy HTTPS/domain configuration.
- Full browser E2E, accessibility, load/performance testing beyond the recorded CSV benchmark, coverage, or production hosting.
- GitHub Actions execution, deployment, database backup/restore, and incident-response drills.
