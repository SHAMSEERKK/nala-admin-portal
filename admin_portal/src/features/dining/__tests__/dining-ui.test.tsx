import { screen, waitFor, within } from "@testing-library/react";
import { AxiosError, type AxiosResponse } from "axios";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import * as authApi from "@/features/auth/api/authApi";
import * as api from "@/features/dining/api/diningApi";
import {
  page,
  reservation,
  slot,
  slots,
  stats,
  table,
  timeline,
} from "@/features/dining/__tests__/fixtures";
import { renderApp, testAdmin } from "@/test/renderApp";

vi.mock("@/features/auth/api/authApi", async (orig) => ({
  ...(await orig<typeof authApi>()),
  restoreSession: vi.fn(),
  logout: vi.fn(),
  login: vi.fn(),
}));
vi.mock("@/features/dining/api/diningApi", async (orig) => ({
  ...(await orig<typeof api>()),
  fetchTables: vi.fn(),
  fetchStats: vi.fn(),
  fetchSections: vi.fn(),
  fetchTimeline: vi.fn(),
  fetchTable: vi.fn(),
  tableAction: vi.fn(),
  fetchSlots: vi.fn(),
  fetchAvailability: vi.fn(),
  fetchTableAvailability: vi.fn(),
  createReservation: vi.fn(),
  fetchReservation: vi.fn(),
  fetchReservations: vi.fn(),
  reservationAction: vi.fn(),
}));

const m = vi.mocked;

function conflict(status: number, data: unknown) {
  return new AxiosError("x", "ERR", undefined, null, { status, data } as AxiosResponse);
}

beforeEach(() => {
  m(authApi.restoreSession).mockResolvedValue(testAdmin);
  m(api.fetchStats).mockResolvedValue(stats);
  m(api.fetchSections).mockResolvedValue([
    {
      id: "s-1",
      name: "Indoor",
      description: "",
      display_order: 0,
      is_active: true,
      table_count: 3,
    },
  ]);
  m(api.fetchTables).mockResolvedValue(
    page([
      table(),
      table({
        id: "t-2",
        code: "T2",
        state: "reserved",
        current_reservation: {
          id: "r-1",
          reference: "R-ABC1234",
          customer_name: "Asha Thomas",
          guest_count: 4,
          start_at: "2026-12-01T12:00:00+00:00",
          end_at: "2026-12-01T13:00:00+00:00",
          status: "confirmed",
          source: "phone",
        },
      }),
      table({ id: "t-3", code: "T3", state: "occupied", overrun: true }),
    ]),
  );
  m(api.fetchTimeline).mockResolvedValue(timeline);
  m(api.fetchSlots).mockResolvedValue(slots);
  m(api.fetchReservation).mockResolvedValue(reservation());
  m(api.fetchReservations).mockResolvedValue(page([reservation()]));
});
afterEach(() => {
  vi.clearAllMocks();
});

describe("tables page", () => {
  it("shows summary cards and status labels with text, not just colour", async () => {
    renderApp("/tables/all");
    expect(await screen.findByRole("heading", { level: 1, name: "Tables" })).toBeInTheDocument();
    const summary = await screen.findByRole("region", { name: "Table summary" });
    expect(within(summary).getByText("Seating capacity")).toBeInTheDocument();
    expect(within(summary).getByText("14")).toBeInTheDocument();
    const table1 = await screen.findByRole("table");
    expect(within(table1).getByText("Reserved")).toBeInTheDocument();
    expect(within(table1).getByText("Occupied")).toBeInTheDocument();
    expect(within(table1).getByText("over time")).toBeInTheDocument();
  });

  it("sends filters to the API and resets to page 1", async () => {
    const { user } = renderApp("/tables/all");
    await screen.findByRole("table");
    await user.selectOptions(screen.getByLabelText("Status"), "reserved");
    await waitFor(() => {
      expect(api.fetchTables).toHaveBeenLastCalledWith(
        expect.objectContaining({ state: "reserved", page: 1 }),
      );
    });
  });

  it("switches to a selected time and labels statistics accordingly", async () => {
    const { user } = renderApp("/tables/all");
    await screen.findByRole("table");
    await user.click(screen.getByRole("tab", { name: "Pick a time" }));
    await waitFor(() => {
      expect(api.fetchStats).toHaveBeenLastCalledWith(expect.stringMatching(/T/));
    });
  });

  it("renders grid cards and the floor view without inventing a layout", async () => {
    const { user } = renderApp("/tables/all");
    await screen.findByRole("table");
    await user.click(screen.getByRole("tab", { name: "Grid" }));
    expect(
      await screen.findByRole("button", { name: /Table T2, 4 seats, Reserved/ }),
    ).toBeInTheDocument();
    await user.click(screen.getByRole("tab", { name: "Floor" }));
    expect(await screen.findByText(/No floor layout yet/)).toBeInTheDocument();
  });

  it("timeline shows a combined reservation on every participating table", async () => {
    const { user } = renderApp("/tables/all");
    await screen.findByRole("table");
    await user.click(screen.getByRole("tab", { name: "Timeline" }));
    const bars = await screen.findAllByRole("button", {
      name: /R-COMBO01.*combined tables T2 and T3/,
    });
    expect(bars).toHaveLength(2);
    expect(screen.getByTitle(/Maintenance/)).toBeInTheDocument();
  });

  it("shows the conflicting reservations when deactivation is refused", async () => {
    m(api.fetchTable).mockResolvedValue({
      ...table({ id: "t-2", code: "T2" }),
      upcoming: [],
      history: [],
      combinations: [],
      blocks: [],
      activity: [],
      day: {
        date: "2026-12-01",
        window_start: timeline.window_start,
        window_end: timeline.window_end,
        now: timeline.now,
        items: [],
      },
    });
    m(api.tableAction).mockRejectedValue(
      conflict(409, {
        detail: "T2 has 1 upcoming reservation(s).",
        code: "table_has_reservations",
        conflicts: [
          {
            id: "r-9",
            reference: "R-ZZZ9999",
            customer_name: "Lee",
            guest_count: 2,
            start_at: "2026-12-01T19:00:00Z",
            end_at: "2026-12-01T20:00:00Z",
            status: "confirmed",
          },
        ],
      }),
    );
    const { user } = renderApp("/tables/all");
    const row = await screen.findByRole("button", { name: /^T2/ });
    await user.click(row);
    const drawer = await screen.findByRole("dialog", { name: "Table T2" });
    await user.click(within(drawer).getByRole("button", { name: "Deactivate" }));
    const confirm = await screen.findByRole("dialog", { name: "Deactivate T2?" });
    await user.click(within(confirm).getByRole("button", { name: "Deactivate" }));
    expect(await within(confirm).findByText("R-ZZZ9999")).toBeInTheDocument();
    expect(within(confirm).getByText(/Nothing was changed/)).toBeInTheDocument();
  });
});

describe("reservations", () => {
  it("creates a phone reservation from a chosen slot with an idempotency key", async () => {
    m(api.createReservation).mockResolvedValue(reservation({ reference: "R-NEW0001" }));
    const { user } = renderApp("/reservations/all?new=1");
    const form = await screen.findByRole("dialog", { name: "New reservation" });
    // Slots are chosen explicitly from the generated list (never typed or auto-selected).
    await user.selectOptions(
      await within(form).findByLabelText("Time slot"),
      "2026-12-01T18:00:00+00:00",
    );
    await user.type(within(form).getByLabelText("Guest name"), "Priya Shah");
    await user.click(within(form).getByRole("button", { name: "Confirm reservation" }));

    await waitFor(() => {
      expect(api.createReservation).toHaveBeenCalledTimes(1);
    });
    const [body, key] = m(api.createReservation).mock.calls[0] ?? [];
    expect(body).toMatchObject({
      source: "phone",
      guest_count: 2,
      customer_name: "Priya Shah",
      start_at: "2026-12-01T18:00:00+00:00",
    });
    expect(key).toMatch(/^[0-9a-f-]{36}$/);
    expect(
      await screen.findByRole("dialog", { name: "Reservation R-ABC1234" }),
    ).toBeInTheDocument();
  });

  it("offers alternative times when the slot is no longer available", async () => {
    m(api.createReservation).mockRejectedValue(
      conflict(409, {
        detail:
          "No table is available for this time and party size. Here are other available times.",
        code: "no_availability",
        alternatives: [
          { start_at: "2026-12-01T20:00:00+00:00", end_at: "2026-12-01T21:00:00+00:00" },
        ],
      }),
    );
    m(api.fetchAvailability).mockResolvedValue({
      ...slots,
      alternatives: {
        date: "2026-12-01",
        guests: 2,
        duration_minutes: 60,
        earlier: [],
        later: [
          {
            id: "2026-12-01T19:00:00+00:00",
            start_at: "2026-12-01T19:00:00+00:00",
            end_at: "2026-12-01T20:00:00+00:00",
            label: "19:00-20:00",
            duration_minutes: 60,
          },
        ],
        shorter_durations: [],
        other_dates: [],
      },
    });
    m(api.fetchSlots).mockResolvedValue({
      ...slots,
      slots: [...slots.slots, slot({ start_at: "2026-12-01T19:00:00+00:00" })],
    });
    const { user } = renderApp("/reservations/all?new=1");
    const form = await screen.findByRole("dialog", { name: "New reservation" });
    await user.selectOptions(
      await within(form).findByLabelText("Time slot"),
      "2026-12-01T18:00:00+00:00",
    );
    await user.type(within(form).getByLabelText("Guest name"), "A");
    await user.click(within(form).getByRole("button", { name: "Confirm reservation" }));
    const alt = await within(form).findByRole("button", { name: "19:00" });
    await user.click(alt);
    expect(within(form).getByLabelText("Time slot")).toHaveValue("2026-12-01T19:00:00+00:00");
    expect(api.createReservation).toHaveBeenCalledTimes(1);
  });

  it("only offers actions valid for the status and sends a cancellation reason", async () => {
    m(api.reservationAction).mockResolvedValue(reservation({ status: "cancelled" }));
    const { user } = renderApp("/reservations/all?reservation=r-1");
    const drawer = await screen.findByRole("dialog", { name: "Reservation R-ABC1234" });
    expect(within(drawer).getByRole("button", { name: "Check in" })).toBeInTheDocument();
    expect(
      within(drawer).queryByRole("button", { name: "Complete (guests left)" }),
    ).not.toBeInTheDocument();
    expect(within(drawer).queryByRole("button", { name: "Approve" })).not.toBeInTheDocument();

    await user.click(within(drawer).getByRole("button", { name: "Cancel" }));
    const confirm = await screen.findByRole("dialog", { name: "Cancel R-ABC1234?" });
    await user.type(within(confirm).getByLabelText("Reason (optional)"), "Guest called");
    await user.click(within(confirm).getByRole("button", { name: "Cancel reservation" }));
    await waitFor(() => {
      expect(api.reservationAction).toHaveBeenCalledWith("r-1", "cancel", "Guest called");
    });
  });

  it("lists reservations and opens one from the list", async () => {
    const { user } = renderApp("/reservations/today");
    expect(
      await screen.findByRole("heading", { level: 1, name: "Today's bookings" }),
    ).toBeInTheDocument();
    await waitFor(() => {
      expect(api.fetchReservations).toHaveBeenCalledWith(
        expect.objectContaining({ date_from: expect.any(String) as string }),
      );
    });
    await user.click(await screen.findByRole("button", { name: "R-ABC1234" }));
    expect(
      await screen.findByRole("dialog", { name: "Reservation R-ABC1234" }),
    ).toBeInTheDocument();
  });

  it("timeline page shows unassigned overbooked reservations", async () => {
    m(api.fetchTimeline).mockResolvedValue({
      ...timeline,
      unassigned: [
        reservation({ id: "r-ob", reference: "R-OVER001", overbooked: true, tables: [] }),
      ],
    });
    renderApp("/reservations/timeline");
    expect(await screen.findByText(/1 overbooked reservation/)).toBeInTheDocument();
  });
});
