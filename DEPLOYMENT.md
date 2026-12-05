# Deployment and local Compose

No WorkSphere service has been deployed. Domain/DNS, public HTTPS, cloud resources, production secrets, monitoring, backup/restore, and operational evidence are not configured. Docker Desktop could not be installed in the current Windows environment because administrator approval and WSL setup are unavailable; Dockerfiles and Compose therefore remain unvalidated.

## Render: one web service for the app and API

The root `start:render` command runs the Next.js web app on Render's public `PORT` and the Express API on private `127.0.0.1:4000`. Next.js proxies `/api/*`, `/healthz`, and `/readyz` to that private API, so the browser uses the same public origin and the refresh-token cookie remains first-party. This single-service setup covers the web app and business API; the Python analytics API and notification email worker are separate processes and are not started here.

In Render, create **one Web Service** from the GitHub repository:

| Setting | Value |
|---|---|
| Root Directory | Leave blank (repository root) |
| Runtime | Node |
| Build Command | `npm ci --include=dev && npm --prefix api ci --include=dev && npm --prefix web ci --include=dev && npm run build` |
| Pre-Deploy Command | `npm --prefix api run db:migrate` |
| Start Command | `npm run start:render` |
| Health Check Path | `/readyz` |

Use Node.js `24.22.1` by adding `NODE_VERSION=24.22.1` to the environment. `PORT` is assigned by Render; do not set it yourself. The web build prepares Next.js standalone output, including static assets. In the Render service's environment, configure:

| Variable | Value |
|---|---|
| `DATABASE_URL` | Neon pooled PostgreSQL connection string (`-pooler` hostname) |
| `DATABASE_URL_UNPOOLED` | Neon direct PostgreSQL connection string, used for migrations |
| `ACCESS_TOKEN_SECRET` | New random secret with at least 32 characters |
| `APP_ORIGIN` | Exact public URL, e.g. `https://<service-name>.onrender.com` (no trailing slash); use your custom domain if applicable |
| `NODE_ENV` | `production` |
| `API_PORT` | `4000` (set this explicitly; the API proxy port is baked into the Next.js build) |
| `API_HOST` | `127.0.0.1` |
| `NODE_VERSION` | `24.22.1` |
| `WORKSPHERE_DEMO_MODE` | Leave unset or set to `false` |

Leave `NEXT_PUBLIC_API_BASE_URL` unset for this single-service deployment: production defaults to same-origin requests, which Next.js proxies to the private API. If you set it explicitly, it must be empty or the same public service origin, and changes require a rebuild. Do not set it to `http://localhost:4000`. `REDIS_URL` is optional. Configure `EMAIL_PROVIDER_URL` and `EMAIL_PROVIDER_TOKEN` only if you separately run the notification worker; without that worker, queued email notifications are not delivered.

Render's pre-deploy command is available on paid services. On a free service, apply the migration once from your local project before the first deploy, with the direct Neon URL in `DATABASE_URL_UNPOOLED`, by running `npm --prefix api run db:migrate`. After creating the service, copy the exact `onrender.com` URL into `APP_ORIGIN`, ensure the two Neon URLs point to the intended production database, then deploy. Confirm `/readyz` returns HTTP 200 and test registration/login over HTTPS. Keep database and signing secrets in Render's environment settings, never in the repository. This has not yet been deployed to or tested on Render.

## Local Compose workflow

After installing Docker Desktop or another Docker Compose v2 runtime:

1. Copy `.env.example` to `.env` and replace all placeholder values with local-only secrets.
2. Start the dependency services and apply the database migration:

   ```powershell
   docker compose up -d postgres redis
   docker compose run --rm api npm run db:migrate
   ```

3. Start the application:

   ```powershell
   docker compose up --build -d
   docker compose ps
   ```

4. Open `http://localhost:3000`, register an account, and verify `http://localhost:4000/healthz`, `/readyz`, and `/docs`.

The Compose file publishes app ports only on loopback by default. Local fallback values are intentionally marked as placeholders and must not be used for a deployment. Compose healthchecks and startup sequencing are scaffolding, not proof of correct runtime behavior.

## HTTPS proxy profile

The optional Caddy service requires a real `DOMAIN`, valid DNS records, and reachable ports 80/443 for certificate acquisition. Configure `APP_ORIGIN` and `NEXT_PUBLIC_API_BASE_URL` to match the public browser/API origins, provide production secrets and a managed database, and verify CORS/cookie behavior before enabling the profile:

```powershell
docker compose --profile production-proxy up --build -d
```

The included Caddyfile is a starting point only. It does not configure cloud secret management, firewall policy, database backups, monitoring/alerts, image scanning, or a full deployment pipeline.

## Before production

- Use managed PostgreSQL with TLS, least-privilege credentials, backups, and a tested restore procedure.
- Keep Redis and internal analytics private; supply real secrets through a secret manager.
- Configure and verify the HTTPS email provider, idempotency behavior, sender policy, and delivery monitoring.
- Validate all image builds, startup/readiness, migrations, auth/cookie/CORS settings, smoke/E2E tests, and rollback procedures.
- Add observability, security scanning, vulnerability response, alerting, retention policies, and disaster-recovery/incident drills.
- Review the authorization limitations in [SECURITY.md](SECURITY.md); in particular, project-level visibility controls are not complete.
