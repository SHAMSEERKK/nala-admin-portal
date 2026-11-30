import { screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import * as authApi from "@/features/auth/api/authApi";
import type * as DiningApi from "@/features/dining/api/diningApi";
import {
  fetchBookingSettings,
  previewSettings,
  updateBookingSettings,
} from "@/features/dining/api/diningApi";
import { apiError } from "@/features/dining/pages/__tests__/test-utils";
import type { BookingSettings, SlotsResponse } from "@/features/dining/types";
import { activeBranchStore } from "@/services/branch-store";
import { renderApp, testAdmin } from "@/test/renderApp";

vi.mock("@/features/auth/api/authApi", async (importOriginal) => {
  const actual = await importOriginal<typeof authApi>();
  return { ...actual, restoreSession: vi.fn(), logout: vi.fn(), login: vi.fn() };
});
vi.mock("@/features/dining/api/diningApi", async (importOriginal) => ({
  ...(await importOriginal<typeof DiningApi>()),
  fetchBookingSettings: vi.fn(),
  updateBookingSettings: vi.fn(),
  previewSettings: vi.fn(),
}));

const settings: BookingSettings = {
  slot_interval_minutes: 15,
  dining_duration_minutes: 60,
  cleaning_buffer_minutes: 5,
  flexible_duration_enabled: true,
  min_duration_minutes: 30,
  max_duration_minutes: 120,
  allowed_durations: [30, 45, 60, 90, 120],
  gap_optimization_enabled: true,
  closing_policy: "dining_within_hours",
  alternative_search_days: 7,
  walk_in_slot_selection: "manual",
  min_advance_minutes: 60,
  max_advance_days: 30,
  min_guests: 1,
  max_guests: 20,
  max_online_guests: 8,
  online_booking_enabled: true,
  combinations_enabled: true,
  confirmation_mode: "hybrid",
  allocation_strategy: "single_table_priority",
  hold_minutes: 10,
  pending_approval_hold_minutes: 120,
  late_arrival_grace_minutes: 15,
  no_show_grace_minutes: 30,
  cancellation_policy: "Free cancellation up to 24 hours before.",
};

function preview(overrides: Partial<SlotsResponse> = {}): SlotsResponse {
  const slot = (start: string, end: string, available = true) => ({
    id: `2026-12-01T${start}:00+00:00`,
    start_at: `2026-12-01T${start}:00+00:00`,
    end_at: `2026-12-01T${end}:00+00:00`,
    release_at: `2026-12-01T${end}:00+00:00`,
    label: `${start}-${end}`,
    state: available ? ("available" as const) : ("unavailable" as const),
    available,
    reason: available ? null : ("past_closing" as const),
    reason_text: available ? "" : "Would run past closing time.",
    duration_minutes: 60,
    cleaning_buffer_minutes: 5,
    slot_interval_minutes: 15,
    rule_name: "",
  });
  return {
    date: "2026-12-01",
    guests: 0,
    closed: false,
    closed_reason: "",
    group_booking_required: false,
    timezone: "Europe/London",
    schedule_source: "weekly",
    periods: [
      {
        starts_at: "2026-12-01T09:00:00+00:00",
        ends_at: "2026-12-01T11:00:00+00:00",
        label: "09:00-11:00",
        ends_next_day: false,
      },
    ],
    closures: [],
    segments: [],
    slot_interval_minutes: 15,
    duration_minutes: 60,
    default_duration_minutes: 60,
    requested_duration_minutes: null,
    allowed_durations: [30, 60, 90],
    flexible_duration_enabled: true,
    cleaning_buffer_minutes: 5,
    slots: [slot("09:00", "10:00"), slot("09:15", "10:15"), slot("10:15", "11:15", false)],
    ...overrides,
  };
}

describe("BookingSettingsPage", () => {
  beforeEach(() => {
    vi.mocked(authApi.restoreSession).mockResolvedValue(testAdmin);
    vi.mocked(fetchBookingSettings).mockResolvedValue(settings);
    vi.mocked(previewSettings).mockResolvedValue(preview());
  });
  afterEach(() => {
    vi.clearAllMocks();
    activeBranchStore.clear();
  });

  it("saves only the settings that changed and discards edits", async () => {
    vi.mocked(updateBookingSettings).mockResolvedValue({
      ...settings,
      slot_interval_minutes: 30,
      confirmation_mode: "manual",
    });
    const { user } = renderApp("/tables/booking-settings");
    const interval = await screen.findByLabelText("Booking start interval");
    const save = screen.getByRole("button", { name: "Save changes" });
    expect(save).toBeDisabled();
    expect(screen.getByText("Manual (always)")).toBeVisible();

    await user.selectOptions(interval, "30");
    await user.selectOptions(screen.getByLabelText("Confirmation mode"), "manual");
    expect(screen.getByText("Unsaved changes (2)")).toBeVisible();
    await user.click(save);

    await waitFor(() => {
      expect(updateBookingSettings).toHaveBeenCalledWith({
        slot_interval_minutes: 30,
        confirmation_mode: "manual",
      });
    });
    await waitFor(() => {
      expect(screen.queryByText(/Unsaved changes \(/)).not.toBeInTheDocument();
    });

    await user.selectOptions(screen.getByLabelText("Booking start interval"), "45");
    expect(screen.getByText("Unsaved changes (1)")).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Discard changes" }));
    expect(screen.getByLabelText("Booking start interval")).toHaveValue("30");
  });

  it("validates allowed durations before saving", { timeout: 15000 }, async () => {
    const { user } = renderApp("/tables/booking-settings");
    const chips = await screen.findByRole("group", { name: "Allowed dining durations" });
    await user.click(within(chips).getByRole("button", { name: /^60 min/ }));
    await user.click(screen.getByRole("button", { name: "Save changes" }));
    expect(
      screen.getByText("The default duration must be one of the allowed durations."),
    ).toBeVisible();
    await user.click(within(chips).getByRole("button", { name: /^150 min/ }));
    await user.click(screen.getByRole("button", { name: "Save changes" }));
    expect(screen.getByText(/150 min is outside/)).toBeVisible();
    expect(updateBookingSettings).not.toHaveBeenCalled();
  });

  it("shows server errors", async () => {
    vi.mocked(updateBookingSettings).mockRejectedValue(
      apiError(400, { max_online_guests: ["Can't exceed the maximum party size."] }),
    );
    const { user } = renderApp("/tables/booking-settings");
    const field = await screen.findByLabelText("Group booking threshold");
    await user.clear(field);
    await user.type(field, "40");
    await user.click(screen.getByRole("button", { name: "Save changes" }));
    expect(await screen.findByText("Can't exceed the maximum party size.")).toBeVisible();
    expect(field).toHaveAttribute("aria-invalid", "true");
  });

  it("previews generated slots with unsaved values", async () => {
    const { user } = renderApp("/tables/booking-settings");
    const list = await screen.findByRole(
      "list",
      { name: "Generated time slots" },
      { timeout: 8000 },
    );
    expect(within(list).getByText("09:15-10:15")).toBeVisible();
    expect(within(list).getByText("10:15-11:15").closest("li")).toHaveAttribute(
      "title",
      "Would run past closing time.",
    );
    expect(screen.getByText("2 of 3 start times bookable")).toBeVisible();

    await user.selectOptions(screen.getByLabelText("Booking start interval"), "30");
    await waitFor(
      () => {
        expect(previewSettings).toHaveBeenLastCalledWith(
          expect.objectContaining({ slot_interval_minutes: 30 }),
        );
      },
      { timeout: 8000 },
    );
    expect(screen.getByText("Unsaved values")).toBeVisible();
  }, 20_000);

  it("shows closed dates in the preview and links to schedule pages", async () => {
    vi.mocked(previewSettings).mockResolvedValue(
      preview({ closed: true, closed_reason: "Christmas Day", slots: [], periods: [] }),
    );
    renderApp("/tables/booking-settings");
    expect(await screen.findByText("Closed: Christmas Day")).toBeVisible();
    const nav = screen.getByRole("navigation", { name: "Schedule pages" });
    expect(within(nav).getByRole("link", { name: /Weekly Schedule/ })).toHaveAttribute(
      "href",
      "/tables/weekly-schedule",
    );
    expect(within(nav).getByRole("link", { name: /Booking Rules/ })).toHaveAttribute(
      "href",
      "/tables/booking-rules",
    );
  });
});
