# WorkSphere

WorkSphere is a multi-tenant project-management application implemented from the supplied assignment. The workspace began empty; the project now contains a Next.js web app, a versioned Express API, a PostgreSQL schema, a stateless Python analytics service and streaming report tool, and a notification outbox worker.

## Components

| Component | Location | Current scope |
|---|---|---|
| Web app | `web/` | Next.js login, registration, and dashboard for projects, teams, milestones, subtasks, and the notification inbox |
| Business API | `api/` | Express auth/session routes, organization membership/teams/invitations, projects, milestones/tasks/subtasks/comments, notifications/activity, OpenAPI |
| Database | `database/` | Tenant-aware PostgreSQL schema, constraints, indexes, migration |
| Analytics and reports | `python/` | Authenticated FastAPI project-health/workload endpoints and streaming CSV report CLI |
| Notifications | `api/src/worker.ts` | PostgreSQL outbox polling, retry, lease, and HTTP email-provider adapter |
| Operations | Root, `infra/`, `.github/` | Docker Compose, service Dockerfiles, Caddy proxy, CI and collaboration templates |

The Express/PostgreSQL layer is the business-data system of record. Python analytics is stateless and only accepts a service-authenticated snapshot. See [architecture](ARCHITECTURE.md), [API documentation](API_DOCUMENTATION.md), [business Postman collection](postman/WorkSphere-Business.postman_collection.json), [analytics Postman collection](postman/WorkSphere-Analytics.postman_collection.json), and [project status](PROJECT_STATUS.md).

## Local development

Prerequisites: Node.js 20+ (CI uses Node 22), Python 3.12+, PostgreSQL 17+, and optionally Redis 7+. For a quick local demo without PostgreSQL, enable the explicitly non-persistent in-memory mode shown below. Docker Desktop is another way to provide PostgreSQL and Redis.

Install the JavaScript dependencies once:

```powershell
npm --prefix api ci
npm --prefix web ci
```

### Quick demo (no PostgreSQL)

In PowerShell, from the workspace root, run:

```powershell
npm run dev:demo
```

This starts the API and web app together. Open `http://localhost:3000` and register. Demo accounts and data exist only in memory and disappear when the process stops. The launcher generates an ephemeral access-token secret unless `ACCESS_TOKEN_SECRET` is set. This mode is disabled in production. Stop both services with `Ctrl+C`.

To remove generated build, coverage, pytest-cache, and Python bytecode artifacts (but not dependencies or user data), run:

```powershell
npm run clean
```

Set the API environment (use distinct random values locally):

```powershell
$env:DATABASE_URL = "postgresql://worksphere:local-password@localhost:5432/worksphere"
$env:ACCESS_TOKEN_SECRET = "<random-secret-at-least-32-characters>"
$env:APP_ORIGIN = "http://localhost:3000"
```

Run database migrations, then start the services in separate terminals:

```powershell
npm run db:migrate
npm run dev:api
npm run dev:web
```

The API is at `http://localhost:4000`; OpenAPI and Swagger UI are at `/openapi.json` and `/docs`. Create an account through `/register`. To run Python locally, create a venv, install `python[dev]`, and run `uvicorn` as described in [python/README.md](python/README.md).

### Neon PostgreSQL

The project is linked to its Neon `production` branch. After `neon deploy`, Neon writes `DATABASE_URL` (pooled) and `DATABASE_URL_UNPOOLED` (direct) into the ignored root `.env.local`. The API, worker, seed, and migration commands load this file as well as `api/.env`; set `ACCESS_TOKEN_SECRET` and `APP_ORIGIN` separately for local API use. Application queries use the pooled `DATABASE_URL`; schema migrations prefer the direct `DATABASE_URL_UNPOOLED`. Keep `.env.local` private and never commit it.

Run checks:

```powershell
npm run build
npm test
npm run typecheck
npm run test:python
```

For container-based local development, copy `.env.example` to `.env`, replace every placeholder, then follow [deployment instructions](DEPLOYMENT.md). Compose and Docker builds have not been run in the current environment.

## Current verification and limitations

Latest local checks passed: 18 API tests, 8 frontend tests, 12 Python tests, production build, TypeScript typecheck, and API/web dependency audits (zero high-severity vulnerabilities). The `production` branch of the linked Neon project is PostgreSQL 18; the migration applied and reran successfully. A browser smoke test verified registration, project/task creation, and persistence after reload. The temporary smoke-test records were removed afterward.

Redis, email-provider delivery, Docker/Compose builds, automated browser E2E, backup/restore, and public application hosting remain unverified or unconfigured. The Neon project and `.env.local` are for local development; no database credentials or signing secrets belong in GitHub. See [PROJECT_STATUS.md](PROJECT_STATUS.md) for details.
