/** Typed client for /api/v1/admin/events/*. X-Branch-ID is added by the API client. */
import { apiClient } from "@/services/api-client";

export type EventStatus = "draft" | "published" | "cancelled";
export type Pricing = "free" | "paid";
export type BookingKind = "tickets" | "table";
export type BookingStatus = "confirmed" | "checked_in" | "cancelled" | "no_show";

export interface EventTableType {
  id?: string | null;
  name: string;
  seats: number;
  quantity: number;
  price: string | null;
  /** tables still free (read only) */
  left?: number;
}

export interface EventMenuItem {
  name: string;
  note: string;
  price: string | null;
}

export interface NalaEvent {
  id: string;
  slug: string;
  title: string;
  summary: string;
  description: string;
  /** relative /media/... path, or null */
  image_url: string | null;
  /** branch-local ISO with offset, e.g. 2026-12-20T21:00:00+00:00 */
  starts_at: string;
  ends_at: string;
  status: EventStatus;
  pricing: Pricing;
  tickets_enabled: boolean;
  ticket_price: string | null;
  ticket_capacity: number;
  max_tickets_per_booking: number;
  slots_enabled: boolean;
  slot_first: string | null;
  slot_last: string | null;
  slot_interval_minutes: number;
  slot_capacity: number;
  good_to_know: string[];
  table_types: EventTableType[];
  menu_items: EventMenuItem[];
  slots: { time: string; left: number }[];
  stats: {
    bookings: number;
    guests: number;
    tickets_sold: number;
    tickets_left: number;
    revenue: string;
    sold_out: boolean;
  };
  published_at: string | null;
  updated_at: string;
}

export type EventInput = Omit<
  NalaEvent,
  "id" | "slug" | "image_url" | "status" | "slots" | "stats" | "published_at" | "updated_at"
>;

export interface EventBooking {
  id: string;
  reference: string;
  event: { id: string; title: string; starts_at: string };
  kind: BookingKind;
  table_type: { id: string; name: string } | null;
  quantity: number;
  guest_count: number;
  slot_time: string | null;
  customer_name: string;
  customer_phone: string;
  customer_email: string;
  special_requests: string;
  internal_notes: string;
  unit_price: string | null;
  total: string | null;
  status: BookingStatus;
  source: "online" | "staff";
  created_at: string;
  checked_in_at: string | null;
  cancelled_at: string | null;
}

export interface EventBookingInput {
  kind: BookingKind;
  table_type?: string | null;
  quantity: number;
  guest_count?: number | null;
  slot_time?: string | null;
  customer_name: string;
  customer_phone: string;
  customer_email?: string;
  special_requests?: string;
  internal_notes?: string;
}

const E = "/admin/events";

export async function fetchEvents(params: {
  when?: string;
  search?: string;
}): Promise<NalaEvent[]> {
  const clean = Object.fromEntries(Object.entries(params).filter(([, v]) => v));
  return (await apiClient.get<NalaEvent[]>(`${E}/`, { params: clean })).data;
}
export async function fetchEvent(id: string): Promise<NalaEvent> {
  return (await apiClient.get<NalaEvent>(`${E}/${id}/`)).data;
}
export async function createEvent(body: EventInput): Promise<NalaEvent> {
  return (await apiClient.post<NalaEvent>(`${E}/`, body)).data;
}
export async function updateEvent(id: string, body: Partial<EventInput>): Promise<NalaEvent> {
  return (await apiClient.patch<NalaEvent>(`${E}/${id}/`, body)).data;
}
export async function deleteEvent(id: string): Promise<void> {
  await apiClient.delete(`${E}/${id}/`);
}
export async function setEventStatus(id: string, status: EventStatus): Promise<NalaEvent> {
  return (await apiClient.post<NalaEvent>(`${E}/${id}/status/`, { status })).data;
}
export async function uploadEventImage(id: string, file: File): Promise<NalaEvent> {
  const form = new FormData();
  form.append("image", file);
  return (await apiClient.post<NalaEvent>(`${E}/${id}/image/`, form)).data;
}
export async function removeEventImage(id: string): Promise<NalaEvent> {
  return (await apiClient.delete<NalaEvent>(`${E}/${id}/image/`)).data;
}

export async function fetchEventBookings(
  id: string,
  params: { status?: string; search?: string } = {},
): Promise<EventBooking[]> {
  const clean = Object.fromEntries(Object.entries(params).filter(([, v]) => v));
  return (await apiClient.get<EventBooking[]>(`${E}/${id}/bookings/`, { params: clean })).data;
}
export async function fetchBookingsOn(date: string): Promise<EventBooking[]> {
  return (await apiClient.get<EventBooking[]>(`${E}/bookings/`, { params: { date } })).data;
}
export async function createEventBooking(
  id: string,
  body: EventBookingInput,
): Promise<EventBooking> {
  return (await apiClient.post<EventBooking>(`${E}/${id}/bookings/`, body)).data;
}
export async function updateEventBooking(
  id: string,
  body: { status?: BookingStatus; internal_notes?: string },
): Promise<EventBooking> {
  return (await apiClient.patch<EventBooking>(`${E}/bookings/${id}/`, body)).data;
}

/** "Sat 20 Dec, 9:00 pm" from the API's branch-local ISO (no time-zone maths needed). */
export function eventWhen(iso: string): string {
  const [date = "", time = ""] = iso.split("T");
  const [y, m, d] = date.split("-").map(Number);
  const day = new Date(Date.UTC(y ?? 2000, (m ?? 1) - 1, d ?? 1));
  const label = new Intl.DateTimeFormat("en-GB", {
    weekday: "short",
    day: "numeric",
    month: "short",
    timeZone: "UTC",
  }).format(day);
  return `${label}, ${time.slice(0, 5)}`;
}

/** The value for a datetime-local input: "2026-12-20T21:00". */
export function toLocalInput(iso: string): string {
  return iso.slice(0, 16);
}

export const BOOKING_STATUS_LABEL: Record<BookingStatus, string> = {
  confirmed: "Confirmed",
  checked_in: "Checked in",
  cancelled: "Cancelled",
  no_show: "No-show",
};
