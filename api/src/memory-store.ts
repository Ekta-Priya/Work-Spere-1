import { randomUUID } from "node:crypto";
import { AppError } from "./errors.js";
import type { ActivityEvent, Attachment, Membership, Milestone, Notification, Project, Role, Store, Task, TaskComment, Team, WorkflowRule } from "./types.js";

interface UserRecord {
  id: string;
  email: string;
  passwordHash: string;
  displayName: string;
}

export class MemoryStore implements Store {
  readonly users = new Map<string, UserRecord>();
  readonly memberships = new Map<string, Membership>();
  readonly teams = new Map<string, Team>();
  readonly milestones = new Map<string, Milestone>();
  readonly notifications = new Map<string, Notification>();
  readonly comments = new Map<string, TaskComment>();
  readonly attachments = new Map<string, Attachment>();
  readonly workflowRules = new Map<string, WorkflowRule>();
  readonly webhookEvents = new Map<string, { id: string; provider: string; providerEventId: string; eventType: string; payload: Record<string, unknown>; receivedAt: string }>();
  readonly projects = new Map<string, Project>();
  readonly projectMemberships = new Map<string, Set<string>>();
  readonly tasks = new Map<string, Task>();
  readonly events: ActivityEvent[] = [];
  readonly sessions = new Map<string, { userId: string; expiresAt: string; revoked: boolean; replaced: boolean }>();
  readonly organizations = new Map<string, string>();
  readonly invitations = new Map<string, {
    id: string;
    organizationId: string;
    invitedBy: string;
    email: string;
    role: Role;
    expiresAt: string;
    accepted: boolean;
  }>();

  async ready(): Promise<boolean> {
    return true;
  }

  private membershipKey(organizationId: string, userId: string): string {
    return `${organizationId}:${userId}`;
  }

  private addEvent(organizationId: string, taskId: string | null, actorId: string, eventType: string, eventData: Record<string, unknown>) {
    this.events.push({
      id: randomUUID(),
      organizationId,
      taskId,
      actorId,
      eventType,
      eventData,
      createdAt: new Date().toISOString(),
    });
  }

  async register(input: { email: string; passwordHash: string; displayName: string; organizationName: string; slug: string }) {
    if (this.users.has(input.email)) throw new AppError(409, "ALREADY_EXISTS", "Email or organization slug is already in use");
    const user = {
      id: randomUUID(),
      email: input.email,
      passwordHash: input.passwordHash,
      displayName: input.displayName,
    };
    const organizationId = randomUUID();
    this.users.set(user.email, user);
    this.organizations.set(organizationId, input.organizationName);
    this.memberships.set(this.membershipKey(organizationId, user.id), { organizationId, userId: user.id, role: "owner" });
    this.addEvent(organizationId, null, user.id, "organization.created", { name: input.organizationName });
    return { user: { id: user.id, email: user.email }, organizationId };
  }

  async findUserByEmail(email: string) {
    const user = this.users.get(email);
    return user ? { id: user.id, email: user.email, passwordHash: user.passwordHash } : null;
  }

  async findUserById(id: string) {
    const user = [...this.users.values()].find((item) => item.id === id);
    return user ? { id: user.id, email: user.email } : null;
  }

  async listOrganizations(userId: string) {
    return [...this.memberships.values()]
      .filter((membership) => membership.userId === userId)
      .map((membership) => ({
        id: membership.organizationId,
        name: this.organizations.get(membership.organizationId) ?? "Organization",
        role: membership.role,
      }));
  }

  async listMembers(organizationId: string) {
    return [...this.memberships.values()].filter((item) => item.organizationId === organizationId)
      .map((item) => {
        const user = [...this.users.values()].find((candidate) => candidate.id === item.userId)!;
        return { userId: user.id, email: user.email, displayName: user.displayName, role: item.role };
      });
  }

  async membership(organizationId: string, userId: string) {
    return this.memberships.get(this.membershipKey(organizationId, userId)) ?? null;
  }

  async createSession(userId: string, tokenHash: string, expiresAt: string) {
    this.sessions.set(tokenHash, { userId, expiresAt, revoked: false, replaced: false });
  }

  async rotateSession(oldHash: string, newHash: string, expiresAt: string) {
    const session = this.sessions.get(oldHash);
    if (!session) return null;
    if (session.revoked || new Date(session.expiresAt) <= new Date()) {
      if (session.replaced) {
        for (const active of this.sessions.values()) {
          if (active.userId === session.userId) active.revoked = true;
        }
      }
      return null;
    }
    session.revoked = true;
    session.replaced = true;
    this.sessions.set(newHash, { userId: session.userId, expiresAt, revoked: false, replaced: false });
    return session.userId;
  }

  async revokeSession(tokenHash: string) {
    const session = this.sessions.get(tokenHash);
    if (session) session.revoked = true;
  }

  async createInvitation(input: {
    organizationId: string;
    invitedBy: string;
    email: string;
    role: Role;
    tokenHash: string;
    expiresAt: string;
  }) {
    if ([...this.invitations.values()].some((item) =>
      item.organizationId === input.organizationId &&
      item.email === input.email &&
      !item.accepted &&
      new Date(item.expiresAt) > new Date()
    )) {
      throw new AppError(409, "INVITATION_EXISTS", "A pending invitation already exists for this email");
    }
    const id = randomUUID();
    this.invitations.set(input.tokenHash, { id, ...input, accepted: false });
    return { id, expiresAt: input.expiresAt };
  }

  async acceptInvitation(tokenHash: string, userId: string, email: string) {
    const invitation = this.invitations.get(tokenHash);
    if (!invitation || invitation.accepted || new Date(invitation.expiresAt) <= new Date()) return null;
    if (invitation.email.toLowerCase() !== email.toLowerCase()) {
      throw new AppError(403, "INVITATION_EMAIL_MISMATCH", "Sign in with the email address that received this invitation");
    }
    invitation.accepted = true;
    this.memberships.set(this.membershipKey(invitation.organizationId, userId), {
      organizationId: invitation.organizationId,
      userId,
      role: invitation.role,
    });
    this.addEvent(invitation.organizationId, null, userId, "invitation.accepted", { invitationId: invitation.id });
    return { organizationId: invitation.organizationId, role: invitation.role };
  }

  async listTeams(organizationId: string) {
    return [...this.teams.values()].filter((team) => team.organizationId === organizationId);
  }

  async createTeam(input: { organizationId: string; actorId: string; name: string; memberIds: string[] }) {
    const memberIds = [...new Set([input.actorId, ...input.memberIds])];
    if (memberIds.some((userId) => !this.memberships.has(this.membershipKey(input.organizationId, userId)))) {
      throw new AppError(404, "MEMBERS_NOT_FOUND", "Every team member must belong to this organization");
    }
    if ([...this.teams.values()].some((team) => team.organizationId === input.organizationId && team.name === input.name)) {
      throw new AppError(409, "TEAM_EXISTS", "A team with this name already exists in the organization");
    }
    const team: Team = {
      id: randomUUID(),
      organizationId: input.organizationId,
      name: input.name,
      createdAt: new Date().toISOString(),
      members: memberIds.map((userId) => {
        const user = [...this.users.values()].find((candidate) => candidate.id === userId);
        if (!user) throw new AppError(404, "MEMBERS_NOT_FOUND", "Every team member must belong to this organization");
        return { userId, email: user.email, displayName: user.displayName };
      }),
    };
    this.teams.set(team.id, team);
    this.addEvent(input.organizationId, null, input.actorId, "team.created", { teamId: team.id });
    return team;
  }

  async listProjects(organizationId: string, limit: number, offset: number, search: string, actorId?: string, actorRole?: Role) {
    return [...this.projects.values()]
      .filter((project) => {
        if (project.organizationId !== organizationId || !project.name.toLowerCase().includes(search.toLowerCase())) return false;
        if (!actorId || !actorRole || actorRole === "owner" || actorRole === "project_manager" || actorRole === "auditor") return true;
        return project.createdBy === actorId || this.projectMemberships.get(project.id)?.has(actorId) === true;
      })
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .slice(offset, offset + limit);
  }

  async createProject(input: { organizationId: string; actorId: string; teamId: string | null; name: string; description: string | null }) {
    if (input.teamId) {
      const team = this.teams.get(input.teamId);
      if (!team || team.organizationId !== input.organizationId) throw new AppError(404, "NOT_FOUND", "Team not found");
    }
    const project: Project = {
      id: randomUUID(),
      organizationId: input.organizationId,
      teamId: input.teamId,
      createdBy: input.actorId,
      name: input.name,
      description: input.description,
      createdAt: new Date().toISOString(),
    };
    this.projects.set(project.id, project);
    if (input.teamId) {
      this.projectMemberships.set(project.id, new Set(this.teams.get(input.teamId)?.members.map((member) => member.userId) ?? []));
    }
    this.addEvent(project.organizationId, null, project.createdBy, "project.created", { projectId: project.id });
    return project;
  }

  async listMilestones(organizationId: string, projectId: string) {
    const project = this.projects.get(projectId);
    if (!project || project.organizationId !== organizationId) throw new AppError(404, "NOT_FOUND", "Project not found");
    return [...this.milestones.values()]
      .filter((milestone) => milestone.organizationId === organizationId && milestone.projectId === projectId)
      .sort((a, b) => (a.dueAt ?? "9999").localeCompare(b.dueAt ?? "9999"));
  }

  async createMilestone(input: { organizationId: string; projectId: string; actorId: string; name: string; dueAt: string | null }) {
    const project = this.projects.get(input.projectId);
    if (!project || project.organizationId !== input.organizationId) throw new AppError(404, "NOT_FOUND", "Project not found");
    const milestone: Milestone = {
      id: randomUUID(),
      organizationId: input.organizationId,
      projectId: input.projectId,
      name: input.name,
      dueAt: input.dueAt,
      completedAt: null,
      createdAt: new Date().toISOString(),
    };
    this.milestones.set(milestone.id, milestone);
    this.addEvent(input.organizationId, null, input.actorId, "milestone.created", { milestoneId: milestone.id });
    return milestone;
  }

  async createTask(input: { organizationId: string; projectId: string; actorId: string; actorRole: Role; milestoneId: string | null; parentTaskId: string | null; title: string; description: string | null; status: Task["status"]; assigneeId: string | null; dueAt: string | null }) {
    const project = this.projects.get(input.projectId);
    if (!project || project.organizationId !== input.organizationId) throw new AppError(404, "NOT_FOUND", "Project not found");
    if (input.milestoneId) {
      const milestone = this.milestones.get(input.milestoneId);
      if (!milestone || milestone.organizationId !== input.organizationId || milestone.projectId !== input.projectId) {
        throw new AppError(404, "NOT_FOUND", "Milestone not found in this project");
      }
    }
    if (input.parentTaskId) {
      const parent = this.tasks.get(input.parentTaskId);
      if (!parent || parent.organizationId !== input.organizationId || parent.projectId !== input.projectId) {
        throw new AppError(404, "NOT_FOUND", "Parent task not found in this project");
      }
    }
    if (input.actorRole === "team_member" && input.assigneeId && input.assigneeId !== input.actorId) {
      throw new AppError(403, "FORBIDDEN", "Team members may assign new tasks to themselves only");
    }
    const now = new Date().toISOString();
    const task: Task = {
      id: randomUUID(),
      organizationId: input.organizationId,
      projectId: input.projectId,
      milestoneId: input.milestoneId,
      parentTaskId: input.parentTaskId,
      title: input.title,
      description: input.description,
      status: input.status,
      assigneeId: input.assigneeId,
      dueAt: input.dueAt,
      completedAt: input.status === "completed" ? now : null,
      version: 1,
      createdBy: input.actorId,
      createdAt: now,
      updatedAt: now,
    };
    this.tasks.set(task.id, task);
    this.addEvent(task.organizationId, task.id, input.actorId, "task.created", { status: task.status });
    if (task.assigneeId && task.assigneeId !== input.actorId) {
      const notification: Notification = {
        id: randomUUID(),
        organizationId: task.organizationId,
        userId: task.assigneeId,
        eventType: "task.assigned",
        payload: { taskId: task.id, title: task.title },
        readAt: null,
        createdAt: new Date().toISOString(),
      };
      this.notifications.set(notification.id, notification);
    }
    return task;
  }

  async listTasks(organizationId: string, projectId: string, limit: number, offset: number) {
    return [...this.tasks.values()]
      .filter((task) => task.organizationId === organizationId && task.projectId === projectId)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .slice(offset, offset + limit);
  }

  async listSubtasks(organizationId: string, parentTaskId: string) {
    const parent = this.tasks.get(parentTaskId);
    if (!parent || parent.organizationId !== organizationId) throw new AppError(404, "NOT_FOUND", "Parent task not found");
    return [...this.tasks.values()]
      .filter((task) => task.organizationId === organizationId && task.parentTaskId === parentTaskId)
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  }

  async createSubtask(input: { organizationId: string; parentTaskId: string; actorId: string; actorRole: Role; title: string; description: string | null; status: Task["status"]; assigneeId: string | null; dueAt: string | null }) {
    const parent = this.tasks.get(input.parentTaskId);
    if (!parent || parent.organizationId !== input.organizationId) throw new AppError(404, "NOT_FOUND", "Parent task not found");
    if (input.actorRole === "team_member" && parent.assigneeId !== input.actorId && parent.createdBy !== input.actorId) {
      throw new AppError(403, "FORBIDDEN", "Team members may create subtasks only for tasks assigned to them or created by them");
    }
    return this.createTask({
      organizationId: input.organizationId,
      projectId: parent.projectId,
      actorId: input.actorId,
      actorRole: input.actorRole,
      milestoneId: parent.milestoneId,
      parentTaskId: parent.id,
      title: input.title,
      description: input.description,
      status: input.status,
      assigneeId: input.assigneeId,
      dueAt: input.dueAt,
    });
  }

  async updateTask(input: { organizationId: string; taskId: string; actorId: string; actorRole: Role; expectedVersion: number; changes: Partial<Pick<Task, "title" | "description" | "status" | "assigneeId" | "dueAt">> }) {
    const task = this.tasks.get(input.taskId);
    if (!task || task.organizationId !== input.organizationId) throw new AppError(404, "NOT_FOUND", "Task not found");
    if (input.actorRole === "team_member" && task.assigneeId !== input.actorId && task.createdBy !== input.actorId) {
      throw new AppError(403, "FORBIDDEN", "Team members may update only tasks assigned to them or created by them");
    }
    if (input.actorRole === "team_member" && input.changes.assigneeId && input.changes.assigneeId !== input.actorId) {
      throw new AppError(403, "FORBIDDEN", "Team members may assign tasks to themselves only");
    }
    if (task.version !== input.expectedVersion) throw new AppError(409, "VERSION_CONFLICT", "Task changed since it was read; reload before updating");
    if (!Object.keys(input.changes).length) throw new AppError(400, "EMPTY_UPDATE", "At least one task field must be provided");
    const updated = {
      ...task,
      ...input.changes,
      completedAt: input.changes.status === "completed"
        ? task.completedAt ?? new Date().toISOString()
        : input.changes.status === undefined ? task.completedAt : null,
      version: task.version + 1,
      updatedAt: new Date().toISOString(),
    };
    this.tasks.set(task.id, updated);
    this.addEvent(task.organizationId, task.id, input.actorId, "task.updated", {
      previousVersion: input.expectedVersion,
      version: updated.version,
      changes: input.changes,
    });
    for (const rule of this.workflowRules.values()) {
      if (!rule.enabled || rule.organizationId !== task.organizationId || rule.triggerStatus !== updated.status) continue;
      const changes: Partial<Task> = {};
      if (rule.actionAssigneeId) changes.assigneeId = rule.actionAssigneeId;
      if (rule.actionStatus) {
        changes.status = rule.actionStatus;
        changes.completedAt = rule.actionStatus === "completed"
          ? updated.completedAt ?? new Date().toISOString()
          : null;
      }
      if (Object.keys(changes).length) {
        const executed = { ...updated, ...changes, version: updated.version + 1, updatedAt: new Date().toISOString() };
        this.tasks.set(executed.id, executed);
        this.addEvent(task.organizationId, task.id, input.actorId, "workflow_rule.executed", { ruleId: rule.id, changes });
        return executed;
      }
    }
    if (updated.assigneeId && updated.assigneeId !== input.actorId) {
      const notification: Notification = {
        id: randomUUID(),
        organizationId: updated.organizationId,
        userId: updated.assigneeId,
        eventType: "task.updated",
        payload: { taskId: updated.id, version: updated.version },
        readAt: null,
        createdAt: new Date().toISOString(),
      };
      this.notifications.set(notification.id, notification);
    }
    return updated;
  }

  async addComment(input: { organizationId: string; taskId: string; actorId: string; actorRole: Role; body: string }) {
    const task = this.tasks.get(input.taskId);
    if (!task || task.organizationId !== input.organizationId) return null;
    if (input.actorRole === "team_member" && task.assigneeId !== input.actorId && task.createdBy !== input.actorId) {
      throw new AppError(403, "FORBIDDEN", "Team members may comment only on tasks assigned to them or created by them");
    }
    const comment = {
      id: randomUUID(),
      taskId: input.taskId,
      authorId: input.actorId,
      body: input.body,
      createdAt: new Date().toISOString(),
    };
    this.comments.set(comment.id, comment);
    this.addEvent(input.organizationId, input.taskId, input.actorId, "task.comment_added", { commentId: comment.id });
    return comment;
  }

  async listComments(organizationId: string, taskId: string, limit: number, offset: number) {
    const task = this.tasks.get(taskId);
    if (!task || task.organizationId !== organizationId) throw new AppError(404, "NOT_FOUND", "Task not found");
    return [...this.comments.values()]
      .filter((comment) => comment.taskId === taskId)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .slice(offset, offset + limit);
  }

  async createAttachment(input: {
    organizationId: string;
    taskId: string;
    uploadedBy: string;
    objectKey: string;
    originalName: string;
    mediaType: string;
    byteSize: number;
  }) {
    const task = this.tasks.get(input.taskId);
    if (!task || task.organizationId !== input.organizationId) return null;
    const attachment: Attachment = {
      id: randomUUID(),
      organizationId: input.organizationId,
      taskId: input.taskId,
      uploadedBy: input.uploadedBy,
      objectKey: input.objectKey,
      originalName: input.originalName,
      mediaType: input.mediaType,
      byteSize: input.byteSize,
      createdAt: new Date().toISOString(),
    };
    this.attachments.set(attachment.id, attachment);
    this.addEvent(input.organizationId, input.taskId, input.uploadedBy, "task.attachment_added", { attachmentId: attachment.id, originalName: attachment.originalName });
    return attachment;
  }

  async listAttachments(organizationId: string, taskId: string) {
    const task = this.tasks.get(taskId);
    if (!task || task.organizationId !== organizationId) throw new AppError(404, "NOT_FOUND", "Task not found");
    return [...this.attachments.values()].filter((attachment) =>
      attachment.organizationId === organizationId && attachment.taskId === taskId
    );
  }

  async getAttachment(organizationId: string, attachmentId: string) {
    const attachment = this.attachments.get(attachmentId);
    return attachment && attachment.organizationId === organizationId ? attachment : null;
  }

  async listWorkflowRules(organizationId: string) {
    return [...this.workflowRules.values()].filter((rule) => rule.organizationId === organizationId);
  }

  async createWorkflowRule(input: {
    organizationId: string;
    actorId: string;
    name: string;
    triggerStatus: Task["status"];
    actionAssigneeId: string | null;
    actionStatus: Task["status"] | null;
  }) {
    const rule: WorkflowRule = {
      id: randomUUID(),
      organizationId: input.organizationId,
      name: input.name,
      triggerStatus: input.triggerStatus,
      actionAssigneeId: input.actionAssigneeId,
      actionStatus: input.actionStatus,
      enabled: true,
      createdAt: new Date().toISOString(),
    };
    this.workflowRules.set(rule.id, rule);
    this.addEvent(input.organizationId, null, input.actorId, "workflow_rule.created", { ruleId: rule.id });
    return rule;
  }

  async listActivity(organizationId: string, limit: number, offset: number) {
    return this.events.filter((event) => event.organizationId === organizationId)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .slice(offset, offset + limit);
  }

  async listNotifications(organizationId: string, userId: string, limit: number, offset: number) {
    return [...this.notifications.values()]
      .filter((notification) => notification.organizationId === organizationId && notification.userId === userId)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .slice(offset, offset + limit);
  }

  async markNotificationRead(organizationId: string, userId: string, notificationId: string) {
    const notification = this.notifications.get(notificationId);
    if (!notification || notification.organizationId !== organizationId || notification.userId !== userId) return null;
    notification.readAt ??= new Date().toISOString();
    return notification;
  }

  async recordWebhookEvent(input: {
    provider: string;
    providerEventId: string;
    eventType: string;
    payload: Record<string, unknown>;
  }) {
    const key = `${input.provider}:${input.providerEventId}`;
    const existing = [...this.webhookEvents.values()].find((event) =>
      event.provider === input.provider && event.providerEventId === input.providerEventId
    );
    if (existing) return { id: existing.id, duplicate: true };
    const id = randomUUID();
    this.webhookEvents.set(key, {
      id,
      provider: input.provider,
      providerEventId: input.providerEventId,
      eventType: input.eventType,
      payload: input.payload,
      receivedAt: new Date().toISOString(),
    });
    return { id, duplicate: false };
  }

  addMember(organizationId: string, userId: string, role: Role): void {
    this.memberships.set(this.membershipKey(organizationId, userId), { organizationId, userId, role });
  }
}
