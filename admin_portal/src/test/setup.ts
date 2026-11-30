import "@testing-library/jest-dom/vitest";
import { cleanup, configure } from "@testing-library/react";
import { afterEach, beforeEach, vi } from "vitest";

import type * as BranchesApi from "@/features/branches/api/branchesApi";
import type * as DashboardApi from "@/features/dashboard/api/dashboardApi";
import { testBranches, testSummaryFor } from "@/test/fixtures";

// Lazy-loaded routes can take longer than the 1 s default under a parallel full run.
configure({ asyncUtilTimeout: 5000 });

// Default server responses for branch and dashboard data. Tests that care override
// them with vi.mocked(fetchAccessibleBranches).mockResolvedValue(...).
vi.mock("@/features/branches/api/branchesApi", async (importOriginal) => {
  const actual = await importOriginal<typeof BranchesApi>();
  return { ...actual, fetchAccessibleBranches: vi.fn() };
});
vi.mock("@/features/dashboard/api/dashboardApi", async (importOriginal) => {
  const actual = await importOriginal<typeof DashboardApi>();
  return { ...actual, fetchDashboardSummary: vi.fn() };
});

beforeEach(async () => {
  const branches = await import("@/features/branches/api/branchesApi");
  const dashboard = await import("@/features/dashboard/api/dashboardApi");
  const { activeBranchStore } = await import("@/services/branch-store");
  vi.mocked(branches.fetchAccessibleBranches).mockResolvedValue(testBranches);
  vi.mocked(dashboard.fetchDashboardSummary).mockImplementation(() =>
    Promise.resolve(testSummaryFor(activeBranchStore.get())),
  );
  try {
    window.localStorage.clear();
  } catch {
    // ignore
  }
});

afterEach(() => {
  cleanup();
});
