import type { BookingStatus, EventBooking } from "@/features/events/api/eventsApi";

export type BookingMode = "booking" | "walk_in" | "event";

export const BOOKING_MODES = [
  { value: "booking" as const, label: "Reservation" },
  { value: "walk_in" as const, label: "Walk-in" },
  { value: "event" as const, label: "Event booking" },
];

export function bookingStatusTone(status: BookingStatus) {
  if (status === "checked_in") return "success" as const;
  if (status === "confirmed") return "info" as const;
  if (status === "no_show") return "warning" as const;
  return "neutral" as const;
}

export function bookingWhat(b: EventBooking): string {
  const what =
    b.kind === "tickets"
      ? `${String(b.quantity)} ticket${b.quantity === 1 ? "" : "s"}`
      : `${b.table_type?.name ?? "Table"} · ${String(b.guest_count)} guests`;
  return b.slot_time ? `${what} · ${b.slot_time}` : what;
}
