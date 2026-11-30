import { screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import * as authApi from "@/features/auth/api/authApi";
import type * as DiningApi from "@/features/dining/api/diningApi";
import { fetchWeeklyHours, saveWeeklyHours } from "@/features/dining/api/diningApi";
import type { ScheduleConflict, ScheduleImpact } from "@/features/dining/types";
import { activeBranchStore } from "@/services/branch-store";
import { renderApp, testAdmin } from "@/test/renderApp";

vi.mock("@/features/auth/api/authApi", async (importOriginal) => {
  const actual = await importOriginal<typeof authApi>();
  return { ...actual, restoreSession: vi.fn(), logout: vi.fn(), login: vi.fn() };
});
vi.mock("@/features/dining/api/diningApi", async (importOriginal) => ({
  ...(await importOriginal<typeof DiningApi>()),
  fetchWeeklyHours: vi.fn(),
  saveWeeklyHours: vi.fn(),
}));

const ok: ScheduleImpact = {
  applied: false,
  conflicts: [],
  conflict_count: 0,
  affected_dates: [],
  summary: "Changes Tuesday every week.",
};

const conflict: ScheduleConflict = {
  id: "res-9",
  reference: "R-ABC1234",
  customer_name: null,
  guest_count: 2,
  service_date: "2026-12-06",
  start_at: "2026-12-06T14:00:00Z",
  end_at: "2026-12-06T15:00:00Z",
  label: "14:00-15:00",
  status: "confirmed",
  source: "walk_in",
  tables: ["T2"],
  reason: "outside_hours",
  reason_text: "The booking would fall outside the new opening hours.",
};

describe("WeeklySchedulePage", () => {
  beforeEach(() => {
    vi.mocked(authApi.restoreSession).mockResolvedValue(testAdmin);
    vi.mocked(fetchWeeklyHours).mockResolvedValue({
      periods: [
        { weekday: 0, opens_at: "09:00:00", closes_at: "22:00:00" },
        { weekday: 4, opens_at: "18:00:00", closes_at: "01:00:00" },
      ],
    });
  });
  afterEach(() => {
    vi.clearAllMocks();
    activeBranchStore.clear();
  });

  it("adds a period, previews the impact, then applies", async () => {
    vi.mocked(saveWeeklyHours).mockImplementation((periods, dryRun) =>
      Promise.resolve(dryRun ? ok : { ...ok, applied: true, periods }),
    );
    const { user } = renderApp("/tables/weekly-schedule");
    expect(await screen.findByRole("heading", { name: "Weekly Schedule" })).toBeVisible();
    const friday = await screen.findByRole("listitem", { name: "Friday" });
    expect(within(friday).getByText("Ends after midnight")).toBeVisible();

    const tuesday = screen.getByRole("listitem", { name: "Tuesday" });
    expect(within(tuesday).getByText("Closed")).toBeVisible();
    await user.click(within(tuesday).getByRole("switch", { name: "Tuesday open" }));
    expect(within(tuesday).getByLabelText("Tuesday period 1 opens")).toHaveValue("09:00");
    await user.click(screen.getByRole("button", { name: "Save opening hours" }));

    const dialog = await screen.findByRole("dialog", { name: "Apply the new weekly schedule?" });
    expect(within(dialog).getByText("Changes Tuesday every week.")).toBeVisible();
    expect(saveWeeklyHours).toHaveBeenLastCalledWith(
      [
        { weekday: 0, opens_at: "09:00", closes_at: "22:00" },
        { weekday: 1, opens_at: "09:00", closes_at: "22:00" },
        { weekday: 4, opens_at: "18:00", closes_at: "01:00" },
      ],
      true,
    );
    await user.click(within(dialog).getByRole("button", { name: "Apply schedule" }));
    await waitFor(() => {
      expect(saveWeeklyHours).toHaveBeenCalledTimes(2);
    });
    expect(vi.mocked(saveWeeklyHours).mock.calls[1]?.[1]).toBeUndefined();
  });

  it("validates overlapping periods before calling the server", async () => {
    const { user } = renderApp("/tables/weekly-schedule");
    const monday = await screen.findByRole("listitem", { name: "Monday" });
    await user.click(within(monday).getByRole("button", { name: "Add period to Monday" }));
    await user.click(screen.getByRole("button", { name: "Save opening hours" }));
    expect(await within(monday).findByText("Opening periods overlap.")).toBeVisible();
    expect(saveWeeklyHours).not.toHaveBeenCalled();
  });

  it("copies a day's hours to all days", async () => {
    vi.mocked(saveWeeklyHours).mockResolvedValue(ok);
    const { user } = renderApp("/tables/weekly-schedule");
    const monday = await screen.findByRole("listitem", { name: "Monday" });
    await user.click(within(monday).getByRole("button", { name: "Copy Monday to all days" }));
    for (const day of ["Tuesday", "Saturday", "Sunday"]) {
      const row = screen.getByRole("listitem", { name: day });
      expect(within(row).getByLabelText(`${day} period 1 closes`)).toHaveValue("22:00");
      expect(within(row).queryByText("Closed")).not.toBeInTheDocument();
    }
    expect(screen.getByText("Unsaved changes")).toBeVisible();
  });

  it("shows conflicting reservations from the dry run and does not apply", async () => {
    vi.mocked(saveWeeklyHours).mockResolvedValue({
      ...ok,
      conflicts: [conflict],
      conflict_count: 1,
    });
    const { user } = renderApp("/tables/weekly-schedule");
    const monday = await screen.findByRole("listitem", { name: "Monday" });
    const closes = within(monday).getByLabelText("Monday period 1 closes");
    await user.clear(closes);
    await user.type(closes, "13:00");
    await user.click(screen.getByRole("button", { name: "Save opening hours" }));

    const dialog = await screen.findByRole("dialog", { name: "1 reservation would no longer fit" });
    expect(within(dialog).getByText(/R-ABC1234/)).toBeVisible();
    expect(within(dialog).getByText(/Walk-in Guest/)).toBeVisible();
    expect(within(dialog).getByText(conflict.reason_text)).toBeVisible();
    expect(
      within(dialog).getByRole("button", { name: "Open reservation R-ABC1234" }),
    ).toBeVisible();
    expect(saveWeeklyHours).toHaveBeenCalledTimes(1);
    expect(vi.mocked(saveWeeklyHours).mock.calls[0]?.[1]).toBe(true);
  });
});
