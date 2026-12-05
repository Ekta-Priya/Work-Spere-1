# Environment variables

`.env.example` contains placeholders for local Compose use. Replace the secret values before starting the stack. Do not commit `.env` or copy the example secrets into any deployed environment. When generating `POSTGRES_PASSWORD`, use URL-safe characters because Compose embeds it in the PostgreSQL connection URL.

| Variable | Used by | Required | Purpose |
|---|---|---|---|
| `POSTGRES_PASSWORD` | Compose PostgreSQL/API/worker | Yes for Compose | Local database password; use a unique URL-safe value |
| `DATABASE_URL` | Express API, migration script, worker | Yes | PostgreSQL connection string; Compose constructs it from `POSTGRES_PASSWORD` |
| `DATABASE_URL_UNPOOLED` | Migration script | Optional | Direct PostgreSQL URL for schema migrations; preferred over the pooled `DATABASE_URL` when both are set |
| `ACCESS_TOKEN_SECRET` | Express API | Yes | JWT signing secret; use a random value of at least 32 characters |
| `APP_ORIGIN` | Express API | Yes | Exact allowed browser origin; production cookie requests require an exact `Origin` match |
| `PORT` | Render web app | Optional | Public Next.js port; assigned automatically by Render |
| `API_PORT` | Express API / Next.js proxy | Optional | Private API port; defaults to 4000 |
| `API_HOST` | Express API | Optional | API bind host; defaults to `0.0.0.0`; use `127.0.0.1` when colocated with the web server |
| `NODE_ENV` | Express API/worker | Optional | `production` enables secure cookies and HTTPS provider enforcement |
| `WORKSPHERE_DEMO_MODE` | Express API | Optional | Set to `true` for non-persistent in-memory local demo mode without PostgreSQL; rejected in production |
| `REDIS_URL` | Express API | Optional | Project-list cache; failures are logged and PostgreSQL remains authoritative |
| `WORKSPHERE_ANALYTICS_TOKEN` | FastAPI analytics | Yes for readiness/analytics | Shared service credential, at least 32 characters; keep analytics private |
| `NEXT_PUBLIC_API_BASE_URL` | Next.js build/browser | Optional | Browser-visible API origin, embedded in the frontend build; leave unset for same-origin requests in production |
| `EMAIL_PROVIDER_URL` | Notification worker | Required for successful delivery | HTTPS provider endpoint in production |
| `EMAIL_PROVIDER_TOKEN` | Notification worker | Required for successful delivery | Provider bearer credential |
| `ATTACHMENT_ROOT` | Express API | Optional | Relative local directory for task attachment files |
| `WEBHOOK_SECRET` | Express API | Required for generic webhooks | Shared HMAC-SHA256 secret |
| `<PROVIDER>_WEBHOOK_SECRET` | Express API | Optional | Provider-specific HMAC secret, preferred over `WEBHOOK_SECRET` |
| `DOMAIN` | Optional Caddy Compose profile | Only for proxy profile | Public DNS name for HTTPS reverse proxy |

For direct local development, set `DATABASE_URL`, `ACCESS_TOKEN_SECRET`, and `APP_ORIGIN` in the API process environment. The API also loads `api/.env` and the root `.env.local`; Neon writes pooled `DATABASE_URL` and direct `DATABASE_URL_UNPOOLED` there. The API listens on port 4000 by default. FastAPI listens on port 8000 and needs `WORKSPHERE_ANALYTICS_TOKEN`. For deployments, inject secrets from an approved secret manager instead of `.env` files.
