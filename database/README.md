# Database schema

`migrations/001_initial_schema.sql` defines the initial PostgreSQL system-of-record schema. It contains organizations and memberships, invitations, teams and projects, milestones/tasks/subtasks, comments, attachments, activity/audit records, workflow rules, notifications, sessions, webhook/job records, and a notification outbox. Express owns business records; Python analytics receives tenant-authorized snapshots and does not persist them.

Organization-owned rows carry `organization_id`. Composite foreign keys keep task/project/milestone/parent/assignee and comment/activity/attachment relationships within one tenant. A task's project, milestone, and parent task must also belong to the same project. Application queries must still filter by the authorized organization; database constraints are a second line of defense, not a substitute for authorization.

`tasks.version` supports optimistic locking. The API locks the task row, checks the expected version, and updates the task, activity record, and idempotent notification-outbox row in one transaction. A stale version returns 409. `notification_outbox.idempotency_key` makes enqueue operations deduplicable across retries.

## Migration and validation

Apply migrations only after PostgreSQL is available and `DATABASE_URL` is configured:

```powershell
npm run db:migrate
```

The migration runner creates `schema_migrations`, applies numbered SQL files once, and records successful migrations in the same transaction. The first migration uses `pgcrypto` for `gen_random_uuid()`.

The initial migration and selected SQL constraints/update logic have been executed in PGlite tests. This is not a substitute for running the application against a networked PostgreSQL server; real deployment migration, connection behavior, locking under concurrent transactions, and backups remain unverified.

No default account, password, or tenant is seeded. The owner is created through registration or the explicit seed script with a securely hashed password.
