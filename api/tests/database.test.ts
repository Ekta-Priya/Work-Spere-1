import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PGlite } from "@electric-sql/pglite";
import { pgcrypto } from "@electric-sql/pglite/contrib/pgcrypto";
import { buildTaskUpdateQuery } from "../src/postgres-store.js";

const database = new PGlite({ extensions: { pgcrypto } });

async function insertedId(query: string, params: unknown[] = []): Promise<string> {
  const result = await database.query<{ id: string }>(query, params);
  const id = result.rows[0]?.id;
  if (!id) throw new Error("Expected insert to return an id");
  return id;
}

describe("PostgreSQL schema migration", () => {
  beforeAll(async () => {
    const migrationPath = new URL("../../database/migrations/001_initial_schema.sql", import.meta.url);
    await database.exec(await readFile(fileURLToPath(migrationPath), "utf8"));
  });

  afterAll(async () => {
    await database.close();
  });

  it("applies the schema and rejects cross-tenant task references", async () => {
    const firstUserId = await insertedId(
      "INSERT INTO users (email, password_hash, display_name) VALUES ('first@example.test', 'hash', 'First') RETURNING id",
    );
    const secondUserId = await insertedId(
      "INSERT INTO users (email, password_hash, display_name) VALUES ('second@example.test', 'hash', 'Second') RETURNING id",
    );
    const firstOrganizationId = await insertedId(
      "INSERT INTO organizations (name, slug) VALUES ('First', 'first') RETURNING id",
    );
    const secondOrganizationId = await insertedId(
      "INSERT INTO organizations (name, slug) VALUES ('Second', 'second') RETURNING id",
    );
    await database.query(
      "INSERT INTO organization_memberships (organization_id, user_id, role) VALUES ($1, $2, 'owner'), ($3, $4, 'owner')",
      [firstOrganizationId, firstUserId, secondOrganizationId, secondUserId],
    );
    const projectId = await insertedId(
      "INSERT INTO projects (organization_id, name, created_by) VALUES ($1, 'Second project', $2) RETURNING id",
      [secondOrganizationId, secondUserId],
    );

    await expect(database.query(
      "INSERT INTO tasks (organization_id, project_id, title, created_by) VALUES ($1, $2, 'Cross-tenant', $3)",
      [firstOrganizationId, projectId, firstUserId],
    )).rejects.toMatchObject({ code: "23503" });

    const anotherProjectId = await insertedId(
      "INSERT INTO projects (organization_id, name, created_by) VALUES ($1, 'Another project', $2) RETURNING id",
      [secondOrganizationId, secondUserId],
    );
    const milestoneId = await insertedId(
      "INSERT INTO milestones (organization_id, project_id, name) VALUES ($1, $2, 'First milestone') RETURNING id",
      [secondOrganizationId, projectId],
    );
    const parentTaskId = await insertedId(
      "INSERT INTO tasks (organization_id, project_id, title, created_by) VALUES ($1, $2, 'Parent', $3) RETURNING id",
      [secondOrganizationId, projectId, secondUserId],
    );
    await expect(database.query(
      "INSERT INTO tasks (organization_id, project_id, milestone_id, title, created_by) VALUES ($1, $2, $3, 'Wrong milestone project', $4)",
      [secondOrganizationId, anotherProjectId, milestoneId, secondUserId],
    )).rejects.toMatchObject({ code: "23503" });
    await expect(database.query(
      "INSERT INTO tasks (organization_id, project_id, parent_task_id, title, created_by) VALUES ($1, $2, $3, 'Wrong parent project', $4)",
      [secondOrganizationId, anotherProjectId, parentTaskId, secondUserId],
    )).rejects.toMatchObject({ code: "23503" });
  });

  it("enforces task completion and optimistic-version constraints", async () => {
    const organizationId = await insertedId(
      "INSERT INTO organizations (name, slug) VALUES ('Constraints', 'constraints') RETURNING id",
    );
    const userId = await insertedId(
      "INSERT INTO users (email, password_hash, display_name) VALUES ('constraints@example.test', 'hash', 'Constraints') RETURNING id",
    );
    await database.query(
      "INSERT INTO organization_memberships (organization_id, user_id, role) VALUES ($1, $2, 'owner')",
      [organizationId, userId],
    );
    const projectId = await insertedId(
      "INSERT INTO projects (organization_id, name, created_by) VALUES ($1, 'Constraints project', $2) RETURNING id",
      [organizationId, userId],
    );

    await expect(database.query(
      "INSERT INTO tasks (organization_id, project_id, title, created_by, status) VALUES ($1, $2, 'Incomplete', $3, 'completed')",
      [organizationId, projectId, userId],
    )).rejects.toMatchObject({ code: "23514" });

    const taskId = await insertedId(
      "INSERT INTO tasks (organization_id, project_id, title, created_by) VALUES ($1, $2, 'Valid', $3) RETURNING id",
      [organizationId, projectId, userId],
    );
    const update = buildTaskUpdateQuery({
      taskId,
      organizationId,
      expectedVersion: 1,
      changes: { status: "completed" },
    });
    const completed = await database.query<{ status: string; version: number; completed_at: string | null }>(
      update.text,
      update.values,
    );
    expect(completed.rows[0]).toMatchObject({ status: "completed", version: 2 });
    expect(completed.rows[0]?.completed_at).not.toBeNull();

    const stale = buildTaskUpdateQuery({
      taskId,
      organizationId,
      expectedVersion: 1,
      changes: { title: "stale update" },
    });
    expect((await database.query(stale.text, stale.values)).rows).toHaveLength(0);

    const reopened = buildTaskUpdateQuery({
      taskId,
      organizationId,
      expectedVersion: 2,
      changes: { status: "open" },
    });
    const reopenedTask = await database.query<{ status: string; completed_at: string | null }>(
      reopened.text,
      reopened.values,
    );
    expect(reopenedTask.rows[0]).toMatchObject({ status: "open", completed_at: null });
    await expect(database.query(
      "UPDATE tasks SET version = 0 WHERE id = $1",
      [taskId],
    )).rejects.toMatchObject({ code: "23514" });
  });

  it("supports team-owned projects, milestone subtasks, and private notification state", async () => {
    const ownerId = await insertedId(
      "INSERT INTO users (email, password_hash, display_name) VALUES ('team-owner@example.test', 'hash', 'Team Owner') RETURNING id",
    );
    const memberId = await insertedId(
      "INSERT INTO users (email, password_hash, display_name) VALUES ('team-member@example.test', 'hash', 'Team Member') RETURNING id",
    );
    const organizationId = await insertedId(
      "INSERT INTO organizations (name, slug) VALUES ('Team workspace', 'team-workspace') RETURNING id",
    );
    await database.query(
      "INSERT INTO organization_memberships (organization_id, user_id, role) VALUES ($1, $2, 'owner'), ($1, $3, 'team_member')",
      [organizationId, ownerId, memberId],
    );
    const teamId = await insertedId(
      "INSERT INTO teams (organization_id, name) VALUES ($1, 'Release team') RETURNING id",
      [organizationId],
    );
    await database.query(
      "INSERT INTO team_memberships (organization_id, team_id, user_id) VALUES ($1, $2, $3), ($1, $2, $4)",
      [organizationId, teamId, ownerId, memberId],
    );
    const projectId = await insertedId(
      "INSERT INTO projects (organization_id, name, created_by, team_id) VALUES ($1, 'Release project', $2, $3) RETURNING id",
      [organizationId, ownerId, teamId],
    );
    await database.query(
      `INSERT INTO project_memberships (organization_id, project_id, user_id)
       SELECT organization_id, $3, user_id FROM team_memberships
       WHERE organization_id = $1 AND team_id = $2`,
      [organizationId, teamId, projectId],
    );
    const projectMembers = await database.query<{ user_id: string }>(
      "SELECT user_id FROM project_memberships WHERE organization_id = $1 AND project_id = $2",
      [organizationId, projectId],
    );
    expect(projectMembers.rows.map((row) => row.user_id)).toEqual(expect.arrayContaining([ownerId, memberId]));

    const milestoneId = await insertedId(
      "INSERT INTO milestones (organization_id, project_id, name) VALUES ($1, $2, 'First release') RETURNING id",
      [organizationId, projectId],
    );
    const parentTaskId = await insertedId(
      "INSERT INTO tasks (organization_id, project_id, milestone_id, title, assignee_id, created_by) VALUES ($1, $2, $3, 'Parent', $4, $5) RETURNING id",
      [organizationId, projectId, milestoneId, memberId, ownerId],
    );
    const subtaskId = await insertedId(
      "INSERT INTO tasks (organization_id, project_id, milestone_id, parent_task_id, title, created_by) VALUES ($1, $2, $3, $4, 'Subtask', $5) RETURNING id",
      [organizationId, projectId, milestoneId, parentTaskId, ownerId],
    );
    const notificationId = await insertedId(
      "INSERT INTO notifications (organization_id, user_id, event_type, payload) VALUES ($1, $2, 'task.assigned', $3) RETURNING id",
      [organizationId, memberId, JSON.stringify({ taskId: parentTaskId })],
    );
    const wrongUser = await database.query(
      "UPDATE notifications SET read_at = now() WHERE organization_id = $1 AND user_id = $2 AND id = $3",
      [organizationId, ownerId, notificationId],
    );
    expect(wrongUser.rowCount).toBe(0);
    const ownNotification = await database.query<{ id: string; payload: { taskId: string }; read_at: string | null }>(
      "UPDATE notifications SET read_at = COALESCE(read_at, now()) WHERE organization_id = $1 AND user_id = $2 AND id = $3 RETURNING id, payload, read_at",
      [organizationId, memberId, notificationId],
    );
    expect(ownNotification.rows[0]).toMatchObject({ id: notificationId, payload: { taskId: parentTaskId } });
    expect(ownNotification.rows[0]?.read_at).not.toBeNull();
    expect(subtaskId).toBeTruthy();
  });
});
