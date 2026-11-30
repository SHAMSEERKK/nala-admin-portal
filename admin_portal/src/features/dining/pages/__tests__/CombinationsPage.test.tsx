import { screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import * as authApi from "@/features/auth/api/authApi";
import type * as DiningApi from "@/features/dining/api/diningApi";
import {
  createCombination,
  deleteCombination,
  fetchCombinations,
  fetchTableAvailability,
  fetchTables,
  updateCombination,
} from "@/features/dining/api/diningApi";
import type { Combination } from "@/features/dining/types";
import { apiError, conflict, paginated, table } from "@/features/dining/pages/__tests__/test-utils";
import { activeBranchStore } from "@/services/branch-store";
import { renderApp, testAdmin } from "@/test/renderApp";

// Navigating loads the lazy Reservations route, which can be slow under parallel test load.
const ROUTE_TIMEOUT = { timeout: 5000 };

vi.mock("@/features/auth/api/authApi", async (importOriginal) => {
  const actual = await importOriginal<typeof authApi>();
  return { ...actual, restoreSession: vi.fn(), logout: vi.fn(), login: vi.fn() };
});
vi.mock("@/features/dining/api/diningApi", async (importOriginal) => ({
  ...(await importOriginal<typeof DiningApi>()),
  fetchCombinations: vi.fn(),
  fetchTables: vi.fn(),
  fetchTableAvailability: vi.fn(),
  createCombination: vi.fn(),
  updateCombination: vi.fn(),
  deleteCombination: vi.fn(),
}));

const t1 = table({ id: "t1", code: "T1", max_capacity: 4 });
const t2 = table({ id: "t2", code: "T2", max_capacity: 2 });
const t9 = table({ id: "t9", code: "T9", max_capacity: 6, combinable: false });

const combo: Combination = {
  id: "c1",
  name: "T1 + T2",
  capacity: 5,
  min_capacity: 3,
  priority: 10,
  is_active: true,
  tables: [
    { id: "t1", code: "T1", max_capacity: 4 },
    { id: "t2", code: "T2", max_capacity: 2 },
  ],
  seats_sum: 6,
};
const combo2: Combination = { ...combo, id: "c2", name: "Window pair", capacity: 6, priority: 20 };

describe("CombinationsPage", () => {
  beforeEach(() => {
    vi.mocked(authApi.restoreSession).mockResolvedValue(testAdmin);
    vi.mocked(fetchCombinations).mockResolvedValue([combo2, combo]);
    vi.mocked(fetchTables).mockResolvedValue(paginated([t1, t2, t9]));
    vi.mocked(fetchTableAvailability).mockResolvedValue({
      start_at: "2026-11-29T12:00:00Z",
      end_at: "2026-11-29T13:30:00Z",
      release_at: "2026-11-29T13:45:00Z",
      allocation_strategy: "single_table_priority",
      suggested: null,
      tables: [],
      combinations: [
        {
          id: "c1",
          name: "T1 + T2",
          capacity: 5,
          tables: ["T1", "T2"],
          fits: true,
          free: true,
          reason: null,
        },
        {
          id: "c2",
          name: "Window pair",
          capacity: 6,
          tables: ["T1", "T2"],
          fits: true,
          free: false,
          reason: "T1 not free",
        },
      ],
    });
  });
  afterEach(() => {
    vi.clearAllMocks();
    activeBranchStore.clear();
  });

  it("shows combinations with members, capacity note and live availability", async () => {
    renderApp("/tables/combinations");
    const list = await screen.findByRole("list", { name: "Combinations" });
    const cards = within(list).getAllByRole("listitem");
    expect(cards[0]).toHaveTextContent("T1 + T2");
    expect(cards[0]).toHaveTextContent("Effective seating differs from the sum of tables (6).");
    expect(await within(cards[0] as HTMLElement).findByText("Free now")).toBeVisible();
    expect(cards[1]).toHaveTextContent("Window pair");
    expect(cards[1]).not.toHaveTextContent("Effective seating differs");
    expect(await within(cards[1] as HTMLElement).findByText("In use")).toBeVisible();
    expect(fetchTableAvailability).toHaveBeenCalledWith(expect.objectContaining({ guests: 1 }));
  });

  it("toggles a combination active state", async () => {
    vi.mocked(updateCombination).mockResolvedValue({ ...combo, is_active: false });
    const { user } = renderApp("/tables/combinations");
    await user.click(await screen.findByRole("switch", { name: "Active: T1 + T2" }));
    await waitFor(() => {
      expect(updateCombination).toHaveBeenCalledWith("c1", { is_active: false });
    });
  });

  it("creates a combination from combinable tables, prefilling capacity", async () => {
    vi.mocked(createCombination).mockResolvedValue(combo);
    const { user } = renderApp("/tables/combinations");
    await user.click(await screen.findByRole("button", { name: "Add combination" }));
    const dialog = await screen.findByRole("dialog", { name: "Add combination" });

    const nonCombinable = await within(dialog).findByRole("checkbox", { name: /T9/ });
    expect(nonCombinable).toBeDisabled();
    expect(within(dialog).getByText("Not combinable")).toBeVisible();

    await user.type(within(dialog).getByLabelText("Name"), "Corner");
    await user.click(within(dialog).getByRole("checkbox", { name: /T1/ }));
    await user.click(within(dialog).getByRole("button", { name: "Add combination" }));
    expect(within(dialog).getByText("Select at least two tables.")).toBeVisible();
    expect(createCombination).not.toHaveBeenCalled();

    await user.click(within(dialog).getByRole("checkbox", { name: /T2/ }));
    expect(within(dialog).getByLabelText("Capacity")).toHaveValue(6);
    await user.clear(within(dialog).getByLabelText("Priority"));
    await user.type(within(dialog).getByLabelText("Priority"), "5");
    await user.click(within(dialog).getByRole("button", { name: "Add combination" }));

    await waitFor(() => {
      expect(createCombination).toHaveBeenCalledWith({
        name: "Corner",
        tables: ["t1", "t2"],
        capacity: 6,
        min_capacity: 1,
        priority: 5,
        is_active: true,
      });
    });
  });

  it("shows duplicate_combination inline without closing", async () => {
    vi.mocked(updateCombination).mockRejectedValue(
      apiError(422, {
        detail: "A combination with exactly these tables already exists.",
        code: "duplicate_combination",
      }),
    );
    const { user } = renderApp("/tables/combinations");
    await user.click(await screen.findByRole("button", { name: "Edit T1 + T2" }));
    const dialog = await screen.findByRole("dialog", { name: "Edit T1 + T2" });
    await within(dialog).findByRole("checkbox", { name: /T1/ });
    await user.click(within(dialog).getByRole("button", { name: "Save changes" }));

    expect(
      await within(dialog).findByText("A combination with exactly these tables already exists."),
    ).toBeVisible();
    expect(updateCombination).toHaveBeenCalledWith("c1", {
      name: "T1 + T2",
      tables: ["t1", "t2"],
      capacity: 5,
      min_capacity: 3,
      priority: 10,
      is_active: true,
    });
  });

  it("shows conflicting reservations when a combination in use is deleted", async () => {
    vi.mocked(deleteCombination).mockRejectedValue(
      apiError(409, {
        detail:
          "This combination has upcoming reservations. Deactivate it instead, or reassign them.",
        code: "combination_in_use",
        conflicts: [conflict],
      }),
    );
    const { user, router } = renderApp("/tables/combinations");
    await user.click(await screen.findByRole("button", { name: "Delete T1 + T2" }));
    const dialog = await screen.findByRole("dialog", { name: "Delete T1 + T2?" });
    await user.click(within(dialog).getByRole("button", { name: "Delete" }));

    expect(await within(dialog).findByText("NR-1001")).toBeVisible();
    expect(within(dialog).getByText(/This combination has upcoming reservations/)).toBeVisible();

    await user.click(within(dialog).getByRole("button", { name: "Open" }));
    await waitFor(() => {
      expect(router.state.location.pathname).toBe("/reservations/all");
    }, ROUTE_TIMEOUT);
    expect(router.state.location.search).toBe("?open=res-1");
  });
});
