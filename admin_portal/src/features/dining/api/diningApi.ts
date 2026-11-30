/** Typed client for /api/v1/admin/dining/*. X-Branch-ID is added by the API client. */
import type {
  Block,
  BookingRule,
  CalendarDayDetail,
  CalendarResponse,
  Closure,
  ClosureKind,
  DaySchedule,
  OverrideAction,
  OverrideScope,
  ScheduleImpact,
  BlockReason,
  BookingSettings,
  Combination,
  DiningStats,
  OperatingPeriod,
  Paginated,
  Reservation,
  ReservationDetail,
  Section,
  SlotOverview,
  SlotsResponse,
  SpecialDay,
  Table,
  TableAvailability,
  TableDetail,
  TableShape,
  TableWithState,
  Timeline,
} from "@/features/dining/types";
import { apiClient } from "@/services/api-client";

const D = "/admin/dining";

type Params = Record<string, string | number | boolean | undefined | null>;

function clean(params: Params): Record<string, string | number | boolean> {
  return Object.fromEntries(
    Object.entries(params).filter(([, v]) => v !== undefined && v !== null && v !== ""),
  ) as Record<string, string | number | boolean>;
}

async function get<T>(url: string, params: Params = {}): Promise<T> {
  const { data } = await apiClient.get<T>(url, { params: clean(params) });
  return data;
}

async function send<T>(
  method: "post" | "patch" | "put" | "delete",
  url: string,
  body?: unknown,
  headers?: Record<string, string>,
): Promise<T> {
  const { data } = await apiClient.request<T>({
    method,
    url,
    data: body,
    ...(headers ? { headers } : {}),
  });
  return data;
}

// --- overview ------------------------------------------------------------------------
export const fetchStats = (at?: string) => get<DiningStats>(`${D}/stats/`, { at });
export const fetchTimeline = (params: { date: string; section?: string; min_capacity?: number }) =>
  get<Timeline>(`${D}/timeline/`, params);
export const fetchSlots = (params: {
  date: string;
  walk_in?: boolean;
  guests: number;
  section?: string;
  duration_minutes?: number;
  exclude_reservation?: string;
}) => get<SlotsResponse>(`${D}/slots/`, params);
/** Authoritative availability + alternatives when nothing (or `alternatives`) is asked. */
export const fetchAvailability = (params: {
  date: string;
  guests: number;
  duration_minutes?: number;
  section?: string;
  walk_in?: boolean;
  exclude_reservation?: string;
  alternatives?: boolean;
  around?: string;
}) => get<SlotsResponse>(`${D}/availability/`, params);
export const fetchScheduleDay = (date: string) => get<DaySchedule>(`${D}/schedule/day/`, { date });
export const fetchSlotOverview = (date: string) =>
  get<SlotOverview>(`${D}/slot-overview/`, { date });
export const fetchTableAvailability = (params: {
  start_at: string;
  duration_minutes?: number;
  guests: number;
  exclude_reservation?: string;
}) => get<TableAvailability>(`${D}/availability/tables/`, params);

// --- sections ------------------------------------------------------------------------
export interface SectionInput {
  name: string;
  description?: string;
  display_order?: number;
  is_active?: boolean;
}
export const fetchSections = () => get<Section[]>(`${D}/sections/`);
export const createSection = (body: SectionInput) => send<Section>("post", `${D}/sections/`, body);
export const updateSection = (id: string, body: Partial<SectionInput>) =>
  send<Section>("patch", `${D}/sections/${id}/`, body);
export const archiveSection = (id: string) => send<undefined>("delete", `${D}/sections/${id}/`);

// --- tables --------------------------------------------------------------------------
export interface TableFilters {
  at?: string | undefined;
  search?: string | undefined;
  section?: string | undefined;
  min_capacity?: number | undefined;
  state?: string | undefined;
  active?: boolean | undefined;
  online?: boolean | undefined;
  ordering?: string | undefined;
  page?: number | undefined;
  page_size?: number | undefined;
}
export interface TableInput {
  section: string;
  code: string;
  name?: string;
  min_capacity?: number;
  max_capacity: number;
  shape?: TableShape;
  description?: string;
  display_order?: number;
  online_booking_enabled?: boolean;
  combinable?: boolean;
}
export const fetchTables = (filters: TableFilters) =>
  get<Paginated<TableWithState>>(`${D}/tables/`, filters as Params);
export const fetchTable = (id: string, params: { at?: string; date?: string } = {}) =>
  get<TableDetail>(`${D}/tables/${id}/`, params);
export const createTable = (body: TableInput) => send<Table>("post", `${D}/tables/`, body);
export const updateTable = (id: string, body: Partial<TableInput>) =>
  send<Table>("patch", `${D}/tables/${id}/`, body);
export const tableAction = (id: string, action: "activate" | "deactivate" | "archive") =>
  send<Table>("post", `${D}/tables/${id}/${action}/`);
export const saveLayout = (
  tables: { table: string; pos_x: number; pos_y: number; rotation?: number }[],
) => send<undefined>("put", `${D}/tables/layout/`, { tables });

// --- combinations --------------------------------------------------------------------
export interface CombinationInput {
  name: string;
  tables: string[];
  capacity: number;
  min_capacity?: number;
  priority?: number;
  is_active?: boolean;
}
export const fetchCombinations = () => get<Combination[]>(`${D}/combinations/`);
export const createCombination = (body: CombinationInput) =>
  send<Combination>("post", `${D}/combinations/`, body);
export const updateCombination = (id: string, body: Partial<CombinationInput>) =>
  send<Combination>("patch", `${D}/combinations/${id}/`, body);
export const deleteCombination = (id: string) =>
  send<undefined>("delete", `${D}/combinations/${id}/`);

// --- settings & hours ----------------------------------------------------------------
export const fetchBookingSettings = () => get<BookingSettings>(`${D}/settings/`);
export const updateBookingSettings = (body: Partial<BookingSettings>) =>
  send<BookingSettings>("patch", `${D}/settings/`, body);
export const fetchWeeklyHours = () => get<{ periods: OperatingPeriod[] }>(`${D}/hours/`);
export const saveWeeklyHours = (periods: OperatingPeriod[], dryRun = false) =>
  send<ScheduleImpact & { periods?: OperatingPeriod[] }>("put", `${D}/hours/`, {
    periods,
    dry_run: dryRun,
  });
export const fetchSpecialDays = () => get<SpecialDay[]>(`${D}/special-days/`);
export const addSpecialDay = (body: Omit<SpecialDay, "id">) =>
  send<SpecialDay & { affected_reservations: number }>("post", `${D}/special-days/`, body);
export const deleteSpecialDay = (id: number) =>
  send<undefined>("delete", `${D}/special-days/${String(id)}/`);

// --- blocks --------------------------------------------------------------------------
export interface BlockInput {
  table: string;
  starts_at: string;
  ends_at: string;
  reason: BlockReason;
  notes?: string;
}
export const fetchBlocks = (params: { table?: string; active?: boolean; page?: number }) =>
  get<Paginated<Block>>(`${D}/blocks/`, params);
export const createBlock = (body: BlockInput) => send<Block>("post", `${D}/blocks/`, body);
export const cancelBlock = (id: string) => send<Block>("post", `${D}/blocks/${id}/cancel/`);

// --- reservations --------------------------------------------------------------------
export interface ReservationFilters {
  date_from?: string | undefined;
  date_to?: string | undefined;
  status?: string | undefined;
  source?: string | undefined;
  search?: string | undefined;
  table?: string | undefined;
  overbooked?: boolean | undefined;
  guests_min?: number | undefined;
  guests_max?: number | undefined;
  /** Branch-local "HH:MM". */
  time_from?: string | undefined;
  time_to?: string | undefined;
  ordering?: string | undefined;
  page?: number | undefined;
  page_size?: number | undefined;
}
export interface ReservationInput {
  source: "admin" | "phone" | "walk_in";
  guest_count: number;
  start_at?: string;
  duration_minutes?: number;
  section?: string | null;
  tables?: string[];
  customer_name?: string | null;
  customer_phone?: string | null;
  customer_email?: string | null;
  special_requests?: string;
  internal_notes?: string;
  allow_overbook?: boolean;
  /** Walk-ins: guests are present and sit down now (checked in). */
  seat_now?: boolean;
}
export const fetchReservations = (filters: ReservationFilters) =>
  get<Paginated<Reservation>>(`${D}/reservations/`, filters as Params);
export const fetchReservation = (id: string) => get<ReservationDetail>(`${D}/reservations/${id}/`);
export const createReservation = (body: ReservationInput, idempotencyKey: string) =>
  send<ReservationDetail>("post", `${D}/reservations/`, body, {
    "Idempotency-Key": idempotencyKey,
  });
export const updateReservation = (
  id: string,
  body: Partial<
    Pick<
      Reservation,
      "customer_name" | "customer_phone" | "customer_email" | "special_requests" | "internal_notes"
    >
  >,
) => send<ReservationDetail>("patch", `${D}/reservations/${id}/`, body);

export type ReservationAction =
  "confirm" | "reject" | "cancel" | "check-in" | "complete" | "no-show" | "cleaning-done";
export const reservationAction = (id: string, action: ReservationAction, reason?: string) =>
  send<ReservationDetail>(
    "post",
    `${D}/reservations/${id}/${action}/`,
    reason !== undefined ? { reason } : {},
  );
export const extendReservation = (id: string, minutes: number) =>
  send<ReservationDetail>("post", `${D}/reservations/${id}/extend/`, { minutes });
export const reassignReservation = (id: string, tables: string[]) =>
  send<ReservationDetail>("post", `${D}/reservations/${id}/reassign/`, { tables });
export interface RescheduleInput {
  start_at: string;
  duration_minutes?: number;
  guest_count?: number;
  section?: string | null;
  tables?: string[];
}
export const rescheduleReservation = (id: string, body: RescheduleInput) =>
  send<ReservationDetail>("post", `${D}/reservations/${id}/reschedule/`, body);

// --- schedule administration --------------------------------------------------------
export const fetchCalendar = (from: string, to: string) =>
  get<CalendarResponse>(`${D}/calendar/`, { from, to });
export const fetchCalendarDay = (date: string) =>
  get<CalendarDayDetail>(`${D}/calendar/day/`, { date });

export interface PeriodInput {
  opens_at: string;
  closes_at: string;
}
export interface ScopeInput {
  scope: OverrideScope;
  dates?: string[];
  start_date?: string;
  end_date?: string;
  dry_run?: boolean;
}
export interface OverrideInput extends ScopeInput {
  action: OverrideAction;
  weekday?: number;
  periods?: PeriodInput[];
  note?: string;
}
export const applyOverride = (body: OverrideInput) =>
  send<ScheduleImpact>("post", `${D}/calendar/overrides/`, body);

export interface ClosureInput extends ScopeInput {
  kind: ClosureKind;
  start_time: string;
  end_time: string;
  reason?: string;
}
export const fetchClosures = (from: string, to: string) =>
  get<Closure[]>(`${D}/closures/`, { from, to });
export const addClosures = (body: ClosureInput) =>
  send<ScheduleImpact & { closures: Closure[] }>("post", `${D}/closures/`, body);
export const cancelClosure = (id: string) => send<Closure>("post", `${D}/closures/${id}/cancel/`);

export type BookingRuleInput = Omit<BookingRule, "id" | "created_at" | "updated_at">;
export interface RuleImpact {
  summary: string;
  upcoming_reservations_unchanged: number;
}
export const fetchBookingRules = () => get<BookingRule[]>(`${D}/booking-rules/`);
export const createBookingRule = (body: BookingRuleInput) =>
  send<BookingRule & { impact: RuleImpact }>("post", `${D}/booking-rules/`, body);
export const updateBookingRule = (id: number, body: Partial<BookingRuleInput>) =>
  send<BookingRule & { impact: RuleImpact }>("patch", `${D}/booking-rules/${String(id)}/`, body);
export const deleteBookingRule = (id: number) =>
  send<undefined>("delete", `${D}/booking-rules/${String(id)}/`);

/** Slot preview for UNSAVED settings, produced by the backend's real generator. */
export const previewSettings = (
  body: Partial<BookingSettings> & { date: string; duration_minutes?: number },
) => send<SlotsResponse>("post", `${D}/settings/preview/`, body);
