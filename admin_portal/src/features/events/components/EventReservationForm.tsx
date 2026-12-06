import { CalendarPlus } from "lucide-react";
import { useState } from "react";

import { Button } from "@/components/ui/Button";
import { EmptyState } from "@/components/ui/EmptyState";
import { SelectField } from "@/components/ui/Fields";
import { ErrorState, SegmentedTabs } from "@/components/ui/Misc";
import { Overlay } from "@/components/ui/Overlay";
import { ListSkeleton } from "@/features/dining/components/config/ListSkeleton";
import { eventWhen, fetchEvents } from "@/features/events/api/eventsApi";
import { EventBookingFields } from "@/features/events/components/EventBookingFields";
import { useBranchQuery } from "@/hooks/useBranchQuery";
import { BOOKING_MODES, type BookingMode } from "@/features/events/labels";
import { useBranch } from "@/providers/branch-context";

/**
 * "New reservation" → Event booking: pick an upcoming event, then tickets or a table for a
 * guest. Event bookings are kept apart from table reservations (their own list per event).
 */
export function EventReservationForm({
  onClose,
  onSwitch,
}: {
  onClose: () => void;
  onSwitch: (mode: BookingMode) => void;
}) {
  const { activeBranch } = useBranch();
  const events = useBranchQuery(["events", "list", "upcoming", ""], () =>
    fetchEvents({ when: "upcoming" }),
  );
  const bookable = (events.data ?? []).filter((e) => e.status !== "cancelled");
  const [eventId, setEventId] = useState("");
  const [pending, setPending] = useState(false);
  const event = bookable.find((e) => e.id === eventId) ?? bookable[0];
  const formId = "event-reservation-form";

  return (
    <Overlay
      open
      onClose={onClose}
      variant="drawer"
      size="lg"
      title="New reservation"
      description={`${activeBranch.name} · event booking`}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button
            type="submit"
            form={formId}
            loading={pending}
            disabled={!event}
            icon={<CalendarPlus className="size-4" aria-hidden="true" />}
          >
            Confirm booking
          </Button>
        </>
      }
    >
      <div className="space-y-5">
        <SegmentedTabs<BookingMode>
          label="Booking type"
          value="event"
          onChange={(m) => {
            if (m !== "event") onSwitch(m);
          }}
          options={BOOKING_MODES}
        />
        {events.isPending ? (
          <ListSkeleton label="Loading events" rows={3} />
        ) : events.isError ? (
          <ErrorState
            message="We couldn't load the events."
            onRetry={() => void events.refetch()}
          />
        ) : !event ? (
          <EmptyState
            icon={CalendarPlus}
            title="No upcoming events"
            description="Create an event under Events first."
            className="py-10"
          />
        ) : (
          <>
            <SelectField
              label="Event"
              value={event.id}
              onChange={(e) => {
                setEventId(e.target.value);
              }}
            >
              {bookable.map((e) => (
                <option key={e.id} value={e.id}>
                  {eventWhen(e.starts_at)} · {e.title}
                  {e.status === "draft" ? " (draft)" : ""}
                  {e.stats.sold_out ? " · sold out" : ""}
                </option>
              ))}
            </SelectField>
            <EventBookingFields
              key={event.id}
              event={event}
              formId={formId}
              onPendingChange={setPending}
              onCreated={onClose}
            />
          </>
        )}
      </div>
    </Overlay>
  );
}
