export type Role = "owner" | "project_manager" | "team_member" | "auditor";
export type TaskStatus = "open" | "in_progress" | "completed" | "cancelled";

export interface AuthUser {
  id: string;
  email: string;
}

export interface Membership {
  organizationId: string;
  userId: string;
  role: Role;
}

export interface Project {
  id: string;
  organizationId: string;
  teamId: string | null;
  name: string;
  description: string | null;
  createdBy: string;
  createdAt: string;
}

export interface Task {
  id: string;
  organizationId: string;
  projectId: string;
  milestoneId: string | null;
  parentTaskId: string | null;
  title: string;
  description: string | null;
  status: TaskStatus;
  assigneeId: string | null;
  dueAt: string | null;
  completedAt: string | null;
  version: number;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
}

export interface Team {
  id: string;
  organizationId: string;
  name: string;
  createdAt: string;
  members: Array<{ userId: string; email: string; displayName: string }>;
}

export interface Milestone {
  id: string;
  organizationId: string;
  projectId: string;
  name: string;
  dueAt: string | null;
  completedAt: string | null;
  createdAt: string;
}

export interface Notification {
  id: string;
  organizationId: string;
  userId: string;
  eventType: string;
  payload: Record<string, unknown>;
  readAt: string | null;
  createdAt: string;
}

export interface ActivityEvent {
  id: string;
  organizationId: string;
  taskId: string | null;
  actorId: string;
  eventType: string;
  eventData: Record<string, unknown>;
  createdAt: string;
}

export interface TaskComment {
  id: string;
  taskId: string;
  authorId: string;
  body: string;
  createdAt: string;
}

export interface Attachment {
  id: string;
  organizationId: string;
  taskId: string;
  uploadedBy: string;
  objectKey: string;
  originalName: string;
  mediaType: string;
  byteSize: number;
  createdAt: string;
}

export interface WorkflowRule {
  id: string;
  organizationId: string;
  name: string;
  triggerStatus: TaskStatus;
  actionAssigneeId: string | null;
  actionStatus: TaskStatus | null;
  enabled: boolean;
  createdAt: string;
}

export interface Store {
  ready(): Promise<boolean>;
  register(input: {
    email: string;
    passwordHash: string;
    displayName: string;
    organizationName: string;
    slug: string;
  }): Promise<{ user: AuthUser; organizationId: string }>;
  findUserByEmail(email: string): Promise<{ id: string; email: string; passwordHash: string } | null>;
  findUserById(id: string): Promise<AuthUser | null>;
  listOrganizations(userId: string): Promise<Array<{ id: string; name: string; role: Role }>>;
  listMembers(organizationId: string): Promise<Array<{ userId: string; email: string; displayName: string; role: Role }>>;
  membership(organizationId: string, userId: string): Promise<Membership | null>;
  createSession(userId: string, tokenHash: string, expiresAt: string): Promise<void>;
  rotateSession(oldHash: string, newHash: string, expiresAt: string): Promise<string | null>;
  revokeSession(tokenHash: string): Promise<void>;
  createInvitation(input: {
    organizationId: string;
    invitedBy: string;
    email: string;
    role: Role;
    tokenHash: string;
    expiresAt: string;
  }): Promise<{ id: string; expiresAt: string }>;
  acceptInvitation(tokenHash: string, userId: string, email: string): Promise<{ organizationId: string; role: Role } | null>;
  listTeams(organizationId: string): Promise<Team[]>;
  createTeam(input: { organizationId: string; actorId: string; name: string; memberIds: string[] }): Promise<Team>;
  listProjects(organizationId: string, limit: number, offset: number, search: string, actorId?: string, actorRole?: Role): Promise<Project[]>;
  createProject(input: {
    organizationId: string;
    actorId: string;
    teamId: string | null;
    name: string;
    description: string | null;
  }): Promise<Project>;
  listMilestones(organizationId: string, projectId: string): Promise<Milestone[]>;
  createMilestone(input: {
    organizationId: string;
    projectId: string;
    actorId: string;
    name: string;
    dueAt: string | null;
  }): Promise<Milestone>;
  createTask(input: {
    organizationId: string;
    projectId: string;
    actorId: string;
    actorRole: Role;
    milestoneId: string | null;
    parentTaskId: string | null;
    title: string;
    description: string | null;
    status: TaskStatus;
    assigneeId: string | null;
    dueAt: string | null;
  }): Promise<Task>;
  listTasks(organizationId: string, projectId: string, limit: number, offset: number): Promise<Task[]>;
  listSubtasks(organizationId: string, parentTaskId: string): Promise<Task[]>;
  createSubtask(input: {
    organizationId: string;
    parentTaskId: string;
    actorId: string;
    actorRole: Role;
    title: string;
    description: string | null;
    status: TaskStatus;
    assigneeId: string | null;
    dueAt: string | null;
  }): Promise<Task>;
  updateTask(input: {
    organizationId: string;
    taskId: string;
    actorId: string;
    actorRole: Role;
    expectedVersion: number;
    changes: Partial<Pick<Task, "title" | "description" | "status" | "assigneeId" | "dueAt">>;
  }): Promise<Task | null>;
  addComment(input: {
    organizationId: string;
    taskId: string;
    actorId: string;
    actorRole: Role;
    body: string;
  }): Promise<TaskComment | null>;
  listComments(organizationId: string, taskId: string, limit: number, offset: number): Promise<TaskComment[]>;
  createAttachment(input: {
    organizationId: string;
    taskId: string;
    uploadedBy: string;
    objectKey: string;
    originalName: string;
    mediaType: string;
    byteSize: number;
  }): Promise<Attachment | null>;
  listAttachments(organizationId: string, taskId: string): Promise<Attachment[]>;
  getAttachment(organizationId: string, attachmentId: string): Promise<Attachment | null>;
  listWorkflowRules(organizationId: string): Promise<WorkflowRule[]>;
  createWorkflowRule(input: {
    organizationId: string;
    actorId: string;
    name: string;
    triggerStatus: TaskStatus;
    actionAssigneeId: string | null;
    actionStatus: TaskStatus | null;
  }): Promise<WorkflowRule>;
  recordWebhookEvent(input: {
    provider: string;
    providerEventId: string;
    eventType: string;
    payload: Record<string, unknown>;
  }): Promise<{ id: string; duplicate: boolean }>;
  listNotifications(organizationId: string, userId: string, limit: number, offset: number): Promise<Notification[]>;
  markNotificationRead(organizationId: string, userId: string, notificationId: string): Promise<Notification | null>;
  listActivity(organizationId: string, limit: number, offset: number): Promise<ActivityEvent[]>;
}
