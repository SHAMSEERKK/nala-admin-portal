import { ChevronLeft, ChevronRight, Ticket } from "lucide-react";
import { useState } from "react";

import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { EmptyState } from "@/components/ui/EmptyState";
import { InputField } from "@/components/ui/Fields";
import { ErrorState } from "@/components/ui/Misc";
import { PageHeader } from "@/components/ui/PageHeader";
import { ListSkeleton } from "@/features/dining/components/config/ListSkeleton";
import { BOOKING_STATUS_LABEL, fetchBookingsOn } from "@/features/events/api/eventsApi";
import { EventBookingsDrawer } from "@/features/events/components/EventBookingsDrawer";
import { bookingStatusTone, bookingWhat } from "@/features/events/labels";
import { useBranchQuery } from "@/hooks/useBranchQuery";
import { useBranch } from "@/providers/branch-context";
import { addDays, formatDay, todayIn } from "@/utils/datetime";
import { formatMoney } from "@/utils/money";

/** Every event booking on one day, across that day's events (the door list). */
export function EventBookingsPage() {
  const { activeBranch } = useBranch();
  const [day, setDay] = useState(() => todayIn(activeBranch.timezone));
  const [openEvent, setOpenEvent] = useState<string | null>(null);
  const bookings = useBranchQuery(["events", "day", day], () => fetchBookingsOn(day));
  const rows = bookings.data ?? [];
  const active = rows.filter((b) => b.status === "confirmed" || b.status === "checked_in");

  return (
    <>
      <PageHeader
        eyebrow="Events"
        title="Event Bookings"
        description="Everyone booked for events on a day, from the website and staff. Normal table bookings are under Dining & Reservations."
      />

      <Card className="mb-4 flex flex-wrap items-end gap-3 p-4">
        <Button
          variant="secondary"
          aria-label="Previous day"
          icon={<ChevronLeft className="size-4" aria-hidden="true" />}
          onClick={() => {
            setDay((d) => addDays(d, -1));
          }}
        />
        <InputField
          label="Day"
          type="date"
          value={day}
          onChange={(e) => {
            if (e.target.value) setDay(e.target.value);
          }}
        />
        <Button
          variant="secondary"
          aria-label="Next day"
          icon={<ChevronRight className="size-4" aria-hidden="true" />}
          onClick={() => {
            setDay((d) => addDays(d, 1));
          }}
        />
        <p className="text-muted ml-auto text-sm">
          {formatDay(day)} · {active.length} bookings ·{" "}
          {active.reduce((n, b) => n + b.guest_count, 0)} guests
        </p>
      </Card>

      <Card className="overflow-hidden">
        {bookings.isPending ? (
          <ListSkeleton label="Loading bookings" rows={5} />
        ) : bookings.isError ? (
          <div className="p-5">
            <ErrorState
              message="We couldn't load the bookings."
              onRetry={() => void bookings.refetch()}
            />
          </div>
        ) : rows.length === 0 ? (
          <EmptyState
            icon={Ticket}
            title="No event bookings on this day"
            description="Pick another day, or see each event's bookings from the Events page."
            className="py-14"
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[760px] text-left text-sm">
              <caption className="sr-only">Event bookings</caption>
              <thead className="bg-surface-muted text-muted border-line border-b text-xs">
                <tr>
                  <th scope="col" className="px-5 py-3 font-semibold">
                    Guest
                  </th>
                  <th scope="col" className="px-3 py-3 font-semibold">
                    Event
                  </th>
                  <th scope="col" className="px-3 py-3 font-semibold">
                    Booking
                  </th>
                  <th scope="col" className="px-3 py-3 font-semibold">
                    Total
                  </th>
                  <th scope="col" className="px-5 py-3 font-semibold">
                    Status
                  </th>
                </tr>
              </thead>
              <tbody className="divide-line divide-y">
                {rows.map((b) => (
                  <tr
                    key={b.id}
                    className="hover:bg-surface-muted cursor-pointer"
                    onClick={() => {
                      setOpenEvent(b.event.id);
                    }}
                  >
                    <th scope="row" className="px-5 py-3 font-normal">
                      <span className="text-ink block font-semibold">{b.customer_name}</span>
                      <span className="text-muted text-xs">
                        {b.reference} · {b.customer_phone}
                      </span>
                    </th>
                    <td className="text-ink-soft px-3 py-3">{b.event.title}</td>
                    <td className="text-ink-soft px-3 py-3">{bookingWhat(b)}</td>
                    <td className="text-ink-soft px-3 py-3 tabular-nums">
                      {b.total ? formatMoney(b.total, activeBranch.currency) : "Free"}
                    </td>
                    <td className="px-5 py-3">
                      <Badge tone={bookingStatusTone(b.status)}>
                        {BOOKING_STATUS_LABEL[b.status]}
                      </Badge>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      {openEvent && (
        <EventBookingsDrawer
          key={openEvent}
          eventId={openEvent}
          onClose={() => {
            setOpenEvent(null);
          }}
        />
      )}
    </>
  );
}
