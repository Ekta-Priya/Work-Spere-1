# Design decisions

1. **Keep analytics non-authoritative.** Express/PostgreSQL owns business and tenant records. FastAPI computes metrics from caller-scoped snapshots and stores no business data.
2. **Stream exports.** The CSV processor reads and emits records incrementally; working memory scales with unique assignees rather than the number of task rows. JSON output is atomically replaced after successful processing.
3. **Reject ambiguity early.** Timestamps must include a timezone, statuses and completion timestamps are validated, and payloads/rows have explicit bounds.
4. **Enforce tenant consistency twice.** API membership checks guard routes and composite foreign keys prevent cross-organization references even if an application query is incorrect.
5. **Protect sessions and invites.** Use short-lived access JWTs and opaque hashed refresh/invitation tokens. Refresh tokens rotate; reuse revokes active sessions. Browser refresh cookies are HttpOnly and SameSite=Strict.
6. **Commit related task state atomically.** Task version comparison, update, activity event, and idempotent outbox enqueue belong in one PostgreSQL transaction; a stale version produces a conflict.
7. **Make notification processing retryable.** The worker claims rows with `SKIP LOCKED`, leases work, applies capped exponential backoff, limits attempts, and forwards an idempotency key.
8. **Treat Redis as optional.** Redis is used only for a best-effort project cache; database readiness and data correctness must not depend on it.
9. **State integration limits clearly.** Email, object storage, webhook verification, real-time updates, and project-level visibility are not fully implemented or verified. Their schema/configuration placeholders are not production support.
