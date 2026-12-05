# Deployment and local Compose

No WorkSphere service has been deployed. Domain/DNS, public HTTPS, cloud resources, production secrets, monitoring, backup/restore, and operational evidence are not configured. Docker Desktop could not be installed in the current Windows environment because administrator approval and WSL setup are unavailable; Dockerfiles and Compose therefore remain unvalidated.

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
