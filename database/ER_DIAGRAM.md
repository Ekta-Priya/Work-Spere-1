# Initial database ER diagram

The diagram reflects the entities in `migrations/001_initial_schema.sql`. The existence of a table does not mean a corresponding API workflow is implemented; see [API documentation](../API_DOCUMENTATION.md).

```mermaid
erDiagram
    USERS {
        uuid id PK
        text email UK
        text password_hash
        text display_name
        boolean is_platform_admin
    }
    ORGANIZATIONS {
        uuid id PK
        text name
        text slug UK
    }
    ORGANIZATION_MEMBERSHIPS {
        uuid organization_id PK, FK
        uuid user_id PK, FK
        organization_role role
    }
    INVITATIONS {
        uuid id PK
        uuid organization_id FK
        bytea token_hash UK
        timestamptz expires_at
    }
    TEAMS {
        uuid id PK
        uuid organization_id FK
        text name
    }
    TEAM_MEMBERSHIPS {
        uuid organization_id PK, FK
        uuid team_id PK, FK
        uuid user_id PK, FK
    }
    PROJECTS {
        uuid id PK
        uuid organization_id FK
        uuid team_id FK
        uuid created_by FK
    }
    PROJECT_MEMBERSHIPS {
        uuid organization_id PK, FK
        uuid project_id PK, FK
        uuid user_id PK, FK
    }
    MILESTONES {
        uuid id PK
        uuid organization_id FK
        uuid project_id FK
    }
    TASKS {
        uuid id PK
        uuid organization_id FK
        uuid project_id FK
        uuid milestone_id FK
        uuid parent_task_id FK
        uuid assignee_id FK
        task_status status
        integer version
    }
    TASK_COMMENTS {
        uuid id PK
        uuid organization_id FK
        uuid task_id FK
        uuid author_id FK
    }
    ATTACHMENTS {
        uuid id PK
        uuid organization_id FK
        uuid task_id FK
        uuid uploaded_by FK
        text object_key
    }
    ACTIVITY_EVENTS {
        uuid id PK
        uuid organization_id FK
        uuid task_id FK
        uuid actor_id FK
        jsonb event_data
    }
    AUDIT_LOGS {
        uuid id PK
        uuid organization_id FK
        uuid actor_id FK
        jsonb details
    }
    WORKFLOW_RULES {
        uuid id PK
        uuid organization_id FK
        uuid project_id FK
        jsonb trigger_config
        jsonb action_config
    }
    NOTIFICATIONS {
        uuid id PK
        uuid organization_id FK
        uuid user_id FK
        jsonb payload
    }
    REFRESH_SESSIONS {
        uuid id PK
        uuid user_id FK
        bytea token_hash UK
        timestamptz expires_at
    }
    WEBHOOK_EVENTS {
        uuid id PK
        text provider
        text provider_event_id UK
        jsonb payload
    }
    JOB_EXECUTIONS {
        uuid id PK
        text idempotency_key UK
        text status
    }
    NOTIFICATION_OUTBOX {
        uuid id PK
        uuid organization_id FK
        text idempotency_key UK
        jsonb payload
    }
    USERS ||--o{ ORGANIZATION_MEMBERSHIPS : joins
    ORGANIZATIONS ||--o{ ORGANIZATION_MEMBERSHIPS : contains
    ORGANIZATIONS ||--o{ INVITATIONS : invites
    USERS ||--o{ INVITATIONS : creates
    ORGANIZATIONS ||--o{ TEAMS : owns
    TEAMS ||--o{ TEAM_MEMBERSHIPS : includes
    ORGANIZATION_MEMBERSHIPS ||--o{ TEAM_MEMBERSHIPS : assigns
    ORGANIZATIONS ||--o{ PROJECTS : owns
    TEAMS o|--o{ PROJECTS : groups
    USERS ||--o{ PROJECTS : creates
    PROJECTS ||--o{ PROJECT_MEMBERSHIPS : includes
    ORGANIZATION_MEMBERSHIPS ||--o{ PROJECT_MEMBERSHIPS : assigns
    PROJECTS ||--o{ MILESTONES : plans
    PROJECTS ||--o{ TASKS : contains
    MILESTONES o|--o{ TASKS : tracks
    TASKS o|--o{ TASKS : parent
    ORGANIZATION_MEMBERSHIPS o|--o{ TASKS : assigns
    TASKS ||--o{ TASK_COMMENTS : has
    USERS ||--o{ TASK_COMMENTS : writes
    TASKS ||--o{ ATTACHMENTS : stores
    USERS ||--o{ ATTACHMENTS : uploads
    TASKS o|--o{ ACTIVITY_EVENTS : records
    USERS ||--o{ ACTIVITY_EVENTS : performs
    ORGANIZATIONS ||--o{ AUDIT_LOGS : audits
    USERS ||--o{ AUDIT_LOGS : performs
    PROJECTS o|--o{ WORKFLOW_RULES : configures
    ORGANIZATION_MEMBERSHIPS ||--o{ NOTIFICATIONS : receives
    USERS ||--o{ REFRESH_SESSIONS : authenticates
    ORGANIZATIONS ||--o{ NOTIFICATION_OUTBOX : queues
```

Tenant-aware composite foreign keys in the migration enforce that organization-owned references belong to the same tenant. The ER notation simplifies some composite keys; inspect the SQL migration for exact constraint definitions.
