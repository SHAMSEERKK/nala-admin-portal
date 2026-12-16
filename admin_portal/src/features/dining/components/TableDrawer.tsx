import {
  Archive,
  CalendarPlus,
  Lock,
  Pencil,
  Power,
  PowerOff,
  Sparkles,
  TriangleAlert,
  Unlock,
} from "lucide-react";
import { useState, type ReactNode } from "react";

import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { ErrorState, Skeleton } from "@/components/ui/Misc";
import { Overlay } from "@/components/ui/Overlay";
import {
  cancelBlock,
  fetchTable,
  reservationAction,
  tableAction,
} from "@/features/dining/api/diningApi";
import { BlockTableModal } from "@/features/dining/components/BlockTableModal";
import { ConfirmAction } from "@/features/dining/components/ConfirmAction";
import { ReservationStatusBadge, TableStateBadge } from "@/features/dining/components/StatusBadges";
import { BLOCK_REASON_LABEL, guestName } from "@/features/dining/statusStyles";
import { TableFormModal } from "@/features/dining/components/TableFormModal";
import { TimelineGrid } from "@/features/dining/components/TimelineGrid";
import { useDiningMutation, useDiningQuery } from "@/features/dining/hooks/useDining";
import { useReservationLinks } from "@/features/dining/hooks/useReservationLinks";
import type { ReservationBrief, TableDetail } from "@/features/dining/types";
import { useBranch } from "@/providers/branch-context";
import type { ApiError } from "@/services/api-error";
import { formatDateTime, formatTime } from "@/utils/datetime";

type Dialog = null | "edit" | "block" | "deactivate" | "archive" | "unblock";

export function TableDrawer({
  id,
  at,
  onClose,
}: {
  id: string;
  at?: string | undefined;
  onClose: () => void;
}) {
  const { activeBranch } = useBranch();
  const tz = activeBranch.timezone;
  const query = useDiningQuery(["table", id, at ?? "now"], () => fetchTable(id, at ? { at } : {}), {
    refetchInterval: 30_000,
  });
  const [dialog, setDialog] = useState<Dialog>(null);
  const [error, setError] = useState<ApiError | null>(null);
  const { openReservation, newReservation } = useReservationLinks();

  const act = useDiningMutation((a: "activate" | "deactivate" | "archive") => tableAction(id, a), {
    success: (t) => (t.is_active ? `Table ${t.code} activated.` : `Table ${t.code} updated.`),
    onSuccess: (t) => {
      setDialog(null);
      if (!t.is_active && dialog === "archive") onClose();
    },
    onError: setError,
  });
  const unblock = useDiningMutation((blockId: string) => cancelBlock(blockId), {
    success: "Block removed.",
    onSuccess: () => {
      setDialog(null);
    },
  });

  const cleaned = useDiningMutation(
    (reservationId: string) => reservationAction(reservationId, "cleaning-done"),
    { success: "Cleaning done. The table is available." },
  );

  const t = query.data;
  const open = (d: Dialog) => {
    setError(null);
    setDialog(d);
  };

  return (
    <Overlay
      open
      onClose={onClose}
      variant="drawer"
      size="lg"
      title={t ? `Table ${t.code}` : "Table"}
      description={t?.name || activeBranch.name}
    >
      {query.isPending ? (
        <div className="space-y-3">
          <Skeleton className="h-8 w-48" />
          <Skeleton className="h-28 w-full" />
          <Skeleton className="h-40 w-full" />
        </div>
      ) : query.isError ? (
        <ErrorState message="Couldn't load this table." onRetry={() => void query.refetch()} />
      ) : (
        <Body
          t={query.data}
          tz={tz}
          onDialog={open}
          onOpenReservation={openReservation}
          onCreate={() => {
            newReservation({ table: id });
          }}
          onActivate={() => {
            act.mutate("activate");
          }}
          activating={act.isPending}
          onCleaned={(rid) => {
            cleaned.mutate(rid);
          }}
          cleaning={cleaned.isPending}
        />
      )}

      {t && dialog === "edit" && (
        <TableFormModal
          table={t}
          onClose={() => {
            setDialog(null);
          }}
        />
      )}
      {t && dialog === "block" && (
        <BlockTableModal
          tableId={t.id}
          tableCode={t.code}
          onClose={() => {
            setDialog(null);
          }}
        />
      )}
      {t && (
        <>
          <ConfirmAction
            open={dialog === "deactivate"}
            title={`Deactivate ${t.code}?`}
            body={
              <p>
                The table stops accepting new reservations. Tables with upcoming reservations
                can&apos;t be deactivated until they are reassigned.
              </p>
            }
            confirmLabel="Deactivate"
            danger
            pending={act.isPending}
            error={error}
            onOpenReservation={openReservation}
            onConfirm={() => {
              act.mutate("deactivate");
            }}
            onClose={() => {
              setDialog(null);
            }}
          />
          <ConfirmAction
            open={dialog === "archive"}
            title={`Archive ${t.code}?`}
            body={
              <p>
                Archived tables disappear from the floor and from availability. History is kept.
                Combinations using it are deactivated.
              </p>
            }
            confirmLabel="Archive table"
            danger
            pending={act.isPending}
            error={error}
            onOpenReservation={openReservation}
            onConfirm={() => {
              act.mutate("archive");
            }}
            onClose={() => {
              setDialog(null);
            }}
          />
          <ConfirmAction
            open={dialog === "unblock"}
            title={`Remove block on ${t.code}?`}
            body={<p>The table becomes available again for the rest of the blocked period.</p>}
            confirmLabel="Remove block"
            pending={unblock.isPending}
            onConfirm={() => {
              if (t.block) unblock.mutate(t.block.id);
            }}
            onClose={() => {
              setDialog(null);
            }}
          />
        </>
      )}
    </Overlay>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section>
      <h3 className="text-ink mb-2 text-sm font-bold">{title}</h3>
      {children}
    </section>
  );
}

function ReservationRows({
  items,
  tz,
  onOpen,
  empty,
}: {
  items: ReservationBrief[];
  tz: string;
  onOpen: (id: string) => void;
  empty: string;
}) {
  if (items.length === 0) return <p className="text-muted text-sm">{empty}</p>;
  return (
    <ul className="divide-line border-line divide-y rounded-xl border">
      {items.map((r) => (
        <li key={r.id}>
          <button
            type="button"
            onClick={() => {
              onOpen(r.id);
            }}
            className="hover:bg-canvas flex w-full flex-wrap items-center gap-2 px-3 py-2 text-left text-sm"
          >
            <span className="font-mono text-xs font-bold">{r.reference}</span>
            <span className="min-w-0 flex-1 truncate">
              {guestName(r.customer_name)} · {r.guest_count} · {formatDateTime(r.start_at, tz)}–
              {formatTime(r.end_at, tz)}
            </span>
            <ReservationStatusBadge status={r.status} />
          </button>
        </li>
      ))}
    </ul>
  );
}

function Body({
  t,
  tz,
  onDialog,
  onOpenReservation,
  onCreate,
  onActivate,
  activating,
  onCleaned,
  cleaning,
}: {
  t: TableDetail;
  tz: string;
  onDialog: (d: Dialog) => void;
  onOpenReservation: (id: string) => void;
  onCreate: () => void;
  onActivate: () => void;
  activating: boolean;
  onCleaned: (reservationId: string) => void;
  cleaning: boolean;
}) {
  const icon = (Icon: typeof Lock) => <Icon className="size-4" aria-hidden="true" />;
  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center gap-2">
        <TableStateBadge state={t.state} />
        <Badge>{t.section.name}</Badge>
        <Badge>
          {t.min_capacity > 1
            ? `${String(t.min_capacity)}–${String(t.max_capacity)}`
            : `Up to ${String(t.max_capacity)}`}{" "}
          seats
        </Badge>
        <Badge>{t.shape}</Badge>
        {t.online_booking_enabled ? (
          <Badge tone="success">Online booking</Badge>
        ) : (
          <Badge>Staff-only booking</Badge>
        )}
        {t.combinable && <Badge tone="info">Combinable</Badge>}
      </div>

      <div className="flex flex-wrap gap-2">
        <Button
          allow="dining.create_reservations"
          icon={icon(CalendarPlus)}
          onClick={onCreate}
          disabled={!t.is_active}
        >
          Create reservation
        </Button>
        <Button
          allow="dining.manage_tables"
          variant="secondary"
          icon={icon(Pencil)}
          onClick={() => {
            onDialog("edit");
          }}
        >
          Edit
        </Button>
        {t.block ? (
          <Button
            allow="dining.manage_blocks"
            variant="secondary"
            icon={icon(Unlock)}
            onClick={() => {
              onDialog("unblock");
            }}
          >
            Unblock
          </Button>
        ) : (
          <Button
            allow="dining.manage_blocks"
            variant="secondary"
            icon={icon(Lock)}
            onClick={() => {
              onDialog("block");
            }}
          >
            Block
          </Button>
        )}
        {t.is_active ? (
          <Button
            allow="dining.archive_tables"
            variant="secondary"
            icon={icon(PowerOff)}
            onClick={() => {
              onDialog("deactivate");
            }}
          >
            Deactivate
          </Button>
        ) : (
          <Button
            allow="dining.archive_tables"
            variant="secondary"
            icon={icon(Power)}
            loading={activating}
            onClick={onActivate}
          >
            Activate
          </Button>
        )}
        <Button
          allow="dining.archive_tables"
          variant="ghost"
          className="text-danger-700"
          icon={icon(Archive)}
          onClick={() => {
            onDialog("archive");
          }}
        >
          Archive
        </Button>
      </div>

      {t.description && <p className="text-ink-soft text-sm">{t.description}</p>}

      {t.block && (
        <p className="rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-900">
          Blocked ({BLOCK_REASON_LABEL[t.block.reason]}) until {formatDateTime(t.block.ends_at, tz)}
          .
        </p>
      )}

      {t.state === "cleaning" && t.cleaning_reservation && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-cyan-300 bg-cyan-50 p-3 text-sm text-cyan-950">
          <span>
            Being cleaned after {t.cleaning_reservation.reference}. It becomes available
            automatically when the cleaning time ends.
          </span>
          <Button
            allow="dining.confirm_reservations"
            icon={icon(Sparkles)}
            loading={cleaning}
            onClick={() => {
              if (t.cleaning_reservation) onCleaned(t.cleaning_reservation.id);
            }}
          >
            Mark cleaning done
          </Button>
        </div>
      )}

      {t.next_conflict && t.next_reservation && (
        <div
          role="alert"
          className="flex flex-wrap items-start gap-2 rounded-xl border border-violet-300 bg-violet-50 p-3 text-sm text-violet-950"
        >
          <TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
          <span className="min-w-0 flex-1">
            <span className="font-semibold">Overdue party.</span> The next booking (
            {t.next_reservation.reference}, {formatTime(t.next_reservation.start_at, tz)}) is due
            before this table can be free. Reassign it to another table; nothing is cancelled
            automatically.
          </span>
          <Button
            allow="dining.view_reservations"
            variant="secondary"
            onClick={() => {
              if (t.next_reservation) onOpenReservation(t.next_reservation.id);
            }}
          >
            Open {t.next_reservation.reference}
          </Button>
        </div>
      )}

      <Section title="Now">
        {t.current_reservation ? (
          <ReservationRows
            items={[t.current_reservation]}
            tz={tz}
            onOpen={onOpenReservation}
            empty=""
          />
        ) : (
          <p className="text-muted text-sm">No reservation at this time.</p>
        )}
      </Section>

      <Section title={`Today's timeline (${t.day.date})`}>
        <TimelineGrid
          windowStart={t.day.window_start}
          windowEnd={t.day.window_end}
          now={t.day.now}
          timeZone={tz}
          hideLabels
          rows={[
            {
              id: t.id,
              code: t.code,
              name: t.name,
              max_capacity: t.max_capacity,
              section: t.section.name,
              is_active: t.is_active,
              items: t.day.items,
            },
          ]}
          onSelectReservation={onOpenReservation}
        />
      </Section>

      <Section title="Upcoming reservations">
        <ReservationRows
          items={t.upcoming}
          tz={tz}
          onOpen={onOpenReservation}
          empty="No upcoming reservations."
        />
      </Section>

      <Section title="Allowed combinations">
        {t.combinations.length === 0 ? (
          <p className="text-muted text-sm">This table isn&apos;t part of any combination.</p>
        ) : (
          <ul className="flex flex-wrap gap-2">
            {t.combinations.map((c) => (
              <li key={c.id}>
                <Badge tone={c.is_active ? "info" : "neutral"}>
                  {c.name} · {c.capacity} seats{c.is_active ? "" : " · inactive"}
                </Badge>
              </li>
            ))}
          </ul>
        )}
      </Section>

      <Section title="Maintenance & blocking history">
        {t.blocks.length === 0 ? (
          <p className="text-muted text-sm">No blocks recorded.</p>
        ) : (
          <ul className="text-ink-soft space-y-1 text-sm">
            {t.blocks.map((b) => (
              <li key={b.id}>
                {BLOCK_REASON_LABEL[b.reason]} · {formatDateTime(b.starts_at, tz)} →{" "}
                {formatDateTime(b.ends_at, tz)}
                {b.cancelled_at ? " · removed" : ""}
                {b.notes ? ` · ${b.notes}` : ""}
              </li>
            ))}
          </ul>
        )}
      </Section>

      <Section title="Reservation history">
        <ReservationRows
          items={t.history.slice(0, 15)}
          tz={tz}
          onOpen={onOpenReservation}
          empty="No reservations yet."
        />
      </Section>

      <Section title="Activity">
        {t.activity.length === 0 ? (
          <p className="text-muted text-sm">No changes recorded.</p>
        ) : (
          <ul className="text-ink-soft space-y-1 text-xs">
            {t.activity.map((a, i) => (
              <li key={`${a.created_at}-${String(i)}`}>
                <span className="font-semibold">
                  {a.action.replace("table.", "").replace("_", " ")}
                </span>{" "}
                · {formatDateTime(a.created_at, tz)}
                {a.actor ? ` · ${a.actor}` : ""}
              </li>
            ))}
          </ul>
        )}
      </Section>
    </div>
  );
}
