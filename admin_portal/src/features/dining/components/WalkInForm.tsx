import { CalendarCheck, Footprints, Link2, TriangleAlert } from "lucide-react";
import { useState, type ReactNode } from "react";

import { Button } from "@/components/ui/Button";
import { InputField, SelectField, TextAreaField } from "@/components/ui/Fields";
import { ErrorState, SegmentedTabs, Skeleton } from "@/components/ui/Misc";
import { Overlay } from "@/components/ui/Overlay";
import {
  createReservation,
  fetchSlots,
  fetchTableAvailability,
  type ReservationInput,
} from "@/features/dining/api/diningApi";
import { AlternativesPanel } from "@/features/dining/components/AlternativesPanel";
import { DurationSelect, ScheduleLine } from "@/features/dining/components/SlotFields";
import { slotOptionLabel } from "@/features/dining/slotLabels";
import { TablePicker } from "@/features/dining/components/TablePicker";
import { useDiningMutation, useDiningQuery } from "@/features/dining/hooks/useDining";
import type { ReservationDetail, Slot, TableAvailability } from "@/features/dining/types";
import { useBranch } from "@/providers/branch-context";
import type { ApiError } from "@/services/api-error";
import { formatDay, formatTime, newIdempotencyKey, todayIn } from "@/utils/datetime";

/** Same rules as the backend (GuestDetailsMixin). Checked only when a value is given. */
const PHONE_RE = /^\+?[0-9()\-\s]{7,20}$/;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
/** Inventory changed under us: refresh slots and tables, keep the rest of the form. */
const CONFLICT_CODES = new Set(["slot_taken", "table_unavailable", "no_availability"]);

type Allocation = "auto" | "manual";

/** Which tables the current choice resolves to, from the availability response. */
function resolveChoice(
  data: TableAvailability | undefined,
  mode: Allocation,
  manual: string[],
): { ok: boolean; codes: string[]; capacity: number; combination: string | null } {
  const none = { ok: false, codes: [], capacity: 0, combination: null };
  if (!data) return none;
  if (mode === "auto") {
    const s = data.suggested;
    return s
      ? { ok: true, codes: s.codes, capacity: s.capacity, combination: s.combination }
      : none;
  }
  if (manual.length === 1) {
    const t = data.tables.find((x) => x.id === manual[0]);
    return t
      ? { ok: t.free && t.fits, codes: [t.code], capacity: t.max_capacity, combination: null }
      : none;
  }
  if (manual.length > 1) {
    const combo = data.combinations.find(
      (c) => c.tables.length === manual.length && c.tables.every((id) => manual.includes(id)),
    );
    if (!combo) return none;
    const codes = combo.tables.map((id) => data.tables.find((t) => t.id === id)?.code ?? "?");
    return {
      ok: combo.free && combo.fits,
      codes,
      capacity: combo.capacity,
      combination: combo.name,
    };
  }
  return none;
}

export function WalkInForm({
  onClose,
  onCreated,
  onSwitchToReservation,
}: {
  onClose: () => void;
  onCreated: (reservation: ReservationDetail) => void;
  onSwitchToReservation: () => void;
}) {
  const { activeBranch } = useBranch();
  const tz = activeBranch.timezone;
  const [idempotencyKey, setIdempotencyKey] = useState(newIdempotencyKey);
  const [guests, setGuests] = useState<number | "">(2);
  const [date, setDate] = useState(() => todayIn(tz));
  // Never preselected: staff must choose the slot explicitly.
  const [slotIso, setSlotIso] = useState<string | null>(null);
  // null = the default duration for the chosen time (may come from a booking rule).
  const [durationChoice, setDurationChoice] = useState<number | null>(null);
  const [allocation, setAllocation] = useState<Allocation>("auto");
  const [tables, setTables] = useState<string[]>([]);
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [email, setEmail] = useState("");
  const [requests, setRequests] = useState("");
  const [notes, setNotes] = useState("");
  const [touched, setTouched] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);

  const guestCount = typeof guests === "number" ? guests : 0;
  const slots = useDiningQuery(
    ["slots", "walk-in", date, guestCount, durationChoice ?? 0],
    () =>
      fetchSlots({
        date,
        guests: guestCount,
        walk_in: true,
        ...(durationChoice ? { duration_minutes: durationChoice } : {}),
      }),
    { enabled: guestCount > 0 && Boolean(date) },
  );
  // A previously chosen slot that is no longer offered as available is not a choice.
  const slot: Slot | null =
    slots.data?.slots.find((s) => s.start_at === slotIso && s.available) ?? null;
  const slotLost = slotIso !== null && slots.data !== undefined && slot === null;
  const duration = slot?.duration_minutes ?? durationChoice ?? slots.data?.duration_minutes ?? 60;

  // Same key as TablePicker, so both share one request.
  const availability = useDiningQuery(
    ["table-availability", slot?.start_at ?? "", duration, guestCount, ""],
    () =>
      fetchTableAvailability({
        start_at: slot?.start_at ?? "",
        duration_minutes: duration,
        guests: guestCount,
      }),
    { enabled: slot !== null && guestCount > 0 },
  );
  const choice = resolveChoice(availability.data, allocation, tables);

  const phoneError =
    phone.trim() && !PHONE_RE.test(phone.trim()) ? "Enter a valid phone number." : undefined;
  const emailError =
    email.trim() && !EMAIL_RE.test(email.trim()) ? "Enter a valid email address." : undefined;
  const guestsError = guestCount < 1 ? "Enter the number of guests." : undefined;
  const fe = error?.fieldErrors ?? {};
  const isConflict = error !== null && CONFLICT_CODES.has(error.code);

  const mutation = useDiningMutation(
    (body: ReservationInput) => createReservation(body, idempotencyKey),
    {
      toastError: false,
      success: (r) =>
        r.status === "checked_in"
          ? `Walk-in seated at ${r.tables.map((t) => t.code).join(" + ")}.`
          : `Walk-in ${r.reference} confirmed for ${formatTime(r.start_at, tz)}.`,
      onSuccess: onCreated,
      onError: (e) => {
        setError(e);
        if (CONFLICT_CODES.has(e.code)) {
          // Someone else took it: show fresh options; a retry is a new booking attempt.
          setTables([]);
          setIdempotencyKey(newIdempotencyKey());
          void slots.refetch();
          void availability.refetch();
        }
      },
    },
  );

  const canSubmit =
    !guestsError && slot !== null && choice.ok && !phoneError && !emailError && !mutation.isPending;

  const submit = (seatNow: boolean) => {
    setTouched(true);
    if (!canSubmit) return;
    setError(null);
    const body: ReservationInput = {
      source: "walk_in",
      guest_count: guestCount,
      start_at: slot.start_at,
      duration_minutes: slot.duration_minutes,
      seat_now: seatNow,
      customer_name: name.trim() || null,
      customer_phone: phone.trim() || null,
      customer_email: email.trim() || null,
      special_requests: requests.trim(),
      internal_notes: notes.trim(),
    };
    if (allocation === "manual") body.tables = tables;
    mutation.mutate(body);
  };

  const resetSlot = () => {
    setSlotIso(null);
    setTables([]);
    setError(null);
  };

  const visibleSlots = slots.data?.slots.filter((s) => s.state !== "passed") ?? [];
  const anyAvailable = visibleSlots.some((s) => s.available);

  return (
    <Overlay
      open
      onClose={onClose}
      variant="drawer"
      size="lg"
      title="Walk-in booking"
      description={`${activeBranch.name} · times shown in branch time (${tz})`}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button
            variant="secondary"
            onClick={() => {
              submit(false);
            }}
            disabled={!canSubmit}
            loading={mutation.isPending && mutation.variables.seat_now === false}
            icon={<CalendarCheck className="size-4" aria-hidden="true" />}
          >
            Confirm booking
          </Button>
          <Button
            onClick={() => {
              submit(true);
            }}
            disabled={!canSubmit || !slot.seatable_now}
            loading={mutation.isPending && mutation.variables.seat_now === true}
            icon={<Footprints className="size-4" aria-hidden="true" />}
            title={
              slot && !slot.seatable_now
                ? "Guests can be seated now only for the current time slot"
                : undefined
            }
          >
            Confirm &amp; seat guests
          </Button>
        </>
      }
    >
      <form
        className="space-y-6"
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          submit(Boolean(slot?.seatable_now));
        }}
      >
        <SegmentedTabs<"booking" | "walk_in">
          label="Booking type"
          value="walk_in"
          onChange={(m) => {
            if (m === "booking") onSwitchToReservation();
          }}
          options={[
            { value: "booking", label: "Reservation" },
            { value: "walk_in", label: "Walk-in" },
          ]}
        />

        {error && !isConflict && Object.keys(fe).length === 0 && (
          <ErrorState message={error.detail} />
        )}
        {error && isConflict && (
          <div
            role="alert"
            className="rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-950"
          >
            <p className="flex items-start gap-2 font-semibold">
              <TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
              {error.detail}
            </p>
            <p className="mt-1 text-xs">Available times and tables have been refreshed.</p>
          </div>
        )}

        <Section title="Guest information" hint="Only the number of guests is required.">
          <div className="grid gap-4 sm:grid-cols-2">
            <InputField
              label="Number of guests"
              type="number"
              inputMode="numeric"
              min={1}
              max={200}
              required
              value={guests}
              error={(touched && guestsError) || fe.guest_count}
              onChange={(e) => {
                const n = Number(e.target.value);
                setGuests(e.target.value === "" || !Number.isFinite(n) ? "" : Math.max(0, n));
                resetSlot();
              }}
            />
            <InputField
              label="Customer name (optional)"
              autoComplete="off"
              value={name}
              error={fe.customer_name}
              onChange={(e) => {
                setName(e.target.value);
              }}
            />
            <InputField
              label="Phone number (optional)"
              type="tel"
              autoComplete="off"
              value={phone}
              error={phoneError ?? fe.customer_phone}
              onChange={(e) => {
                setPhone(e.target.value);
              }}
            />
            <InputField
              label="Email address (optional)"
              type="email"
              autoComplete="off"
              value={email}
              error={emailError ?? fe.customer_email}
              onChange={(e) => {
                setEmail(e.target.value);
              }}
            />
          </div>
        </Section>

        <Section title="Booking information">
          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <p className="text-ink mb-1.5 text-[0.78rem] font-semibold">Branch</p>
              <p className="border-line bg-canvas rounded-control flex h-10 items-center border px-3 text-sm">
                {activeBranch.name}
              </p>
            </div>
            <InputField
              label="Booking date"
              type="date"
              required
              value={date}
              min={todayIn(tz)}
              onChange={(e) => {
                setDate(e.target.value);
                resetSlot();
              }}
            />
            <DurationSelect
              data={slots.data}
              value={durationChoice}
              onChange={(v) => {
                setDurationChoice(v);
                resetSlot();
              }}
            />
          </div>
          <div className="mt-4">
            {guestCount < 1 ? (
              <p className="text-muted text-sm">Enter the number of guests to see times.</p>
            ) : slots.isPending ? (
              <Skeleton className="h-16 w-full" />
            ) : slots.isError ? (
              <ErrorState
                message="Couldn't load available times."
                onRetry={() => void slots.refetch()}
              />
            ) : slots.data.closed ? (
              <p className="text-muted rounded-lg bg-slate-50 px-3 py-2 text-sm">
                The branch is closed on {formatDay(date)} ({slots.data.closed_reason}).
              </p>
            ) : visibleSlots.length === 0 ? (
              <p className="text-muted rounded-lg bg-slate-50 px-3 py-2 text-sm">
                No more booking times on this date. Choose another date.
              </p>
            ) : (
              <>
                <div className="mb-3">
                  <ScheduleLine data={slots.data} />
                </div>
                <SelectField
                  label="Time slot"
                  required
                  value={slot?.start_at ?? ""}
                  error={
                    fe.start_at ??
                    (slotLost
                      ? "That time is no longer available. Select another time slot."
                      : touched && !slot
                        ? "Select a time slot."
                        : undefined)
                  }
                  hint={
                    anyAvailable
                      ? undefined
                      : `No table can seat ${String(guestCount)} on this date. Try another date or party size.`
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
                  {visibleSlots.map((s) => (
                    <option key={s.start_at} value={s.start_at} disabled={!s.available}>
                      {slotOptionLabel(s)}
                      {s.available && s.seatable_now ? " · now" : ""}
                    </option>
                  ))}
                </SelectField>
                {slot && (
                  <dl className="mt-3 grid grid-cols-2 gap-3 rounded-xl bg-slate-50 p-3 text-sm sm:grid-cols-4">
                    <Fact label="Start">{formatTime(slot.start_at, tz)}</Fact>
                    <Fact label="End">{formatTime(slot.end_at, tz)}</Fact>
                    <Fact label="Cleaning buffer">{slot.cleaning_buffer_minutes} min</Fact>
                    <Fact label="Table released">{formatTime(slot.release_at, tz)}</Fact>
                  </dl>
                )}
              </>
            )}
          </div>
        </Section>

        {guestCount > 0 &&
          slots.data &&
          !slots.data.closed &&
          visibleSlots.length > 0 &&
          !anyAvailable && (
            <AlternativesPanel
              date={date}
              guests={guestCount}
              durationMinutes={durationChoice}
              walkIn
              message={`No table can seat ${String(guestCount)} at the remaining times on this date.`}
              onPick={(p) => {
                setDate(p.date);
                setDurationChoice(p.duration_minutes);
                setSlotIso(p.start_at);
                setTables([]);
                setError(null);
              }}
            />
          )}

        <Section title="Table allocation">
          {!slot ? (
            <p className="text-muted text-sm">Select a time slot to see suitable tables.</p>
          ) : (
            <div className="space-y-3">
              <SegmentedTabs<Allocation>
                label="Table allocation"
                value={allocation}
                onChange={(m) => {
                  setAllocation(m);
                  setTables([]);
                }}
                options={[
                  { value: "auto", label: "Automatic" },
                  { value: "manual", label: "Choose table" },
                ]}
              />
              {allocation === "auto" ? (
                availability.isPending ? (
                  <Skeleton className="h-14 w-full" />
                ) : availability.isError ? (
                  <ErrorState
                    message="Couldn't check table availability."
                    onRetry={() => void availability.refetch()}
                  />
                ) : choice.ok ? (
                  <p className="rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-950">
                    <span className="font-semibold">Available</span> · best table:{" "}
                    <TableCodes codes={choice.codes} combination={choice.combination} /> (
                    {choice.capacity} seats)
                  </p>
                ) : (
                  <p
                    role="alert"
                    className="rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-900"
                  >
                    No suitable table is free for this time. Choose another slot.
                  </p>
                )
              ) : (
                <TablePicker
                  startIso={slot.start_at}
                  durationMinutes={duration}
                  guests={guestCount}
                  value={tables}
                  onChange={setTables}
                />
              )}
              {fe.tables && <p className="text-danger-700 text-xs font-medium">{fe.tables}</p>}
            </div>
          )}
        </Section>

        <Section title="Additional information">
          <div className="space-y-4">
            <TextAreaField
              label="Special requests (optional)"
              placeholder="High chair, birthday, nut allergy…"
              maxLength={1000}
              value={requests}
              onChange={(e) => {
                setRequests(e.target.value);
              }}
            />
            <TextAreaField
              label="Internal notes (optional, staff only)"
              maxLength={2000}
              value={notes}
              onChange={(e) => {
                setNotes(e.target.value);
              }}
            />
          </div>
        </Section>

        <section
          aria-label="Booking summary"
          className="border-brand-700/20 bg-brand-50/40 rounded-xl border p-4"
        >
          <h3 className="text-ink mb-3 text-sm font-bold">Booking summary</h3>
          <dl className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-3">
            <Fact label="Branch">{activeBranch.name}</Fact>
            <Fact label="Guests">{guestCount || "—"}</Fact>
            <Fact label="Date">{formatDay(date)}</Fact>
            <Fact label="Time slot">{slot ? slot.label : "Not selected"}</Fact>
            <Fact label="Duration">{slot ? `${String(slot.duration_minutes)} min` : "—"}</Fact>
            <Fact label="Tables">
              {choice.ok ? (
                <TableCodes codes={choice.codes} combination={choice.combination} />
              ) : (
                "Not assigned"
              )}
            </Fact>
            <Fact label="Seating capacity">{choice.ok ? choice.capacity : "—"}</Fact>
            <Fact label="Table released">{slot ? formatTime(slot.release_at, tz) : "—"}</Fact>
            <Fact label="Guest">{name.trim() || "Walk-in Guest"}</Fact>
          </dl>
          {slot && !slot.seatable_now && (
            <p className="text-muted mt-3 text-xs">
              This is a later slot: confirm the booking now and check the guests in when they
              arrive.
            </p>
          )}
        </section>
      </form>
    </Overlay>
  );
}

function Section({ title, hint, children }: { title: string; hint?: string; children: ReactNode }) {
  return (
    <section aria-label={title} className="border-line rounded-xl border p-4">
      <h3 className="text-ink text-sm font-bold">{title}</h3>
      {hint && <p className="text-muted mt-0.5 text-xs">{hint}</p>}
      <div className="mt-3">{children}</div>
    </section>
  );
}

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div>
      <dt className="text-muted text-[0.7rem] font-bold tracking-wider uppercase">{label}</dt>
      <dd className="text-ink mt-0.5 font-semibold">{children}</dd>
    </div>
  );
}

function TableCodes({ codes, combination }: { codes: string[]; combination: string | null }) {
  return (
    <span className="inline-flex items-center gap-1">
      {combination && <Link2 className="size-3.5" aria-label="Combination" />}
      {codes.join(" + ")}
    </span>
  );
}
