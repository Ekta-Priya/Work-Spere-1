# Incident-response and failure-test status

No hosted system or controlled incident drill exists. Unit and embedded-database tests verify selected failure policies, but they are not evidence of production recovery.

| Scenario | Current evidence | Outstanding verification |
|---|---|---|
| Stale task update | API returns 409 on a stale task version; PGlite test executes version-checked update SQL and proves a stale update changes no row | Run concurrent requests against standalone PostgreSQL and prove task, activity, and outbox writes remain atomic |
| Cross-tenant access | Express API test rejects a nonmember; PGlite schema test rejects cross-tenant task/project references | Exercise tenant isolation against deployed PostgreSQL and every resource type |
| Duplicate notification | Outbox inserts use unique idempotency keys; worker forwards the key to the provider | Verify duplicate delivery behavior with a provider/mock and concurrent workers |
| Email provider failure | Worker policy test verifies capped exponential backoff; attempts are bounded and terminal failures recorded | Inject live provider failures; inspect database state, alerts, and eventual recovery |
| Redis outage | API cache operations are optional and have logged fallback paths | Run integration tests with Redis disconnected, including invalidation and recovery |
| Database outage/latency | API has health/readiness endpoints and worker logs failed iterations | Exercise timeouts, connection-pool exhaustion, recovery, and alert thresholds against real PostgreSQL |
| Deployment or data loss | No deployment/restore evidence | Add tested backups, restore runbook, monitoring, and a timed recovery drill |

Do not report a scenario as handled in production based solely on these tests. For an incident, preserve request IDs and structured logs, scope affected tenants, disable unsafe integrations if needed, follow the deployment provider's recovery procedures, and document evidence after the service is available.
