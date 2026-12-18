import {
  CalendarHeart,
  Eye,
  EyeOff,
  ImageOff,
  Pencil,
  Plus,
  Search,
  Ticket,
  Trash2,
  XCircle,
} from "lucide-react";
import { useState } from "react";

import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { EmptyState } from "@/components/ui/EmptyState";
import { InputField } from "@/components/ui/Fields";
import { ErrorState, SegmentedTabs } from "@/components/ui/Misc";
import { PageHeader } from "@/components/ui/PageHeader";
import { ConfirmAction } from "@/features/dining/components/ConfirmAction";
import { IconButton } from "@/features/dining/components/config/IconButton";
import { ListSkeleton } from "@/features/dining/components/config/ListSkeleton";
import {
  deleteEvent,
  eventWhen,
  fetchEvents,
  setEventStatus,
  type EventStatus,
  type NalaEvent,
} from "@/features/events/api/eventsApi";
import { EventBookingsDrawer } from "@/features/events/components/EventBookingsDrawer";
import { EventFormDialog } from "@/features/events/components/EventFormDialog";
import { useBranchMutation } from "@/hooks/useBranchMutation";
import { useBranchQuery } from "@/hooks/useBranchQuery";
import { useBranch } from "@/providers/branch-context";
import { formatMoney } from "@/utils/money";

type When = "upcoming" | "past";
type Dialog = { mode: "create" } | { mode: "edit"; event: NalaEvent };

function statusBadge(event: NalaEvent) {
  if (event.status === "cancelled") return <Badge tone="neutral">Cancelled</Badge>;
  if (event.status === "draft") return <Badge tone="warning">Draft</Badge>;
  if (event.stats.sold_out) return <Badge tone="gold">Sold out</Badge>;
  return <Badge tone="success">Live on website</Badge>;
}

function priceLabel(event: NalaEvent, currency: string): string {
  if (event.pricing === "free") return "Free";
  const prices = [
    ...(event.tickets_enabled && event.ticket_price ? [Number(event.ticket_price)] : []),
    ...event.table_types.filter((t) => t.price).map((t) => Number(t.price)),
  ];
  return prices.length ? `From ${formatMoney(Math.min(...prices), currency)}` : "Paid";
}

/** Events of the active branch: create, publish to the website, and see their bookings. */
export function EventsPage() {
  const { activeBranch } = useBranch();
  const currency = activeBranch.currency;
  const [when, setWhen] = useState<When>("upcoming");
  const [search, setSearch] = useState("");
  const events = useBranchQuery(["events", "list", when, search], () =>
    fetchEvents({ when, search }),
  );
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const [bookingsFor, setBookingsFor] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<{ event: NalaEvent; action: "cancel" | "delete" } | null>(
    null,
  );

  const status = useBranchMutation(
    (vars: { id: string; status: EventStatus }) => setEventStatus(vars.id, vars.status),
    {
      success: (e) =>
        e.status === "published"
          ? `${e.title} is live on the website`
          : e.status === "cancelled"
            ? `${e.title} cancelled`
            : `${e.title} taken off the website`,
      onSuccess: () => {
        setConfirm(null);
      },
    },
  );
  const remove = useBranchMutation((id: string) => deleteEvent(id), {
    success: "Event deleted",
    onSuccess: () => {
      setConfirm(null);
    },
  });

  const rows = events.data ?? [];
  const add = (
    <Button
      icon={<Plus className="size-4" aria-hidden="true" />}
      onClick={() => {
        setDialog({ mode: "create" });
      }}
    >
      Create event
    </Button>
  );

  return (
    <>
      <PageHeader
        eyebrow="Events"
        title="Events"
        description={`Live music, party nights and special days at ${activeBranch.name}. Published events show in "What's On" on the website.`}
        actions={add}
      />

      <Card className="mb-4 flex flex-wrap items-end justify-between gap-3 p-4">
        <SegmentedTabs<When>
          label="Which events"
          value={when}
          onChange={setWhen}
          options={[
            { value: "upcoming", label: "Upcoming" },
            { value: "past", label: "Past" },
          ]}
        />
        <div className="relative w-full max-w-xs">
          <Search
            className="text-muted pointer-events-none absolute bottom-3 left-3 size-4"
            aria-hidden="true"
          />
          <InputField
            label="Search"
            placeholder="Event title"
            value={search}
            className="pl-9"
            onChange={(e) => {
              setSearch(e.target.value);
            }}
          />
        </div>
      </Card>

      <Card className="overflow-hidden">
        {events.isPending ? (
          <ListSkeleton label="Loading events" rows={5} />
        ) : events.isError ? (
          <div className="p-5">
            <ErrorState
              message="We couldn't load the events."
              onRetry={() => void events.refetch()}
            />
          </div>
        ) : rows.length === 0 ? (
          <EmptyState
            icon={CalendarHeart}
            title={
              search
                ? "No events match"
                : when === "upcoming"
                  ? "No upcoming events"
                  : "No past events"
            }
            description={
              search
                ? "Try another title."
                : when === "upcoming"
                  ? "Create your first event."
                  : "Finished events show here."
            }
            action={!search && when === "upcoming" ? add : undefined}
            className="py-14"
          />
        ) : (
          <ul className="divide-line divide-y">
            {rows.map((event) => {
              const ended = new Date(event.ends_at) <= new Date();
              return (
                <li
                  key={event.id}
                  className="hover:bg-surface-muted flex flex-wrap items-center gap-4 px-5 py-3.5"
                >
                  {event.image_url ? (
                    <img
                      src={event.image_url}
                      alt=""
                      className="h-16 w-24 shrink-0 rounded-lg object-cover"
                    />
                  ) : (
                    <span className="bg-canvas text-muted grid h-16 w-24 shrink-0 place-items-center rounded-lg">
                      <ImageOff className="size-4" aria-hidden="true" />
                    </span>
                  )}
                  <div className="min-w-0 flex-1">
                    <p className="text-ink flex flex-wrap items-center gap-2 font-semibold">
                      {event.title}
                      {statusBadge(event)}
                    </p>
                    <p className="text-muted mt-0.5 text-xs">
                      {eventWhen(event.starts_at)} · {priceLabel(event, currency)}
                      {event.tickets_enabled &&
                        ` · ${String(event.stats.tickets_left)} tickets left`}
                      {event.table_types.length > 0 &&
                        ` · ${String(event.table_types.reduce((n, t) => n + (t.left ?? 0), 0))} tables left`}
                      {event.slots_enabled && " · arrival times"}
                    </p>
                  </div>
                  <div className="text-right text-xs">
                    <p className="text-ink font-semibold tabular-nums">
                      {event.stats.bookings} bookings · {event.stats.guests} guests
                    </p>
                    {event.pricing === "paid" && (
                      <p className="text-muted tabular-nums">
                        {formatMoney(event.stats.revenue, currency)}
                      </p>
                    )}
                  </div>
                  <div className="flex items-center gap-1">
                    <Button
                      variant="secondary"
                      icon={<Ticket className="size-4" aria-hidden="true" />}
                      onClick={() => {
                        setBookingsFor(event.id);
                      }}
                    >
                      Bookings
                    </Button>
                    {!ended && event.status === "draft" && (
                      <Button
                        icon={<Eye className="size-4" aria-hidden="true" />}
                        loading={status.isPending && status.variables.id === event.id}
                        onClick={() => {
                          status.mutate({ id: event.id, status: "published" });
                        }}
                      >
                        Publish
                      </Button>
                    )}
                    {!ended && event.status === "published" && (
                      <IconButton
                        label={`Take ${event.title} off the website`}
                        onClick={() => {
                          status.mutate({ id: event.id, status: "draft" });
                        }}
                      >
                        <EyeOff className="size-4" aria-hidden="true" />
                      </IconButton>
                    )}
                    {event.status !== "cancelled" && (
                      <IconButton
                        label={`Edit ${event.title}`}
                        onClick={() => {
                          setDialog({ mode: "edit", event });
                        }}
                      >
                        <Pencil className="size-4" aria-hidden="true" />
                      </IconButton>
                    )}
                    {event.stats.bookings > 0 || event.status === "published" ? (
                      event.status !== "cancelled" &&
                      !ended && (
                        <IconButton
                          label={`Cancel ${event.title}`}
                          tone="danger"
                          onClick={() => {
                            setConfirm({ event, action: "cancel" });
                          }}
                        >
                          <XCircle className="size-4" aria-hidden="true" />
                        </IconButton>
                      )
                    ) : (
                      <IconButton
                        label={`Delete ${event.title}`}
                        tone="danger"
                        onClick={() => {
                          setConfirm({ event, action: "delete" });
                        }}
                      >
                        <Trash2 className="size-4" aria-hidden="true" />
                      </IconButton>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </Card>

      {dialog && (
        <EventFormDialog
          key={dialog.mode === "edit" ? dialog.event.id : "new"}
          event={dialog.mode === "edit" ? dialog.event : null}
          onClose={() => {
            setDialog(null);
          }}
        />
      )}

      {bookingsFor && (
        <EventBookingsDrawer
          key={bookingsFor}
          eventId={bookingsFor}
          onClose={() => {
            setBookingsFor(null);
          }}
        />
      )}

      <ConfirmAction
        open={confirm !== null}
        title={
          confirm
            ? `${confirm.action === "cancel" ? "Cancel" : "Delete"} ${confirm.event.title}?`
            : "Event"
        }
        confirmLabel={confirm?.action === "cancel" ? "Cancel event" : "Delete"}
        danger
        pending={status.isPending || remove.isPending}
        body={
          confirm?.action === "cancel" ? (
            <p>
              The event comes off the website and takes no more bookings. Guests who already booked
              aren&apos;t told automatically, so please call them ({confirm.event.stats.bookings}{" "}
              bookings).
            </p>
          ) : (
            <p>The draft is deleted. This can&apos;t be undone.</p>
          )
        }
        onConfirm={() => {
          if (!confirm) return;
          if (confirm.action === "cancel")
            status.mutate({ id: confirm.event.id, status: "cancelled" });
          else remove.mutate(confirm.event.id);
        }}
        onClose={() => {
          setConfirm(null);
        }}
      />
    </>
  );
}
