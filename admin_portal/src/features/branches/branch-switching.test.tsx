import { screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import * as authApi from "@/features/auth/api/authApi";
import { fetchAccessibleBranches } from "@/features/branches/api/branchesApi";
import { fetchDashboardSummary } from "@/features/dashboard/api/dashboardApi";
import { activeBranchStore } from "@/services/branch-store";
import { gloucestershire, redhill } from "@/test/fixtures";
import { renderApp, testAdmin } from "@/test/renderApp";

vi.mock("@/features/auth/api/authApi", async (importOriginal) => {
  const actual = await importOriginal<typeof authApi>();
  return { ...actual, restoreSession: vi.fn(), logout: vi.fn(), login: vi.fn() };
});

const storageKey = `rms.activeBranch.${testAdmin.id}`;

async function openSelector(user: ReturnType<typeof renderApp>["user"]) {
  const sidebar = screen.getByRole("complementary", { name: "Sidebar" });
  await user.click(within(sidebar).getByRole("button", { name: /^Branch: .*Change branch$/ }));
  return screen.getByRole("menu", { name: "Select branch" });
}

describe("branch selection", () => {
  beforeEach(() => {
    vi.mocked(authApi.restoreSession).mockResolvedValue(testAdmin);
    vi.mocked(authApi.logout).mockResolvedValue();
  });
  afterEach(() => {
    vi.clearAllMocks();
    activeBranchStore.clear();
  });

  it("selects the first branch by default and loads its dashboard", async () => {
    renderApp("/");

    expect(
      await screen.findByText("Here's what's happening at Gloucestershire today."),
    ).toBeInTheDocument();
    expect(activeBranchStore.get()).toBe(gloucestershire.id);
    expect(fetchDashboardSummary).toHaveBeenCalled();
  });

  it("restores the branch the admin chose last time", async () => {
    window.localStorage.setItem(storageKey, redhill.id);

    renderApp("/");

    expect(await screen.findByText("Here's what's happening at Redhill today.")).toBeVisible();
    expect(activeBranchStore.get()).toBe(redhill.id);
  });

  it("falls back to the first branch when the remembered one is no longer accessible", async () => {
    window.localStorage.setItem(storageKey, "00000000-0000-0000-0000-000000000000");

    renderApp("/");

    expect(
      await screen.findByText("Here's what's happening at Gloucestershire today."),
    ).toBeVisible();
  });

  it("switching branch updates the whole portal and refetches branch data", async () => {
    const { user } = renderApp("/");
    await screen.findByText("Here's what's happening at Gloucestershire today.");
    const callsBefore = vi.mocked(fetchDashboardSummary).mock.calls.length;

    const menu = await openSelector(user);
    expect(within(menu).getByRole("menuitemradio", { name: /Gloucestershire/ })).toHaveAttribute(
      "aria-checked",
      "true",
    );
    await user.click(within(menu).getByRole("menuitemradio", { name: /Redhill/ }));

    expect(await screen.findByText("Here's what's happening at Redhill today.")).toBeVisible();
    expect(screen.getByText("Redhill, Surrey")).toBeInTheDocument();
    expect(activeBranchStore.get()).toBe(redhill.id);
    expect(vi.mocked(fetchDashboardSummary).mock.calls.length).toBeGreaterThan(callsBefore);
    expect(window.localStorage.getItem(storageKey)).toBe(redhill.id);
    expect(screen.queryByRole("menu", { name: "Select branch" })).not.toBeInTheDocument();
  });

  it("module pages reflect the selected branch", async () => {
    window.localStorage.setItem(storageKey, redhill.id);

    // a module page that is still a placeholder (Orders, Menu, Settings and Inventory are built)
    renderApp("/audit-logs");

    const heading = await screen.findByRole("heading", { level: 1, name: "Audit Logs" });
    expect(heading).toBeVisible();
    expect(screen.getByText("Redhill", { selector: "strong" })).toBeInTheDocument();
  });

  it("supports keyboard selection in the branch menu", async () => {
    const { user } = renderApp("/");
    await screen.findByText("Here's what's happening at Gloucestershire today.");

    await openSelector(user);
    await waitFor(() => {
      expect(screen.getByRole("menuitemradio", { name: /Gloucestershire/ })).toHaveFocus();
    });
    await user.keyboard("{ArrowDown}{Enter}");

    expect(await screen.findByText("Here's what's happening at Redhill today.")).toBeVisible();
  });

  it("shows a no-access screen when the admin has no branches", async () => {
    vi.mocked(fetchAccessibleBranches).mockResolvedValue([]);

    renderApp("/");

    expect(await screen.findByRole("heading", { name: "No branch access yet" })).toBeVisible();
    expect(fetchDashboardSummary).not.toHaveBeenCalled();
  });

  it("clears the branch context on sign out", async () => {
    const { user } = renderApp("/");
    await screen.findByText("Here's what's happening at Gloucestershire today.");

    await user.click(screen.getByRole("button", { name: /account menu/i }));
    await user.click(screen.getByRole("menuitem", { name: "Sign out" }));

    await screen.findByRole("heading", { name: "Welcome back" });
    expect(activeBranchStore.get()).toBeNull();
  });
});
