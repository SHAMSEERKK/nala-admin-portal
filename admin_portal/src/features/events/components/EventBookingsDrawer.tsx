import { ArrowLeft, CalendarPlus, Plus, Search, Ticket } from "lucide-react";
import { useState } from "react";

import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { EmptyState } from "@/components/ui/EmptyState";
import { InputField } from "@/components/ui/Fields";
import { ErrorState } from "@/components/ui/Misc";
import { Overlay } from "@/components/ui/Overlay";
import { ConfirmAction } from "@/features/dining/components/ConfirmAction";
import { ListSkeleton } from "@/features/dining/components/config/ListSkeleton";
import {
  BOOKING_STATUS_LABEL,
  eventWhen,
  fetchEvent,
  fetchEventBookings,
  updateEventBooking,
  type BookingStatus,
  type EventBooking,
} from "@/features/events/api/eventsApi";
import { EventBookingFields } from "@/features/events/components/EventBookingFields";
import { bookingStatusTone, bookingWhat } from "@/features/events/labels";
import { useBranchMutation } from "@/hooks/useBranchMutation";
import { useBranchQuery } from "@/hooks/useBranchQuery";
import { useBranch } from "@/providers/branch-context";
import { formatMoney } from "@/utils/money";

/** One event's bookings: who's coming, check-in, cancel, and adding a booking for a guest. */
export function EventBookingsDrawer({
  eventId,
  startAdding = false,
  onClose,
}: {
  eventId: string;
  startAdding?: boolean;
  onClose: () => void;
}) {
  const { activeBranch } = useBranch();
  const currency = activeBranch.currency;
  const [adding, setAdding] = useState(startAdding);
  const [pending, setPending] = useState(false);
  const [search, setSearch] = useState("");
  const [cancelling, setCancelling] = useState<EventBooking | null>(null);
  const event = useBranchQuery(["events", "detail", eventId], () => fetchEvent(eventId));
  const bookings = useBranchQuery(["events", "bookings", eventId, search], () =>
    fetchEventBookings(eventId, { search }),
  );
  const change = useBranchMutation(
    (vars: { id: string; status: BookingStatus }) =>
      updateEventBooking(vars.id, { status: vars.status }),
    {
      success: (b) => `${b.reference}: ${BOOKING_STATUS_LABEL[b.status].toLowerCase()}`,
      onSuccess: () => {
        setCancelling(null);
      },
    },
  );

  const e = event.data;
  const formId = "event-booking-form";
  const closed = e ? e.status === "cancelled" || new Date(e.ends_at) <= new Date() : true;

  return (
    <Overlay
      open
      onClose={onClose}
      variant="drawer"
      size="xl"
      title={e ? (adding ? `Book: ${e.title}` : e.title) : "Bookings"}
      description={
        e
          ? `${eventWhen(e.starts_at)} · ${String(e.stats.bookings)} bookings · ${String(e.stats.guests)} guests${
              e.pricing === "paid" ? ` · ${formatMoney(e.stats.revenue, currency)}` : ""
            }`
          : undefined
      }
      footer={
        adding ? (
          <>
            <Button
              variant="secondary"
              icon={<ArrowLeft className="size-4" aria-hidden="true" />}
              onClick={() => {
                setAdding(false);
              }}
            >
              Back to bookings
            </Button>
            <Button
              type="submit"
              form={formId}
              loading={pending}
              icon={<CalendarPlus className="size-4" aria-hidden="true" />}
            >
              Confirm booking
            </Button>
          </>
        ) : (
          <Button variant="secondary" onClick={onClose}>
            Close
          </Button>
        )
      }
    >
      {event.isPending ? (
        <ListSkeleton label="Loading event" rows={4} />
      ) : event.isError || !e ? (
        <ErrorState message="We couldn't load this event." onRetry={() => void event.refetch()} />
      ) : adding ? (
        <EventBookingFields
          event={e}
          formId={formId}
          onPendingChange={setPending}
          onCreated={() => {
            setAdding(false);
          }}
        />
      ) : (
        <div className="space-y-4">
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <Stat label="Bookings" value={String(e.stats.bookings)} />
            <Stat label="Guests" value={String(e.stats.guests)} />
            <Stat
              label={e.tickets_enabled ? "Tickets left" : "Tables left"}
              value={
                e.tickets_enabled
                  ? String(e.stats.tickets_left)
                  : String(e.table_types.reduce((n, t) => n + (t.left ?? 0), 0))
              }
            />
            <Stat
              label="Takings"
              value={e.pricing === "paid" ? formatMoney(e.stats.revenue, currency) : "Free"}
            />
          </div>

          <div className="flex flex-wrap items-end justify-between gap-3">
            <div className="relative w-full max-w-xs">
              <Search
                className="text-muted pointer-events-none absolute bottom-3 left-3 size-4"
                aria-hidden="true"
              />
              <InputField
                label="Search bookings"
                placeholder="Name, phone or reference"
                value={search}
                className="pl-9"
                onChange={(ev) => {
                  setSearch(ev.target.value);
                }}
              />
            </div>
            {!closed && (
              <Button
                icon={<Plus className="size-4" aria-hidden="true" />}
                onClick={() => {
                  setAdding(true);
                }}
              >
                Add booking
              </Button>
            )}
          </div>

          {bookings.isPending ? (
            <ListSkeleton label="Loading bookings" rows={4} />
          ) : bookings.isError ? (
            <ErrorState
              message="We couldn't load the bookings."
              onRetry={() => void bookings.refetch()}
            />
          ) : bookings.data.length === 0 ? (
            <EmptyState
              icon={Ticket}
              title={search ? "No bookings match" : "No bookings yet"}
              description={
                search
                  ? "Try another name or number."
                  : "Bookings from the website and staff show here."
              }
              className="py-10"
            />
          ) : (
            <ul className="divide-line border-line divide-y rounded-xl border">
              {bookings.data.map((b) => (
                <li key={b.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3">
                  <div className="min-w-0 flex-1">
                    <p className="text-ink flex flex-wrap items-center gap-2 text-sm font-semibold">
                      {b.customer_name}
                      <Badge tone={bookingStatusTone(b.status)}>
                        {BOOKING_STATUS_LABEL[b.status]}
                      </Badge>
                      {b.source === "online" && <Badge tone="gold">Website</Badge>}
                    </p>
                    <p className="text-muted mt-0.5 text-xs">
                      {b.reference} · {bookingWhat(b)} · {b.customer_phone}
                      {b.total ? ` · ${formatMoney(b.total, currency)}` : ""}
                    </p>
                    {(b.special_requests || b.internal_notes) && (
                      <p className="text-ink-soft mt-1 text-xs">
                        {b.special_requests && <>Guest: {b.special_requests} </>}
                        {b.internal_notes && <>· Staff: {b.internal_notes}</>}
                      </p>
                    )}
                  </div>
                  <div className="flex gap-1.5">
                    {b.status === "confirmed" && (
                      <>
                        <Button
                          variant="secondary"
                          onClick={() => {
                            change.mutate({ id: b.id, status: "checked_in" });
                          }}
                        >
                          Check in
                        </Button>
                        <Button
                          variant="ghost"
                          onClick={() => {
                            change.mutate({ id: b.id, status: "no_show" });
                          }}
                        >
                          No-show
                        </Button>
                        <Button
                          variant="ghost"
                          onClick={() => {
                            setCancelling(b);
                          }}
                        >
                          Cancel
                        </Button>
                      </>
                    )}
                    {(b.status === "checked_in" || b.status === "no_show") && (
                      <Button
                        variant="ghost"
                        onClick={() => {
                          change.mutate({ id: b.id, status: "confirmed" });
                        }}
                      >
                        Undo
                      </Button>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      <ConfirmAction
        open={cancelling !== null}
        title={cancelling ? `Cancel ${cancelling.reference}?` : "Cancel booking"}
        confirmLabel="Cancel booking"
        danger
        pending={change.isPending}
        body={<p>The places go back on sale straight away. This can't be undone.</p>}
        onConfirm={() => {
          if (cancelling) change.mutate({ id: cancelling.id, status: "cancelled" });
        }}
        onClose={() => {
          setCancelling(null);
        }}
      />
    </Overlay>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="bg-canvas rounded-xl px-4 py-3">
      <p className="text-muted text-xs font-semibold">{label}</p>
      <p className="text-ink mt-0.5 text-lg font-bold tabular-nums">{value}</p>
    </div>
  );
}
