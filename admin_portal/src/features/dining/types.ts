/** Mirrors backend/apps/dining/api/serializers.py and services/overview.py. */

export type TableState =
  "available" | "reserved" | "occupied" | "pending" | "cleaning" | "blocked" | "inactive";

export type ReservationStatus =
  | "pending_approval"
  | "held"
  | "confirmed"
  | "checked_in"
  | "completed"
  | "cancelled"
  | "rejected"
  | "no_show"
  | "expired";

export type ReservationSource = "website" | "admin" | "phone" | "walk_in";
export type TableShape = "round" | "square" | "rectangle" | "oval" | "booth";
export type BlockReason = "maintenance" | "cleaning" | "private_event" | "operational" | "other";
export type ConfirmationMode = "automatic" | "manual" | "hybrid";
export type AllocationStrategy = "single_table_priority" | "minimum_wasted_seats";

export interface Paginated<T> {
  count: number;
  next: string | null;
  previous: string | null;
  results: T[];
}

export interface Section {
  id: string;
  name: string;
  description: string;
  display_order: number;
  is_active: boolean;
  table_count: number;
}

export interface ReservationBrief {
  id: string;
  reference: string;
  customer_name: string | null;
  guest_count: number;
  start_at: string;
  end_at: string;
  status: ReservationStatus;
  source: ReservationSource;
}

export interface Table {
  id: string;
  code: string;
  name: string;
  min_capacity: number;
  max_capacity: number;
  shape: TableShape;
  description: string;
  display_order: number;
  online_booking_enabled: boolean;
  combinable: boolean;
  is_active: boolean;
  section: { id: string; name: string };
  pos_x: number | null;
  pos_y: number | null;
  rotation: number;
}

export interface TableWithState extends Table {
  state: TableState;
  overrun: boolean;
  /** Seated party overran and the next booking is due before the table can be free. */
  next_conflict: boolean;
  /** Completed reservation whose cleaning time the table is in (state "cleaning"). */
  cleaning_reservation: ReservationBrief | null;
  current_reservation: ReservationBrief | null;
  next_reservation: ReservationBrief | null;
  block: { id: string; reason: BlockReason; ends_at: string } | null;
  /** When the table is expected to be free again (incl. cleaning). */
  release_at: string | null;
  /** Available now: free until this moment (next booking or block); null = rest of day. */
  free_until: string | null;
}

export interface Combination {
  id: string;
  name: string;
  capacity: number;
  min_capacity: number;
  priority: number;
  is_active: boolean;
  tables: { id: string; code: string; max_capacity: number }[];
  seats_sum: number;
}

export interface Block {
  id: string;
  table: { id: string; code: string };
  starts_at: string;
  ends_at: string;
  reason: BlockReason;
  notes: string;
  created_by: string | null;
  created_at: string;
  cancelled_at: string | null;
  is_active: boolean;
}

export interface TimelineReservationItem {
  kind: "reservation";
  id: string;
  reference: string;
  customer_name: string | null;
  guest_count: number;
  status: ReservationStatus;
  source: ReservationSource;
  /** When the party started using the table (earlier than scheduled if seated early). */
  start_at: string;
  scheduled_start_at: string;
  scheduled_end_at: string;
  end_at: string;
  buffer_end_at: string;
  overrun: boolean;
  combination: string | null;
  tables: string[];
}

export interface TimelineBlockItem {
  kind: "block";
  id: string;
  reason: BlockReason;
  notes: string;
  start_at: string;
  end_at: string;
}

export type TimelineItem = TimelineReservationItem | TimelineBlockItem;

export interface TableDetail extends TableWithState {
  upcoming: ReservationBrief[];
  history: ReservationBrief[];
  combinations: Combination[];
  blocks: Block[];
  activity: {
    action: string;
    actor: string | null;
    changes: Record<string, unknown>;
    created_at: string;
  }[];
  day: {
    date: string;
    window_start: string;
    window_end: string;
    now: string;
    items: TimelineItem[];
  };
}

export interface ReservationEvent {
  event_type: string;
  from_status: string;
  to_status: string;
  actor: string | null;
  data: Record<string, unknown>;
  created_at: string;
}

export interface Reservation {
  id: string;
  reference: string;
  customer_name: string | null;
  customer_phone: string | null;
  customer_email: string | null;
  guest_count: number;
  service_date: string;
  start_at: string;
  end_at: string;
  source: ReservationSource;
  status: ReservationStatus;
  tables: { id: string; code: string; max_capacity: number }[];
  combination: string | null;
  seating_preference: { id: string; name: string } | null;
  special_requests: string;
  internal_notes: string;
  overbooked: boolean;
  duration_minutes: number;
  /** Cleaning buffer agreed when booked (snapshot). */
  cleaning_buffer_minutes: number | null;
  booking_rule_name: string;
  branch_name: string;
  hold_expires_at: string | null;
  created_by: string | null;
  created_at: string;
  updated_at: string;
  confirmed_at: string | null;
  checked_in_at: string | null;
  completed_at: string | null;
  cleaning_completed_at: string | null;
  cancelled_at: string | null;
  cancellation_reason: string;
}

export interface ReservationDetail extends Reservation {
  events: ReservationEvent[];
}

export interface Timeline {
  date: string;
  timezone: string;
  window_start: string;
  window_end: string;
  now: string;
  buffer_minutes: number;
  tables: {
    id: string;
    code: string;
    name: string;
    max_capacity: number;
    section: string;
    is_active: boolean;
    items: TimelineItem[];
    gaps: TimelineGap[];
  }[];
  unassigned: Reservation[];
  closed: boolean;
  closed_reason: string;
  periods: SchedulePeriod[];
  closures: ScheduleClosureItem[];
}

export interface TimelineGap {
  start_at: string;
  end_at: string;
  minutes: number;
  /** A generated start time inside fits the shortest allowed duration + buffer. */
  usable: boolean;
  first_start_at: string | null;
}

export interface DiningStats {
  at: string;
  is_now: boolean;
  tables: {
    total: number;
    active: number;
    seating_capacity: number;
    by_state: Record<TableState, number>;
  };
  today: {
    date: string;
    reservations: number;
    covers: number;
    upcoming: number;
    pending_approval: number;
    checked_in: number;
    no_shows: number;
    walk_ins: number;
    utilization_percent: number;
    open_minutes: number;
    /** Start times still bookable today for a party of two. */
    booking_opportunities: number;
    schedule_source: ScheduleSource;
    closed: boolean;
  };
  upcoming_window: {
    hours: number;
    /** Tables free now with a booking starting within the window. */
    free_now_reserved_soon: number;
    reservations: number;
  };
}

export type SlotReason =
  | "passed"
  | "too_soon"
  | "too_far_ahead"
  | "full"
  | "duration_not_allowed"
  | "past_closing"
  | "outside_service_period"
  | "closed_period";

export interface Slot {
  /** Unambiguous slot identifier (= start_at). */
  id: string;
  /** Unambiguous instant (ISO 8601 with offset); also the slot's id. */
  start_at: string;
  end_at: string;
  /** end_at plus the cleaning buffer: when the table is free again. */
  release_at: string;
  /** "HH:MM-HH:MM" in the branch's time zone. */
  label: string;
  state: "available" | "full" | "passed" | "unavailable";
  available: boolean;
  reason: SlotReason | null;
  reason_text: string;
  duration_minutes: number;
  cleaning_buffer_minutes: number;
  slot_interval_minutes: number;
  /** Booking rule that applies at this start time ("" = branch defaults). */
  rule_name: string;
  /** Walk-in slots only: guests at the door can be seated now for this slot. */
  seatable_now?: boolean;
}

export interface SlotsResponse {
  date: string;
  guests: number;
  closed: boolean;
  closed_reason: string;
  group_booking_required: boolean;
  timezone: string;
  schedule_source: ScheduleSource;
  periods: SchedulePeriod[];
  closures: ScheduleClosureItem[];
  segments: ScheduleSegment[];
  slot_interval_minutes: number;
  duration_minutes: number;
  default_duration_minutes: number;
  requested_duration_minutes: number | null;
  /** Durations bookable on this date (union over service periods), ascending. */
  allowed_durations: number[];
  flexible_duration_enabled: boolean;
  cleaning_buffer_minutes: number;
  slots: Slot[];
  alternatives?: Alternatives;
}

export interface AlternativeSlot {
  id: string;
  start_at: string;
  end_at: string;
  label: string;
  duration_minutes: number;
  release_at?: string;
  rule_name?: string;
}

export interface Alternatives {
  date: string;
  guests: number;
  duration_minutes: number;
  earlier: AlternativeSlot[];
  later: AlternativeSlot[];
  shorter_durations: AlternativeSlot[];
  other_dates: { date: string; slots: AlternativeSlot[] }[];
}

export type ScheduleSource = "weekly" | "special_hours" | "holiday" | "closed" | "none";

export interface SchedulePeriod {
  starts_at: string;
  ends_at: string;
  label: string;
  ends_next_day: boolean;
}

export type ClosureKind = "partial_closure" | "booking_block";

export interface ScheduleClosureItem {
  id: string;
  kind: ClosureKind;
  starts_at: string;
  ends_at: string;
  label: string;
  reason: string;
  online_only: boolean;
}

export interface SlotConfig {
  slot_interval_minutes: number;
  default_duration_minutes: number;
  flexible_duration_enabled: boolean;
  allowed_durations: number[];
  min_duration_minutes: number;
  max_duration_minutes: number;
  cleaning_buffer_minutes: number;
  closing_policy: ClosingPolicy;
  rule_id: number | null;
  rule_name: string;
  restrict_to_period: boolean;
}

export interface ScheduleSegment extends SlotConfig {
  starts_at: string;
  ends_at: string;
  label: string;
}

export interface DaySchedule {
  date: string;
  weekday: number;
  timezone: string;
  source: ScheduleSource;
  closed: boolean;
  note: string;
  periods: SchedulePeriod[];
  closures: ScheduleClosureItem[];
  segments: ScheduleSegment[];
  defaults: SlotConfig;
  special_day_ids: number[];
}

export interface ScheduleConflict {
  id: string;
  reference: string;
  customer_name: string | null;
  guest_count: number;
  service_date: string;
  start_at: string;
  end_at: string;
  label: string;
  status: ReservationStatus;
  source: ReservationSource;
  tables: string[];
  reason: "closed" | "outside_hours" | "closure";
  reason_text: string;
}

export interface ScheduleImpact {
  applied: boolean;
  conflicts: ScheduleConflict[];
  conflict_count: number;
  affected_dates: string[];
  summary: string;
}

export interface CalendarDay {
  date: string;
  weekday: number;
  source: ScheduleSource;
  closed: boolean;
  note: string;
  periods: SchedulePeriod[];
  closures: ScheduleClosureItem[];
  rules: string[];
  reservations: number;
  covers: number;
  /** Upcoming reservations that no longer fit the effective schedule. */
  conflicts: number;
  table_blocks: number;
}

export interface CalendarResponse {
  timezone: string;
  first: string;
  last: string;
  days: CalendarDay[];
}

export interface CalendarDayDetail extends DaySchedule {
  reservation_count: number;
  covers: number;
  walk_ins: number;
  conflicts: ScheduleConflict[];
  special_days: {
    id: number;
    kind: SpecialDayKind;
    is_closed: boolean;
    opens_at: string | null;
    closes_at: string | null;
    note: string;
  }[];
  rules: {
    id: number;
    name: string;
    level: "date" | "weekday";
    start_time: string;
    end_time: string;
  }[];
  is_past: boolean;
}

export type SpecialDayKind = "special_hours" | "holiday" | "closed";
export type OverrideAction = "special_hours" | "close" | "holiday" | "restore";
export type OverrideScope = "date" | "dates" | "range" | "weekday";
export type ClosingPolicy = "dining_within_hours" | "cleaning_within_hours";

export interface Closure {
  id: string;
  kind: ClosureKind;
  starts_at: string;
  ends_at: string;
  reason: string;
  online_only: boolean;
  cancelled_at: string | null;
  created_at: string;
}

export interface BookingRule {
  id: number;
  name: string;
  /** 0 = Monday … 6 = Sunday; empty = every day. */
  weekdays: number[];
  specific_date: string | null;
  start_time: string;
  end_time: string;
  slot_interval_minutes: number | null;
  dining_duration_minutes: number | null;
  flexible_duration_enabled: boolean | null;
  allowed_durations: number[] | null;
  min_duration_minutes: number | null;
  max_duration_minutes: number | null;
  cleaning_buffer_minutes: number | null;
  restrict_to_period: boolean;
  is_active: boolean;
  created_at: string;
  updated_at: string;
}

export interface SlotOverview {
  date: string;
  closed: boolean;
  total_seats: number;
  slot_interval_minutes: number;
  slots: {
    start_at: string;
    end_at: string;
    booked_guests: number;
    total_seats: number;
    reservations: number;
    status: "open" | "full" | "overbooked";
    passed: boolean;
  }[];
}

export interface TableAvailability {
  start_at: string;
  end_at: string;
  release_at: string;
  allocation_strategy: AllocationStrategy;
  /** What automatic allocation would assign (null = nothing fits). */
  suggested: {
    tables: string[];
    codes: string[];
    capacity: number;
    combination: string | null;
  } | null;
  tables: {
    id: string;
    code: string;
    name: string;
    section: string;
    min_capacity: number;
    max_capacity: number;
    fits: boolean;
    free: boolean;
    /** Why the table can't take this party (null = it can). */
    reason: string | null;
    next_booking: { reference: string | null; start_at: string } | null;
  }[];
  combinations: {
    id: string;
    name: string;
    capacity: number;
    tables: string[];
    fits: boolean;
    free: boolean;
    reason: string | null;
  }[];
}

export interface BookingSettings {
  slot_interval_minutes: number;
  dining_duration_minutes: number;
  cleaning_buffer_minutes: number;
  flexible_duration_enabled: boolean;
  min_duration_minutes: number;
  max_duration_minutes: number;
  allowed_durations: number[];
  gap_optimization_enabled: boolean;
  closing_policy: ClosingPolicy;
  alternative_search_days: number;
  /** Always "manual": walk-in time slots are never auto-selected. */
  readonly walk_in_slot_selection: "manual";
  min_advance_minutes: number;
  max_advance_days: number;
  min_guests: number;
  max_guests: number;
  max_online_guests: number;
  online_booking_enabled: boolean;
  combinations_enabled: boolean;
  confirmation_mode: ConfirmationMode;
  allocation_strategy: AllocationStrategy;
  hold_minutes: number;
  pending_approval_hold_minutes: number;
  late_arrival_grace_minutes: number;
  no_show_grace_minutes: number;
  cancellation_policy: string;
}

export interface OperatingPeriod {
  weekday: number;
  opens_at: string;
  closes_at: string;
}

export interface SpecialDay {
  id: number;
  date: string;
  kind: SpecialDayKind;
  is_closed: boolean;
  opens_at: string | null;
  closes_at: string | null;
  note: string;
}

export interface Conflict {
  id: string;
  reference: string;
  customer_name: string | null;
  guest_count: number;
  start_at: string;
  end_at: string;
  status: ReservationStatus;
}
