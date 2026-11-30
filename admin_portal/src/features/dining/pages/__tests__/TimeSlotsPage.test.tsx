import { screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import * as authApi from "@/features/auth/api/authApi";
import type * as DiningApi from "@/features/dining/api/diningApi";
import { fetchSlotOverview } from "@/features/dining/api/diningApi";
import type { SlotOverview } from "@/features/dining/types";
import { activeBranchStore } from "@/services/branch-store";
import { renderApp, testAdmin } from "@/test/renderApp";
import { todayIn } from "@/utils/datetime";

// Navigating loads the lazy Reservations route, which can be slow under parallel test load.
const ROUTE_TIMEOUT = { timeout: 5000 };

vi.mock("@/features/auth/api/authApi", async (importOriginal) => {
  const actual = await importOriginal<typeof authApi>();
  return { ...actual, restoreSession: vi.fn(), logout: vi.fn(), login: vi.fn() };
});
vi.mock("@/features/dining/api/diningApi", async (importOriginal) => ({
  ...(await importOriginal<typeof DiningApi>()),
  fetchSlotOverview: vi.fn(),
}));

const slot = (
  start: string,
  end: string,
  booked: number,
  status: "open" | "full" | "overbooked",
  passed = false,
) => ({
  start_at: start,
  end_at: end,
  booked_guests: booked,
  total_seats: 20,
  reservations: Math.ceil(booked / 2),
  status,
  passed,
});

const overview: SlotOverview = {
  date: "2026-12-01",
  closed: false,
  total_seats: 20,
  slot_interval_minutes: 30,
  slots: [
    slot("2026-12-01T11:30:00Z", "2026-12-01T12:00:00Z", 4, "open", true),
    slot("2026-12-01T12:00:00Z", "2026-12-01T12:30:00Z", 18, "open"),
    slot("2026-12-01T12:30:00Z", "2026-12-01T13:00:00Z", 20, "full"),
    slot("2026-12-01T13:00:00Z", "2026-12-01T13:30:00Z", 24, "overbooked"),
  ],
};

function rowFor(name: RegExp) {
  return screen.getByRole("row", { name });
}

describe("TimeSlotsPage", () => {
  beforeEach(() => {
    vi.mocked(authApi.restoreSession).mockResolvedValue(testAdmin);
    vi.mocked(fetchSlotOverview).mockResolvedValue(overview);
  });
  afterEach(() => {
    vi.clearAllMocks();
    activeBranchStore.clear();
  });

  it("loads today's slots in the branch time zone by default", async () => {
    renderApp("/tables/time-slots");
    await screen.findByRole("table");
    expect(fetchSlotOverview).toHaveBeenCalledWith(todayIn("Europe/London"));
  });

  it("renders booked vs total seats with status per slot", async () => {
    renderApp("/tables/time-slots?date=2026-12-01");
    await screen.findByRole("table", { name: /Time slots for Tuesday, 1 December 2026/ });
    expect(fetchSlotOverview).toHaveBeenCalledWith("2026-12-01");

    const open = rowFor(/^12:00 – 12:30/);
    expect(open).toHaveTextContent("18 / 20 seats");
    expect(within(open).getByText("Open")).toBeVisible();
    expect(within(open).queryByRole("link", { name: /Force override/ })).not.toBeInTheDocument();

    const full = rowFor(/^12:30 – 13:00/);
    expect(within(full).getByText("Full")).toBeVisible();
    const over = rowFor(/^13:00 – 13:30/);
    expect(over).toHaveTextContent("24 / 20 seats");
    expect(within(over).getByText("Overbooked")).toBeVisible();

    const passed = rowFor(/^11:30 – 12:00/);
    expect(passed).toHaveTextContent("Passed");
    expect(passed.className).toContain("opacity");
  });

  it("navigates to guests, manual add and force override", async () => {
    const { user, router } = renderApp("/tables/time-slots?date=2026-12-01");
    await screen.findByRole("table");

    await user.click(within(rowFor(/^12:00 – 12:30/)).getByRole("link", { name: /View guests/ }));
    await waitFor(() => {
      expect(router.state.location.pathname).toBe("/reservations/all");
    }, ROUTE_TIMEOUT);
    expect(router.state.location.search).toBe("?date=2026-12-01&time=12:00");

    await router.navigate("/tables/time-slots?date=2026-12-01");
    const open = await screen.findByRole("row", { name: /^12:00 – 12:30/ });
    expect(within(open).getByRole("link", { name: /Manual add/ })).toHaveAttribute(
      "href",
      `/reservations/all?new=1&start=${encodeURIComponent("2026-12-01T12:00:00Z")}`,
    );

    await router.navigate("/tables/time-slots?date=2026-12-01");
    const full = await screen.findByRole("row", { name: /^12:30 – 13:00/ });
    expect(within(full).getByRole("link", { name: /Force override/ })).toHaveAttribute(
      "href",
      `/reservations/all?new=1&override=1&start=${encodeURIComponent("2026-12-01T12:30:00Z")}`,
    );
  });

  it("moves between days", async () => {
    const { user, router } = renderApp("/tables/time-slots?date=2026-12-01");
    await screen.findByRole("table");
    await user.click(screen.getByRole("button", { name: "Next day" }));
    await waitFor(() => {
      expect(fetchSlotOverview).toHaveBeenCalledWith("2026-12-02");
    });
    expect(router.state.location.search).toBe("?date=2026-12-02");
    await user.click(screen.getByRole("button", { name: "Previous day" }));
    await user.click(screen.getByRole("button", { name: "Previous day" }));
    await waitFor(() => {
      expect(fetchSlotOverview).toHaveBeenCalledWith("2026-11-30");
    });
  });

  it("shows a closed day", async () => {
    vi.mocked(fetchSlotOverview).mockResolvedValue({ ...overview, closed: true, slots: [] });
    renderApp("/tables/time-slots?date=2026-12-25");
    expect(await screen.findByText("Closed on this day")).toBeVisible();
  });
});
