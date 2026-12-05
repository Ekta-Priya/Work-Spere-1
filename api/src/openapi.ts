export const openApiSpec = {
  openapi: "3.1.0",
  info: {
    title: "WorkSphere Business API",
    version: "1.0.0",
    description: "Tenant-scoped WorkSphere APIs. Authorization is enforced by organization membership on the server.",
  },
  servers: [{ url: "/" }],
  tags: [
    { name: "Authentication" },
    { name: "Organizations" },
    { name: "Projects" },
    { name: "Teams" },
    { name: "Milestones" },
    { name: "Tasks" },
    { name: "Notifications" },
    { name: "Activity" },
  ],
  components: {
    securitySchemes: {
      BearerAuth: { type: "http", scheme: "bearer", bearerFormat: "JWT" },
    },
    schemas: {
      Error: {
        type: "object",
        required: ["error"],
        properties: {
          error: {
            type: "object",
            required: ["code", "message", "requestId"],
            properties: {
              code: { type: "string" },
              message: { type: "string" },
              requestId: { type: "string" },
            },
          },
        },
      },
      TaskInput: {
        type: "object",
        required: ["title"],
        properties: {
          title: { type: "string", minLength: 1, maxLength: 240 },
          description: { type: ["string", "null"], maxLength: 10000 },
          status: { type: "string", enum: ["open", "in_progress", "completed", "cancelled"] },
          assigneeId: { type: ["string", "null"], format: "uuid" },
          milestoneId: { type: ["string", "null"], format: "uuid" },
          dueAt: { type: ["string", "null"], format: "date-time" },
        },
      },
      SubtaskInput: {
        type: "object",
        required: ["title"],
        properties: {
          title: { type: "string", minLength: 1, maxLength: 240 },
          description: { type: ["string", "null"], maxLength: 10000 },
          status: { type: "string", enum: ["open", "in_progress", "completed", "cancelled"] },
          assigneeId: { type: ["string", "null"], format: "uuid" },
          dueAt: { type: ["string", "null"], format: "date-time" },
        },
      },
      TaskUpdate: {
        type: "object",
        required: ["expectedVersion"],
        properties: {
          expectedVersion: { type: "integer", minimum: 1 },
          title: { type: "string", minLength: 1, maxLength: 240 },
          description: { type: ["string", "null"], maxLength: 10000 },
          status: { type: "string", enum: ["open", "in_progress", "completed", "cancelled"] },
          assigneeId: { type: ["string", "null"], format: "uuid" },
          dueAt: { type: ["string", "null"], format: "date-time" },
        },
      },
      ProjectInput: {
        type: "object",
        required: ["name"],
        properties: {
          name: { type: "string", minLength: 1, maxLength: 160 },
          description: { type: ["string", "null"], maxLength: 5000 },
          teamId: { type: ["string", "null"], format: "uuid" },
        },
      },
    },
  },
  paths: {
    "/healthz": { get: { tags: ["Organizations"], summary: "Liveness", responses: { "200": { description: "Process is alive" } } } },
    "/readyz": { get: { tags: ["Organizations"], summary: "Database readiness", responses: { "200": { description: "Database is ready" }, "503": { description: "Database is not configured or available" } } } },
    "/api/v1/auth/register": {
      post: {
        tags: ["Authentication"],
        summary: "Register an organization owner",
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: {
                type: "object",
                required: ["email", "password", "displayName", "organizationName"],
                properties: {
                  email: { type: "string", format: "email" },
                  password: { type: "string", minLength: 12, description: "Must include upper/lowercase letters and a number." },
                  displayName: { type: "string", maxLength: 100 },
                  organizationName: { type: "string", maxLength: 120 },
                },
              },
            },
          },
        },
        responses: { "201": { description: "Created; refresh token is an HttpOnly cookie" }, "400": { description: "Validation error" }, "409": { description: "Email already registered" } },
      },
    },
    "/api/v1/auth/login": {
      post: {
        tags: ["Authentication"],
        summary: "Sign in",
        requestBody: {
          required: true,
          content: { "application/json": { schema: { type: "object", required: ["email", "password"], properties: { email: { type: "string", format: "email" }, password: { type: "string" } } } } },
        },
        responses: { "200": { description: "Short-lived access token and HttpOnly refresh cookie" }, "401": { description: "Invalid credentials" } },
      },
    },
    "/api/v1/auth/refresh": {
      post: {
        tags: ["Authentication"],
        summary: "Rotate the refresh token",
        description: "Reads and rotates the HttpOnly, SameSite=Strict refresh cookie. Production requests must have the configured APP_ORIGIN.",
        responses: { "200": { description: "New access token and rotated refresh cookie" }, "401": { description: "Expired, revoked, or reused refresh token" }, "403": { description: "Origin rejected" } },
      },
    },
    "/api/v1/auth/logout": {
      post: { tags: ["Authentication"], summary: "Revoke refresh session", responses: { "204": { description: "Session revoked" } } },
    },
    "/api/v1/organizations": {
      get: {
        tags: ["Organizations"],
        security: [{ BearerAuth: [] }],
        summary: "List organizations for the authenticated user",
        responses: { "200": { description: "Tenant memberships" }, "401": { description: "Not authenticated" } },
      },
    },
    "/api/v1/organizations/{organizationId}/members": {
      parameters: [{ name: "organizationId", in: "path", required: true, schema: { type: "string", format: "uuid" } }],
      get: {
        tags: ["Organizations"],
        security: [{ BearerAuth: [] }],
        summary: "List organization members",
        responses: { "200": { description: "Tenant members and roles" }, "404": { description: "Organization not found" } },
      },
    },
    "/api/v1/organizations/{organizationId}/invitations": {
      parameters: [{ name: "organizationId", in: "path", required: true, schema: { type: "string", format: "uuid" } }],
      post: {
        tags: ["Organizations"],
        security: [{ BearerAuth: [] }],
        summary: "Create a one-time invitation",
        description: "Owner and project-manager only; project managers may invite team members only. Until email delivery is configured, the response includes a warning and the one-time token.",
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: {
                type: "object",
                required: ["email", "role"],
                properties: {
                  email: { type: "string", format: "email" },
                  role: { type: "string", enum: ["project_manager", "team_member", "auditor"] },
                },
              },
            },
          },
        },
        responses: { "201": { description: "Invitation created" }, "403": { description: "Role cannot create this invitation" }, "409": { description: "Pending invitation already exists" } },
      },
    },
    "/api/v1/invitations/accept": {
      post: {
        tags: ["Organizations"],
        security: [{ BearerAuth: [] }],
        summary: "Accept an invitation for the authenticated email",
        requestBody: {
          required: true,
          content: { "application/json": { schema: { type: "object", required: ["token"], properties: { token: { type: "string", minLength: 32, maxLength: 128 } } } } },
        },
        responses: { "200": { description: "Organization membership created" }, "400": { description: "Invalid or expired invitation" }, "403": { description: "Invitation email does not match" } },
      },
    },
    "/api/v1/organizations/{organizationId}/teams": {
      parameters: [{ name: "organizationId", in: "path", required: true, schema: { type: "string", format: "uuid" } }],
      get: {
        tags: ["Teams"],
        security: [{ BearerAuth: [] }],
        summary: "List organization teams and their members",
        responses: { "200": { description: "Tenant teams" }, "404": { description: "Organization not found" } },
      },
      post: {
        tags: ["Teams"],
        security: [{ BearerAuth: [] }],
        summary: "Create a team (owner or project manager)",
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: {
                type: "object",
                required: ["name"],
                properties: {
                  name: { type: "string", minLength: 1, maxLength: 100 },
                  memberIds: { type: "array", maxItems: 50, items: { type: "string", format: "uuid" } },
                },
              },
            },
          },
        },
        responses: { "201": { description: "Team created; the creator is included as a member" }, "403": { description: "Role cannot create teams" }, "404": { description: "A selected member is not in this organization" } },
      },
    },
    "/api/v1/organizations/{organizationId}/projects": {
      parameters: [{ name: "organizationId", in: "path", required: true, schema: { type: "string", format: "uuid" } }],
      get: {
        tags: ["Projects"],
        security: [{ BearerAuth: [] }],
        summary: "List tenant projects",
        parameters: [
          { name: "limit", in: "query", schema: { type: "integer", minimum: 1, maximum: 100, default: 25 } },
          { name: "offset", in: "query", schema: { type: "integer", minimum: 0, default: 0 } },
          { name: "search", in: "query", schema: { type: "string", maxLength: 100 } },
        ],
        responses: { "200": { description: "Paginated tenant project list" }, "404": { description: "Organization not found" } },
      },
      post: {
        tags: ["Projects"],
        security: [{ BearerAuth: [] }],
        summary: "Create a project (owner or project manager)",
        requestBody: { required: true, content: { "application/json": { schema: { $ref: "#/components/schemas/ProjectInput" } } } },
        responses: { "201": { description: "Created" }, "403": { description: "Role cannot create projects" }, "404": { description: "Organization not found" } },
      },
    },
    "/api/v1/organizations/{organizationId}/projects/{projectId}/milestones": {
      parameters: [
        { name: "organizationId", in: "path", required: true, schema: { type: "string", format: "uuid" } },
        { name: "projectId", in: "path", required: true, schema: { type: "string", format: "uuid" } },
      ],
      get: {
        tags: ["Milestones"],
        security: [{ BearerAuth: [] }],
        summary: "List project milestones",
        responses: { "200": { description: "Milestones ordered by due date" }, "404": { description: "Project not found" } },
      },
      post: {
        tags: ["Milestones"],
        security: [{ BearerAuth: [] }],
        summary: "Create a milestone (owner or project manager)",
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: {
                type: "object",
                required: ["name"],
                properties: { name: { type: "string", minLength: 1, maxLength: 160 }, dueAt: { type: ["string", "null"], format: "date-time" } },
              },
            },
          },
        },
        responses: { "201": { description: "Milestone created" }, "403": { description: "Role cannot create milestones" }, "404": { description: "Project not found" } },
      },
    },
    "/api/v1/organizations/{organizationId}/projects/{projectId}/tasks": {
      parameters: [
        { name: "organizationId", in: "path", required: true, schema: { type: "string", format: "uuid" } },
        { name: "projectId", in: "path", required: true, schema: { type: "string", format: "uuid" } },
      ],
      get: {
        tags: ["Tasks"],
        security: [{ BearerAuth: [] }],
        summary: "List tasks in an organization project",
        responses: { "200": { description: "Paginated tasks" }, "404": { description: "Organization not found" } },
      },
      post: {
        tags: ["Tasks"],
        security: [{ BearerAuth: [] }],
        summary: "Create a task",
        requestBody: { required: true, content: { "application/json": { schema: { $ref: "#/components/schemas/TaskInput" } } } },
        responses: { "201": { description: "Created task" }, "404": { description: "Project not found" } },
      },
    },
    "/api/v1/organizations/{organizationId}/tasks/{taskId}": {
      parameters: [
        { name: "organizationId", in: "path", required: true, schema: { type: "string", format: "uuid" } },
        { name: "taskId", in: "path", required: true, schema: { type: "string", format: "uuid" } },
      ],
      patch: {
        tags: ["Tasks"],
        security: [{ BearerAuth: [] }],
        summary: "Update a task using optimistic concurrency",
        description: "Send the version last read. A stale version returns 409 and does not add an activity event or notification.",
        requestBody: { required: true, content: { "application/json": { schema: { $ref: "#/components/schemas/TaskUpdate" }, example: { expectedVersion: 1, title: "Updated task title" } } } },
        responses: { "200": { description: "Updated task with incremented version" }, "409": { description: "VERSION_CONFLICT" }, "404": { description: "Task not found in this tenant" } },
      },
    },
    "/api/v1/organizations/{organizationId}/tasks/{taskId}/comments": {
      parameters: [
        { name: "organizationId", in: "path", required: true, schema: { type: "string", format: "uuid" } },
        { name: "taskId", in: "path", required: true, schema: { type: "string", format: "uuid" } },
      ],
      post: {
        tags: ["Tasks"],
        security: [{ BearerAuth: [] }],
        summary: "Add a comment",
        requestBody: { required: true, content: { "application/json": { schema: { type: "object", required: ["body"], properties: { body: { type: "string", minLength: 1, maxLength: 10000 } } } } } },
        responses: { "201": { description: "Comment created" }, "404": { description: "Task not found in this tenant" } },
      },
      get: {
        tags: ["Tasks"],
        security: [{ BearerAuth: [] }],
        summary: "List task comments",
        responses: { "200": { description: "Paginated comments" }, "404": { description: "Task not found" } },
      },
    },
    "/api/v1/organizations/{organizationId}/tasks/{taskId}/subtasks": {
      parameters: [
        { name: "organizationId", in: "path", required: true, schema: { type: "string", format: "uuid" } },
        { name: "taskId", in: "path", required: true, schema: { type: "string", format: "uuid" } },
      ],
      get: {
        tags: ["Tasks"],
        security: [{ BearerAuth: [] }],
        summary: "List subtasks for a parent task",
        responses: { "200": { description: "Subtasks" }, "404": { description: "Parent task not found" } },
      },
      post: {
        tags: ["Tasks"],
        security: [{ BearerAuth: [] }],
        summary: "Create a subtask in the parent's project and milestone",
        requestBody: { required: true, content: { "application/json": { schema: { $ref: "#/components/schemas/SubtaskInput" } } } },
        responses: { "201": { description: "Subtask created" }, "403": { description: "Task access denied" }, "404": { description: "Parent task not found" } },
      },
    },
    "/api/v1/organizations/{organizationId}/notifications": {
      parameters: [{ name: "organizationId", in: "path", required: true, schema: { type: "string", format: "uuid" } }],
      get: {
        tags: ["Notifications"],
        security: [{ BearerAuth: [] }],
        summary: "List the current user's organization notifications",
        responses: { "200": { description: "Paginated inbox" }, "404": { description: "Organization not found" } },
      },
    },
    "/api/v1/organizations/{organizationId}/notifications/{notificationId}/read": {
      parameters: [
        { name: "organizationId", in: "path", required: true, schema: { type: "string", format: "uuid" } },
        { name: "notificationId", in: "path", required: true, schema: { type: "string", format: "uuid" } },
      ],
      patch: {
        tags: ["Notifications"],
        security: [{ BearerAuth: [] }],
        summary: "Mark an owned notification as read",
        responses: { "200": { description: "Updated notification" }, "404": { description: "Notification not found for this user" } },
      },
    },
    "/api/v1/organizations/{organizationId}/activity": {
      parameters: [{ name: "organizationId", in: "path", required: true, schema: { type: "string", format: "uuid" } }],
      get: { tags: ["Activity"], security: [{ BearerAuth: [] }], summary: "List organization activity", responses: { "200": { description: "Paginated activity events" }, "404": { description: "Organization not found" } } },
    },
    "/api/v1/organizations/{organizationId}/events": {
      parameters: [{ name: "organizationId", in: "path", required: true, schema: { type: "string", format: "uuid" } }],
      get: { tags: ["Activity"], security: [{ BearerAuth: [] }], summary: "Stream organization activity with Server-Sent Events", responses: { "200": { description: "text/event-stream" } } },
    },
    "/api/v1/organizations/{organizationId}/workflows/rules": {
      parameters: [{ name: "organizationId", in: "path", required: true, schema: { type: "string", format: "uuid" } }],
      get: { tags: ["Workflows"], security: [{ BearerAuth: [] }], summary: "List enabled workflow rules", responses: { "200": { description: "Workflow rules" } } },
      post: {
        tags: ["Workflows"],
        security: [{ BearerAuth: [] }],
        summary: "Create a task workflow rule",
        requestBody: { required: true, content: { "application/json": { schema: { type: "object", required: ["name", "triggerStatus"], properties: { name: { type: "string" }, triggerStatus: { type: "string", enum: ["open", "in_progress", "completed", "cancelled"] }, actionAssigneeId: { type: ["string", "null"], format: "uuid" }, actionStatus: { type: ["string", "null"], enum: ["open", "in_progress", "completed", "cancelled"] } } } } } },
        responses: { "201": { description: "Workflow rule created" }, "403": { description: "Role cannot create workflow rules" } },
      },
    },
    "/api/v1/organizations/{organizationId}/tasks/{taskId}/attachments": {
      parameters: [
        { name: "organizationId", in: "path", required: true, schema: { type: "string", format: "uuid" } },
        { name: "taskId", in: "path", required: true, schema: { type: "string", format: "uuid" } },
      ],
      get: { tags: ["Attachments"], security: [{ BearerAuth: [] }], summary: "List task attachments", responses: { "200": { description: "Attachments" } } },
      post: { tags: ["Attachments"], security: [{ BearerAuth: [] }], summary: "Upload a task attachment", requestBody: { required: true, content: { "multipart/form-data": { schema: { type: "object", required: ["file"], properties: { file: { type: "string", format: "binary" } } } } } }, responses: { "201": { description: "Attachment uploaded" }, "413": { description: "File exceeds 10 MB" } } },
    },
    "/api/v1/organizations/{organizationId}/attachments/{attachmentId}": {
      parameters: [
        { name: "organizationId", in: "path", required: true, schema: { type: "string", format: "uuid" } },
        { name: "attachmentId", in: "path", required: true, schema: { type: "string", format: "uuid" } },
      ],
      get: { tags: ["Attachments"], security: [{ BearerAuth: [] }], summary: "Download an attachment", responses: { "200": { description: "Attachment file" }, "404": { description: "Attachment not found" } } },
    },
    "/api/v1/webhooks/{provider}": {
      parameters: [{ name: "provider", in: "path", required: true, schema: { type: "string" } }],
      post: { tags: ["Webhooks"], summary: "Receive a signed provider webhook", description: "Send an HMAC-SHA256 signature in x-webhook-signature as sha256=<hex>.", responses: { "202": { description: "Webhook recorded" }, "200": { description: "Duplicate webhook ignored" }, "401": { description: "Signature invalid" }, "503": { description: "Webhook secret not configured" } } },
    },
  },
} as const;
