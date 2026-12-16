import {
  ArrowRightLeft,
  CalendarClock,
  CheckCheck,
  CircleCheck,
  Link2,
  Mail,
  Pencil,
  Phone,
  Sparkles,
  TimerReset,
  TriangleAlert,
  UserCheck,
  UserX,
  XCircle,
} from "lucide-react";
import { useState, type ReactNode } from "react";

import { Button } from "@/components/ui/Button";
import { InputField, SelectField, TextAreaField } from "@/components/ui/Fields";
import { ErrorState, Skeleton } from "@/components/ui/Misc";
import { Overlay } from "@/components/ui/Overlay";
import {
  extendReservation,
  fetchReservation,
  fetchSlots,
  reassignReservation,
  rescheduleReservation,
  reservationAction,
  updateReservation,
  type ReservationAction,
} from "@/features/dining/api/diningApi";
import { AlternativesPanel } from "@/features/dining/components/AlternativesPanel";
import { ConfirmAction } from "@/features/dining/components/ConfirmAction";
import { DurationSelect, ScheduleLine } from "@/features/dining/components/SlotFields";
import { slotOptionLabel } from "@/features/dining/slotLabels";
import { ReservationStatusBadge } from "@/features/dining/components/StatusBadges";
import { guestName, SOURCE_LABEL } from "@/features/dining/statusStyles";
import { TablePicker } from "@/features/dining/components/TablePicker";
import { useDiningMutation, useDiningQuery } from "@/features/dining/hooks/useDining";
import type { ReservationDetail } from "@/features/dining/types";
import { useAccess } from "@/providers/access-context";
import { useBranch } from "@/providers/branch-context";
import type { ApiError } from "@/services/api-error";
import { formatDateTime, formatTime, localDate, minutesBetween, todayIn } from "@/utils/datetime";

type Dialog = null | "cancel" | "reject" | "no-show" | "reschedule" | "reassign" | "edit";

const EVENT_LABEL: Record<string, string> = {
  created: "Created",
  status_changed: "Status changed",
  reassigned: "Tables reassigned",
  rescheduled: "Rescheduled",
  early_check_in: "Seated early",
  extended: "Booking extended",
  cleaning_completed: "Cleaning completed",
  details_updated: "Details updated",
  overbooked: "Overbooked (manager override)",
};

export function ReservationDrawer({ id, onClose }: { id: string; onClose: () => void }) {
  const { activeBranch } = useBranch();
  const tz = activeBranch.timezone;
  const query = useDiningQuery(["reservation", id], () => fetchReservation(id));
  const [dialog, setDialog] = useState<Dialog>(null);
  const [confirmError, setConfirmError] = useState<ApiError | null>(null);

  const action = useDiningMutation(
    ({ name, reason }: { name: ReservationAction; reason?: string }) =>
      reservationAction(id, name, reason),
    {
      success: (r) => `${r.reference}: ${r.status.replace("_", " ")}.`,
      onSuccess: () => {
        setDialog(null);
      },
      onError: setConfirmError,
    },
  );
  const run = (name: ReservationAction, reason?: string) => {
    setConfirmError(null);
    action.mutate({ name, ...(reason !== undefined ? { reason } : {}) });
  };

  const res = query.data;
  const title = res ? `Reservation ${res.reference}` : "Reservation";

  return (
    <Overlay
      open
      onClose={onClose}
      variant="drawer"
      size="md"
      title={title}
      description={activeBranch.name}
    >
      {query.isPending ? (
        <div className="space-y-3">
          <Skeleton className="h-8 w-40" />
          <Skeleton className="h-32 w-full" />
          <Skeleton className="h-24 w-full" />
        </div>
      ) : query.isError ? (
        <ErrorState
          message="Couldn't load this reservation."
          onRetry={() => void query.refetch()}
        />
      ) : (
        <ReservationBody
          res={query.data}
          tz={tz}
          fetchedAt={query.dataUpdatedAt}
          pending={action.isPending}
          onAction={run}
          onDialog={(d) => {
            setConfirmError(null);
            setDialog(d);
          }}
        />
      )}

      {res && (
        <>
          <ConfirmAction
            open={dialog === "cancel"}
            title={`Cancel ${res.reference}?`}
            body={
              <p>The table is released immediately. The guest isn't notified automatically yet.</p>
            }
            confirmLabel="Cancel reservation"
            danger
            askReason
            pending={action.isPending}
            error={confirmError}
            onConfirm={(reason) => {
              run("cancel", reason);
            }}
            onClose={() => {
              setDialog(null);
            }}
          />
          <ConfirmAction
            open={dialog === "reject"}
            title={`Reject ${res.reference}?`}
            body={<p>The request is declined and its table released.</p>}
            confirmLabel="Reject request"
            danger
            askReason
            pending={action.isPending}
            error={confirmError}
            onConfirm={(reason) => {
              run("reject", reason);
            }}
            onClose={() => {
              setDialog(null);
            }}
          />
          <ConfirmAction
            open={dialog === "no-show"}
            title="Mark as no-show?"
            body={<p>The guest didn&apos;t arrive. The table is released for other bookings.</p>}
            confirmLabel="Mark no-show"
            danger
            pending={action.isPending}
            error={confirmError}
            onConfirm={() => {
              run("no-show");
            }}
            onClose={() => {
              setDialog(null);
            }}
          />
          {dialog === "reschedule" && (
            <RescheduleDialog
              res={res}
              tz={tz}
              onClose={() => {
                setDialog(null);
              }}
            />
          )}
          {dialog === "reassign" && (
            <ReassignDialog
              res={res}
              onClose={() => {
                setDialog(null);
              }}
            />
          )}
          {dialog === "edit" && (
            <EditDetailsDialog
              res={res}
              onClose={() => {
                setDialog(null);
              }}
            />
          )}
        </>
      )}
    </Overlay>
  );
}

function Info({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div>
      <dt className="text-muted text-[0.7rem] font-bold tracking-wider uppercase">{label}</dt>
      <dd className="text-ink mt-0.5 text-sm">{children}</dd>
    </div>
  );
}

function ReservationBody({
  res,
  tz,
  pending,
  fetchedAt,
  onAction,
  onDialog,
}: {
  res: ReservationDetail;
  tz: string;
  pending: boolean;
  /** When the data was fetched (ms); avoids reading the clock during render. */
  fetchedAt: number;
  onAction: (name: ReservationAction) => void;
  onDialog: (d: Dialog) => void;
}) {
  const { can } = useAccess();
  const started = new Date(res.start_at).getTime() <= fetchedAt;
  const icon = (Icon: typeof CircleCheck) => <Icon className="size-4" aria-hidden="true" />;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center gap-2">
        <ReservationStatusBadge status={res.status} />
        <span className="text-muted text-xs">via {SOURCE_LABEL[res.source]}</span>
        {res.created_by && <span className="text-muted text-xs">· by {res.created_by}</span>}
      </div>

      {res.overbooked && (
        <div
          role="alert"
          className="flex gap-2 rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-900"
        >
          <TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
          Overbooked: no table assigned yet. Use “Reassign tables” when one becomes free.
        </div>
      )}
      {res.status === "checked_in" && new Date(res.end_at).getTime() < fetchedAt && (
        <div
          role="alert"
          className="flex gap-2 rounded-xl border border-violet-300 bg-violet-50 p-3 text-sm text-violet-950"
        >
          <TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
          <span>
            <span className="font-semibold">Overdue:</span> the guests are still seated past the
            scheduled end ({formatTime(res.end_at, tz)}). The table stays occupied until you
            complete the booking. Extend it or reassign a waiting booking if needed.
          </span>
        </div>
      )}
      {res.status === "pending_approval" && res.hold_expires_at && (
        <p className="rounded-xl border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950">
          Awaiting approval. The table is held until {formatDateTime(res.hold_expires_at, tz)};
          after that the request expires automatically.
        </p>
      )}

      {/* Actions */}
      <div className="flex flex-wrap gap-2">
        {res.status === "pending_approval" && (
          <>
            <Button
              allow="dining.confirm_reservations"
              loading={pending}
              icon={icon(CircleCheck)}
              onClick={() => {
                onAction("confirm");
              }}
            >
              Approve
            </Button>
            <Button
              allow="dining.confirm_reservations"
              variant="secondary"
              icon={icon(XCircle)}
              onClick={() => {
                onDialog("reject");
              }}
            >
              Reject
            </Button>
          </>
        )}
        {res.status === "confirmed" && (
          <Button
            allow="dining.confirm_reservations"
            loading={pending}
            icon={icon(UserCheck)}
            onClick={() => {
              onAction("check-in");
            }}
          >
            Check in
          </Button>
        )}
        {res.status === "checked_in" && (
          <Button
            allow="dining.confirm_reservations"
            loading={pending}
            icon={icon(CheckCheck)}
            onClick={() => {
              onAction("complete");
            }}
          >
            Complete (guests left)
          </Button>
        )}
        {res.status === "completed" && !res.cleaning_completed_at && res.tables.length > 0 && (
          <Button
            allow="dining.confirm_reservations"
            loading={pending}
            icon={icon(Sparkles)}
            onClick={() => {
              onAction("cleaning-done");
            }}
          >
            Mark cleaning done
          </Button>
        )}
        {["pending_approval", "confirmed", "checked_in"].includes(res.status) && (
          <>
            <Button
              allow="dining.reschedule_reservations"
              variant="secondary"
              icon={icon(CalendarClock)}
              onClick={() => {
                onDialog("reschedule");
              }}
            >
              {res.status === "checked_in" ? "Extend / change" : "Reschedule"}
            </Button>
            <Button
              allow="dining.reassign_reservations"
              variant="secondary"
              icon={icon(ArrowRightLeft)}
              onClick={() => {
                onDialog("reassign");
              }}
            >
              Reassign tables
            </Button>
          </>
        )}
        {res.status === "confirmed" && started && (
          <Button
            allow="dining.cancel_reservations"
            variant="secondary"
            icon={icon(UserX)}
            onClick={() => {
              onDialog("no-show");
            }}
          >
            No-show
          </Button>
        )}
        {["pending_approval", "held", "confirmed"].includes(res.status) && (
          <Button
            allow="dining.cancel_reservations"
            variant="ghost"
            icon={icon(XCircle)}
            onClick={() => {
              onDialog("cancel");
            }}
            className="text-danger-700"
          >
            Cancel
          </Button>
        )}
      </div>

      <dl className="grid grid-cols-2 gap-x-4 gap-y-4">
        <Info label="When">
          {formatDateTime(res.start_at, tz)} – {formatTime(res.end_at, tz)}
          <span className="text-muted block text-xs">
            {minutesBetween(res.start_at, res.end_at)} minutes
          </span>
        </Info>
        <Info label="Guests">{res.guest_count}</Info>
        <Info label="Tables">
          {res.tables.length ? (
            <span className="inline-flex items-center gap-1 font-semibold">
              {res.combination && <Link2 className="size-3.5" aria-label="Combination" />}
              {res.tables.map((t) => t.code).join(" + ")}
            </span>
          ) : (
            <span className="text-red-700">None assigned</span>
          )}
          {res.combination && <span className="text-muted block text-xs">{res.combination}</span>}
        </Info>
        <Info label="Seating preference">{res.seating_preference?.name ?? "Any"}</Info>
        <Info label="Guest">
          {guestName(res.customer_name)}
          <span className="mt-1 flex flex-col gap-0.5 text-xs">
            {res.customer_phone && (
              <a
                href={`tel:${res.customer_phone}`}
                className="text-brand-700 inline-flex items-center gap-1 hover:underline"
              >
                <Phone className="size-3" aria-hidden="true" />
                {res.customer_phone}
              </a>
            )}
            {res.customer_email && (
              <a
                href={`mailto:${res.customer_email}`}
                className="text-brand-700 inline-flex items-center gap-1 hover:underline"
              >
                <Mail className="size-3" aria-hidden="true" />
                {res.customer_email}
              </a>
            )}
          </span>
        </Info>
        <Info label="Duration">
          {res.duration_minutes} min
          <span className="text-muted block text-xs">
            Cleaning buffer{" "}
            {res.cleaning_buffer_minutes === null
              ? "branch default"
              : `${String(res.cleaning_buffer_minutes)} min`}
            {res.booking_rule_name ? ` · ${res.booking_rule_name}` : ""}
          </span>
        </Info>
        <Info label="Booked">{formatDateTime(res.created_at, tz)}</Info>
        {(res.checked_in_at ?? res.completed_at) && (
          <Info label="Actual">
            <span className="block text-xs">
              {res.checked_in_at && <>Seated {formatTime(res.checked_in_at, tz)}</>}
              {res.completed_at && <> · Left {formatTime(res.completed_at, tz)}</>}
              {res.cleaning_completed_at && (
                <> · Cleaned {formatTime(res.cleaning_completed_at, tz)}</>
              )}
            </span>
          </Info>
        )}
      </dl>

      {can("dining.reschedule_reservations") &&
        ["confirmed", "checked_in"].includes(res.status) && <ExtendControls res={res} />}

      <div className="space-y-3">
        <div className="flex items-center justify-between">
          <h3 className="text-ink text-sm font-bold">Notes</h3>
          <Button
            allow="dining.create_reservations"
            variant="ghost"
            icon={<Pencil className="size-3.5" aria-hidden="true" />}
            onClick={() => {
              onDialog("edit");
            }}
          >
            Edit details
          </Button>
        </div>
        <Info label="Special requests">
          {res.special_requests || <span className="text-muted">None</span>}
        </Info>
        <Info label="Internal notes">
          {res.internal_notes || <span className="text-muted">None</span>}
        </Info>
        {res.cancellation_reason && (
          <Info label="Cancellation reason">{res.cancellation_reason}</Info>
        )}
      </div>

      <div>
        <h3 className="text-ink mb-2 text-sm font-bold">History</h3>
        <ol className="border-line space-y-3 border-l pl-4">
          {res.events.map((e, i) => (
            <li key={`${e.created_at}-${String(i)}`} className="relative">
              <span
                aria-hidden="true"
                className="bg-brand-700 absolute top-1.5 -left-[1.3rem] size-2 rounded-full"
              />
              <p className="text-ink text-[0.82rem] font-semibold">
                {EVENT_LABEL[e.event_type] ?? e.event_type}
                {e.to_status && (
                  <span className="text-muted font-normal"> → {e.to_status.replace("_", " ")}</span>
                )}
              </p>
              <p className="text-muted text-xs">
                {formatDateTime(e.created_at, tz)}
                {e.actor ? ` · ${e.actor}` : ""}
                {typeof e.data.reason === "string" && e.data.reason ? ` · ${e.data.reason}` : ""}
              </p>
            </li>
          ))}
        </ol>
      </div>
    </div>
  );
}

/** Quick "extend by" buttons. The server refuses (409) if another booking or block needs
 * one of the tables during the extra time; nothing changes then. */
function ExtendControls({ res }: { res: ReservationDetail }) {
  const mutation = useDiningMutation((minutes: number) => extendReservation(res.id, minutes), {
    success: (r) => `${r.reference} extended.`,
  });
  return (
    <div className="border-line flex flex-wrap items-center gap-2 rounded-xl border p-3">
      <span className="text-ink inline-flex items-center gap-1.5 text-sm font-semibold">
        <TimerReset className="size-4" aria-hidden="true" />
        Extend booking
      </span>
      {[15, 30, 60].map((m) => (
        <Button
          key={m}
          variant="secondary"
          loading={mutation.isPending && mutation.variables === m}
          disabled={mutation.isPending}
          onClick={() => {
            mutation.mutate(m);
          }}
        >
          +{m} min
        </Button>
      ))}
    </div>
  );
}

function RescheduleDialog({
  res,
  tz,
  onClose,
}: {
  res: ReservationDetail;
  tz: string;
  onClose: () => void;
}) {
  return res.status === "checked_in" ? (
    <SeatedChangeDialog res={res} onClose={onClose} />
  ) : (
    <RescheduleForm res={res} tz={tz} onClose={onClose} />
  );
}

/** Guests already seated: the start stays; only duration and party size can change. */
function SeatedChangeDialog({ res, onClose }: { res: ReservationDetail; onClose: () => void }) {
  const [duration, setDuration] = useState(res.duration_minutes);
  const [guests, setGuests] = useState(res.guest_count);
  const [error, setError] = useState<ApiError | null>(null);
  const mutation = useDiningMutation(
    () =>
      rescheduleReservation(res.id, {
        start_at: res.start_at,
        duration_minutes: duration,
        guest_count: guests,
      }),
    { toastError: false, success: "Reservation updated.", onSuccess: onClose, onError: setError },
  );
  return (
    <Overlay
      open
      onClose={onClose}
      title="Extend or change seating"
      description="Checked against the table's next bookings; if it isn't possible nothing changes."
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button
            loading={mutation.isPending}
            onClick={() => {
              setError(null);
              mutation.mutate(undefined);
            }}
          >
            Save changes
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        {error && <ErrorState message={error.detail} />}
        <div className="grid gap-4 sm:grid-cols-2">
          <SelectField
            label="Dining duration"
            value={duration}
            onChange={(e) => {
              setDuration(Number(e.target.value));
            }}
          >
            {Array.from(new Set([res.duration_minutes, 30, 45, 60, 90, 120, 150, 180, 240]))
              .filter((m) => m >= res.duration_minutes - 60)
              .sort((a, b) => a - b)
              .map((m) => (
                <option key={m} value={m}>
                  {m} minutes
                </option>
              ))}
          </SelectField>
          <InputField
            label="Guests"
            type="number"
            min={1}
            value={guests}
            error={error?.fieldErrors.guest_count}
            onChange={(e) => {
              setGuests(Math.max(1, Number(e.target.value) || 1));
            }}
          />
        </div>
      </div>
    </Overlay>
  );
}

/**
 * Reschedule a booking that hasn't started: same availability engine as new bookings,
 * excluding this reservation's own tables from the overlap check. Atomic on the server:
 * if the new time or tables fail, the original booking is kept.
 */
function RescheduleForm({
  res,
  tz,
  onClose,
}: {
  res: ReservationDetail;
  tz: string;
  onClose: () => void;
}) {
  const [date, setDate] = useState(localDate(res.start_at, tz));
  const [guests, setGuests] = useState<number | "">(res.guest_count);
  const [duration, setDuration] = useState<number | null>(res.duration_minutes);
  const [slotIso, setSlotIso] = useState<string | null>(res.start_at);
  const [changeTables, setChangeTables] = useState(false);
  const [tables, setTables] = useState<string[]>([]);
  const [error, setError] = useState<ApiError | null>(null);
  const guestCount = typeof guests === "number" ? guests : 0;

  const slots = useDiningQuery(
    ["slots", "reschedule", res.id, date, guestCount, duration ?? 0],
    () =>
      fetchSlots({
        date,
        guests: guestCount,
        exclude_reservation: res.id,
        ...(duration ? { duration_minutes: duration } : {}),
      }),
    { enabled: guestCount > 0 && Boolean(date) },
  );
  const visible = slots.data?.slots.filter((x) => x.state !== "passed") ?? [];
  const slot = visible.find((x) => x.start_at === slotIso && x.available) ?? null;
  const slotLost = slotIso !== null && slots.data !== undefined && slot === null;
  const anyAvailable = visible.some((x) => x.available);

  const reset = () => {
    setSlotIso(null);
    setTables([]);
    setError(null);
  };

  const mutation = useDiningMutation(
    () => {
      if (!slot) throw new Error("Select a time slot.");
      return rescheduleReservation(res.id, {
        start_at: slot.start_at,
        duration_minutes: slot.duration_minutes,
        guest_count: guestCount,
        ...(changeTables && tables.length ? { tables } : {}),
      });
    },
    {
      toastError: false,
      success: "Reservation updated.",
      onSuccess: onClose,
      onError: (e) => {
        setError(e);
        void slots.refetch();
      },
    },
  );
  const showAlternatives =
    guestCount > 0 &&
    (error?.code === "no_availability" ||
      (slots.data !== undefined && !slots.data.closed && visible.length > 0 && !anyAvailable));

  return (
    <Overlay
      open
      onClose={onClose}
      size="lg"
      title="Reschedule reservation"
      description={`Times in branch time (${tz}). If the change isn't possible, the original booking is kept.`}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button
            loading={mutation.isPending}
            disabled={!slot || guestCount < 1 || (changeTables && tables.length === 0)}
            onClick={() => {
              setError(null);
              mutation.mutate(undefined);
            }}
          >
            Save changes
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        {error && error.code !== "no_availability" && <ErrorState message={error.detail} />}
        <div className="grid gap-4 sm:grid-cols-3">
          <InputField
            label="Date"
            type="date"
            value={date}
            min={todayIn(tz)}
            onChange={(e) => {
              setDate(e.target.value);
              reset();
            }}
          />
          <InputField
            label="Guests"
            type="number"
            min={1}
            value={guests}
            error={error?.fieldErrors.guest_count}
            onChange={(e) => {
              const n = Number(e.target.value);
              setGuests(e.target.value === "" || !Number.isFinite(n) ? "" : Math.max(0, n));
              reset();
            }}
          />
          <DurationSelect
            data={slots.data}
            value={duration}
            onChange={(v) => {
              setDuration(v);
              reset();
            }}
          />
        </div>
        {guestCount < 1 ? (
          <p className="text-muted text-sm">Enter the number of guests to see times.</p>
        ) : slots.isPending ? (
          <Skeleton className="h-12 w-full" />
        ) : slots.isError ? (
          <ErrorState message="Couldn't load times." onRetry={() => void slots.refetch()} />
        ) : slots.data.closed ? (
          <p className="text-muted rounded-lg bg-slate-50 px-3 py-2 text-sm">
            Closed on this date ({slots.data.closed_reason}).
          </p>
        ) : (
          <div className="space-y-2">
            <ScheduleLine data={slots.data} />
            <SelectField
              label="Time slot"
              value={slot?.start_at ?? ""}
              error={
                slotLost ? "That time isn't available for this change. Select another." : undefined
              }
              onChange={(e) => {
                setSlotIso(e.target.value || null);
                setTables([]);
                setError(null);
              }}
            >
              <option value="" disabled>
                Select a time slot
              </option>
              {visible.map((x) => (
                <option key={x.start_at} value={x.start_at} disabled={!x.available}>
                  {slotOptionLabel(x)}
                  {x.start_at === res.start_at ? " (current)" : ""}
                </option>
              ))}
            </SelectField>
          </div>
        )}
        {showAlternatives && (
          <AlternativesPanel
            date={date}
            guests={guestCount}
            durationMinutes={duration}
            around={slotIso}
            excludeReservation={res.id}
            message={
              error?.code === "no_availability"
                ? error.detail
                : "No table is free for this change at the remaining times."
            }
            onPick={(p) => {
              setDate(p.date);
              setDuration(p.duration_minutes);
              setSlotIso(p.start_at);
              setTables([]);
              setError(null);
            }}
          />
        )}
        <div className="border-line space-y-3 rounded-xl border p-3">
          <label className="text-ink flex items-center gap-2 text-sm font-semibold">
            <input
              type="checkbox"
              checked={changeTables}
              onChange={(e) => {
                setChangeTables(e.target.checked);
                setTables([]);
              }}
            />
            Choose different tables
          </label>
          {changeTables && slot ? (
            <TablePicker
              startIso={slot.start_at}
              durationMinutes={slot.duration_minutes}
              guests={guestCount}
              excludeReservation={res.id}
              value={tables}
              onChange={setTables}
            />
          ) : (
            <p className="text-muted text-xs">
              {changeTables
                ? "Select a time slot first."
                : `Current tables (${res.tables.map((t) => t.code).join(" + ") || "none"}) are kept when they still fit and are free; otherwise the best available table is allocated.`}
            </p>
          )}
        </div>
      </div>
    </Overlay>
  );
}

function ReassignDialog({ res, onClose }: { res: ReservationDetail; onClose: () => void }) {
  const [tables, setTables] = useState<string[]>(res.tables.map((t) => t.id));
  const [error, setError] = useState<ApiError | null>(null);
  const mutation = useDiningMutation(() => reassignReservation(res.id, tables), {
    toastError: false,
    success: "Tables reassigned.",
    onSuccess: onClose,
    onError: setError,
  });
  return (
    <Overlay
      open
      onClose={onClose}
      size="lg"
      title="Reassign tables"
      description={`${String(res.guest_count)} guests · choose one table or an allowed combination`}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button
            loading={mutation.isPending}
            disabled={tables.length === 0}
            onClick={() => {
              setError(null);
              mutation.mutate(undefined);
            }}
          >
            Reassign
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        {error && <ErrorState message={error.detail} />}
        <TablePicker
          startIso={res.start_at}
          durationMinutes={minutesBetween(res.start_at, res.end_at)}
          guests={res.guest_count}
          excludeReservation={res.id}
          value={tables}
          onChange={setTables}
        />
      </div>
    </Overlay>
  );
}

function EditDetailsDialog({ res, onClose }: { res: ReservationDetail; onClose: () => void }) {
  const [form, setForm] = useState({
    customer_name: res.customer_name ?? "",
    customer_phone: res.customer_phone ?? "",
    customer_email: res.customer_email ?? "",
    special_requests: res.special_requests,
    internal_notes: res.internal_notes,
  });
  const [error, setError] = useState<ApiError | null>(null);
  const mutation = useDiningMutation(() => updateReservation(res.id, form), {
    toastError: false,
    success: "Details saved.",
    onSuccess: onClose,
    onError: setError,
  });
  const set = (key: keyof typeof form) => (e: { target: { value: string } }) => {
    setForm((f) => ({ ...f, [key]: e.target.value }));
  };
  return (
    <Overlay
      open
      onClose={onClose}
      title="Edit guest details"
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button
            loading={mutation.isPending}
            onClick={() => {
              setError(null);
              mutation.mutate(undefined);
            }}
          >
            Save
          </Button>
        </>
      }
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <InputField
          label="Guest name"
          value={form.customer_name}
          error={error?.fieldErrors.customer_name}
          onChange={set("customer_name")}
        />
        <InputField
          label="Phone"
          type="tel"
          value={form.customer_phone}
          error={error?.fieldErrors.customer_phone}
          onChange={set("customer_phone")}
        />
        <InputField
          label="Email"
          type="email"
          wrapperClassName="sm:col-span-2"
          value={form.customer_email}
          error={error?.fieldErrors.customer_email}
          onChange={set("customer_email")}
        />
        <TextAreaField
          label="Special requests"
          wrapperClassName="sm:col-span-2"
          value={form.special_requests}
          onChange={set("special_requests")}
        />
        <TextAreaField
          label="Internal notes"
          wrapperClassName="sm:col-span-2"
          value={form.internal_notes}
          onChange={set("internal_notes")}
        />
      </div>
    </Overlay>
  );
}
