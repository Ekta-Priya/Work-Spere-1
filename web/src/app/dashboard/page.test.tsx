import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import DashboardPage from "./page";

const mocks = vi.hoisted(() => ({
  apiRequest: vi.fn(),
  replace: vi.fn(),
  signOut: vi.fn(),
}));

vi.mock("@/lib/api", () => ({ apiRequest: mocks.apiRequest }));
vi.mock("../providers", () => ({
  useAuth: () => ({ ready: true, authenticated: true, signOut: mocks.signOut }),
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ replace: mocks.replace }) }));

const organization = { id: "org-1", name: "Example", role: "owner" as const };
const member = { userId: "user-1", email: "member@example.test", displayName: "Team Member", role: "team_member" as const };
const team = {
  id: "team-1",
  organizationId: organization.id,
  name: "Design",
  createdAt: "2025-01-01T00:00:00.000Z",
  members: [member],
};

function renderDashboard() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false, refetchOnWindowFocus: false } },
  });
  return render(<QueryClientProvider client={queryClient}><DashboardPage /></QueryClientProvider>);
}

describe("dashboard team and notification controls", () => {
  afterEach(() => cleanup());

  beforeEach(() => {
    mocks.apiRequest.mockReset();
    mocks.replace.mockReset();
    mocks.signOut.mockReset();
    mocks.apiRequest.mockImplementation(async (path: string, init?: RequestInit) => {
      if (path === "/api/v1/organizations") return { data: [organization] };
      if (path === `/api/v1/organizations/${organization.id}/projects` && init?.method === "POST") {
        return { data: { id: "project-1", organizationId: organization.id, teamId: team.id, name: "Launch", description: null, createdAt: "" } };
      }
      if (path === `/api/v1/organizations/${organization.id}/teams` && init?.method === "POST") {
        return { data: team };
      }
      if (path === `/api/v1/organizations/${organization.id}/projects`) return { data: [] };
      if (path === `/api/v1/organizations/${organization.id}/teams`) return { data: [team] };
      if (path === `/api/v1/organizations/${organization.id}/members`) return { data: [member] };
      if (path === `/api/v1/organizations/${organization.id}/notifications`) return { data: [] };
      if (path.endsWith("/notifications/notification-1/read") && init?.method === "PATCH") return { data: {} };
      return { data: [] };
    });
  });

  it("creates a project with its selected team", async () => {
    renderDashboard();
    await screen.findByLabelText("Project name");
    await screen.findByRole("option", { name: "Design" });
    fireEvent.change(screen.getByLabelText("Project name"), { target: { value: "Launch" } });
    fireEvent.change(screen.getByLabelText("Project team"), { target: { value: team.id } });
    fireEvent.submit(screen.getByLabelText("Project name").closest("form")!);

    await waitFor(() => {
      expect(mocks.apiRequest).toHaveBeenCalledWith(
        `/api/v1/organizations/${organization.id}/projects`,
        expect.objectContaining({
          method: "POST",
          body: JSON.stringify({ name: "Launch", description: null, teamId: team.id }),
        }),
      );
    });
  });

  it("creates teams with selected organization members", async () => {
    renderDashboard();
    await screen.findByRole("heading", { name: "Teams" });
    fireEvent.change(screen.getByLabelText("Team name"), { target: { value: "Design" } });
    fireEvent.change(screen.getByLabelText("Team members"), { target: { value: member.userId } });
    fireEvent.submit(screen.getByLabelText("Team name").closest("form")!);

    await waitFor(() => {
      expect(mocks.apiRequest).toHaveBeenCalledWith(
        `/api/v1/organizations/${organization.id}/teams`,
        expect.objectContaining({
          method: "POST",
          body: JSON.stringify({ name: "Design", memberIds: [member.userId] }),
        }),
      );
    });
  });

  it("opens the inbox and marks a notification as read", async () => {
    mocks.apiRequest.mockImplementation(async (path: string, init?: RequestInit) => {
      if (path === "/api/v1/organizations") return { data: [organization] };
      if (path === `/api/v1/organizations/${organization.id}/projects`) return { data: [] };
      if (path === `/api/v1/organizations/${organization.id}/teams`) return { data: [] };
      if (path === `/api/v1/organizations/${organization.id}/notifications`) {
        return { data: [{ id: "notification-1", organizationId: organization.id, userId: "user-1", eventType: "task.assigned", payload: {}, readAt: null, createdAt: "" }] };
      }
      if (path.endsWith("/notifications/notification-1/read") && init?.method === "PATCH") return { data: {} };
      return { data: [] };
    });
    renderDashboard();
    fireEvent.click(await screen.findByRole("button", { name: "Notifications" }));
    fireEvent.click(await screen.findByRole("button", { name: "Mark read" }));

    await waitFor(() => expect(mocks.apiRequest).toHaveBeenCalledWith(
      `/api/v1/organizations/${organization.id}/notifications/notification-1/read`,
      expect.objectContaining({ method: "PATCH" }),
    ));
  });
});
