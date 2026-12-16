import { screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import * as authApi from "@/features/auth/api/authApi";
import * as staffApi from "@/features/staff/api/staffApi";
import type { Role, StaffMember } from "@/features/staff/api/staffApi";
import { gloucestershire, redhill } from "@/test/fixtures";
import { renderApp, staffWith, testAdmin } from "@/test/renderApp";

vi.mock("@/features/auth/api/authApi", async (importOriginal) => ({
  ...(await importOriginal<typeof authApi>()),
  restoreSession: vi.fn(),
  fetchCurrentUser: vi.fn(),
  changePassword: vi.fn(),
  logout: vi.fn(),
}));
vi.mock("@/features/staff/api/staffApi", () => ({
  fetchCatalogue: vi.fn(),
  fetchRoles: vi.fn(),
  saveRole: vi.fn(),
  deleteRole: vi.fn(),
  fetchStaff: vi.fn(),
  fetchStaffOptions: vi.fn(),
  createStaff: vi.fn(),
  updateStaff: vi.fn(),
  setStaffAccess: vi.fn(),
  setStaffActive: vi.fn(),
  resetStaffPassword: vi.fn(),
}));

const waiter: Role = {
  id: "role-waiter",
  name: "Waiter",
  description: "",
  scope: "branch",
  is_system: false,
  grants_all: false,
  permissions: ["orders.view_orders"],
  people: 1,
  editable: true,
};
const sam: StaffMember = {
  id: "sam",
  full_name: "Sam Lee",
  email: "sam@example.com",
  phone: "",
  is_active: true,
  is_superuser: false,
  must_change_password: false,
  last_login: null,
  access: [
    {
      role: { id: waiter.id, name: waiter.name },
      branch: { id: gloucestershire.id, name: gloucestershire.name },
      revocable: true,
    },
  ],
  has_other_access: false,
  is_self: false,
  manageable: true,
};
const roleOption = { id: waiter.id, name: waiter.name, description: "" };

beforeEach(() => {
  vi.mocked(authApi.fetchCurrentUser).mockResolvedValue(testAdmin);
  vi.mocked(staffApi.fetchRoles).mockResolvedValue([waiter]);
  vi.mocked(staffApi.fetchStaff).mockResolvedValue([sam]);
  vi.mocked(staffApi.fetchStaffOptions).mockResolvedValue({
    branches: [gloucestershire, redhill].map((b) => ({
      id: b.id,
      name: b.name,
      roles: [roleOption],
    })),
    all_branches: [],
  });
  const base = { description: "", central: false, grantable: true };
  vi.mocked(staffApi.fetchCatalogue).mockResolvedValue([
    {
      key: "orders",
      label: "Online orders",
      permissions: [
        { ...base, code: "orders.view_orders", label: "View orders", requires: [] },
        {
          ...base,
          code: "orders.accept_orders",
          label: "Accept or reject",
          requires: ["orders.view_orders"],
        },
      ],
    },
  ]);
});
afterEach(() => {
  vi.clearAllMocks();
});

describe("permissions in the portal", () => {
  it("shows only the allowed menu and moves on from a dashboard they can't open", async () => {
    vi.mocked(authApi.restoreSession).mockResolvedValue(staffWith("staff.view_staff"));
    const { router } = renderApp("/");

    expect(await screen.findByRole("heading", { name: "Staff" })).toBeVisible();
    expect(router.state.location.pathname).toBe("/users/admins");
    const nav = screen.getByRole("navigation", { name: "Admin navigation" });
    expect(within(nav).getByRole("link", { name: "Staff" })).toBeVisible();
    expect(within(nav).queryByText("Roles")).not.toBeInTheDocument();
    expect(within(nav).queryByText("Order Management")).not.toBeInTheDocument();
    // can look, not change
    expect(await screen.findByText("Sam Lee")).toBeVisible();
    expect(screen.queryByRole("button", { name: "Add staff member" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Sam Lee/ })).not.toBeInTheDocument();
  });

  it("refuses a page opened by its address", async () => {
    vi.mocked(authApi.restoreSession).mockResolvedValue(staffWith("orders.view_orders"));
    renderApp("/users/roles");

    expect(await screen.findByText("You don't have access to this page")).toBeVisible();
    expect(staffApi.fetchRoles).not.toHaveBeenCalled();
  });

  it("uses the permissions of the selected branch", async () => {
    vi.mocked(authApi.restoreSession).mockResolvedValue({
      ...staffWith(),
      access: {
        central: [],
        branches: {
          [gloucestershire.id]: { permissions: [], roles: [] },
          [redhill.id]: { permissions: ["staff.view_staff"], roles: ["Manager"] },
        },
      },
    });
    const { user } = renderApp("/users/admins");
    expect(await screen.findByText("You don't have access to this page")).toBeVisible();

    const sidebar = screen.getByRole("complementary", { name: "Sidebar" });
    await user.click(within(sidebar).getByRole("button", { name: /Change branch$/ }));
    await user.click(screen.getByRole("menuitemradio", { name: /Redhill/ }));
    expect(await screen.findByText("Sam Lee")).toBeVisible();
  });

  it("asks for a new password before anything else when it is temporary", async () => {
    vi.mocked(authApi.restoreSession).mockResolvedValue({
      ...testAdmin,
      must_change_password: true,
    });
    vi.mocked(authApi.changePassword).mockResolvedValue();
    const { user } = renderApp("/users/admins");

    expect(await screen.findByRole("heading", { name: "Choose your own password" })).toBeVisible();
    await user.type(screen.getByLabelText("Current password"), "temporary-1");
    await user.type(screen.getByLabelText("New password"), "my-own-secret-9");
    await user.type(screen.getByLabelText("Repeat new password"), "my-own-secret-9");
    await user.click(screen.getByRole("button", { name: "Save new password" }));

    expect(await screen.findByText("Sam Lee")).toBeVisible();
    expect(authApi.changePassword).toHaveBeenCalledWith({
      current_password: "temporary-1",
      new_password: "my-own-secret-9",
    });
  });
});

describe("staff and roles", () => {
  beforeEach(() => {
    vi.mocked(authApi.restoreSession).mockResolvedValue(testAdmin);
  });

  it("gives a person a role at a second branch", async () => {
    const { user } = renderApp("/users/admins");
    await user.click(await screen.findByRole("button", { name: "Change access for Sam Lee" }));
    const dialog = screen.getByRole("dialog");
    expect(
      await within(dialog).findByRole("checkbox", { name: "Waiter at Gloucestershire" }),
    ).toBeChecked();
    await user.click(within(dialog).getByRole("checkbox", { name: "Waiter at Redhill" }));
    await user.click(within(dialog).getByRole("button", { name: "Save access" }));

    await waitFor(() => {
      expect(staffApi.setStaffAccess).toHaveBeenCalledWith("sam", [
        { role: waiter.id, branch: gloucestershire.id },
        { role: waiter.id, branch: redhill.id },
      ]);
    });
  });

  it("adds what a permission needs, and removes what needs it", async () => {
    const { user } = renderApp("/users/roles");
    await user.click(await screen.findByRole("button", { name: "New role" }));
    const dialog = screen.getByRole("dialog");
    const view = within(dialog).getByRole("checkbox", { name: /View orders/ });
    const accept = within(dialog).getByRole("checkbox", { name: /Accept or reject/ });
    await user.click(accept);
    expect(view).toBeChecked();
    await user.click(view);
    expect(accept).not.toBeChecked();

    await user.click(accept);
    await user.type(within(dialog).getByLabelText("Role name"), "Order clerk");
    await user.click(within(dialog).getByRole("button", { name: "Create role" }));
    await waitFor(() => {
      expect(staffApi.saveRole).toHaveBeenCalledWith(null, {
        name: "Order clerk",
        description: "",
        scope: "branch",
        permissions: ["orders.accept_orders", "orders.view_orders"],
      });
    });
  });
});
