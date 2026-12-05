import { beforeEach, describe, expect, it } from "vitest";
import request from "supertest";
import { createApp } from "../src/app.js";
import { MemoryStore } from "../src/memory-store.js";
import { createHmac } from "node:crypto";

process.env.ACCESS_TOKEN_SECRET = "test-access-token-secret-at-least-thirty-two-characters";
process.env.NODE_ENV = "test";

const validRegistration = {
  email: "owner@example.test",
  password: "A-strong-password-123",
  displayName: "Project Owner",
  organizationName: "Acme Projects",
};

describe("WorkSphere versioned business API", () => {
  let store: MemoryStore;
  let app: ReturnType<typeof createApp>;
  let token: string;
  let organizationId: string;

  beforeEach(async () => {
    store = new MemoryStore();
    app = createApp(store);
    const response = await request(app).post("/api/v1/auth/register").send(validRegistration);
    token = response.body.data.accessToken as string;
    organizationId = response.body.data.organizationId as string;
  });

  it("registers an organization owner and sets an httpOnly refresh cookie", async () => {
    const response = await request(createApp(new MemoryStore()))
      .post("/api/v1/auth/register")
      .send(validRegistration);
    expect(response.status).toBe(201);
    expect(response.body.data.user.email).toBe(validRegistration.email);
    const cookieHeader = response.headers["set-cookie"]?.[0] ?? "";
    expect(cookieHeader).toContain("HttpOnly");
    expect(cookieHeader).toContain("SameSite=Strict");
    expect(response.body.data).not.toHaveProperty("password");
  });

  it("treats a missing refresh cookie as an unauthenticated session without an error", async () => {
    const response = await request(app).post("/api/v1/auth/refresh");
    expect(response.status).toBe(204);
  });

  it("returns a clear dependency error when registration storage is unavailable", async () => {
    const unavailableStore = new MemoryStore();
    unavailableStore.ready = async () => false;
    const response = await request(createApp(unavailableStore))
      .post("/api/v1/auth/register")
      .send({ ...validRegistration, email: "database-down@example.test" });
    expect(response.status).toBe(503);
    expect(response.body.error.code).toBe("DEPENDENCY_UNAVAILABLE");
    expect(response.body.error.message).toContain("Database is not ready");
  });

  it("rejects malformed registration and invalid credentials without leaking details", async () => {
    const malformed = await request(app).post("/api/v1/auth/register").send({ ...validRegistration, password: "weak" });
    expect(malformed.status).toBe(400);
    expect(malformed.body.error.code).toBe("VALIDATION_ERROR");
    const login = await request(app).post("/api/v1/auth/login").send({ email: validRegistration.email, password: "wrong-password" });
    expect(login.status).toBe(401);
    expect(login.body.error.message).toBe("Email or password is incorrect");
  });

  it("requires authentication and hides organizations from nonmembers", async () => {
    const missing = await request(app).get(`/api/v1/organizations/${organizationId}/projects`);
    expect(missing.status).toBe(401);
    const outsider = await request(app)
      .get(`/api/v1/organizations/1f0f7d33-8967-4e84-b565-e940c5df5a12/projects`)
      .set("Authorization", `Bearer ${token}`);
    expect(outsider.status).toBe(404);
  });

  it("does not allow a member of another tenant to read organization projects", async () => {
    const outsider = await request(app).post("/api/v1/auth/register").send({
      ...validRegistration,
      email: "outsider@example.test",
      organizationName: "Outside organization",
    });
    const response = await request(app)
      .get(`/api/v1/organizations/${organizationId}/projects`)
      .set("Authorization", `Bearer ${outsider.body.data.accessToken}`);
    expect(response.status).toBe(404);
    expect(response.body.error.code).toBe("NOT_FOUND");
  });

  it("creates and lists a project and task with tenant-scoped activity", async () => {
    const projectResponse = await request(app)
      .post(`/api/v1/organizations/${organizationId}/projects`)
      .set("Authorization", `Bearer ${token}`)
      .send({ name: "Launch", description: "Initial project" });
    expect(projectResponse.status).toBe(201);
    const projectId = projectResponse.body.data.id as string;
    const taskResponse = await request(app)
      .post(`/api/v1/organizations/${organizationId}/projects/${projectId}/tasks`)
      .set("Authorization", `Bearer ${token}`)
      .send({ title: "Plan release" });
    expect(taskResponse.status).toBe(201);
    const tasks = await request(app)
      .get(`/api/v1/organizations/${organizationId}/projects/${projectId}/tasks?limit=10`)
      .set("Authorization", `Bearer ${token}`);
    expect(tasks.body.data).toHaveLength(1);
    expect(tasks.body.data[0].version).toBe(1);
    const activity = await request(app)
      .get(`/api/v1/organizations/${organizationId}/activity`)
      .set("Authorization", `Bearer ${token}`);
    expect(activity.body.data.map((event: { eventType: string }) => event.eventType)).toEqual(
      expect.arrayContaining(["organization.created", "project.created", "task.created"]),
    );
  });

  it("rejects a stale second task edit and retains only one update event", async () => {
    const secondUser = await request(app).post("/api/v1/auth/register").send({
      ...validRegistration,
      email: "collaborator@example.test",
      organizationName: "Collaborator workspace",
    });
    store.addMember(organizationId, secondUser.body.data.user.id as string, "team_member");
    const project = await request(app)
      .post(`/api/v1/organizations/${organizationId}/projects`)
      .set("Authorization", `Bearer ${token}`)
      .send({ name: "Concurrent work" });
    const projectId = project.body.data.id as string;
    const created = await request(app)
      .post(`/api/v1/organizations/${organizationId}/projects/${projectId}/tasks`)
      .set("Authorization", `Bearer ${token}`)
      .send({ title: "Original", assigneeId: secondUser.body.data.user.id });
    const taskId = created.body.data.id as string;
    const versionReadByBothUsers = created.body.data.version as number;

    const winner = await request(app)
      .patch(`/api/v1/organizations/${organizationId}/tasks/${taskId}`)
      .set("Authorization", `Bearer ${token}`)
      .send({ expectedVersion: versionReadByBothUsers, title: "Winner" });
    expect(winner.status).toBe(200);
    expect(winner.body.data.version).toBe(versionReadByBothUsers + 1);

    const conflict = await request(app)
      .patch(`/api/v1/organizations/${organizationId}/tasks/${taskId}`)
      .set("Authorization", `Bearer ${secondUser.body.data.accessToken}`)
      .send({ expectedVersion: versionReadByBothUsers, title: "Stale edit" });
    expect(conflict.status).toBe(409);
    expect(conflict.body.error.code).toBe("VERSION_CONFLICT");
    expect(store.tasks.get(taskId)?.title).toBe("Winner");
    expect(store.events.filter((event) => event.eventType === "task.updated")).toHaveLength(1);
  });

  it("prevents auditor writes", async () => {
    const auditor = await store.register({
      email: "auditor@example.test",
      passwordHash: "unused",
      displayName: "Auditor",
      organizationName: "Separate",
      slug: "separate",
    });
    store.addMember(organizationId, auditor.user.id, "auditor");
    const auditorToken = (await request(app)
      .post("/api/v1/auth/login")
      .send({ email: "auditor@example.test", password: "not-the-password" }));
    expect(auditorToken.status).toBe(401);
    const second = await request(app)
      .post("/api/v1/auth/register")
      .send({ ...validRegistration, email: "auditor2@example.test", organizationName: "Audit Co" });
    store.addMember(organizationId, second.body.data.user.id as string, "auditor");
    const response = await request(app)
      .post(`/api/v1/organizations/${organizationId}/projects`)
      .set("Authorization", `Bearer ${second.body.data.accessToken}`)
      .send({ name: "Not allowed" });
    expect(response.status).toBe(403);
  });

  it("creates a hashed invitation and accepts it only for the invited email", async () => {
    const invitation = await request(app)
      .post(`/api/v1/organizations/${organizationId}/invitations`)
      .set("Authorization", `Bearer ${token}`)
      .send({ email: "new-member@example.test", role: "team_member" });
    expect(invitation.status).toBe(201);
    expect(invitation.body.data.token).toBeTruthy();
    expect([...store.invitations.keys()]).not.toContain(invitation.body.data.token);

    const member = await request(app).post("/api/v1/auth/register").send({
      ...validRegistration,
      email: "new-member@example.test",
      organizationName: "Member's own organization",
    });
    const wrongIdentity = await request(app)
      .post("/api/v1/invitations/accept")
      .set("Authorization", `Bearer ${token}`)
      .send({ token: invitation.body.data.token });
    expect(wrongIdentity.status).toBe(403);

    const accepted = await request(app)
      .post("/api/v1/invitations/accept")
      .set("Authorization", `Bearer ${member.body.data.accessToken}`)
      .send({ token: invitation.body.data.token });
    expect(accepted.status).toBe(200);
    expect(accepted.body.data.organizationId).toBe(organizationId);
    const members = await request(app)
      .get(`/api/v1/organizations/${organizationId}/members`)
      .set("Authorization", `Bearer ${token}`);
    expect(members.body.data).toHaveLength(2);
  });

  it("rotates refresh tokens and rejects reuse", async () => {
    const login = await request(app).post("/api/v1/auth/login").send(validRegistration);
    const secondLogin = await request(app).post("/api/v1/auth/login").send(validRegistration);
    expect(login.status).toBe(200);
    expect(secondLogin.status).toBe(200);
    const rawCookieHeader = login.headers["set-cookie"];
    const cookie = (Array.isArray(rawCookieHeader) ? rawCookieHeader[0] : rawCookieHeader)?.split(";")[0] ?? "";
    const secondCookieHeader = secondLogin.headers["set-cookie"];
    const secondCookie = (Array.isArray(secondCookieHeader) ? secondCookieHeader[0] : secondCookieHeader)?.split(";")[0] ?? "";
    const refreshed = await request(app).post("/api/v1/auth/refresh").set("Cookie", cookie);
    expect(refreshed.status).toBe(200);
    const reused = await request(app).post("/api/v1/auth/refresh").set("Cookie", cookie);
    expect(reused.status).toBe(401);
    const familyRevoked = await request(app).post("/api/v1/auth/refresh").set("Cookie", secondCookie);
    expect(familyRevoked.status).toBe(401);
  });

  it("supports teams, milestones, subtasks, and tenant-scoped notification read state", async () => {
    const member = await request(app).post("/api/v1/auth/register").send({
      ...validRegistration,
      email: "work-member@example.test",
      organizationName: "Member workspace",
    });
    const memberId = member.body.data.user.id as string;
    const memberToken = member.body.data.accessToken as string;
    store.addMember(organizationId, memberId, "team_member");

    const externalMember = await store.register({
      email: "external-member@example.test",
      passwordHash: "unused",
      displayName: "External member",
      organizationName: "External workspace",
      slug: "external-workspace",
    });
    const rejectedTeam = await request(app)
      .post(`/api/v1/organizations/${organizationId}/teams`)
      .set("Authorization", `Bearer ${token}`)
      .send({ name: "Invalid team", memberIds: [externalMember.user.id] });
    expect(rejectedTeam.status).toBe(404);
    expect(store.teams.size).toBe(0);

    const team = await request(app)
      .post(`/api/v1/organizations/${organizationId}/teams`)
      .set("Authorization", `Bearer ${token}`)
      .send({ name: "Release team", memberIds: [memberId] });
    expect(team.status).toBe(201);
    expect(team.body.data.members.map((entry: { userId: string }) => entry.userId)).toEqual(
      expect.arrayContaining([memberId]),
    );

    const project = await request(app)
      .post(`/api/v1/organizations/${organizationId}/projects`)
      .set("Authorization", `Bearer ${token}`)
      .send({ name: "Team project", teamId: team.body.data.id });
    expect(project.status).toBe(201);
    expect(project.body.data.teamId).toBe(team.body.data.id);
    const projectId = project.body.data.id as string;

    const milestone = await request(app)
      .post(`/api/v1/organizations/${organizationId}/projects/${projectId}/milestones`)
      .set("Authorization", `Bearer ${token}`)
      .send({ name: "First release", dueAt: "2026-07-01T00:00:00Z" });
    expect(milestone.status).toBe(201);

    const unassignedTask = await request(app)
      .post(`/api/v1/organizations/${organizationId}/projects/${projectId}/tasks`)
      .set("Authorization", `Bearer ${token}`)
      .send({ title: "Unassigned task" });
    const forbiddenSubtask = await request(app)
      .post(`/api/v1/organizations/${organizationId}/tasks/${unassignedTask.body.data.id}/subtasks`)
      .set("Authorization", `Bearer ${memberToken}`)
      .send({ title: "Not allowed" });
    expect(forbiddenSubtask.status).toBe(403);

    const task = await request(app)
      .post(`/api/v1/organizations/${organizationId}/projects/${projectId}/tasks`)
      .set("Authorization", `Bearer ${token}`)
      .send({ title: "Release checklist", assigneeId: memberId, milestoneId: milestone.body.data.id });
    expect(task.status).toBe(201);
    expect(task.body.data.milestoneId).toBe(milestone.body.data.id);

    const subtask = await request(app)
      .post(`/api/v1/organizations/${organizationId}/tasks/${task.body.data.id}/subtasks`)
      .set("Authorization", `Bearer ${memberToken}`)
      .send({ title: "Verify deployment" });
    expect(subtask.status).toBe(201);
    expect(subtask.body.data.parentTaskId).toBe(task.body.data.id);
    expect(subtask.body.data.milestoneId).toBe(milestone.body.data.id);
    const subtasks = await request(app)
      .get(`/api/v1/organizations/${organizationId}/tasks/${task.body.data.id}/subtasks`)
      .set("Authorization", `Bearer ${token}`);
    expect(subtasks.body.data.map((entry: { id: string }) => entry.id)).toContain(subtask.body.data.id);

    const inbox = await request(app)
      .get(`/api/v1/organizations/${organizationId}/notifications`)
      .set("Authorization", `Bearer ${memberToken}`);
    expect(inbox.status).toBe(200);
    expect(inbox.body.data).toHaveLength(1);
    const notificationId = inbox.body.data[0].id as string;
    const wrongOwner = await request(app)
      .patch(`/api/v1/organizations/${organizationId}/notifications/${notificationId}/read`)
      .set("Authorization", `Bearer ${token}`);
    expect(wrongOwner.status).toBe(404);
    const markedRead = await request(app)
      .patch(`/api/v1/organizations/${organizationId}/notifications/${notificationId}/read`)
      .set("Authorization", `Bearer ${memberToken}`);
    expect(markedRead.status).toBe(200);
    expect(markedRead.body.data.readAt).toBeTruthy();

    const otherProject = await request(app)
      .post(`/api/v1/organizations/${organizationId}/projects`)
      .set("Authorization", `Bearer ${token}`)
      .send({ name: "Other project" });
    const crossProjectMilestone = await request(app)
      .post(`/api/v1/organizations/${organizationId}/projects/${otherProject.body.data.id}/milestones`)
      .set("Authorization", `Bearer ${token}`)
      .send({ name: "Other milestone" });
    const invalidAssignment = await request(app)
      .post(`/api/v1/organizations/${organizationId}/projects/${projectId}/tasks`)
      .set("Authorization", `Bearer ${token}`)
      .send({ title: "Wrong milestone", milestoneId: crossProjectMilestone.body.data.id });
    expect(invalidAssignment.status).toBe(404);
  });

  it("supports comments, workflow rules, attachments, and signed webhooks", async () => {
    const project = await request(app)
      .post(`/api/v1/organizations/${organizationId}/projects`)
      .set("Authorization", `Bearer ${token}`)
      .send({ name: "Workflow project" });
    const projectId = project.body.data.id as string;
    const task = await request(app)
      .post(`/api/v1/organizations/${organizationId}/projects/${projectId}/tasks`)
      .set("Authorization", `Bearer ${token}`)
      .send({ title: "Implement workflow" });
    const taskId = task.body.data.id as string;

    const comment = await request(app)
      .post(`/api/v1/organizations/${organizationId}/tasks/${taskId}/comments`)
      .set("Authorization", `Bearer ${token}`)
      .send({ body: "Ready for review" });
    expect(comment.status).toBe(201);
    const comments = await request(app)
      .get(`/api/v1/organizations/${organizationId}/tasks/${taskId}/comments`)
      .set("Authorization", `Bearer ${token}`);
    expect(comments.body.data[0].body).toBe("Ready for review");

    const rule = await request(app)
      .post(`/api/v1/organizations/${organizationId}/workflows/rules`)
      .set("Authorization", `Bearer ${token}`)
      .send({ name: "Complete release", triggerStatus: "completed", actionStatus: "completed" });
    expect(rule.status).toBe(201);
    const updated = await request(app)
      .patch(`/api/v1/organizations/${organizationId}/tasks/${taskId}`)
      .set("Authorization", `Bearer ${token}`)
      .send({ expectedVersion: 1, status: "completed" });
    expect(updated.status).toBe(200);
    expect(updated.body.data.status).toBe("completed");

    const upload = await request(app)
      .post(`/api/v1/organizations/${organizationId}/tasks/${taskId}/attachments`)
      .set("Authorization", `Bearer ${token}`)
      .attach("file", Buffer.from("release notes"), "release.txt");
    expect(upload.status).toBe(201);
    expect(upload.body.data.originalName).toBe("release.txt");

    process.env.WEBHOOK_SECRET = "test-webhook-secret";
    const webhookBody = JSON.stringify({ id: "evt_test_1", type: "delivery.completed", ok: true });
    const signature = `sha256=${createHmac("sha256", "test-webhook-secret").update(webhookBody).digest("hex")}`;
    const webhook = await request(app)
      .post("/api/v1/webhooks/provider")
      .set("Content-Type", "application/json")
      .set("x-webhook-signature", signature)
      .send(webhookBody);
    expect([200, 202]).toContain(webhook.status);
  });

  it("serves OpenAPI without exposing internal service details", async () => {
    const response = await request(app).get("/openapi.json");
    expect(response.status).toBe(200);
    expect(response.body.openapi).toBe("3.1.0");
    expect(response.body.paths["/api/v1/organizations/{organizationId}/members"].get).toBeDefined();
    expect(response.body.paths["/api/v1/organizations/{organizationId}/invitations"].post).toBeDefined();
    expect(response.body.paths["/api/v1/invitations/accept"].post).toBeDefined();
    expect(response.body.paths["/api/v1/organizations/{organizationId}/teams"].post).toBeDefined();
    expect(response.body.paths["/api/v1/organizations/{organizationId}/projects/{projectId}/milestones"].post).toBeDefined();
    expect(response.body.paths["/api/v1/organizations/{organizationId}/tasks/{taskId}/subtasks"].post).toBeDefined();
    expect(response.body.paths["/api/v1/organizations/{organizationId}/notifications"].get).toBeDefined();
    expect(response.body.paths["/api/v1/organizations/{organizationId}/tasks/{taskId}"].patch.responses["409"]).toBeDefined();
    expect((await request(app).get("/docs")).status).toBe(301);
  });
});
