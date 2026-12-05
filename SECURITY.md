# Security notes

## Implemented controls

- Passwords use bcryptjs hashing; validation rejects short or structurally weak passwords.
- Short-lived JWT access tokens are signed using a configured secret. Opaque refresh tokens are random, stored as hashes, delivered in HttpOnly/SameSite=Strict cookies, rotated on refresh, and revoked on logout or detected reuse. Production cookies are Secure.
- Production refresh/logout calls require the exact configured `APP_ORIGIN`. CORS allows only that origin (or the local development origin).
- Organization membership and role authorization are checked server-side. Auditors are read-only; team-member task access is scoped to tasks they created or are assigned.
- The API applies an auth-route rate limit, Helmet headers, a bounded JSON body parser, Zod request validation, parameterized SQL, and centralized redacted error responses.
- PostgreSQL composite foreign keys enforce tenant consistency across projects, tasks, assignees, comments, and activity.
- Invitation tokens and refresh tokens are hashed at rest. The worker passes an idempotency key to its configured email provider and requires HTTPS for that provider in production.
- The analytics service requires a configured service token, compares it safely, bounds payload sizes, validates inputs, and does not persist snapshots.

## Operational cautions and gaps

- Set unique random values for `ACCESS_TOKEN_SECRET`, `WORKSPHERE_ANALYTICS_TOKEN`, and database credentials using a secret manager in deployed environments. `.env.example` contains placeholders only; never deploy those values.
- Do not expose PostgreSQL, Redis, or FastAPI publicly. Analytics must only receive tenant-authorized snapshots from a trusted caller.
- Email delivery is not configured. Invitation creation returns its one-time token to the authorized inviter, along with a warning; deliver it only through a trusted channel.
- No MFA, identity-provider integration, account recovery flow, production secret rotation, email-provider credentials, object-storage upload flow, webhook signature verification, or security incident drills are implemented.
- The current authorization model checks organization membership; a full project-level membership/visibility policy is not implemented. Do not treat the dashboard/API as suitable for environments requiring project-level isolation.
- The production PostgreSQL service, Redis cache, Docker images, HTTPS proxy, and hosting have not been run or security-tested in this environment.

See [deployment guidance](DEPLOYMENT.md), [environment variables](ENVIRONMENT_VARIABLES.md), and the [project status](PROJECT_STATUS.md).
