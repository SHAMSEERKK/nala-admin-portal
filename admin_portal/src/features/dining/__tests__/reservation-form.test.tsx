import { screen, waitFor, within } from "@testing-library/react";
import { AxiosError, type AxiosResponse } from "axios";
import { beforeEach, describe, expect, it, vi } from "vitest";

import * as authApi from "@/features/auth/api/authApi";
import * as api from "@/features/dining/api/diningApi";
import { reservation, slot, slots, stats } from "@/features/dining/__tests__/fixtures";
import type { Alternatives, SlotsResponse } from "@/features/dining/types";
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
  fetchAvailability: vi.fn(),
  fetchTableAvailability: vi.fn(),
  fetchTables: vi.fn(),
  createReservation: vi.fn(),
  fetchReservation: vi.fn(),
  fetchReservations: vi.fn(),
}));

const m = vi.mocked;
const URL = "/reservations/all?new=1";

const daySlots: SlotsResponse = {
  ...slots,
  slots: [
    slot({ start_at: "2026-12-01T18:00:00+00:00", rule_name: "Dinner" }),
    slot({ start_at: "2026-12-01T18:30:00+00:00", available: false }),
    slot({ start_at: "2026-12-01T19:00:00+00:00" }),
    slot({ start_at: "2026-12-01T20:00:00+00:00" }),
  ],
};

const alternatives: Alternatives = {
  date: "2026-12-01",
  guests: 2,
  duration_minutes: 60,
  earlier: [],
  later: [
    {
      id: "2026-12-01T20:00:00+00:00",
      start_at: "2026-12-01T20:00:00+00:00",
      end_at: "2026-12-01T21:00:00+00:00",
      label: "20:00-21:00",
      duration_minutes: 60,
    },
  ],
  shorter_durations: [
    {
      id: "2026-12-01T18:00:00+00:00",
      start_at: "2026-12-01T18:00:00+00:00",
      end_at: "2026-12-01T18:30:00+00:00",
      label: "18:00-18:30",
      duration_minutes: 30,
    },
  ],
  other_dates: [],
};

function axiosError(status: number, data: unknown) {
  return new AxiosError("x", "ERR", undefined, null, { status, data } as AxiosResponse);
}

beforeEach(() => {
  m(authApi.restoreSession).mockResolvedValue(testAdmin);
  m(api.fetchStats).mockResolvedValue(stats);
  m(api.fetchSections).mockResolvedValue([]);
  m(api.fetchSlots).mockImplementation((params) =>
    Promise.resolve({
      ...daySlots,
      requested_duration_minutes: params.duration_minutes ?? null,
      slots: daySlots.slots.map((s) =>
        params.duration_minutes ? { ...s, duration_minutes: params.duration_minutes } : s,
      ),
    }),
  );
  m(api.fetchAvailability).mockResolvedValue({ ...daySlots, alternatives });
  m(api.fetchTables).mockResolvedValue({ count: 0, next: null, previous: null, results: [] });
  m(api.fetchReservation).mockResolvedValue(reservation());
  m(api.fetchReservations).mockResolvedValue({ count: 0, next: null, previous: null, results: [] });
  m(api.createReservation).mockResolvedValue(reservation());
});

async function openForm() {
  const rendered = renderApp(URL);
  const form = await screen.findByRole("dialog", { name: "New reservation" });
  const select = await within(form).findByLabelText("Time slot");
  return { ...rendered, form, select };
}

describe("reservation form", () => {
  it("never auto-selects a slot and disables unavailable ones with the reason", async () => {
    const { form, select } = await openForm();
    expect(select).toHaveValue("");
    expect(within(form).getByRole("button", { name: "Confirm reservation" })).toBeDisabled();
    expect(
      within(form).getByRole("option", { name: /18:30-19:30 — No suitable table/ }),
    ).toBeDisabled();
    expect(within(form).getByRole("option", { name: "18:00-19:00 · Dinner" })).toBeEnabled();
  });

  it("asks the backend for slots with the chosen dining duration", async () => {
    const { user, form } = await openForm();
    const duration = within(form).getByLabelText("Dining duration");
    expect(
      within(duration)
        .getAllByRole("option")
        .map((o) => o.textContent),
    ).toEqual([
      "Default (60 min)",
      "30 minutes",
      "45 minutes",
      "60 minutes",
      "90 minutes",
      "120 minutes",
    ]);
    await user.selectOptions(duration, "90");
    await waitFor(() => {
      expect(api.fetchSlots).toHaveBeenLastCalledWith(
        expect.objectContaining({ duration_minutes: 90, guests: 2 }),
      );
    });
  });

  it("clears the chosen slot when the party size changes", async () => {
    const { user, form, select } = await openForm();
    await user.selectOptions(select, "2026-12-01T19:00:00+00:00");
    expect(select).toHaveValue("2026-12-01T19:00:00+00:00");
    const guests = within(form).getByLabelText("Guests");
    await user.clear(guests);
    await user.type(guests, "3");
    await waitFor(() => {
      expect(within(form).getByLabelText("Time slot")).toHaveValue("");
    });
  });

  it("shows alternatives after a 409 and fills the form without submitting", async () => {
    m(api.createReservation).mockRejectedValueOnce(
      axiosError(409, {
        detail: "No table is available for this time and party size.",
        code: "no_availability",
        alternatives: [],
      }),
    );
    const { user, form, select } = await openForm();
    await user.selectOptions(select, "2026-12-01T19:00:00+00:00");
    await user.type(within(form).getByLabelText(/Guest name/), "Asha");
    await user.click(within(form).getByRole("button", { name: "Confirm reservation" }));

    const panel = await within(form).findByRole("alert", { name: "Alternative options" });
    expect(panel).toHaveTextContent("No table is available");
    expect(within(panel).getByRole("button", { name: /shorter: 30 min/ })).toBeInTheDocument();
    await user.click(within(panel).getByRole("button", { name: "20:00" }));

    expect(api.createReservation).toHaveBeenCalledTimes(1); // picking never submits
    await waitFor(() => {
      expect(within(form).getByLabelText("Time slot")).toHaveValue("2026-12-01T20:00:00+00:00");
    });
  });
});
