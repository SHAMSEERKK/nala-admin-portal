import type {
  DiningStats,
  Paginated,
  ReservationDetail,
  Slot,
  SlotsResponse,
  TableWithState,
  Timeline,
} from "@/features/dining/types";

export function table(overrides: Partial<TableWithState> = {}): TableWithState {
  return {
    id: "t-1",
    code: "T1",
    name: "Window",
    min_capacity: 1,
    max_capacity: 4,
    shape: "square",
    description: "",
    display_order: 0,
    online_booking_enabled: true,
    combinable: true,
    is_active: true,
    section: { id: "s-1", name: "Indoor" },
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

export function page<T>(results: T[]): Paginated<T> {
  return { count: results.length, next: null, previous: null, results };
}

export const stats: DiningStats = {
  at: "2026-12-01T12:00:00Z",
  is_now: true,
  tables: {
    total: 3,
    active: 3,
    seating_capacity: 14,
    by_state: {
      available: 1,
      reserved: 1,
      occupied: 1,
      pending: 0,
      cleaning: 0,
      blocked: 0,
      inactive: 0,
    },
  },
  today: {
    date: "2026-12-01",
    reservations: 5,
    covers: 18,
    upcoming: 3,
    pending_approval: 1,
    checked_in: 1,
    no_shows: 0,
    walk_ins: 1,
    utilization_percent: 42.5,
    open_minutes: 840,
    booking_opportunities: 12,
    schedule_source: "weekly",
    closed: false,
  },
  upcoming_window: { hours: 2, free_now_reserved_soon: 1, reservations: 2 },
};

export const timeline: Timeline = {
  date: "2026-12-01",
  timezone: "Europe/London",
  window_start: "2026-12-01T12:00:00+00:00",
  window_end: "2026-12-01T22:00:00+00:00",
  now: "2026-12-01T13:00:00+00:00",
  buffer_minutes: 15,
  tables: [
    {
      id: "t-2",
      code: "T2",
      name: "",
      max_capacity: 4,
      section: "Indoor",
      is_active: true,
      items: [
        {
          kind: "reservation",
          id: "r-combo",
          reference: "R-COMBO01",
          customer_name: "Patel party",
          guest_count: 6,
          status: "confirmed",
          source: "phone",
          start_at: "2026-12-01T18:00:00+00:00",
          scheduled_start_at: "2026-12-01T18:00:00+00:00",
          scheduled_end_at: "2026-12-01T19:00:00+00:00",
          end_at: "2026-12-01T19:00:00+00:00",
          buffer_end_at: "2026-12-01T19:15:00+00:00",
          overrun: false,
          combination: "T2 + T3",
          tables: ["T2", "T3"],
        },
      ],
      gaps: [],
    },
    {
      id: "t-3",
      code: "T3",
      name: "",
      max_capacity: 2,
      section: "Indoor",
      is_active: true,
      items: [
        {
          kind: "reservation",
          id: "r-combo",
          reference: "R-COMBO01",
          customer_name: "Patel party",
          guest_count: 6,
          status: "confirmed",
          source: "phone",
          start_at: "2026-12-01T18:00:00+00:00",
          scheduled_start_at: "2026-12-01T18:00:00+00:00",
          scheduled_end_at: "2026-12-01T19:00:00+00:00",
          end_at: "2026-12-01T19:00:00+00:00",
          buffer_end_at: "2026-12-01T19:15:00+00:00",
          overrun: false,
          combination: "T2 + T3",
          tables: ["T2", "T3"],
        },
        {
          kind: "block",
          id: "b-1",
          reason: "maintenance",
          notes: "",
          start_at: "2026-12-01T14:00:00+00:00",
          end_at: "2026-12-01T16:00:00+00:00",
        },
      ],
      gaps: [],
    },
  ],
  unassigned: [],
  closed: false,
  closed_reason: "",
  periods: [
    {
      starts_at: "2026-12-01T12:00:00+00:00",
      ends_at: "2026-12-01T22:00:00+00:00",
      label: "12:00-22:00",
      ends_next_day: false,
    },
  ],
  closures: [],
};

/** A generated slot with sensible defaults (60 min, 15 min buffer, branch defaults). */
export function slot(overrides: Partial<Slot> & Pick<Slot, "start_at">): Slot {
  const start = new Date(overrides.start_at);
  const minutes = overrides.duration_minutes ?? 60;
  const end = new Date(start.getTime() + minutes * 60_000);
  const release = new Date(end.getTime() + 15 * 60_000);
  const hhmm = (d: Date) => d.toISOString().slice(11, 16);
  const available = overrides.available ?? true;
  return {
    id: overrides.start_at,
    end_at: end.toISOString().replace(".000Z", "+00:00"),
    release_at: release.toISOString().replace(".000Z", "+00:00"),
    label: `${hhmm(start)}-${hhmm(end)}`,
    state: available ? "available" : "full",
    available,
    reason: available ? null : "full",
    reason_text: available ? "" : "No suitable table is free for the whole time.",
    duration_minutes: minutes,
    cleaning_buffer_minutes: 15,
    slot_interval_minutes: 30,
    rule_name: "",
    ...overrides,
  };
}

export const slots: SlotsResponse = {
  date: "2026-12-01",
  guests: 2,
  closed: false,
  closed_reason: "",
  group_booking_required: false,
  timezone: "Europe/London",
  schedule_source: "weekly",
  periods: [
    {
      starts_at: "2026-12-01T09:00:00+00:00",
      ends_at: "2026-12-01T23:00:00+00:00",
      label: "09:00-23:00",
      ends_next_day: false,
    },
  ],
  closures: [],
  segments: [],
  slot_interval_minutes: 30,
  duration_minutes: 60,
  default_duration_minutes: 60,
  requested_duration_minutes: null,
  allowed_durations: [30, 45, 60, 90, 120],
  flexible_duration_enabled: true,
  cleaning_buffer_minutes: 15,
  slots: [
    slot({ start_at: "2026-12-01T18:00:00+00:00" }),
    slot({ start_at: "2026-12-01T18:30:00+00:00", available: false }),
  ],
};

export function reservation(overrides: Partial<ReservationDetail> = {}): ReservationDetail {
  return {
    id: "r-1",
    reference: "R-ABC1234",
    customer_name: "Asha Thomas",
    customer_phone: "07700 900123",
    customer_email: "asha@example.com",
    guest_count: 4,
    service_date: "2026-12-01",
    start_at: "2026-12-01T19:00:00+00:00",
    end_at: "2026-12-01T20:00:00+00:00",
    source: "phone",
    status: "confirmed",
    tables: [{ id: "t-2", code: "T2", max_capacity: 4 }],
    combination: null,
    seating_preference: null,
    special_requests: "Birthday",
    internal_notes: "",
    overbooked: false,
    duration_minutes: 60,
    cleaning_buffer_minutes: 15,
    booking_rule_name: "",
    branch_name: "Redhill",
    hold_expires_at: null,
    created_by: "Nala Admin",
    created_at: "2026-11-30T10:00:00Z",
    updated_at: "2026-11-30T10:00:00Z",
    confirmed_at: "2026-11-30T10:00:00Z",
    checked_in_at: null,
    completed_at: null,
    cleaning_completed_at: null,
    cancelled_at: null,
    cancellation_reason: "",
    events: [
      {
        event_type: "created",
        from_status: "",
        to_status: "confirmed",
        actor: "Nala Admin",
        data: {},
        created_at: "2026-11-30T10:00:00Z",
      },
    ],
    ...overrides,
  };
}
