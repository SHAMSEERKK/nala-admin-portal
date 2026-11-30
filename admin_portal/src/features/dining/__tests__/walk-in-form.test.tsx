import { screen, waitFor, within } from "@testing-library/react";
import { AxiosError, type AxiosResponse } from "axios";
import { beforeEach, describe, expect, it, vi } from "vitest";

import * as authApi from "@/features/auth/api/authApi";
import * as branchesApi from "@/features/branches/api/branchesApi";
import * as api from "@/features/dining/api/diningApi";
import { reservation, slot, slots, stats } from "@/features/dining/__tests__/fixtures";
import type { SlotsResponse, TableAvailability } from "@/features/dining/types";
import { testBranches } from "@/test/fixtures";
import { renderApp, testAdmin } from "@/test/renderApp";

vi.mock("@/features/auth/api/authApi", async (orig) => ({
  ...(await orig<typeof authApi>()),
  restoreSession: vi.fn(),
  logout: vi.fn(),
  login: vi.fn(),
}));
vi.mock("@/features/dining/api/diningApi", async (orig) => ({
  ...(await orig<typeof api>()),
  fetchStats: vi.fn(),
  fetchSections: vi.fn(),
  fetchSlots: vi.fn(),
  fetchTableAvailability: vi.fn(),
  createReservation: vi.fn(),
  fetchReservation: vi.fn(),
  fetchReservations: vi.fn(),
  reservationAction: vi.fn(),
  extendReservation: vi.fn(),
}));

const m = vi.mocked;
const URL = "/reservations/walk-in?new=1&walkin=1";

const walkInSlots: SlotsResponse = {
  ...slots,
  slots: [
    slot({ start_at: "2026-12-01T18:00:00+00:00", seatable_now: true }),
    slot({ start_at: "2026-12-01T18:30:00+00:00", available: false, seatable_now: false }),
    slot({ start_at: "2026-12-01T20:00:00+00:00", seatable_now: false }),
  ],
};

const availability: TableAvailability = {
  start_at: "2026-12-01T18:00:00+00:00",
  end_at: "2026-12-01T19:00:00+00:00",
  release_at: "2026-12-01T19:15:00+00:00",
  allocation_strategy: "single_table_priority",
  suggested: { tables: ["t-1"], codes: ["T1"], capacity: 4, combination: null },
  tables: [
    {
      id: "t-1",
      code: "T1",
      name: "",
      section: "Indoor",
      min_capacity: 1,
      max_capacity: 4,
      fits: true,
      free: true,
      reason: null,
      next_booking: null,
    },
    {
      id: "t-2",
      code: "T2",
      name: "",
      section: "Terrace",
      min_capacity: 1,
      max_capacity: 6,
      fits: true,
      free: true,
      reason: null,
      next_booking: { reference: "R-NEXT001", start_at: "2026-12-01T20:00:00+00:00" },
    },
    {
      id: "t-3",
      code: "T3",
      name: "",
      section: "Indoor",
      min_capacity: 1,
      max_capacity: 4,
      fits: true,
      free: false,
      reason: "Booked 17:30-18:45 (R-BUSY001, incl. cleaning)",
      next_booking: null,
    },
  ],
  combinations: [],
};

function conflict(status: number, data: unknown) {
  return new AxiosError("x", "ERR", undefined, null, { status, data } as AxiosResponse);
}

beforeEach(() => {
  m(authApi.restoreSession).mockResolvedValue(testAdmin);
  m(api.fetchStats).mockResolvedValue(stats);
  m(api.fetchSections).mockResolvedValue([]);
  m(api.fetchSlots).mockResolvedValue(walkInSlots);
  m(api.fetchTableAvailability).mockResolvedValue(availability);
  m(api.fetchReservation).mockResolvedValue(reservation());
  m(api.fetchReservations).mockResolvedValue({
    count: 0,
    next: null,
    previous: null,
    results: [],
  });
  m(api.createReservation).mockResolvedValue(reservation({ source: "walk_in" }));
});

async function openForm() {
  const rendered = renderApp(URL);
  const form = await screen.findByRole("dialog", { name: "Walk-in booking" });
  const select = await within(form).findByLabelText("Time slot");
  return { ...rendered, form, select };
}

describe("walk-in booking form", () => {
  it("never preselects a time slot and keeps confirmation disabled until one is chosen", async () => {
    const { form, select } = await openForm();
    expect(select).toHaveValue("");
    expect(within(form).getByRole("option", { name: "Select a time slot" })).toBeInTheDocument();
    expect(within(form).getByRole("button", { name: "Confirm booking" })).toBeDisabled();
    expect(within(form).getByRole("button", { name: /Confirm & seat guests/ })).toBeDisabled();
    // Slots are fetched for walk-ins with the chosen date and party size.
    expect(api.fetchSlots).toHaveBeenCalledWith(
      expect.objectContaining({ guests: 2, walk_in: true }),
    );
    expect(api.fetchTableAvailability).not.toHaveBeenCalled();
  });

  it("shows unavailable slots as disabled options", async () => {
    const { form } = await openForm();
    expect(
      within(form).getByRole("option", { name: /18:30-19:30 — No suitable table/ }),
    ).toBeDisabled();
    expect(within(form).getByRole("option", { name: /18:00-19:00 · now/ })).toBeEnabled();
  });

  it("books a walk-in without any customer details (sent as null)", async () => {
    const { user, form, select } = await openForm();
    await user.selectOptions(select, "2026-12-01T20:00:00+00:00");
    expect(await within(form).findByText(/best table:/)).toHaveTextContent("T1");
    await user.click(within(form).getByRole("button", { name: "Confirm booking" }));

    await waitFor(() => {
      expect(api.createReservation).toHaveBeenCalledTimes(1);
    });
    const [body, key] = m(api.createReservation).mock.calls[0] ?? [];
    expect(body).toEqual({
      source: "walk_in",
      guest_count: 2,
      start_at: "2026-12-01T20:00:00+00:00",
      duration_minutes: 60,
      seat_now: false,
      customer_name: null,
      customer_phone: null,
      customer_email: null,
      special_requests: "",
      internal_notes: "",
    });
    expect(key).toMatch(/^[0-9a-f-]{36}$/);
  });

  it("allows seating now only for the current slot", async () => {
    const { user, form, select } = await openForm();
    await user.selectOptions(select, "2026-12-01T20:00:00+00:00");
    await within(form).findByText(/best table:/);
    expect(within(form).getByRole("button", { name: /Confirm & seat guests/ })).toBeDisabled();

    await user.selectOptions(select, "2026-12-01T18:00:00+00:00");
    await within(form).findByText(/best table:/);
    const seat = within(form).getByRole("button", { name: /Confirm & seat guests/ });
    expect(seat).toBeEnabled();
    await user.click(seat);
    await waitFor(() => {
      expect(api.createReservation).toHaveBeenCalledTimes(1);
    });
    expect(m(api.createReservation).mock.calls[0]?.[0]).toMatchObject({ seat_now: true });
  });

  it("shows slot start, end, cleaning buffer and table release time", async () => {
    const { user, form, select } = await openForm();
    await user.selectOptions(select, "2026-12-01T18:00:00+00:00");
    const facts = within(form).getByText("Cleaning buffer").closest("dl");
    expect(facts).toHaveTextContent("Start18:00");
    expect(facts).toHaveTextContent("End19:00");
    expect(facts).toHaveTextContent("Cleaning buffer15 min");
    expect(facts).toHaveTextContent("Table released19:15");
  });

  it("validates optional email and phone only when given", async () => {
    const { user, form, select } = await openForm();
    await user.selectOptions(select, "2026-12-01T20:00:00+00:00");
    await within(form).findByText(/best table:/);
    await user.type(within(form).getByLabelText("Email address (optional)"), "not-an-email");
    await user.type(within(form).getByLabelText("Phone number (optional)"), "abc");
    expect(within(form).getByText("Enter a valid email address.")).toBeInTheDocument();
    expect(within(form).getByText("Enter a valid phone number.")).toBeInTheDocument();
    expect(within(form).getByRole("button", { name: "Confirm booking" })).toBeDisabled();

    await user.clear(within(form).getByLabelText("Email address (optional)"));
    await user.clear(within(form).getByLabelText("Phone number (optional)"));
    expect(within(form).getByRole("button", { name: "Confirm booking" })).toBeEnabled();
  });

  it("clears the chosen slot when the guest count changes", async () => {
    const { user, form, select } = await openForm();
    await user.selectOptions(select, "2026-12-01T20:00:00+00:00");
    const guests = within(form).getByLabelText("Number of guests");
    await user.clear(guests);
    await user.type(guests, "4");
    await waitFor(() => {
      expect(api.fetchSlots).toHaveBeenCalledWith(expect.objectContaining({ guests: 4 }));
    });
    expect(await within(form).findByLabelText("Time slot")).toHaveValue("");
  });

  it("lets staff choose a table manually, with reasons for unavailable tables", async () => {
    const { user, form, select } = await openForm();
    await user.selectOptions(select, "2026-12-01T18:00:00+00:00");
    await user.click(within(form).getByRole("tab", { name: "Choose table" }));
    const busy = await within(form).findByRole("button", { name: /^T3,/ });
    expect(busy).toBeDisabled();
    expect(busy).toHaveTextContent("Booked 17:30-18:45");
    const t2 = within(form).getByRole("button", { name: /^T2,/ });
    expect(t2).toHaveTextContent("Next booking 20:00");
    expect(within(form).getByRole("button", { name: "Confirm booking" })).toBeDisabled();
    await user.click(t2);
    await user.click(within(form).getByRole("button", { name: "Confirm booking" }));
    await waitFor(() => {
      expect(api.createReservation).toHaveBeenCalledTimes(1);
    });
    expect(m(api.createReservation).mock.calls[0]?.[0]).toMatchObject({ tables: ["t-2"] });
  });

  it("refreshes slots and tables after a booking conflict", async () => {
    m(api.createReservation).mockRejectedValueOnce(
      conflict(409, {
        detail:
          "The selected table or time slot is no longer available. Please select another available option.",
        code: "slot_taken",
      }),
    );
    const { user, form, select } = await openForm();
    await user.selectOptions(select, "2026-12-01T20:00:00+00:00");
    await within(form).findByText(/best table:/);
    const slotCalls = m(api.fetchSlots).mock.calls.length;
    await user.click(within(form).getByRole("button", { name: "Confirm booking" }));
    expect(await within(form).findByRole("alert")).toHaveTextContent(/no longer available/);
    await waitFor(() => {
      expect(m(api.fetchSlots).mock.calls.length).toBeGreaterThan(slotCalls);
    });
    // A retry is a new attempt with a fresh idempotency key.
    await user.click(within(form).getByRole("button", { name: "Confirm booking" }));
    await waitFor(() => {
      expect(api.createReservation).toHaveBeenCalledTimes(2);
    });
    const keys = m(api.createReservation).mock.calls.map((c) => c[1]);
    expect(keys[0]).not.toEqual(keys[1]);
  });

  it("shows server field errors and keeps the form", async () => {
    m(api.createReservation).mockRejectedValueOnce(
      conflict(400, { customer_phone: ["Enter a valid phone number."] }),
    );
    const { user, form, select } = await openForm();
    await user.selectOptions(select, "2026-12-01T20:00:00+00:00");
    await within(form).findByText(/best table:/);
    await user.click(within(form).getByRole("button", { name: "Confirm booking" }));
    expect(await within(form).findByText("Enter a valid phone number.")).toBeInTheDocument();
  });

  it("shows a closed day and a load error with retry", async () => {
    m(api.fetchSlots).mockResolvedValueOnce({
      ...walkInSlots,
      closed: true,
      closed_reason: "Christmas Day",
      slots: [],
    });
    const { form } = await (async () => {
      const r = renderApp(URL);
      return { ...r, form: await screen.findByRole("dialog", { name: "Walk-in booking" }) };
    })();
    expect(await within(form).findByText(/closed on .*Christmas Day/)).toBeInTheDocument();
  });

  it("shows an error state when times can't be loaded", async () => {
    m(api.fetchSlots).mockRejectedValue(new Error("network"));
    renderApp(URL);
    const form = await screen.findByRole("dialog", { name: "Walk-in booking" });
    expect(await within(form).findByText("Couldn't load available times.")).toBeInTheDocument();
    expect(within(form).getByRole("button", { name: /Retry|Try again/ })).toBeInTheDocument();
  });

  it("shows times in the branch's time zone, not the device's", async () => {
    const kolkata = testBranches.map((b, i) => (i === 0 ? { ...b, timezone: "Asia/Kolkata" } : b));
    m(branchesApi.fetchAccessibleBranches).mockResolvedValue(kolkata);
    const { user, form, select } = await openForm();
    expect(form).toHaveTextContent("Asia/Kolkata");
    await user.selectOptions(select, "2026-12-01T18:00:00+00:00");
    // 18:00 UTC = 23:30 IST; release 19:15 UTC = 00:45 IST.
    const facts = within(form).getByText("Cleaning buffer").closest("dl");
    expect(facts).toHaveTextContent("Start23:30");
    expect(facts).toHaveTextContent("Table released00:45");
  });

  it("names a guest without details 'Walk-in Guest' in the summary", async () => {
    const { form } = await openForm();
    const summary = within(form).getByRole("region", { name: "Booking summary" });
    expect(summary).toHaveTextContent("GuestWalk-in Guest");
  });
});

describe("occupancy actions in the reservation drawer", () => {
  it("marks cleaning done for a completed booking", async () => {
    m(api.fetchReservation).mockResolvedValue(
      reservation({ status: "completed", completed_at: "2026-12-01T12:40:00+00:00" }),
    );
    m(api.reservationAction).mockResolvedValue(reservation({ status: "completed" }));
    const { user } = renderApp("/reservations/all?reservation=r-1");
    const drawer = await screen.findByRole("dialog", { name: "Reservation R-ABC1234" });
    await user.click(within(drawer).getByRole("button", { name: "Mark cleaning done" }));
    await waitFor(() => {
      expect(api.reservationAction).toHaveBeenCalledWith("r-1", "cleaning-done", undefined);
    });
  });

  it("extends a seated booking and flags an overdue party", async () => {
    m(api.fetchReservation).mockResolvedValue(
      reservation({
        status: "checked_in",
        start_at: "2020-01-01T12:00:00+00:00",
        end_at: "2020-01-01T13:00:00+00:00",
        checked_in_at: "2020-01-01T12:00:00+00:00",
      }),
    );
    m(api.extendReservation).mockResolvedValue(reservation({ status: "checked_in" }));
    const { user } = renderApp("/reservations/all?reservation=r-1");
    const drawer = await screen.findByRole("dialog", { name: "Reservation R-ABC1234" });
    expect(within(drawer).getByRole("alert")).toHaveTextContent("Overdue");
    await user.click(within(drawer).getByRole("button", { name: "+30 min" }));
    await waitFor(() => {
      expect(api.extendReservation).toHaveBeenCalledWith("r-1", 30);
    });
  });
});
