export type Role = "owner" | "project_manager" | "team_member" | "auditor";
export type TaskStatus = "open" | "in_progress" | "completed" | "cancelled";

export interface Organization {
  id: string;
  name: string;
  role: Role;
}

export interface Project {
  id: string;
  organizationId: string;
  teamId: string | null;
  name: string;
  description: string | null;
  createdAt: string;
}

export interface Task {
  id: string;
  organizationId: string;
  projectId: string;
  title: string;
  description: string | null;
  status: TaskStatus;
  assigneeId: string | null;
  milestoneId: string | null;
  parentTaskId: string | null;
  dueAt: string | null;
  version: number;
}

export interface OrganizationMember {
  userId: string;
  email: string;
  displayName: string;
  role: Role;
}

export interface Team {
  id: string;
  organizationId: string;
  name: string;
  createdAt: string;
  members: Array<Pick<OrganizationMember, "userId" | "email" | "displayName">>;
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
