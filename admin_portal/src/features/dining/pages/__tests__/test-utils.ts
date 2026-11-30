import { AxiosError, AxiosHeaders, type AxiosResponse } from "axios";

import type { Section, TableWithState } from "@/features/dining/types";

/** An axios error as the API client would throw it, for mocked API functions to reject with. */
export function apiError(status: number, data: Record<string, unknown>): AxiosError {
  const config = { headers: new AxiosHeaders() };
  const response: AxiosResponse = { data, status, statusText: "", headers: {}, config };
  return new AxiosError("Request failed", "ERR_BAD_REQUEST", config, null, response);
}

export function paginated<T>(results: T[], count = results.length) {
  return { count, next: null, previous: null, results };
}

export const indoor: Section = {
  id: "sec-indoor",
  name: "Indoor",
  description: "Main dining room",
  display_order: 0,
  is_active: true,
  table_count: 6,
};

export function table(
  overrides: Partial<TableWithState> & Pick<TableWithState, "id" | "code">,
): TableWithState {
  return {
    name: "",
    min_capacity: 1,
    max_capacity: 4,
    shape: "square",
    description: "",
    display_order: 0,
    online_booking_enabled: true,
    combinable: true,
    is_active: true,
    section: { id: indoor.id, name: indoor.name },
    pos_x: null,
    pos_y: null,
    rotation: 0,
    state: "available",
    overrun: false,
    next_conflict: false,
    cleaning_reservation: null,
    current_reservation: null,
    next_reservation: null,
    block: null,
    release_at: null,
    free_until: null,
    ...overrides,
  };
}

export const conflict = {
  id: "res-1",
  reference: "NR-1001",
  customer_name: "Ada Lovelace",
  guest_count: 4,
  start_at: "2026-12-01T19:00:00Z",
  end_at: "2026-12-01T20:30:00Z",
  status: "confirmed" as const,
};
