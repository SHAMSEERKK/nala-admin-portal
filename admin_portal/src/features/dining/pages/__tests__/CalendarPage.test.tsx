import { screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import * as authApi from "@/features/auth/api/authApi";
import type * as DiningApi from "@/features/dining/api/diningApi";
import { applyOverride, fetchCalendar, fetchCalendarDay } from "@/features/dining/api/diningApi";
import type {
  CalendarDay,
  CalendarDayDetail,
  ScheduleImpact,
  SlotConfig,
} from "@/features/dining/types";
import { activeBranchStore } from "@/services/branch-store";
import { renderApp, testAdmin } from "@/test/renderApp";
import { addDays, formatDay, todayIn } from "@/utils/datetime";

vi.mock("@/features/auth/api/authApi", async (importOriginal) => {
  const actual = await importOriginal<typeof authApi>();
  return { ...actual, restoreSession: vi.fn(), logout: vi.fn(), login: vi.fn() };
});
vi.mock("@/features/dining/api/diningApi", async (importOriginal) => ({
  ...(await importOriginal<typeof DiningApi>()),
  fetchCalendar: vi.fn(),
  fetchCalendarDay: vi.fn(),
  applyOverride: vi.fn(),
}));

const TZ = "Europe/London";
const today = todayIn(TZ);
const holiday = addDays(today, 3);
const special = addDays(today, 4);

const defaults: SlotConfig = {
  slot_interval_minutes: 15,
  default_duration_minutes: 60,
  flexible_duration_enabled: true,
  allowed_durations: [30, 60, 90],
  min_duration_minutes: 30,
  max_duration_minutes: 120,
  cleaning_buffer_minutes: 5,
  closing_policy: "dining_within_hours",
  rule_id: null,
  rule_name: "",
  restrict_to_period: false,
};

function calendarDay(date: string): CalendarDay {
  const base: CalendarDay = {
    date,
    weekday: 0,
    source: "weekly",
    closed: false,
    note: "",
    periods: [
      {
        starts_at: `${date}T09:00:00Z`,
        ends_at: `${date}T22:00:00Z`,
        label: "09:00-22:00",
        ends_next_day: false,
      },
    ],
    closures: [],
    rules: [],
    reservations: 0,
    covers: 0,
    conflicts: 0,
    table_blocks: 0,
  };
  if (date === holiday)
    return { ...base, source: "holiday", closed: true, note: "Christmas", periods: [] };
  if (date === special)
    return {
      ...base,
      source: "special_hours",
      reservations: 5,
      conflicts: 1,
      periods: [
        {
          starts_at: `${date}T11:15:00Z`,
          ends_at: `${date}T15:00:00Z`,
          label: "11:15-15:00",
          ends_next_day: false,
        },
      ],
    };
  return base;
}

function dayDetail(date: string): CalendarDayDetail {
  const day = calendarDay(date);
  return {
    date,
    weekday: 2,
    timezone: TZ,
    source: day.source,
    closed: day.closed,
    note: day.note,
    periods: day.periods,
    closures: [],
    segments: [],
    defaults,
    special_day_ids: [],
    reservation_count: 7,
    covers: 18,
    walk_ins: 2,
    conflicts: [],
    special_days: [],
    rules: [],
    is_past: false,
  };
}

const okImpact: ScheduleImpact = {
  applied: false,
  conflicts: [],
  conflict_count: 0,
  affected_dates: [today],
  summary: "Holiday on 1 date(s).",
};

describe("CalendarPage", () => {
  beforeEach(() => {
    vi.mocked(authApi.restoreSession).mockResolvedValue(testAdmin);
    vi.mocked(fetchCalendar).mockImplementation((from) => {
      const days = Array.from({ length: 42 }, (_, i) => calendarDay(addDays(from, i)));
      return Promise.resolve({ timezone: TZ, first: from, last: addDays(from, 41), days });
    });
    vi.mocked(fetchCalendarDay).mockImplementation((date) => Promise.resolve(dayDetail(date)));
  });
  afterEach(() => {
    vi.clearAllMocks();
    activeBranchStore.clear();
  });

  it("shows each date's status with a label and loads the selected day", async () => {
    const { user } = renderApp("/tables/calendar");
    expect(await screen.findByRole("heading", { name: "Calendar & Overrides" })).toBeVisible();
    const holidayCell = await screen.findByRole("button", {
      name: new RegExp(`^${formatDay(holiday)}, Holiday`),
    });
    expect(holidayCell).toBeVisible();
    const specialCell = screen.getByRole("button", {
      name: new RegExp(
        `^${formatDay(special)}, Special hours, 11:15-15:00.*5 reservation\\(s\\), 1 conflict`,
      ),
    });
    expect(
      screen.getByRole("button", { name: new RegExp(`^${formatDay(today)}, Regular`) }),
    ).toHaveAttribute("aria-pressed", "true");

    await user.click(specialCell);
    expect(specialCell).toHaveAttribute("aria-pressed", "true");
    await waitFor(() => {
      expect(fetchCalendarDay).toHaveBeenLastCalledWith(special);
    });
    const panel = await screen.findByRole("region", { name: /^Details for/ });
    expect(within(panel).getByText("11:15-15:00")).toBeVisible();
    expect(within(panel).getByText("18")).toBeVisible(); // covers
    expect(within(panel).getByRole("button", { name: "Restore regular schedule" })).toBeVisible();
  });

  it("previews an override with a dry run before applying it", async () => {
    vi.mocked(applyOverride).mockImplementation((body) =>
      Promise.resolve({ ...okImpact, applied: !body.dry_run }),
    );
    const { user } = renderApp("/tables/calendar");
    const panel = await screen.findByRole("region", { name: /^Details for/ });
    await user.click(await within(panel).findByRole("button", { name: "Mark holiday" }));

    const dialog = await screen.findByRole("dialog", { name: "Mark as holiday" });
    const apply = within(dialog).getByRole("button", { name: "Mark holiday" });
    expect(apply).toBeDisabled();
    await user.type(within(dialog).getByLabelText("Note (optional)"), "Staff party");
    await user.click(within(dialog).getByRole("button", { name: "Check impact" }));

    expect(await within(dialog).findByText("Holiday on 1 date(s).")).toBeVisible();
    expect(within(dialog).getByText("No upcoming reservations are affected.")).toBeVisible();
    expect(applyOverride).toHaveBeenLastCalledWith({
      scope: "date",
      dates: [today],
      action: "holiday",
      note: "Staff party",
      dry_run: true,
    });
    await user.click(apply);
    await waitFor(() => {
      expect(applyOverride).toHaveBeenCalledTimes(2);
    });
    expect(applyOverride).toHaveBeenLastCalledWith(
      expect.objectContaining({ action: "holiday", dry_run: false }),
    );
    await waitFor(() => {
      expect(screen.queryByRole("dialog", { name: "Mark as holiday" })).not.toBeInTheDocument();
    });
  });

  it("blocks applying when the dry run finds conflicting reservations", async () => {
    vi.mocked(applyOverride).mockResolvedValue({
      ...okImpact,
      conflict_count: 1,
      conflicts: [
        {
          id: "r1",
          reference: "R-ZZZ9999",
          customer_name: "Grace Hopper",
          guest_count: 4,
          service_date: today,
          start_at: `${today}T12:00:00Z`,
          end_at: `${today}T13:00:00Z`,
          label: "12:00-13:00",
          status: "confirmed",
          source: "phone",
          tables: ["T1"],
          reason: "closed",
          reason_text: "The branch would be closed on this date.",
        },
      ],
    });
    const { user } = renderApp("/tables/calendar");
    const panel = await screen.findByRole("region", { name: /^Details for/ });
    await user.click(await within(panel).findByRole("button", { name: "Close restaurant" }));
    const dialog = await screen.findByRole("dialog", { name: "Close the restaurant" });
    await user.click(within(dialog).getByRole("button", { name: "Check impact" }));
    expect(await within(dialog).findByText(/R-ZZZ9999/)).toBeVisible();
    expect(within(dialog).getByRole("button", { name: "Close restaurant" })).toBeDisabled();
    expect(applyOverride).toHaveBeenCalledTimes(1);
  });
});
