# API documentation

The Express API owns authentication and business operations; the separate FastAPI service provides analytics over service-authenticated, tenant-scoped snapshots. API errors use `{ "error": { "code", "message", "requestId" } }`. Successful business responses use a `data` property. Protected routes require `Authorization: Bearer <access-token>`.

The live OpenAPI document and Swagger UI are served by Express at `/openapi.json` and `/docs`. The FastAPI service also generates its own OpenAPI document. See [Python service guide](python/README.md).

Import [the business API Postman collection](postman/WorkSphere-Business.postman_collection.json) and [the analytics collection](postman/WorkSphere-Analytics.postman_collection.json). The business collection stores login/registration access tokens automatically; invitations must be accepted while authenticated as the invited email.

## Express API

Base prefix: `/api/v1`. Organization-owned routes first verify the authenticated user's organization membership. The API returns 404 for an organization the caller does not belong to. Pagination accepts `limit` (1–100, default 25) and `offset` (0–100000, default 0).

| Method | Path | Access / behavior |
|---|---|---|
| POST | `/auth/register` | Public; creates an owner and organization |
| POST | `/auth/login` | Public; returns short-lived JWT and sets refresh cookie |
| POST | `/auth/refresh` | Cookie; rotates opaque refresh token; production requires exact `APP_ORIGIN` |
| POST | `/auth/logout` | Cookie; revokes refresh session |
| GET | `/organizations` | Authenticated; caller memberships |
| GET | `/organizations/{organizationId}/members` | Organization member |
| POST | `/organizations/{organizationId}/invitations` | Owner/project manager; project managers may invite team members only |
| POST | `/invitations/accept` | Authenticated; token must match signed-in email |
| GET | `/organizations/{organizationId}/teams` | Organization member |
| POST | `/organizations/{organizationId}/teams` | Owner/project manager; creator is automatically a team member |
| GET | `/organizations/{organizationId}/projects` | Organization member; supports pagination/search |
| POST | `/organizations/{organizationId}/projects` | Owner/project manager |
| GET | `/organizations/{organizationId}/projects/{projectId}/milestones` | Organization member |
| POST | `/organizations/{organizationId}/projects/{projectId}/milestones` | Owner/project manager |
| GET | `/organizations/{organizationId}/projects/{projectId}/tasks` | Organization member; supports pagination |
| POST | `/organizations/{organizationId}/projects/{projectId}/tasks` | Owner/project manager/team member |
| GET | `/organizations/{organizationId}/tasks/{taskId}/subtasks` | Organization member |
| POST | `/organizations/{organizationId}/tasks/{taskId}/subtasks` | Owner/project manager/team member; inherits the parent project and milestone |
| PATCH | `/organizations/{organizationId}/tasks/{taskId}` | Owner/project manager/team member; requires `expectedVersion` |
| POST | `/organizations/{organizationId}/tasks/{taskId}/comments` | Owner/project manager/team member |
| GET | `/organizations/{organizationId}/tasks/{taskId}/comments` | Organization member |
| GET | `/organizations/{organizationId}/workflows/rules` | Organization member |
| POST | `/organizations/{organizationId}/workflows/rules` | Owner/project manager |
| GET | `/organizations/{organizationId}/tasks/{taskId}/attachments` | Organization member |
| POST | `/organizations/{organizationId}/tasks/{taskId}/attachments` | Owner/project manager/team member; multipart `file`, maximum 10 MB |
| GET | `/organizations/{organizationId}/attachments/{attachmentId}` | Organization member |
| GET | `/organizations/{organizationId}/events` | Organization member; Server-Sent Events stream |
| POST | `/webhooks/{provider}` | Public signed webhook; HMAC-SHA256 via `x-webhook-signature` |
| GET | `/organizations/{organizationId}/notifications` | Current user's paginated inbox |
| PATCH | `/organizations/{organizationId}/notifications/{notificationId}/read` | Marks only the current user's notification as read |
| GET | `/organizations/{organizationId}/activity` | Organization member; supports pagination |
| GET | `/healthz` | Liveness |
| GET | `/readyz` | PostgreSQL readiness; 503 if unconfigured/unavailable |

Roles: owners and project managers can create teams, projects, and milestones and manage invitations; project managers can invite only team members. Auditors are read-only. Team members can create tasks assigned to themselves and update/comment/create subtasks only for tasks assigned to them or created by them. Team membership is validated against organization membership; assigning a team to a project associates its members with that project in the database. Tenant consistency, including project/milestone/subtask relationships, is also protected by composite PostgreSQL foreign keys.

### Example: create and update a task

```http
POST /api/v1/organizations/{organizationId}/projects/{projectId}/tasks
Authorization: Bearer <access-token>
Content-Type: application/json

{ "title": "Prepare release" }
```

An update sends the version returned when the task was read. The server locks and compares the version in the same transaction as the update; stale writes return `409 VERSION_CONFLICT` and do not write an update event or outbox notification.

```http
PATCH /api/v1/organizations/{organizationId}/tasks/{taskId}
Authorization: Bearer <access-token>
Content-Type: application/json

{ "expectedVersion": 1, "status": "in_progress" }
```

### Authentication and invitation notes

Access tokens are short-lived. The random refresh token is stored hashed in PostgreSQL and sent to the browser as an HttpOnly, SameSite=Strict cookie; production cookies are Secure. Reuse of a rotated token revokes the user's active refresh sessions. A refresh request without a cookie returns `204` (signed out); an invalid or reused cookie returns `401`. Auth routes are rate-limited.

Invitation tokens are stored hashed and expire after seven days. Because no email provider has been configured, creating an invitation currently returns the one-time token to the authorized inviter with a warning to deliver it through a trusted channel. Do not send that response to untrusted clients.

## FastAPI analytics API

| Method | Path | Success | Authentication |
|---|---|---:|---|
| GET | `/healthz` | 200 | None |
| GET | `/readyz` | 200 when configured; otherwise 503 | None |
| POST | `/v1/analytics/project-health` | 200 | `X-Service-Token` |
| POST | `/v1/analytics/workload` | 200 | `X-Service-Token` |

All analytics POST requests require `X-Service-Token` matching `WORKSPHERE_ANALYTICS_TOKEN`. The Express service must first authorize the user and constrain the snapshot to the intended organization. Analytics accepts bounded, validated snapshots and does not read or persist business data.

Project-health example:

```json
{
  "organization_id": "org-a",
  "tasks": [{
    "status": "completed",
    "created_at": "2026-01-01T00:00:00Z",
    "completed_at": "2026-01-02T00:00:00Z",
    "due_at": "2026-01-03T00:00:00Z"
  }]
}
```

Requests allow up to 10,000 tasks, require timezone-aware timestamps, validate task status/completion fields, and reject unexpected fields. Analytics validation errors return HTTP 422; invalid service credentials return 401. Both services expose `X-Request-ID`.
