import { Pool, type PoolClient } from "pg";
import { createClient, type RedisClientType } from "redis";
import { createHash } from "node:crypto";
import { AppError } from "./errors.js";
import type { ActivityEvent, Attachment, Milestone, Notification, Project, Role, Store, Task, TaskComment, Team, WorkflowRule } from "./types.js";

function mapProject(row: Record<string, unknown>): Project {
  return {
    id: String(row.id),
    organizationId: String(row.organization_id),
    teamId: row.team_id === null ? null : String(row.team_id),
    name: String(row.name),
    description: row.description === null ? null : String(row.description),
    createdBy: String(row.created_by),
    createdAt: new Date(String(row.created_at)).toISOString(),
  };
}

function mapTask(row: Record<string, unknown>): Task {
  return {
    id: String(row.id),
    organizationId: String(row.organization_id),
    projectId: String(row.project_id),
    milestoneId: row.milestone_id === null ? null : String(row.milestone_id),
    parentTaskId: row.parent_task_id === null ? null : String(row.parent_task_id),
    title: String(row.title),
    description: row.description === null ? null : String(row.description),
    status: row.status as Task["status"],
    assigneeId: row.assignee_id === null ? null : String(row.assignee_id),
    dueAt: row.due_at === null ? null : new Date(String(row.due_at)).toISOString(),
    completedAt: row.completed_at === null ? null : new Date(String(row.completed_at)).toISOString(),
    version: Number(row.version),
    createdBy: String(row.created_by),
    createdAt: new Date(String(row.created_at)).toISOString(),
    updatedAt: new Date(String(row.updated_at)).toISOString(),
  };
}

function mapTeam(row: Record<string, unknown>): Team {
  return {
    id: String(row.id),
    organizationId: String(row.organization_id),
    name: String(row.name),
    createdAt: new Date(String(row.created_at)).toISOString(),
    members: (row.members as Array<{ userId: string; email: string; displayName: string }>) ?? [],
  };
}

function mapMilestone(row: Record<string, unknown>): Milestone {
  return {
    id: String(row.id),
    organizationId: String(row.organization_id),
    projectId: String(row.project_id),
    name: String(row.name),
    dueAt: row.due_at === null ? null : new Date(String(row.due_at)).toISOString(),
    completedAt: row.completed_at === null ? null : new Date(String(row.completed_at)).toISOString(),
    createdAt: new Date(String(row.created_at)).toISOString(),
  };
}

function mapNotification(row: Record<string, unknown>): Notification {
  return {
    id: String(row.id),
    organizationId: String(row.organization_id),
    userId: String(row.user_id),
    eventType: String(row.event_type),
    payload: row.payload as Record<string, unknown>,
    readAt: row.read_at === null ? null : new Date(String(row.read_at)).toISOString(),
    createdAt: new Date(String(row.created_at)).toISOString(),
  };
}

function mapComment(row: Record<string, unknown>): TaskComment {
  return {
    id: String(row.id),
    taskId: String(row.task_id),
    authorId: String(row.author_id),
    body: String(row.body),
    createdAt: new Date(String(row.created_at)).toISOString(),
  };
}

function mapAttachment(row: Record<string, unknown>): Attachment {
  return {
    id: String(row.id),
    organizationId: String(row.organization_id),
    taskId: String(row.task_id),
    uploadedBy: String(row.uploaded_by),
    objectKey: String(row.object_key),
    originalName: String(row.original_name),
    mediaType: String(row.media_type),
    byteSize: Number(row.byte_size),
    createdAt: new Date(String(row.created_at)).toISOString(),
  };
}

function mapWorkflowRule(row: Record<string, unknown>): WorkflowRule {
  return {
    id: String(row.id),
    organizationId: String(row.organization_id),
    name: String(row.name),
    triggerStatus: row.trigger_status as Task["status"],
    actionAssigneeId: row.action_assignee_id === null ? null : String(row.action_assignee_id),
    actionStatus: row.action_status === null ? null : row.action_status as Task["status"],
    enabled: Boolean(row.enabled),
    createdAt: new Date(String(row.created_at)).toISOString(),
  };
}

export function buildTaskUpdateQuery(input: {
  taskId: string;
  organizationId: string;
  expectedVersion: number;
  changes: Partial<Pick<Task, "title" | "description" | "status" | "assigneeId" | "dueAt">>;
}): { text: string; values: unknown[] } {
  const patch: [keyof typeof input.changes, string][] = [
    ["title", "title"],
    ["description", "description"],
    ["status", "status"],
    ["assigneeId", "assignee_id"],
    ["dueAt", "due_at"],
  ];
  const values: unknown[] = [input.taskId, input.organizationId, input.expectedVersion];
  const assignments: string[] = [];
  for (const [key, column] of patch) {
    if (!Object.hasOwn(input.changes, key)) continue;
    values.push(input.changes[key]);
    assignments.push(`${column} = $${values.length}`);
    if (key === "status") {
      assignments.push(`completed_at = CASE WHEN $${values.length}::task_status = 'completed'::task_status THEN COALESCE(completed_at, now()) ELSE NULL END`);
    }
  }
  if (!assignments.length) throw new AppError(400, "EMPTY_UPDATE", "At least one task field must be provided");
  assignments.push("version = version + 1", "updated_at = now()");
  return {
    text: `UPDATE tasks SET ${assignments.join(", ")}
      WHERE id = $1 AND organization_id = $2 AND version = $3 AND archived_at IS NULL
      RETURNING *`,
    values,
  };
}

async function activity(
  client: PoolClient,
  organizationId: string,
  taskId: string | null,
  actorId: string,
  eventType: string,
  eventData: Record<string, unknown>,
): Promise<void> {
  await client.query(
    `INSERT INTO activity_events (organization_id, task_id, actor_id, event_type, event_data)
     VALUES ($1, $2, $3, $4, $5)`,
    [organizationId, taskId, actorId, eventType, JSON.stringify(eventData)],
  );
}

export class PostgresStore implements Store {
  private readonly cache: RedisClientType | null;
  private cacheConnected = false;
  private readonly pool: Pool;

  constructor(pool = new Pool({ connectionString: process.env.DATABASE_URL })) {
    this.pool = pool;
    this.cache = process.env.REDIS_URL ? createClient({ url: process.env.REDIS_URL }) : null;
    this.cache?.on("error", () => {
      this.cacheConnected = false;
      console.warn(JSON.stringify({ level: "warn", message: "redis_cache_unavailable" }));
    });
    if (this.cache) {
      void this.cache.connect().then(() => {
        this.cacheConnected = true;
      }).catch(() => {
        this.cacheConnected = false;
        console.warn(JSON.stringify({ level: "warn", message: "redis_cache_connection_failed" }));
      });
    }
  }

  async close(): Promise<void> {
    if (this.cache?.isOpen) await this.cache.quit().catch(() => undefined);
    await this.pool.end();
  }

  private async invalidateProjectCache(organizationId: string): Promise<void> {
    if (!this.cache || !this.cacheConnected || !this.cache.isReady) return;
    try {
      const keys = this.cache.scanIterator({ MATCH: `worksphere:projects:${organizationId}:*`, COUNT: 100 });
      for await (const key of keys) await this.cache.del(key);
    } catch {
      console.warn(JSON.stringify({ level: "warn", message: "redis_cache_invalidation_failed" }));
    }
  }

  async ready(): Promise<boolean> {
    try {
      await this.pool.query("SELECT 1");
      return true;
    } catch {
      return false;
    }
  }

  async register(input: {
    email: string;
    passwordHash: string;
    displayName: string;
    organizationName: string;
    slug: string;
  }) {
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      const user = await client.query(
        `INSERT INTO users (email, password_hash, display_name)
         VALUES ($1, $2, $3) RETURNING id, email`,
        [input.email, input.passwordHash, input.displayName],
      );
      const organization = await client.query(
        `INSERT INTO organizations (name, slug) VALUES ($1, $2) RETURNING id`,
        [input.organizationName, input.slug],
      );
      const organizationId = String(organization.rows[0].id);
      await client.query(
        `INSERT INTO organization_memberships (organization_id, user_id, role)
         VALUES ($1, $2, 'owner')`,
        [organizationId, user.rows[0].id],
      );
      await activity(
        client,
        organizationId,
        null,
        String(user.rows[0].id),
        "organization.created",
        { name: input.organizationName },
      );
      await client.query("COMMIT");
      return {
        user: { id: String(user.rows[0].id), email: String(user.rows[0].email) },
        organizationId,
      };
    } catch (error) {
      await client.query("ROLLBACK");
      if (typeof error === "object" && error !== null && "code" in error && error.code === "23505") {
        throw new AppError(409, "ALREADY_EXISTS", "Email or organization slug is already in use");
      }
      throw error;
    } finally {
      client.release();
    }
  }

  async findUserByEmail(email: string) {
    const result = await this.pool.query(
      "SELECT id, email, password_hash FROM users WHERE email = $1",
      [email],
    );
    const row = result.rows[0] as Record<string, unknown> | undefined;
    return row
      ? { id: String(row.id), email: String(row.email), passwordHash: String(row.password_hash) }
      : null;
  }

  async findUserById(id: string) {
    const result = await this.pool.query("SELECT id, email FROM users WHERE id = $1", [id]);
    const row = result.rows[0] as Record<string, unknown> | undefined;
    return row ? { id: String(row.id), email: String(row.email) } : null;
  }

  async listOrganizations(userId: string) {
    const result = await this.pool.query(
      `SELECT o.id, o.name, m.role FROM organizations o
       JOIN organization_memberships m ON m.organization_id = o.id
       WHERE m.user_id = $1 AND o.archived_at IS NULL
       ORDER BY o.name, o.id`,
      [userId],
    );
    return result.rows.map((row: Record<string, unknown>) => ({
      id: String(row.id),
      name: String(row.name),
      role: row.role as Role,
    }));
  }

  async listMembers(organizationId: string) {
    const result = await this.pool.query(
      `SELECT m.user_id, u.email, u.display_name, m.role
       FROM organization_memberships m JOIN users u ON u.id = m.user_id
       WHERE m.organization_id = $1 ORDER BY u.display_name, u.id`,
      [organizationId],
    );
    return result.rows.map((row: Record<string, unknown>) => ({
      userId: String(row.user_id),
      email: String(row.email),
      displayName: String(row.display_name),
      role: row.role as Role,
    }));
  }

  async membership(organizationId: string, userId: string) {
    const result = await this.pool.query(
      `SELECT organization_id, user_id, role FROM organization_memberships
       WHERE organization_id = $1 AND user_id = $2`,
      [organizationId, userId],
    );
    const row = result.rows[0] as Record<string, unknown> | undefined;
    if (!row) return null;
    return {
      organizationId: String(row.organization_id),
      userId: String(row.user_id),
      role: row.role as Role,
    };
  }

  async listTeams(organizationId: string): Promise<Team[]> {
    const result = await this.pool.query(
      `SELECT t.id, t.organization_id, t.name, t.created_at,
         COALESCE(
           jsonb_agg(jsonb_build_object(
             'userId', u.id,
             'email', u.email,
             'displayName', u.display_name
           ) ORDER BY u.display_name) FILTER (WHERE u.id IS NOT NULL),
           '[]'::jsonb
         ) AS members
       FROM teams t
       LEFT JOIN team_memberships tm ON tm.organization_id = t.organization_id AND tm.team_id = t.id
       LEFT JOIN users u ON u.id = tm.user_id
       WHERE t.organization_id = $1
       GROUP BY t.id
       ORDER BY t.name, t.id`,
      [organizationId],
    );
    return result.rows.map((row) => mapTeam(row as Record<string, unknown>));
  }

  async createTeam(input: { organizationId: string; actorId: string; name: string; memberIds: string[] }): Promise<Team> {
    const client = await this.pool.connect();
    const memberIds = [...new Set([input.actorId, ...input.memberIds])];
    try {
      await client.query("BEGIN");
      const members = await client.query(
        `SELECT user_id FROM organization_memberships
         WHERE organization_id = $1 AND user_id = ANY($2::uuid[])`,
        [input.organizationId, memberIds],
      );
      if (members.rowCount !== memberIds.length) {
        throw new AppError(404, "MEMBERS_NOT_FOUND", "Every team member must belong to this organization");
      }
      const team = await client.query(
        `INSERT INTO teams (organization_id, name) VALUES ($1, $2)
         RETURNING id, organization_id, name, created_at`,
        [input.organizationId, input.name],
      );
      const teamId = String(team.rows[0].id);
      await client.query(
        `INSERT INTO team_memberships (organization_id, team_id, user_id)
         SELECT $1, $2, member_id FROM unnest($3::uuid[]) AS selected(member_id)`,
        [input.organizationId, teamId, memberIds],
      );
      await activity(client, input.organizationId, null, input.actorId, "team.created", { teamId });
      const result = await client.query(
        `SELECT t.id, t.organization_id, t.name, t.created_at,
           COALESCE(jsonb_agg(jsonb_build_object(
             'userId', u.id, 'email', u.email, 'displayName', u.display_name
           ) ORDER BY u.display_name) FILTER (WHERE u.id IS NOT NULL), '[]'::jsonb) AS members
         FROM teams t
         LEFT JOIN team_memberships tm ON tm.organization_id = t.organization_id AND tm.team_id = t.id
         LEFT JOIN users u ON u.id = tm.user_id
         WHERE t.organization_id = $1 AND t.id = $2
         GROUP BY t.id`,
        [input.organizationId, teamId],
      );
      await client.query("COMMIT");
      return mapTeam(result.rows[0] as Record<string, unknown>);
    } catch (error) {
      await client.query("ROLLBACK");
      if (typeof error === "object" && error !== null && "code" in error && error.code === "23505") {
        throw new AppError(409, "TEAM_EXISTS", "A team with this name already exists in the organization");
      }
      throw error;
    } finally {
      client.release();
    }
  }

  async createSession(userId: string, tokenHash: string, expiresAt: string): Promise<void> {
    await this.pool.query(
      "INSERT INTO refresh_sessions (user_id, token_hash, expires_at) VALUES ($1, decode($2, 'hex'), $3)",
      [userId, tokenHash, expiresAt],
    );
  }

  async rotateSession(oldHash: string, newHash: string, expiresAt: string): Promise<string | null> {
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      const current = await client.query(
        `SELECT id, user_id, revoked_at, replaced_by, expires_at FROM refresh_sessions
         WHERE token_hash = decode($1, 'hex') FOR UPDATE`,
        [oldHash],
      );
      if (!current.rowCount) {
        await client.query("ROLLBACK");
        return null;
      }
      if (current.rows[0].revoked_at || new Date(current.rows[0].expires_at) <= new Date()) {
        if (current.rowCount && current.rows[0].replaced_by) {
          await client.query(
            "UPDATE refresh_sessions SET revoked_at = COALESCE(revoked_at, now()) WHERE user_id = $1",
            [current.rows[0].user_id],
          );
        }
        await client.query("COMMIT");
        return null;
      }
      const next = await client.query(
        `INSERT INTO refresh_sessions (user_id, token_hash, expires_at)
         VALUES ($1, decode($2, 'hex'), $3) RETURNING id`,
        [current.rows[0].user_id, newHash, expiresAt],
      );
      await client.query(
        `UPDATE refresh_sessions SET revoked_at = now(), replaced_by = $2 WHERE id = $1`,
        [current.rows[0].id, next.rows[0].id],
      );
      await client.query("COMMIT");
      return String(current.rows[0].user_id);
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  }

  async revokeSession(tokenHash: string): Promise<void> {
    await this.pool.query(
      "UPDATE refresh_sessions SET revoked_at = now() WHERE token_hash = decode($1, 'hex') AND revoked_at IS NULL",
      [tokenHash],
    );
  }

  async createInvitation(input: {
    organizationId: string;
    invitedBy: string;
    email: string;
    role: Role;
    tokenHash: string;
    expiresAt: string;
  }) {
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      await client.query(
        `UPDATE invitations SET revoked_at = now()
         WHERE organization_id = $1 AND lower(email) = lower($2)
           AND accepted_at IS NULL AND revoked_at IS NULL AND expires_at <= now()`,
        [input.organizationId, input.email],
      );
      const result = await client.query(
        `INSERT INTO invitations (organization_id, email, role, token_hash, invited_by, expires_at)
         VALUES ($1, $2, $3, decode($4, 'hex'), $5, $6)
         RETURNING id, expires_at`,
        [input.organizationId, input.email, input.role, input.tokenHash, input.invitedBy, input.expiresAt],
      );
      await client.query("COMMIT");
      return { id: String(result.rows[0].id), expiresAt: new Date(String(result.rows[0].expires_at)).toISOString() };
    } catch (error) {
      await client.query("ROLLBACK");
      if (typeof error === "object" && error !== null && "code" in error && error.code === "23505") {
        throw new AppError(409, "INVITATION_EXISTS", "A pending invitation already exists for this email");
      }
      throw error;
    } finally {
      client.release();
    }
  }

  async acceptInvitation(tokenHash: string, userId: string, email: string) {
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      const invitation = await client.query(
        `SELECT id, organization_id, email, role FROM invitations
         WHERE token_hash = decode($1, 'hex') AND accepted_at IS NULL AND revoked_at IS NULL AND expires_at > now()
         FOR UPDATE`,
        [tokenHash],
      );
      if (!invitation.rowCount) {
        await client.query("ROLLBACK");
        return null;
      }
      if (String(invitation.rows[0].email).toLowerCase() !== email.toLowerCase()) {
        await client.query("ROLLBACK");
        throw new AppError(403, "INVITATION_EMAIL_MISMATCH", "Sign in with the email address that received this invitation");
      }
      const organizationId = String(invitation.rows[0].organization_id);
      const role = invitation.rows[0].role as Role;
      await client.query(
        `INSERT INTO organization_memberships (organization_id, user_id, role)
         VALUES ($1, $2, $3) ON CONFLICT (organization_id, user_id) DO NOTHING`,
        [organizationId, userId, role],
      );
      await client.query("UPDATE invitations SET accepted_at = now() WHERE id = $1", [invitation.rows[0].id]);
      await activity(client, organizationId, null, userId, "invitation.accepted", { invitationId: invitation.rows[0].id });
      await client.query("COMMIT");
      return { organizationId, role };
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  }

  async listProjects(organizationId: string, limit: number, offset: number, search: string, actorId?: string, actorRole?: Role) {
    const hash = createHash("sha256").update(`${search.toLowerCase()}:${actorId ?? ""}:${actorRole ?? ""}`).digest("hex").slice(0, 20);
    const cacheKey = `worksphere:projects:${organizationId}:${limit}:${offset}:${hash}`;
    if (this.cache && this.cacheConnected && this.cache.isReady) {
      try {
        const cached = await this.cache.get(cacheKey);
        if (cached) return JSON.parse(cached) as Project[];
      } catch {
        console.warn(JSON.stringify({ level: "warn", message: "redis_cache_read_failed" }));
      }
    }
    const scoped = actorRole === "team_member" && actorId
      ? `AND (created_by = $5 OR EXISTS (
          SELECT 1 FROM project_memberships pm
          WHERE pm.organization_id = projects.organization_id
            AND pm.project_id = projects.id
            AND pm.user_id = $5
        ))`
      : "";
    const result = await this.pool.query(
      `SELECT id, organization_id, team_id, name, description, created_by, created_at
       FROM projects
       WHERE organization_id = $1 AND archived_at IS NULL AND name ILIKE $2
       ${scoped}
       ORDER BY created_at DESC, id LIMIT $3 OFFSET $4`,
      scoped ? [organizationId, `%${search}%`, limit, offset, actorId] : [organizationId, `%${search}%`, limit, offset],
    );
    const projects = result.rows.map((row) => mapProject(row as Record<string, unknown>));
    if (this.cache && this.cacheConnected && this.cache.isReady) {
      try {
        await this.cache.set(cacheKey, JSON.stringify(projects), { EX: 30 });
      } catch {
        console.warn(JSON.stringify({ level: "warn", message: "redis_cache_write_failed" }));
      }
    }
    return projects;
  }

  async createProject(input: {
    organizationId: string;
    actorId: string;
    teamId: string | null;
    name: string;
    description: string | null;
  }) {
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      const result = await client.query(
        `INSERT INTO projects (organization_id, name, description, created_by, team_id)
         SELECT $1, $3, $4, $2, $5
         WHERE EXISTS (SELECT 1 FROM organization_memberships WHERE organization_id = $1 AND user_id = $2)
           AND ($5::uuid IS NULL OR EXISTS (
             SELECT 1 FROM teams WHERE organization_id = $1 AND id = $5
           ))
         RETURNING id, organization_id, team_id, name, description, created_by, created_at`,
        [input.organizationId, input.actorId, input.name, input.description, input.teamId],
      );
      if (!result.rowCount) {
        throw new AppError(404, "NOT_FOUND", input.teamId ? "Team not found" : "Organization not found");
      }
      const project = mapProject(result.rows[0] as Record<string, unknown>);
      if (input.teamId) {
        await client.query(
          `INSERT INTO project_memberships (organization_id, project_id, user_id)
           SELECT organization_id, $3, user_id FROM team_memberships
           WHERE organization_id = $1 AND team_id = $2
           ON CONFLICT DO NOTHING`,
          [input.organizationId, input.teamId, project.id],
        );
      }
      await activity(client, input.organizationId, null, input.actorId, "project.created", { projectId: project.id });
      await client.query("COMMIT");
      await this.invalidateProjectCache(input.organizationId);
      return project;
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  }

  async listMilestones(organizationId: string, projectId: string): Promise<Milestone[]> {
    const project = await this.pool.query(
      "SELECT 1 FROM projects WHERE organization_id = $1 AND id = $2 AND archived_at IS NULL",
      [organizationId, projectId],
    );
    if (!project.rowCount) throw new AppError(404, "NOT_FOUND", "Project not found");
    const result = await this.pool.query(
      `SELECT id, organization_id, project_id, name, due_at, completed_at, created_at
       FROM milestones WHERE organization_id = $1 AND project_id = $2
       ORDER BY due_at NULLS LAST, created_at, id`,
      [organizationId, projectId],
    );
    return result.rows.map((row) => mapMilestone(row as Record<string, unknown>));
  }

  async createMilestone(input: {
    organizationId: string;
    projectId: string;
    actorId: string;
    name: string;
    dueAt: string | null;
  }): Promise<Milestone> {
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      const result = await client.query(
        `INSERT INTO milestones (organization_id, project_id, name, due_at)
         SELECT $1, $2, $3, $4
         WHERE EXISTS (SELECT 1 FROM projects WHERE organization_id = $1 AND id = $2 AND archived_at IS NULL)
         RETURNING id, organization_id, project_id, name, due_at, completed_at, created_at`,
        [input.organizationId, input.projectId, input.name, input.dueAt],
      );
      if (!result.rowCount) throw new AppError(404, "NOT_FOUND", "Project not found");
      const milestone = mapMilestone(result.rows[0] as Record<string, unknown>);
      await activity(client, input.organizationId, null, input.actorId, "milestone.created", { milestoneId: milestone.id });
      await client.query("COMMIT");
      return milestone;
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  }

  async createTask(input: {
    organizationId: string;
    projectId: string;
    actorId: string;
    actorRole: Role;
    milestoneId: string | null;
    parentTaskId: string | null;
    title: string;
    description: string | null;
    status: Task["status"];
    assigneeId: string | null;
    dueAt: string | null;
  }) {
    if (input.actorRole === "team_member" && input.assigneeId && input.assigneeId !== input.actorId) {
      throw new AppError(403, "FORBIDDEN", "Team members may assign new tasks to themselves only");
    }
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      const result = await client.query(
        `INSERT INTO tasks (organization_id, project_id, milestone_id, parent_task_id, title, description, status, assignee_id, due_at, completed_at, created_by)
         SELECT $1, $2, $3, $4, $6, $7, $8::task_status, $9, $10, CASE WHEN $8::task_status = 'completed' THEN now() ELSE NULL END, $5
         WHERE EXISTS (SELECT 1 FROM projects WHERE organization_id = $1 AND id = $2 AND archived_at IS NULL)
           AND ($3::uuid IS NULL OR EXISTS (
             SELECT 1 FROM milestones WHERE organization_id = $1 AND project_id = $2 AND id = $3
           ))
         RETURNING *`,
        [
          input.organizationId,
          input.projectId,
          input.milestoneId,
          input.parentTaskId,
          input.actorId,
          input.title,
          input.description,
          input.status,
          input.assigneeId,
          input.dueAt,
        ],
      );
      if (!result.rowCount) {
        throw new AppError(404, "NOT_FOUND", input.milestoneId ? "Milestone not found in this project" : "Project not found");
      }
      let task = mapTask(result.rows[0] as Record<string, unknown>);
      const ruleResult = await client.query(
        `SELECT id, action_assignee_id, action_status
         FROM workflow_rules
         WHERE organization_id = $1 AND enabled = true AND trigger_status = $2
         ORDER BY created_at, id LIMIT 1`,
        [input.organizationId, task.status],
      );
      if (ruleResult.rowCount) {
        const rule = ruleResult.rows[0] as Record<string, unknown>;
        const actionAssigneeId = rule.action_assignee_id === null ? null : String(rule.action_assignee_id);
        const actionStatus = rule.action_status === null ? null : String(rule.action_status) as Task["status"] | null;
        const workflowUpdate = await client.query(
          `UPDATE tasks
           SET assignee_id = COALESCE($3, assignee_id),
               status = COALESCE($4::task_status, status),
               completed_at = CASE
                 WHEN $4::task_status = 'completed'::task_status THEN COALESCE(completed_at, now())
                 WHEN $4::task_status IS NULL THEN completed_at
                 ELSE NULL
               END,
               version = version + 1,
               updated_at = now()
           WHERE organization_id = $1 AND id = $2
           RETURNING *`,
          [input.organizationId, task.id, actionAssigneeId, actionStatus],
        );
        if (workflowUpdate.rowCount) {
          task = mapTask(workflowUpdate.rows[0] as Record<string, unknown>);
          await activity(client, input.organizationId, task.id, input.actorId, "workflow_rule.executed", {
            ruleId: String(rule.id),
            actionAssigneeId,
            actionStatus,
          });
        }
      }
      await activity(client, input.organizationId, task.id, input.actorId, "task.created", { status: task.status });
      await client.query(
        `INSERT INTO notification_outbox (organization_id, idempotency_key, event_type, payload)
         VALUES ($1, $2, 'task.created', $3)
         ON CONFLICT (idempotency_key) DO NOTHING`,
        [input.organizationId, `task.created:${task.id}`, JSON.stringify({ taskId: task.id, assigneeId: task.assigneeId })],
      );
      if (task.assigneeId && task.assigneeId !== input.actorId) {
        await client.query(
          `INSERT INTO notifications (organization_id, user_id, event_type, payload)
           VALUES ($1, $2, 'task.assigned', $3)`,
          [input.organizationId, task.assigneeId, JSON.stringify({ taskId: task.id, title: task.title })],
        );
      }
      await client.query("COMMIT");
      return task;
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  }

  async listTasks(organizationId: string, projectId: string, limit: number, offset: number) {
    const result = await this.pool.query(
      `SELECT * FROM tasks WHERE organization_id = $1 AND project_id = $2 AND archived_at IS NULL
       ORDER BY created_at DESC, id LIMIT $3 OFFSET $4`,
      [organizationId, projectId, limit, offset],
    );
    return result.rows.map((row) => mapTask(row as Record<string, unknown>));
  }

  async listSubtasks(organizationId: string, parentTaskId: string): Promise<Task[]> {
    const parent = await this.pool.query(
      "SELECT 1 FROM tasks WHERE organization_id = $1 AND id = $2 AND archived_at IS NULL",
      [organizationId, parentTaskId],
    );
    if (!parent.rowCount) throw new AppError(404, "NOT_FOUND", "Parent task not found");
    const result = await this.pool.query(
      `SELECT * FROM tasks WHERE organization_id = $1 AND parent_task_id = $2 AND archived_at IS NULL
       ORDER BY created_at, id`,
      [organizationId, parentTaskId],
    );
    return result.rows.map((row) => mapTask(row as Record<string, unknown>));
  }

  async createSubtask(input: {
    organizationId: string;
    parentTaskId: string;
    actorId: string;
    actorRole: Role;
    title: string;
    description: string | null;
    status: Task["status"];
    assigneeId: string | null;
    dueAt: string | null;
  }): Promise<Task> {
    const parent = await this.pool.query(
      `SELECT project_id, milestone_id, assignee_id, created_by
       FROM tasks WHERE organization_id = $1 AND id = $2 AND archived_at IS NULL`,
      [input.organizationId, input.parentTaskId],
    );
    if (!parent.rowCount) throw new AppError(404, "NOT_FOUND", "Parent task not found");
    const parentTask = parent.rows[0] as Record<string, unknown>;
    if (input.actorRole === "team_member" &&
        parentTask.assignee_id !== input.actorId && parentTask.created_by !== input.actorId) {
      throw new AppError(403, "FORBIDDEN", "Team members may create subtasks only for tasks assigned to them or created by them");
    }
    return this.createTask({
      organizationId: input.organizationId,
      projectId: String(parentTask.project_id),
      actorId: input.actorId,
      actorRole: input.actorRole,
      milestoneId: parentTask.milestone_id === null ? null : String(parentTask.milestone_id),
      parentTaskId: input.parentTaskId,
      title: input.title,
      description: input.description,
      status: input.status,
      assigneeId: input.assigneeId,
      dueAt: input.dueAt,
    });
  }

  async updateTask(input: {
    organizationId: string;
    taskId: string;
    actorId: string;
    actorRole: Role;
    expectedVersion: number;
    changes: Partial<Pick<Task, "title" | "description" | "status" | "assigneeId" | "dueAt">>;
  }) {
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      const current = await client.query(
        `SELECT * FROM tasks WHERE id = $1 AND organization_id = $2 AND archived_at IS NULL FOR UPDATE`,
        [input.taskId, input.organizationId],
      );
      if (!current.rowCount) throw new AppError(404, "NOT_FOUND", "Task not found");
      const currentTask = mapTask(current.rows[0] as Record<string, unknown>);
      if (input.actorRole === "team_member" && currentTask.assigneeId !== input.actorId && currentTask.createdBy !== input.actorId) {
        throw new AppError(403, "FORBIDDEN", "Team members may update only tasks assigned to them or created by them");
      }
      if (input.actorRole === "team_member" && input.changes.assigneeId && input.changes.assigneeId !== input.actorId) {
        throw new AppError(403, "FORBIDDEN", "Team members may assign tasks to themselves only");
      }
      if (currentTask.version !== input.expectedVersion) {
        throw new AppError(409, "VERSION_CONFLICT", "Task changed since it was read; reload before updating");
      }
      const changedFields: Record<string, unknown> = {};
      for (const [key, column] of [
        ["title", "title"],
        ["description", "description"],
        ["status", "status"],
        ["assigneeId", "assignee_id"],
        ["dueAt", "due_at"],
      ] as const) {
        if (Object.hasOwn(input.changes, key)) changedFields[column] = input.changes[key];
      }
      const update = buildTaskUpdateQuery(input);
      const result = await client.query(update.text, update.values);
      if (!result.rowCount) throw new AppError(409, "VERSION_CONFLICT", "Task changed since it was read; reload before updating");
      const task = mapTask(result.rows[0] as Record<string, unknown>);
      await activity(client, input.organizationId, task.id, input.actorId, "task.updated", {
        previousVersion: input.expectedVersion,
        version: task.version,
        changes: changedFields,
      });
      await client.query(
        `INSERT INTO notification_outbox (organization_id, idempotency_key, event_type, payload)
         VALUES ($1, $2, 'task.updated', $3) ON CONFLICT (idempotency_key) DO NOTHING`,
        [input.organizationId, `task.updated:${task.id}:${task.version}`, JSON.stringify({ taskId: task.id, version: task.version })],
      );
      if (task.assigneeId && task.assigneeId !== input.actorId) {
        await client.query(
          `INSERT INTO notifications (organization_id, user_id, event_type, payload)
           VALUES ($1, $2, 'task.updated', $3)`,
          [input.organizationId, task.assigneeId, JSON.stringify({ taskId: task.id, version: task.version })],
        );
      }
      await client.query("COMMIT");
      return task;
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  }

  async addComment(input: { organizationId: string; taskId: string; actorId: string; actorRole: Role; body: string }) {
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      const result = await client.query(
        `INSERT INTO task_comments (organization_id, task_id, author_id, body)
         SELECT $1, $2, $3, $4 WHERE EXISTS (
           SELECT 1 FROM tasks WHERE organization_id = $1 AND id = $2 AND archived_at IS NULL
         ) RETURNING id, task_id, author_id, body, created_at`,
        [input.organizationId, input.taskId, input.actorId, input.body],
      );
      if (!result.rowCount) {
        const exists = await client.query(
          "SELECT 1 FROM tasks WHERE organization_id = $1 AND id = $2",
          [input.organizationId, input.taskId],
        );
        if (!exists.rowCount) throw new AppError(404, "NOT_FOUND", "Task not found");
        throw new AppError(403, "FORBIDDEN", "Comments cannot be added to archived tasks");
      }
      if (input.actorRole === "team_member") {
        const access = await client.query(
          `SELECT 1 FROM tasks WHERE organization_id = $1 AND id = $2
             AND (assignee_id = $3 OR created_by = $3)`,
          [input.organizationId, input.taskId, input.actorId],
        );
        if (!access.rowCount) throw new AppError(403, "FORBIDDEN", "Team members may comment only on tasks assigned to them or created by them");
      }
      const row = result.rows[0] as Record<string, unknown>;
      await activity(client, input.organizationId, input.taskId, input.actorId, "task.comment_added", { commentId: row.id });
      await client.query("COMMIT");
      return {
        id: String(row.id),
        taskId: String(row.task_id),
        authorId: String(row.author_id),
        body: String(row.body),
        createdAt: new Date(String(row.created_at)).toISOString(),
      };
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  }

  async listComments(organizationId: string, taskId: string, limit: number, offset: number): Promise<TaskComment[]> {
    const task = await this.pool.query(
      "SELECT 1 FROM tasks WHERE organization_id = $1 AND id = $2",
      [organizationId, taskId],
    );
    if (!task.rowCount) throw new AppError(404, "NOT_FOUND", "Task not found");
    const result = await this.pool.query(
      `SELECT id, task_id, author_id, body, created_at
       FROM task_comments
       WHERE organization_id = $1 AND task_id = $2
       ORDER BY created_at DESC, id LIMIT $3 OFFSET $4`,
      [organizationId, taskId, limit, offset],
    );
    return result.rows.map((row) => mapComment(row as Record<string, unknown>));
  }

  async createAttachment(input: {
    organizationId: string;
    taskId: string;
    uploadedBy: string;
    objectKey: string;
    originalName: string;
    mediaType: string;
    byteSize: number;
  }): Promise<Attachment | null> {
    const result = await this.pool.query(
      `INSERT INTO attachments (organization_id, task_id, uploaded_by, object_key, original_name, media_type, byte_size)
       SELECT $1, $2, $3, $4, $5, $6, $7
       WHERE EXISTS (
         SELECT 1 FROM tasks WHERE organization_id = $1 AND id = $2 AND archived_at IS NULL
       )
       RETURNING id, organization_id, task_id, uploaded_by, object_key, original_name, media_type, byte_size, created_at`,
      [input.organizationId, input.taskId, input.uploadedBy, input.objectKey, input.originalName, input.mediaType, input.byteSize],
    );
    if (!result.rowCount) return null;
    const attachment = mapAttachment(result.rows[0] as Record<string, unknown>);
    await this.pool.query(
      `INSERT INTO activity_events (organization_id, task_id, actor_id, event_type, event_data)
       VALUES ($1, $2, $3, 'task.attachment_added', $4)`,
      [input.organizationId, input.taskId, input.uploadedBy, JSON.stringify({ attachmentId: attachment.id, originalName: attachment.originalName })],
    );
    return attachment;
  }

  async listAttachments(organizationId: string, taskId: string): Promise<Attachment[]> {
    const task = await this.pool.query(
      "SELECT 1 FROM tasks WHERE organization_id = $1 AND id = $2",
      [organizationId, taskId],
    );
    if (!task.rowCount) throw new AppError(404, "NOT_FOUND", "Task not found");
    const result = await this.pool.query(
      `SELECT id, organization_id, task_id, uploaded_by, object_key, original_name, media_type, byte_size, created_at
       FROM attachments
       WHERE organization_id = $1 AND task_id = $2
       ORDER BY created_at DESC, id`,
      [organizationId, taskId],
    );
    return result.rows.map((row) => mapAttachment(row as Record<string, unknown>));
  }

  async getAttachment(organizationId: string, attachmentId: string): Promise<Attachment | null> {
    const result = await this.pool.query(
      `SELECT id, organization_id, task_id, uploaded_by, object_key, original_name, media_type, byte_size, created_at
       FROM attachments WHERE organization_id = $1 AND id = $2`,
      [organizationId, attachmentId],
    );
    const row = result.rows[0] as Record<string, unknown> | undefined;
    return row ? mapAttachment(row) : null;
  }

  async listWorkflowRules(organizationId: string): Promise<WorkflowRule[]> {
    const result = await this.pool.query(
      `SELECT id, organization_id, name, trigger_status, action_assignee_id, action_status, enabled, created_at
       FROM workflow_rules WHERE organization_id = $1 AND enabled = true
       ORDER BY created_at, id`,
      [organizationId],
    );
    return result.rows.map((row) => mapWorkflowRule(row as Record<string, unknown>));
  }

  async createWorkflowRule(input: {
    organizationId: string;
    actorId: string;
    name: string;
    triggerStatus: Task["status"];
    actionAssigneeId: string | null;
    actionStatus: Task["status"] | null;
  }): Promise<WorkflowRule> {
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      const result = await client.query(
        `INSERT INTO workflow_rules
         (organization_id, name, trigger_status, action_assignee_id, action_status, created_by)
         SELECT $1, $2, $3, $4, $5, $6
         WHERE EXISTS (SELECT 1 FROM organization_memberships WHERE organization_id = $1 AND user_id = $6)
           AND ($4::uuid IS NULL OR EXISTS (
             SELECT 1 FROM organization_memberships WHERE organization_id = $1 AND user_id = $4
           ))
         RETURNING id, organization_id, name, trigger_status, action_assignee_id, action_status, enabled, created_at`,
        [input.organizationId, input.name, input.triggerStatus, input.actionAssigneeId, input.actionStatus, input.actorId],
      );
      if (!result.rowCount) throw new AppError(404, "NOT_FOUND", "Organization or assignee not found");
      const rule = mapWorkflowRule(result.rows[0] as Record<string, unknown>);
      await activity(client, input.organizationId, null, input.actorId, "workflow_rule.created", { ruleId: rule.id });
      await client.query("COMMIT");
      return rule;
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  }

  async listNotifications(
    organizationId: string,
    userId: string,
    limit: number,
    offset: number,
  ): Promise<Notification[]> {
    const result = await this.pool.query(
      `SELECT id, organization_id, user_id, event_type, payload, read_at, created_at
       FROM notifications WHERE organization_id = $1 AND user_id = $2
       ORDER BY created_at DESC, id LIMIT $3 OFFSET $4`,
      [organizationId, userId, limit, offset],
    );
    return result.rows.map((row) => mapNotification(row as Record<string, unknown>));
  }

  async markNotificationRead(
    organizationId: string,
    userId: string,
    notificationId: string,
  ): Promise<Notification | null> {
    const result = await this.pool.query(
      `UPDATE notifications SET read_at = COALESCE(read_at, now())
       WHERE organization_id = $1 AND user_id = $2 AND id = $3
       RETURNING id, organization_id, user_id, event_type, payload, read_at, created_at`,
      [organizationId, userId, notificationId],
    );
    const row = result.rows[0] as Record<string, unknown> | undefined;
    return row ? mapNotification(row) : null;
  }

  async listActivity(organizationId: string, limit: number, offset: number): Promise<ActivityEvent[]> {
    const result = await this.pool.query(
      `SELECT id, organization_id, task_id, actor_id, event_type, event_data, created_at
       FROM activity_events WHERE organization_id = $1 ORDER BY created_at DESC, id LIMIT $2 OFFSET $3`,
      [organizationId, limit, offset],
    );
    return result.rows.map((row: Record<string, unknown>) => ({
      id: String(row.id),
      organizationId: String(row.organization_id),
      taskId: row.task_id === null ? null : String(row.task_id),
      actorId: String(row.actor_id),
      eventType: String(row.event_type),
      eventData: row.event_data as Record<string, unknown>,
      createdAt: new Date(String(row.created_at)).toISOString(),
    }));
  }

  async recordWebhookEvent(input: {
    provider: string;
    providerEventId: string;
    eventType: string;
    payload: Record<string, unknown>;
  }): Promise<{ id: string; duplicate: boolean }> {
    const result = await this.pool.query(
      `INSERT INTO webhook_events (provider, provider_event_id, event_type, payload)
       VALUES ($1, $2, $3, $4)
       ON CONFLICT (provider, provider_event_id) DO NOTHING
       RETURNING id`,
      [input.provider, input.providerEventId, input.eventType, JSON.stringify(input.payload)],
    );
    if (result.rowCount) return { id: String(result.rows[0].id), duplicate: false };
    const existing = await this.pool.query(
      "SELECT id FROM webhook_events WHERE provider = $1 AND provider_event_id = $2",
      [input.provider, input.providerEventId],
    );
    return { id: String(existing.rows[0].id), duplicate: true };
  }
}
