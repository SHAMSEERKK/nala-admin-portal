import { screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import * as authApi from "@/features/auth/api/authApi";
import type * as DiningApi from "@/features/dining/api/diningApi";
import {
  createBookingRule,
  fetchBookingRules,
  updateBookingRule,
} from "@/features/dining/api/diningApi";
import { apiError } from "@/features/dining/pages/__tests__/test-utils";
import type { BookingRule } from "@/features/dining/types";
import { activeBranchStore } from "@/services/branch-store";
import { renderApp, testAdmin } from "@/test/renderApp";

vi.mock("@/features/auth/api/authApi", async (importOriginal) => {
  const actual = await importOriginal<typeof authApi>();
  return { ...actual, restoreSession: vi.fn(), logout: vi.fn(), login: vi.fn() };
});
vi.mock("@/features/dining/api/diningApi", async (importOriginal) => ({
  ...(await importOriginal<typeof DiningApi>()),
  fetchBookingRules: vi.fn(),
  createBookingRule: vi.fn(),
  updateBookingRule: vi.fn(),
  deleteBookingRule: vi.fn(),
}));

function rule(overrides: Partial<BookingRule> & Pick<BookingRule, "id" | "name">): BookingRule {
  return {
    weekdays: [],
    specific_date: null,
    start_time: "16:00:00",
    end_time: "22:00:00",
    slot_interval_minutes: null,
    dining_duration_minutes: null,
    flexible_duration_enabled: null,
    allowed_durations: null,
    min_duration_minutes: null,
    max_duration_minutes: null,
    cleaning_buffer_minutes: null,
    restrict_to_period: false,
    is_active: true,
    created_at: "2026-11-01T10:00:00Z",
    updated_at: "2026-11-01T10:00:00Z",
    ...overrides,
  };
}

const dinner = rule({
  id: 1,
  name: "Dinner",
  slot_interval_minutes: 30,
  dining_duration_minutes: 120,
  allowed_durations: [90, 120],
});
const lunch = rule({
  id: 2,
  name: "Lunch",
  weekdays: [5, 6],
  start_time: "11:00:00",
  end_time: "16:00:00",
  restrict_to_period: true,
});
const xmas = rule({ id: 3, name: "Christmas lunch", specific_date: "2026-12-25" });

const impact = {
  summary: "Applies to new bookings only.",
  upcoming_reservations_unchanged: 4,
};

describe("BookingRulesPage", () => {
  beforeEach(() => {
    vi.mocked(authApi.restoreSession).mockResolvedValue(testAdmin);
    vi.mocked(fetchBookingRules).mockResolvedValue([dinner, lunch, xmas]);
  });
  afterEach(() => {
    vi.clearAllMocks();
    activeBranchStore.clear();
  });

  it("lists rules grouped by dates and weekly, with overrides and inheritance", async () => {
    renderApp("/tables/booking-rules");
    const dated = await screen.findByRole("list", { name: "Specific dates" });
    expect(within(dated).getByText("Christmas lunch")).toBeVisible();
    const weekly = screen.getByRole("list", { name: "Weekly / every day" });
    const items = within(weekly).getAllByRole("listitem");
    expect(items[0]).toHaveTextContent("Lunch");
    expect(items[0]).toHaveTextContent("Stays within period");
    expect(items[1]).toHaveTextContent("Dinner");
    expect(items[1]).toHaveTextContent("every 30 min");
    expect(items[1]).toHaveTextContent("90, 120 min");
    expect(within(items[1] as HTMLElement).getAllByText("inherits").length).toBeGreaterThan(0);
    expect(screen.getByText(/specific date rule/)).toBeVisible();
  });

  it("creates a rule sending null for blank overrides", async () => {
    vi.mocked(createBookingRule).mockResolvedValue({
      ...rule({ id: 9, name: "Breakfast" }),
      impact,
    });
    const { user } = renderApp("/tables/booking-rules");
    await screen.findByText("Dinner");
    await user.click(screen.getAllByRole("button", { name: "Add rule" })[0] as HTMLElement);
    const dialog = await screen.findByRole("dialog");
    await user.type(within(dialog).getByLabelText("Name"), "Breakfast");
    await user.selectOptions(within(dialog).getByLabelText("Applies to"), "weekdays");
    await user.click(within(dialog).getByRole("button", { name: "Monday" }));
    await user.click(within(dialog).getByRole("button", { name: "Tuesday" }));
    await user.type(within(dialog).getByLabelText("Starts at"), "09:00");
    await user.type(within(dialog).getByLabelText("Ends at"), "11:00");
    await user.selectOptions(within(dialog).getByLabelText("Booking start interval"), "15");
    await user.type(within(dialog).getByLabelText("Default dining duration (minutes)"), "45");
    await user.click(within(dialog).getByRole("button", { name: "Add rule" }));

    await waitFor(() => {
      expect(createBookingRule).toHaveBeenCalledWith({
        name: "Breakfast",
        weekdays: [0, 1],
        specific_date: null,
        start_time: "09:00",
        end_time: "11:00",
        slot_interval_minutes: 15,
        dining_duration_minutes: 45,
        flexible_duration_enabled: null,
        allowed_durations: null,
        min_duration_minutes: null,
        max_duration_minutes: null,
        cleaning_buffer_minutes: null,
        restrict_to_period: false,
        is_active: true,
      });
    });
    expect(
      await screen.findByText(/Breakfast saved\. Applies to new bookings only\./),
    ).toBeVisible();
  });

  it("shows conflicting rule errors from the server", async () => {
    vi.mocked(createBookingRule).mockRejectedValue(
      apiError(422, {
        detail: "This rule overlaps “Dinner” (16:00-22:00) on the same day.",
        code: "conflicting_rules",
      }),
    );
    const { user } = renderApp("/tables/booking-rules");
    await screen.findByText("Dinner");
    await user.click(screen.getAllByRole("button", { name: "Add rule" })[0] as HTMLElement);
    const dialog = await screen.findByRole("dialog");
    await user.type(within(dialog).getByLabelText("Name"), "Late dinner");
    await user.type(within(dialog).getByLabelText("Starts at"), "18:00");
    await user.type(within(dialog).getByLabelText("Ends at"), "23:00");
    await user.click(within(dialog).getByRole("button", { name: "Add rule" }));
    expect(await within(dialog).findByText(/overlaps “Dinner”/)).toBeVisible();
  });

  it("validates required fields client-side", async () => {
    const { user } = renderApp("/tables/booking-rules");
    await screen.findByText("Dinner");
    await user.click(screen.getAllByRole("button", { name: "Add rule" })[0] as HTMLElement);
    const dialog = await screen.findByRole("dialog");
    await user.click(within(dialog).getByRole("button", { name: "Add rule" }));
    expect(within(dialog).getByText("Give the rule a name, e.g. Dinner.")).toBeVisible();
    expect(within(dialog).getByText("Choose a start time.")).toBeVisible();
    expect(createBookingRule).not.toHaveBeenCalled();
  });

  it("toggles a rule active", async () => {
    vi.mocked(updateBookingRule).mockResolvedValue({ ...dinner, is_active: false, impact });
    const { user } = renderApp("/tables/booking-rules");
    await user.click(await screen.findByRole("switch", { name: "Dinner active" }));
    await waitFor(() => {
      expect(updateBookingRule).toHaveBeenCalledWith(1, { is_active: false });
    });
  });

  it("shows an empty state", async () => {
    vi.mocked(fetchBookingRules).mockResolvedValue([]);
    renderApp("/tables/booking-rules");
    expect(await screen.findByText("No booking rules yet")).toBeVisible();
  });
});
