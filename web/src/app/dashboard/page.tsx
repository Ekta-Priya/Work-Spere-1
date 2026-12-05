"use client";

import Link from "next/link";
import { FormEvent, useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import { ApiError, apiRequest, getApiBaseUrl, getAccessToken } from "@/lib/api";
import type { Attachment, Milestone, Notification, Organization, OrganizationMember, Project, Task, TaskComment, TaskStatus, Team, WorkflowRule } from "@/types";
import { useAuth } from "../providers";

interface ApiList<T> { data: T[] }

function Subtasks({ organizationId, task }: { organizationId: string; task: Task }) {
  const queryClient = useQueryClient();
  const [expanded, setExpanded] = useState(false);
  const [title, setTitle] = useState("");
  const [message, setMessage] = useState("");
  const queryKey = ["subtasks", organizationId, task.id];
  const subtasksQuery = useQuery({
    queryKey,
    queryFn: () => apiRequest<ApiList<Task>>(`/api/v1/organizations/${organizationId}/tasks/${task.id}/subtasks`),
    enabled: expanded,
  });
  const createSubtask = useMutation({
    mutationFn: () => apiRequest<{ data: Task }>(
      `/api/v1/organizations/${organizationId}/tasks/${task.id}/subtasks`,
      { method: "POST", body: JSON.stringify({ title: title.trim() }) },
    ),
    onSuccess: () => {
      setTitle("");
      setMessage("");
      void queryClient.invalidateQueries({ queryKey });
    },
    onError: (error) => setMessage(error instanceof Error ? error.message : "Subtask could not be created."),
  });

  return (
    <div className="subtask-panel">
      <button type="button" className="text-button" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
        {expanded ? "Hide" : "Show"} subtasks
      </button>
      {expanded && (
        <div className="subtask-content">
          {subtasksQuery.isPending && <p className="muted">Loading subtasks…</p>}
          {subtasksQuery.isError && <p className="form-error" role="alert">Subtasks couldn’t be loaded.</p>}
          {subtasksQuery.data?.data.map((subtask) => (
            <p className="subtask-row" key={subtask.id}><span aria-hidden="true">↳</span>{subtask.title}<span className="status-pill">{subtask.status.replace("_", " ")}</span></p>
          ))}
          <form className="task-create subtask-create" onSubmit={(event) => {
            event.preventDefault();
            if (title.trim()) createSubtask.mutate();
          }}>
            <label className="sr-only" htmlFor={`subtask-${task.id}`}>New subtask for {task.title}</label>
            <input id={`subtask-${task.id}`} value={title} onChange={(event) => setTitle(event.target.value)} placeholder="Add a subtask…" maxLength={240} />
            <button type="submit" className="button button-small" disabled={createSubtask.isPending || !title.trim()}>Add</button>
          </form>
          {message && <p className="form-error" role="alert">{message}</p>}
        </div>
      )}
    </div>
  );
}

function CommentsAndAttachments({ organizationId, task }: { organizationId: string; task: Task }) {
  const queryClient = useQueryClient();
  const [expanded, setExpanded] = useState(false);
  const [body, setBody] = useState("");
  const [message, setMessage] = useState("");
  const commentsKey = ["comments", organizationId, task.id];
  const attachmentsKey = ["attachments", organizationId, task.id];
  const commentsQuery = useQuery({
    queryKey: commentsKey,
    queryFn: () => apiRequest<ApiList<TaskComment>>(`/api/v1/organizations/${organizationId}/tasks/${task.id}/comments`),
    enabled: expanded,
  });
  const attachmentsQuery = useQuery({
    queryKey: attachmentsKey,
    queryFn: () => apiRequest<ApiList<Attachment>>(`/api/v1/organizations/${organizationId}/tasks/${task.id}/attachments`),
    enabled: expanded,
  });
  const addComment = useMutation({
    mutationFn: () => apiRequest<{ data: TaskComment }>(
      `/api/v1/organizations/${organizationId}/tasks/${task.id}/comments`,
      { method: "POST", body: JSON.stringify({ body: body.trim() }) },
    ),
    onSuccess: () => {
      setBody("");
      setMessage("");
      void queryClient.invalidateQueries({ queryKey: commentsKey });
    },
    onError: (error) => setMessage(error instanceof Error ? error.message : "Comment could not be added."),
  });
  const upload = useMutation({
    mutationFn: (file: File) => {
      const form = new FormData();
      form.append("file", file);
      return apiRequest<{ data: Attachment }>(
        `/api/v1/organizations/${organizationId}/tasks/${task.id}/attachments`,
        { method: "POST", body: form },
      );
    },
    onSuccess: () => {
      setMessage("");
      void queryClient.invalidateQueries({ queryKey: attachmentsKey });
    },
    onError: (error) => setMessage(error instanceof Error ? error.message : "Attachment could not be uploaded."),
  });

  async function downloadAttachment(attachment: Attachment) {
    try {
      const response = await fetch(
        `${getApiBaseUrl()}/api/v1/organizations/${organizationId}/attachments/${attachment.id}`,
        {
          credentials: "include",
          headers: getAccessToken() ? { Authorization: `Bearer ${getAccessToken()}` } : undefined,
        },
      );
      if (!response.ok) throw new Error("Attachment could not be downloaded.");
      const blob = await response.blob();
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = attachment.originalName;
      anchor.click();
      URL.revokeObjectURL(url);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Attachment could not be downloaded.");
    }
  }

  return (
    <div className="conversation-panel">
      <button type="button" className="text-button" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
        {expanded ? "Hide" : "Open"} discussion & attachments
      </button>
      {expanded && (
        <div className="conversation-content">
          {commentsQuery.isPending && <p className="muted">Loading discussion…</p>}
          {commentsQuery.data?.data.map((comment) => (
            <p className="comment-row" key={comment.id}>{comment.body}</p>
          ))}
          <div className="task-create subtask-create">
            <label className="sr-only" htmlFor={`comment-${task.id}`}>Comment on {task.title}</label>
            <input id={`comment-${task.id}`} value={body} onChange={(event) => setBody(event.target.value)} placeholder="Write a comment…" maxLength={10000} />
            <button type="button" className="button button-small" disabled={addComment.isPending || !body.trim()} onClick={() => addComment.mutate()}>Post</button>
          </div>
          <label className="attachment-input" htmlFor={`attachment-${task.id}`}>
            <span>Attach file</span>
            <input id={`attachment-${task.id}`} type="file" onChange={(event) => {
              const file = event.currentTarget.files?.[0];
              if (file) upload.mutate(file);
              event.currentTarget.value = "";
            }} />
          </label>
          {attachmentsQuery.data?.data.map((attachment) => (
            <button
              className="attachment-link"
              key={attachment.id}
              type="button"
              onClick={() => void downloadAttachment(attachment)}
              title="Download attachment"
            >{attachment.originalName}</button>
          ))}
          {message && <p className="form-error" role="alert">{message}</p>}
        </div>
      )}
    </div>
  );
}

function TaskList({ organizationId, project, canManageProjects }: { organizationId: string; project: Project; canManageProjects: boolean }) {
  const queryClient = useQueryClient();
  const [title, setTitle] = useState("");
  const [message, setMessage] = useState("");
  const [milestoneId, setMilestoneId] = useState("");
  const [milestoneName, setMilestoneName] = useState("");
  const milestonesQuery = useQuery({
    queryKey: ["milestones", organizationId, project.id],
    queryFn: () => apiRequest<ApiList<Milestone>>(`/api/v1/organizations/${organizationId}/projects/${project.id}/milestones`),
  });
  const tasksQuery = useQuery({
    queryKey: ["tasks", organizationId, project.id],
    queryFn: () => apiRequest<ApiList<Task>>(`/api/v1/organizations/${organizationId}/projects/${project.id}/tasks`),
  });
  const createTask = useMutation({
    mutationFn: (taskTitle: string) => apiRequest<{ data: Task }>(
      `/api/v1/organizations/${organizationId}/projects/${project.id}/tasks`,
      { method: "POST", body: JSON.stringify({ title: taskTitle, milestoneId: milestoneId || null }) },
    ),
    onSuccess: () => {
      setTitle("");
      setMessage("");
      void queryClient.invalidateQueries({ queryKey: ["tasks", organizationId, project.id] });
    },
    onError: (error) => setMessage(error instanceof Error ? error.message : "Task could not be created."),
  });
  const createMilestone = useMutation({
    mutationFn: () => apiRequest<{ data: Milestone }>(
      `/api/v1/organizations/${organizationId}/projects/${project.id}/milestones`,
      { method: "POST", body: JSON.stringify({ name: milestoneName.trim() }) },
    ),
    onSuccess: () => {
      setMilestoneName("");
      void queryClient.invalidateQueries({ queryKey: ["milestones", organizationId, project.id] });
    },
    onError: (error) => setMessage(error instanceof Error ? error.message : "Milestone could not be created."),
  });
  const updateTask = useMutation({
    mutationFn: (task: Task) => apiRequest<{ data: Task }>(
      `/api/v1/organizations/${organizationId}/tasks/${task.id}`,
      { method: "PATCH", body: JSON.stringify({ expectedVersion: task.version, status: task.status === "completed" ? "open" : "completed" }) },
    ),
    onSuccess: () => {
      setMessage("");
      void queryClient.invalidateQueries({ queryKey: ["tasks", organizationId, project.id] });
    },
    onError: (error) => {
      setMessage(error instanceof ApiError && error.status === 409
        ? "Someone updated this task first. The latest version has been reloaded."
        : error instanceof Error ? error.message : "Task update failed.");
      void queryClient.invalidateQueries({ queryKey: ["tasks", organizationId, project.id] });
    },
  });

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const value = title.trim();
    if (!value) return;
    createTask.mutate(value);
  }

  return (
    <section className="task-panel" aria-labelledby={`project-${project.id}`}>
      <div className="project-heading">
        <div><h3 id={`project-${project.id}`}>{project.name}</h3><p>{project.description || "Project tasks"}</p></div>
        <span className="project-icon" aria-hidden="true">↗</span>
      </div>
      {message && <p className="inline-notice" role="status">{message}</p>}
      <form className="task-create" onSubmit={submit}>
        <label className="sr-only" htmlFor={`new-task-${project.id}`}>New task for {project.name}</label>
        <input id={`new-task-${project.id}`} value={title} onChange={(event) => setTitle(event.target.value)} placeholder="Add a task…" maxLength={240} />
        <label className="sr-only" htmlFor={`milestone-${project.id}`}>Milestone for new task</label>
        <select id={`milestone-${project.id}`} value={milestoneId} onChange={(event) => setMilestoneId(event.target.value)}>
          <option value="">No milestone</option>
          {milestonesQuery.data?.data.map((milestone) => <option key={milestone.id} value={milestone.id}>{milestone.name}</option>)}
        </select>
        <button className="button button-small" disabled={createTask.isPending || !title.trim()} type="submit">Add task</button>
      </form>
      {canManageProjects && <form className="task-create milestone-create" onSubmit={(event) => {
        event.preventDefault();
        if (milestoneName.trim()) createMilestone.mutate();
      }}>
        <label className="sr-only" htmlFor={`milestone-name-${project.id}`}>New milestone for {project.name}</label>
        <input id={`milestone-name-${project.id}`} value={milestoneName} onChange={(event) => setMilestoneName(event.target.value)} placeholder="Add a milestone…" maxLength={160} />
        <button className="button button-small" disabled={createMilestone.isPending || !milestoneName.trim()} type="submit">Add milestone</button>
      </form>}
      {tasksQuery.isPending && <p className="muted">Loading tasks…</p>}
      {tasksQuery.isError && <p className="form-error" role="alert">Tasks couldn't be loaded. Try refreshing.</p>}
      {tasksQuery.data?.data.length === 0 && <p className="empty-inline">No tasks yet. Add the first task to get moving.</p>}
      {tasksQuery.data?.data.map((task) => (
        <div className="task-row" key={task.id}>
          <button
            type="button"
            className={`task-check ${task.status === "completed" ? "checked" : ""}`}
            aria-label={`${task.status === "completed" ? "Reopen" : "Complete"} ${task.title}`}
            onClick={() => updateTask.mutate(task)}
            disabled={updateTask.isPending}
          >{task.status === "completed" ? "✓" : ""}</button>
          <span className={task.status === "completed" ? "task-title done" : "task-title"}>{task.title}</span>
          <span className={`status-pill status-${task.status}`}>{task.status.replace("_", " ")}</span>
          <Subtasks organizationId={organizationId} task={task} />
          <CommentsAndAttachments organizationId={organizationId} task={task} />
        </div>
      ))}
    </section>
  );
}

function TeamsSection({ organizationId, canManageTeams }: { organizationId: string; canManageTeams: boolean }) {
  const queryClient = useQueryClient();
  const [name, setName] = useState("");
  const [memberIds, setMemberIds] = useState<string[]>([]);
  const [message, setMessage] = useState("");
  const teamsKey = ["teams", organizationId];
  const teamsQuery = useQuery({
    queryKey: teamsKey,
    queryFn: () => apiRequest<ApiList<Team>>(`/api/v1/organizations/${organizationId}/teams`),
  });
  const membersQuery = useQuery({
    queryKey: ["members", organizationId],
    queryFn: () => apiRequest<ApiList<OrganizationMember>>(`/api/v1/organizations/${organizationId}/members`),
    enabled: canManageTeams,
  });
  const createTeam = useMutation({
    mutationFn: () => apiRequest<{ data: Team }>(`/api/v1/organizations/${organizationId}/teams`, {
      method: "POST",
      body: JSON.stringify({ name: name.trim(), memberIds }),
    }),
    onSuccess: () => {
      setName("");
      setMemberIds([]);
      setMessage("");
      void queryClient.invalidateQueries({ queryKey: teamsKey });
    },
    onError: (error) => setMessage(error instanceof Error ? error.message : "Team could not be created."),
  });

  return (
    <section className="teams-section" id="team" aria-labelledby="team-heading">
      <div className="section-heading"><div><p className="eyebrow">PEOPLE AND PERMISSIONS</p><h2 id="team-heading">Teams</h2></div><span className="result-count">{teamsQuery.data?.data.length ?? 0} teams</span></div>
      {canManageTeams && <form className="team-create" onSubmit={(event) => {
        event.preventDefault();
        if (name.trim()) createTeam.mutate();
      }}>
        <label className="sr-only" htmlFor="team-name">Team name</label>
        <input id="team-name" value={name} onChange={(event) => setName(event.target.value)} placeholder="Name a team…" maxLength={100} />
        <label className="sr-only" htmlFor="team-members">Team members</label>
        <select id="team-members" multiple value={memberIds} onChange={(event) => setMemberIds(Array.from(event.currentTarget.selectedOptions, (option) => option.value))}>
          {membersQuery.data?.data.map((member) => <option key={member.userId} value={member.userId}>{member.displayName} · {member.role.replace("_", " ")}</option>)}
        </select>
        <button className="button button-primary" type="submit" disabled={createTeam.isPending || !name.trim()}>{createTeam.isPending ? "Creating…" : "＋ New team"}</button>
      </form>}
      {message && <p className="form-error" role="alert">{message}</p>}
      {teamsQuery.isPending && <p className="muted">Loading teams…</p>}
      {teamsQuery.isError && <p className="form-error" role="alert">Teams couldn’t be loaded.</p>}
      {teamsQuery.data?.data.length === 0 && <p className="empty-inline">No teams have been created in this workspace.</p>}
      <div className="team-grid">
        {teamsQuery.data?.data.map((team) => (
          <article className="team-card" key={team.id}>
            <h3>{team.name}</h3>
            <p>{team.members.length} members</p>
            <ul>{team.members.map((member) => <li key={member.userId}>{member.displayName}<span>{member.email}</span></li>)}</ul>
          </article>
        ))}
      </div>
    </section>
  );
}

function NotificationsMenu({ organizationId }: { organizationId: string }) {
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(false);
  const [message, setMessage] = useState("");
  const notificationsKey = ["notifications", organizationId];
  const notificationsQuery = useQuery({
    queryKey: notificationsKey,
    queryFn: () => apiRequest<ApiList<Notification>>(`/api/v1/organizations/${organizationId}/notifications`),
    enabled: open,
  });
  const markRead = useMutation({
    mutationFn: (notificationId: string) => apiRequest<{ data: Notification }>(
      `/api/v1/organizations/${organizationId}/notifications/${notificationId}/read`,
      { method: "PATCH" },
    ),
    onSuccess: () => {
      setMessage("");
      void queryClient.invalidateQueries({ queryKey: notificationsKey });
    },
    onError: (error) => setMessage(error instanceof Error ? error.message : "Notification could not be marked as read."),
  });
  const unreadCount = notificationsQuery.data?.data.filter((notification) => !notification.readAt).length ?? 0;

  return (
    <div className="notification-menu">
      <button type="button" className="icon-button notification-button" aria-label={unreadCount ? `Notifications, ${unreadCount} unread` : "Notifications"} aria-expanded={open} aria-controls={`notifications-${organizationId}`} onClick={() => setOpen(!open)}>
        ♧{unreadCount > 0 && <i aria-hidden="true" />}
      </button>
      {open && <section className="notification-popover" id={`notifications-${organizationId}`} aria-label="Notification inbox">
        <div className="popover-heading"><h2>Notifications</h2><button type="button" className="text-button" onClick={() => setOpen(false)}>Close</button></div>
        {notificationsQuery.isPending && <p className="muted">Loading notifications…</p>}
        {notificationsQuery.isError && <p className="form-error" role="alert">Notifications couldn’t be loaded.</p>}
        {message && <p className="form-error" role="alert">{message}</p>}
        {notificationsQuery.data?.data.length === 0 && <p className="empty-inline">You’re all caught up.</p>}
        {notificationsQuery.data?.data.map((notification) => (
          <div className={`notification-row ${notification.readAt ? "" : "notification-unread"}`} key={notification.id}>
            <span>{notification.eventType.replace(/\./g, " ")}</span>
            {!notification.readAt && <button type="button" className="text-button" onClick={() => markRead.mutate(notification.id)} disabled={markRead.isPending}>Mark read</button>}
          </div>
        ))}
      </section>}
    </div>
  );
}

function WorkflowRulesSection({ organizationId, canManage }: { organizationId: string; canManage: boolean }) {
  const queryClient = useQueryClient();
  const [name, setName] = useState("");
  const [triggerStatus, setTriggerStatus] = useState<TaskStatus>("completed");
  const [actionStatus, setActionStatus] = useState<TaskStatus>("completed");
  const [message, setMessage] = useState("");
  const rulesKey = ["workflow-rules", organizationId];
  const rulesQuery = useQuery({
    queryKey: rulesKey,
    queryFn: () => apiRequest<ApiList<WorkflowRule>>(`/api/v1/organizations/${organizationId}/workflows/rules`),
  });
  const createRule = useMutation({
    mutationFn: () => apiRequest<{ data: WorkflowRule }>(
      `/api/v1/organizations/${organizationId}/workflows/rules`,
      { method: "POST", body: JSON.stringify({ name: name.trim(), triggerStatus, actionStatus }) },
    ),
    onSuccess: () => {
      setName("");
      setMessage("");
      void queryClient.invalidateQueries({ queryKey: rulesKey });
    },
    onError: (error) => setMessage(error instanceof Error ? error.message : "Workflow rule could not be created."),
  });
  return (
    <section className="teams-section" id="workflows" aria-labelledby="workflow-heading">
      <div className="section-heading"><div><p className="eyebrow">AUTOMATION</p><h2 id="workflow-heading">Workflow rules</h2></div><span className="result-count">{rulesQuery.data?.data.length ?? 0} rules</span></div>
      {canManage && <div className="team-create">
        <label className="sr-only" htmlFor={`workflow-name-${organizationId}`}>Rule name</label>
        <input id={`workflow-name-${organizationId}`} value={name} onChange={(event) => setName(event.target.value)} placeholder="Rule name…" maxLength={160} />
        <div className="workflow-controls">
          <label>When
            <select value={triggerStatus} onChange={(event) => setTriggerStatus(event.target.value as TaskStatus)}>
              {(["open", "in_progress", "completed", "cancelled"] as TaskStatus[]).map((status) => <option value={status} key={status}>{status.replace("_", " ")}</option>)}
            </select>
          </label>
          <label>Set status
            <select value={actionStatus} onChange={(event) => setActionStatus(event.target.value as TaskStatus)}>
              {(["open", "in_progress", "completed", "cancelled"] as TaskStatus[]).map((status) => <option value={status} key={status}>{status.replace("_", " ")}</option>)}
            </select>
          </label>
        </div>
        <button type="button" className="button button-primary" disabled={!name.trim() || createRule.isPending} onClick={() => createRule.mutate()}>Create rule</button>
      </div>}
      {message && <p className="form-error" role="alert">{message}</p>}
      {rulesQuery.data?.data.map((rule) => (
        <article className="team-card" key={rule.id}>
          <h3>{rule.name}</h3>
          <p>When {rule.triggerStatus.replace("_", " ")} → set {rule.actionStatus?.replace("_", " ") ?? "assignee"}</p>
        </article>
      ))}
    </section>
  );
}

export default function DashboardPage() {
  const { ready, authenticated, signOut } = useAuth();
  const router = useRouter();
  const [activeOrganization, setActiveOrganization] = useState("");
  const [projectName, setProjectName] = useState("");
  const [description, setDescription] = useState("");
  const [teamId, setTeamId] = useState("");
  const [notice, setNotice] = useState("");
  const queryClient = useQueryClient();
  const organizationsQuery = useQuery({
    queryKey: ["organizations"],
    queryFn: () => apiRequest<ApiList<Organization>>("/api/v1/organizations"),
    enabled: ready && authenticated,
  });

  useEffect(() => {
    if (ready && !authenticated) router.replace("/login");
  }, [ready, authenticated, router]);

  useEffect(() => {
    const first = organizationsQuery.data?.data[0];
    if (first && !activeOrganization) setActiveOrganization(first.id);
  }, [organizationsQuery.data, activeOrganization]);

  const projectsQuery = useQuery({
    queryKey: ["projects", activeOrganization],
    queryFn: () => apiRequest<ApiList<Project>>(`/api/v1/organizations/${activeOrganization}/projects`),
    enabled: Boolean(activeOrganization && authenticated),
  });
  const teamsQuery = useQuery({
    queryKey: ["teams", activeOrganization],
    queryFn: () => apiRequest<ApiList<Team>>(`/api/v1/organizations/${activeOrganization}/teams`),
    enabled: Boolean(activeOrganization && authenticated),
  });
  const createProject = useMutation({
    mutationFn: () => apiRequest<{ data: Project }>(`/api/v1/organizations/${activeOrganization}/projects`, {
      method: "POST",
      body: JSON.stringify({ name: projectName.trim(), description: description.trim() || null, teamId: teamId || null }),
    }),
    onSuccess: () => {
      setProjectName("");
      setDescription("");
      setTeamId("");
      setNotice("");
      void queryClient.invalidateQueries({ queryKey: ["projects", activeOrganization] });
    },
    onError: (error) => setNotice(error instanceof Error ? error.message : "Project could not be created."),
  });
  if (!ready || !authenticated) return <main className="loading-screen" aria-live="polite"><span className="brand-mark">W</span><p>Opening your workspace…</p></main>;
  const organization = organizationsQuery.data?.data.find((item) => item.id === activeOrganization);
  const role = organization?.role ?? "team_member";
  const canCreateProjects = role === "owner" || role === "project_manager";

  async function logout() {
    await signOut();
    router.replace("/login");
  }

  return (
    <main className="app-shell">
      <aside className="sidebar">
        <Link className="brand" href="/dashboard"><span className="brand-mark">W</span> worksphere</Link>
        <div className="workspace-switcher">
          <span className="workspace-avatar">{organization?.name.slice(0, 1).toUpperCase() ?? "W"}</span>
          <label htmlFor="organization-select" className="sr-only">Select organization</label>
          <select id="organization-select" value={activeOrganization} onChange={(event) => setActiveOrganization(event.target.value)}>
            {organizationsQuery.data?.data.map((item) => <option value={item.id} key={item.id}>{item.name}</option>)}
          </select>
          <span className="chevron" aria-hidden="true">⌄</span>
        </div>
        <nav className="side-nav" aria-label="Main navigation">
          <p className="nav-caption">WORKSPACE</p>
          <a className="nav-item active" href="#overview"><span aria-hidden="true">◫</span> Overview</a>
          <a className="nav-item" href="#projects"><span aria-hidden="true">▦</span> Projects</a>
          <a className="nav-item" href="#tasks"><span aria-hidden="true">☷</span> My tasks</a>
          <p className="nav-caption nav-caption-gap">MANAGE</p>
          <a className="nav-item" href="#team"><span aria-hidden="true">♧</span> People <span className="nav-role">{role.replace("_", " ")}</span></a>
          <a className="nav-item" href="#activity"><span aria-hidden="true">◷</span> Activity</a>
        </nav>
        <div className="sidebar-bottom">
          <div className="help-card"><span className="help-icon">?</span><div><strong>Need a hand?</strong><span>Find your way around.</span></div></div>
          <div className="profile-row"><span className="profile-avatar">{(organization?.name ?? "W").slice(0, 1).toUpperCase()}</span><div className="profile-name"><strong>{organization?.name ?? "Workspace"}</strong><span>{role.replace("_", " ")}</span></div><button type="button" className="icon-button" aria-label="Sign out" onClick={logout}>↗</button></div>
        </div>
      </aside>
      <section className="main-content">
        <header className="topbar">
          <div className="breadcrumb"><span>Workspace</span><span className="crumb-separator">/</span><strong>Overview</strong></div>
          <div className="top-actions"><span className="today-label">Today, {new Intl.DateTimeFormat("en", { month: "short", day: "numeric" }).format(new Date())}</span>{activeOrganization && <NotificationsMenu organizationId={activeOrganization} />}<button className="mobile-signout" onClick={logout}>Sign out</button></div>
        </header>
        <div className="page-content" id="overview">
          <div className="welcome-row">
            <div><p className="eyebrow">YOUR WORKSPACE</p><h1>Good things are in motion.</h1><p className="muted">Here’s a little clarity on what your team is working on.</p></div>
            <div className="welcome-decoration" aria-hidden="true"><span>✳</span><i /><b /></div>
          </div>
          {organizationsQuery.isError && <div className="error-banner" role="alert">Your organizations could not be loaded. Please reload the page.</div>}
          {organizationsQuery.isPending && <div className="loading-card">Loading your workspace…</div>}
          <div className="stats-grid" aria-label="Workspace summary">
            <article className="stat-card"><div className="stat-top"><span className="stat-icon mint">▦</span><span className="stat-trend">ACTIVE</span></div><p>Projects</p><strong>{projectsQuery.data?.data.length ?? "—"}</strong><span className="stat-foot">in this workspace</span></article>
            <article className="stat-card"><div className="stat-top"><span className="stat-icon lavender">☷</span><span className="stat-trend">FOCUS</span></div><p>Team role</p><strong className="stat-role">{role.replace("_", " ")}</strong><span className="stat-foot">your access level</span></article>
            <article className="stat-card stat-card-accent"><div className="stat-top"><span className="stat-icon peach">✦</span><span className="stat-trend">THIS WEEK</span></div><p>Small steps add up</p><strong className="stat-role">Keep momentum</strong><span className="stat-foot">one task at a time</span></article>
          </div>
          <div className="section-heading" id="projects"><div><p className="eyebrow">YOUR TEAM’S WORK</p><h2>Projects</h2></div><span className="result-count">{projectsQuery.data?.data.length ?? 0} projects</span></div>
          {canCreateProjects && <form className="project-create" onSubmit={(event) => { event.preventDefault(); if (projectName.trim()) createProject.mutate(); }}>
            <div className="project-create-fields">
              <label className="sr-only" htmlFor="project-name">Project name</label>
              <input id="project-name" placeholder="Give a new project a name…" maxLength={160} value={projectName} onChange={(event) => setProjectName(event.target.value)} />
              <label className="sr-only" htmlFor="project-description">Project description</label>
              <input id="project-description" placeholder="A short description (optional)" maxLength={5000} value={description} onChange={(event) => setDescription(event.target.value)} />
              <label className="sr-only" htmlFor="project-team">Project team</label>
              <select id="project-team" value={teamId} onChange={(event) => setTeamId(event.target.value)}>
                <option value="">No team</option>
                {teamsQuery.data?.data.map((team) => <option value={team.id} key={team.id}>{team.name}</option>)}
              </select>
            </div>
            <button className="button button-primary" disabled={createProject.isPending || !projectName.trim()} type="submit">{createProject.isPending ? "Creating…" : "＋ New project"}</button>
          </form>}
          {notice && <p className="form-error" role="alert">{notice}</p>}
          {projectsQuery.isPending && <div className="loading-card">Gathering your projects…</div>}
          {projectsQuery.isError && <div className="error-banner" role="alert">Projects couldn’t be loaded. Check your connection and try again.</div>}
          {projectsQuery.data?.data.length === 0 && <div className="empty-state"><span className="empty-symbol">✳</span><h3>A fresh start, full of possibility.</h3><p>{canCreateProjects ? "Create your first project and give your team a place to begin." : "Your project list will appear here once you’re invited to one."}</p></div>}
          <div id="tasks">
            {projectsQuery.data?.data.map((project) => <TaskList key={project.id} organizationId={activeOrganization} project={project} canManageProjects={canCreateProjects} />)}
          </div>
          {organization && <TeamsSection organizationId={activeOrganization} canManageTeams={canCreateProjects} />}
          {organization && <WorkflowRulesSection organizationId={activeOrganization} canManage={canCreateProjects} />}
        </div>
        <footer className="page-footer"><span>MADE FOR MOMENTUM</span><span>WorkSphere <i>·</i> Your team, in sync</span></footer>
      </section>
    </main>
  );
}
