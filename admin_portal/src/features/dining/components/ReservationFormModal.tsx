import { CalendarPlus } from "lucide-react";
import { useState, type ReactNode } from "react";

import { Button } from "@/components/ui/Button";
import { InputField, SelectField, SwitchField, TextAreaField } from "@/components/ui/Fields";
import { ErrorState, SegmentedTabs, Skeleton } from "@/components/ui/Misc";
import { Overlay } from "@/components/ui/Overlay";
import {
  createReservation,
  fetchSections,
  fetchSlots,
  type ReservationInput,
} from "@/features/dining/api/diningApi";
import { AlternativesPanel } from "@/features/dining/components/AlternativesPanel";
import { DurationSelect, ScheduleLine } from "@/features/dining/components/SlotFields";
import { slotOptionLabel } from "@/features/dining/slotLabels";
import { TablePicker } from "@/features/dining/components/TablePicker";
import { WalkInForm } from "@/features/dining/components/WalkInForm";
import { EventReservationForm } from "@/features/events/components/EventReservationForm";
import { BOOKING_MODES, type BookingMode } from "@/features/events/labels";
import { useDiningMutation, useDiningQuery } from "@/features/dining/hooks/useDining";
import type { ReservationDetail, Slot } from "@/features/dining/types";
import { useAccess } from "@/providers/access-context";
import { useBranch } from "@/providers/branch-context";
import type { ApiError } from "@/services/api-error";
import { formatDay, formatTime, localDate, newIdempotencyKey, todayIn } from "@/utils/datetime";

export interface ReservationFormInitial {
  start?: string | undefined;
  override?: boolean;
  table?: string | undefined;
  walkIn?: boolean;
}

export function ReservationFormModal({
  open,
  initial,
  onClose,
  onCreated,
}: {
  open: boolean;
  initial: ReservationFormInitial;
  onClose: () => void;
  onCreated: (reservation: ReservationDetail) => void;
}) {
  // Remount the form whenever it opens so state starts fresh (new idempotency key).
  return open ? <FormSwitcher initial={initial} onClose={onClose} onCreated={onCreated} /> : null;
}

function FormSwitcher({
  initial,
  onClose,
  onCreated,
}: {
  initial: ReservationFormInitial;
  onClose: () => void;
  onCreated: (reservation: ReservationDetail) => void;
}) {
  const { activeBranch } = useBranch();
  const [mode, setMode] = useState<BookingMode>(initial.walkIn ? "walk_in" : "booking");
  // Keyed by branch: switching branch starts over (slots and tables are per branch).
  if (mode === "event") {
    return <EventReservationForm key={activeBranch.id} onClose={onClose} onSwitch={setMode} />;
  }
  return mode === "walk_in" ? (
    <WalkInForm key={activeBranch.id} onClose={onClose} onCreated={onCreated} onSwitch={setMode} />
  ) : (
    <ReservationForm
      key={activeBranch.id}
      initial={initial}
      onClose={onClose}
      onCreated={onCreated}
      onSwitch={setMode}
    />
  );
}

function ReservationForm({
  initial,
  onClose,
  onCreated,
  onSwitch,
}: {
  initial: ReservationFormInitial;
  onClose: () => void;
  onCreated: (reservation: ReservationDetail) => void;
  onSwitch: (mode: BookingMode) => void;
}) {
  const { activeBranch } = useBranch();
  const tz = activeBranch.timezone;
  const [idempotencyKey, setIdempotencyKey] = useState(newIdempotencyKey);
  const [source, setSource] = useState<"phone" | "admin">("phone");
  const [guests, setGuests] = useState<number | "">(2);
  const [date, setDate] = useState(initial.start ? localDate(initial.start, tz) : todayIn(tz));
  // Exact instant of the chosen slot. Never auto-selected; a timeline prefill is only a
  // candidate and must still be an offered slot.
  const [slotIso, setSlotIso] = useState<string | null>(initial.start ?? null);
  // null = the default duration for the chosen time (may come from a booking rule).
  const [duration, setDuration] = useState<number | null>(null);
  const [section, setSection] = useState("");
  const [chooseTables, setChooseTables] = useState(Boolean(initial.table));
  const [tables, setTables] = useState<string[]>(initial.table ? [initial.table] : []);
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [email, setEmail] = useState("");
  const [requests, setRequests] = useState("");
  const [notes, setNotes] = useState("");
  const { can } = useAccess();
  const [overbook, setOverbook] = useState(
    Boolean(initial.override) && can("dining.confirm_reservations"),
  );
  const [touched, setTouched] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);

  const guestCount = typeof guests === "number" ? guests : 0;
  const sections = useDiningQuery(["sections"], fetchSections);
  const slots = useDiningQuery(
    ["slots", date, guestCount, section, duration ?? 0],
    () =>
      fetchSlots({
        date,
        guests: guestCount,
        ...(section ? { section } : {}),
        ...(duration ? { duration_minutes: duration } : {}),
      }),
    { enabled: guestCount > 0 && Boolean(date) },
  );
  const visibleSlots = slots.data?.slots.filter((s) => s.state !== "passed") ?? [];
  const selectable = (s: Slot) => s.available || (overbook && s.state === "full");
  const slot = visibleSlots.find((s) => s.start_at === slotIso && selectable(s)) ?? null;
  const slotLost = slotIso !== null && slots.data !== undefined && slot === null;
  const anyAvailable = visibleSlots.some((s) => s.available);
  const effectiveDuration =
    slot?.duration_minutes ?? duration ?? slots.data?.duration_minutes ?? 60;

  /** Inputs that change availability: forget the chosen slot and tables. */
  const resetSelection = () => {
    setSlotIso(null);
    setTables([]);
    setError(null);
  };

  const mutation = useDiningMutation(
    (body: ReservationInput) => createReservation(body, idempotencyKey),
    {
      toastError: false,
      success: (r) =>
        `Reservation ${r.reference} ${r.overbooked ? "added as overbooked" : "confirmed"}.`,
      onSuccess: onCreated,
      onError: (e) => {
        setError(e);
        if (["slot_taken", "table_unavailable", "no_availability"].includes(e.code)) {
          setTables([]);
          setIdempotencyKey(newIdempotencyKey());
          void slots.refetch();
        }
      },
    },
  );

  const nameMissing = !name.trim();
  const canSubmit = guestCount > 0 && slot !== null && !nameMissing && !mutation.isPending;

  const submit = () => {
    setTouched(true);
    if (!canSubmit) return;
    setError(null);
    const body: ReservationInput = {
      source,
      guest_count: guestCount,
      start_at: slot.start_at,
      duration_minutes: slot.duration_minutes,
      section: section || null,
      allow_overbook: overbook,
      customer_name: name.trim(),
      customer_phone: phone.trim() || null,
      customer_email: email.trim() || null,
      special_requests: requests.trim(),
      internal_notes: notes.trim(),
    };
    if (chooseTables && tables.length) body.tables = tables;
    mutation.mutate(body);
  };

  const fe = error?.fieldErrors ?? {};
  const noAvailability = error?.code === "no_availability";
  const showAlternatives =
    guestCount > 0 &&
    (noAvailability ||
      (slots.data !== undefined && !slots.data.closed && visibleSlots.length > 0 && !anyAvailable));

  return (
    <Overlay
      open
      onClose={onClose}
      variant="drawer"
      size="lg"
      title={initial.override ? "Manager override booking" : "New reservation"}
      description={`${activeBranch.name} · times shown in branch time (${tz})`}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button
            onClick={submit}
            loading={mutation.isPending}
            disabled={!canSubmit}
            icon={<CalendarPlus className="size-4" aria-hidden="true" />}
          >
            Confirm reservation
          </Button>
        </>
      }
    >
      <form
        className="space-y-6"
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
      >
        <SegmentedTabs<BookingMode>
          label="Booking type"
          value="booking"
          onChange={(m) => {
            if (m !== "booking") onSwitch(m);
          }}
          options={BOOKING_MODES}
        />

        {error && !noAvailability && Object.keys(fe).length === 0 && (
          <ErrorState message={error.detail} />
        )}

        <FormSection title="Booking details" step={1}>
          <div className="grid gap-4 sm:grid-cols-2">
            <InputField
              label="Booking date"
              type="date"
              required
              value={date}
              min={todayIn(tz)}
              onChange={(e) => {
                setDate(e.target.value);
                resetSelection();
              }}
            />
            <InputField
              label="Guests"
              type="number"
              inputMode="numeric"
              min={1}
              max={200}
              required
              value={guests}
              error={
                (touched && guestCount < 1 ? "Enter the number of guests." : undefined) ??
                fe.guest_count
              }
              onChange={(e) => {
                const n = Number(e.target.value);
                setGuests(e.target.value === "" || !Number.isFinite(n) ? "" : Math.max(0, n));
                resetSelection();
              }}
            />
            <DurationSelect
              data={slots.data}
              value={duration}
              onChange={(v) => {
                setDuration(v);
                resetSelection();
              }}
            />
            <SelectField
              label="Seating preference"
              value={section}
              onChange={(e) => {
                setSection(e.target.value);
                resetSelection();
              }}
            >
              <option value="">Any area</option>
              {sections.data?.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </SelectField>
            <SelectField
              label="Source"
              value={source}
              onChange={(e) => {
                setSource(e.target.value as "phone" | "admin");
              }}
            >
              <option value="phone">Phone booking</option>
              <option value="admin">In person / admin</option>
            </SelectField>
          </div>
        </FormSection>

        <FormSection title="Time" step={2}>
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
          ) : (
            <div className="space-y-3">
              <ScheduleLine data={slots.data} />
              {visibleSlots.length === 0 ? (
                <p className="text-muted rounded-lg bg-slate-50 px-3 py-2 text-sm">
                  No more booking times on this date. Choose another date.
                </p>
              ) : (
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
                    <option key={s.start_at} value={s.start_at} disabled={!selectable(s)}>
                      {slotOptionLabel(s, overbook)}
                    </option>
                  ))}
                </SelectField>
              )}
              {slot && (
                <dl className="grid grid-cols-2 gap-3 rounded-xl bg-slate-50 p-3 text-sm sm:grid-cols-4">
                  <Fact label="Start">{formatTime(slot.start_at, tz)}</Fact>
                  <Fact label="End">{formatTime(slot.end_at, tz)}</Fact>
                  <Fact label="Cleaning buffer">{slot.cleaning_buffer_minutes} min</Fact>
                  <Fact label="Table released">{formatTime(slot.release_at, tz)}</Fact>
                </dl>
              )}
            </div>
          )}
        </FormSection>

        {showAlternatives && (
          <AlternativesPanel
            date={date}
            guests={guestCount}
            durationMinutes={duration}
            around={slotIso}
            section={section || undefined}
            message={
              noAvailability
                ? error.detail
                : `No table can seat ${String(guestCount)} at the remaining times on this date.`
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

        <FormSection title="Table allocation" step={3}>
          <div className="space-y-3">
            <SegmentedTabs<"auto" | "manual">
              label="Table allocation"
              value={chooseTables ? "manual" : "auto"}
              onChange={(m) => {
                setChooseTables(m === "manual");
                setTables([]);
              }}
              options={[
                { value: "auto", label: "Automatic" },
                { value: "manual", label: "Choose table" },
              ]}
            />
            {!chooseTables ? (
              <p className="text-muted text-sm">
                The best table is allocated automatically using the branch&apos;s allocation
                strategy when you confirm.
              </p>
            ) : slot ? (
              <TablePicker
                startIso={slot.start_at}
                durationMinutes={effectiveDuration}
                guests={guestCount}
                value={tables}
                onChange={setTables}
              />
            ) : (
              <p className="text-muted text-sm">Select a time slot to see suitable tables.</p>
            )}
            {fe.tables && <p className="text-danger-700 text-xs font-medium">{fe.tables}</p>}
          </div>
        </FormSection>

        <FormSection title="Customer information" step={4}>
          <div className="grid gap-4 sm:grid-cols-2">
            <InputField
              label="Guest name"
              autoComplete="off"
              value={name}
              required
              error={
                (touched && nameMissing ? "Enter the guest's name." : undefined) ?? fe.customer_name
              }
              onChange={(e) => {
                setName(e.target.value);
              }}
            />
            <InputField
              label="Phone"
              type="tel"
              value={phone}
              error={fe.customer_phone}
              onChange={(e) => {
                setPhone(e.target.value);
              }}
            />
            <InputField
              label="Email"
              type="email"
              value={email}
              error={fe.customer_email}
              wrapperClassName="sm:col-span-2"
              onChange={(e) => {
                setEmail(e.target.value);
              }}
            />
          </div>
          <div className="mt-4 space-y-4">
            <TextAreaField
              label="Special requests"
              placeholder="High chair, birthday, nut allergy…"
              maxLength={1000}
              value={requests}
              onChange={(e) => {
                setRequests(e.target.value);
              }}
            />
            <TextAreaField
              label="Internal notes (staff only)"
              maxLength={2000}
              value={notes}
              onChange={(e) => {
                setNotes(e.target.value);
              }}
            />
          </div>
        </FormSection>

        {can("dining.confirm_reservations") && (
          <div className="rounded-xl border border-red-200 bg-red-50/50 p-4">
            <SwitchField
              label="Manager override if full"
              description="Lets you pick a fully booked time: the booking is accepted as overbooked with no table assigned. It never shares a table."
              checked={overbook}
              onChange={(v) => {
                setOverbook(v);
                if (!v) resetSelection();
              }}
            />
          </div>
        )}

        <section
          aria-label="Reservation summary"
          className="border-brand-700/20 bg-brand-50/40 rounded-xl border p-4"
        >
          <h3 className="text-ink mb-3 text-sm font-bold">Reservation summary</h3>
          <dl className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-3">
            <Fact label="Date">{formatDay(date)}</Fact>
            <Fact label="Time">{slot ? slot.label : "Not selected"}</Fact>
            <Fact label="Guests">{guestCount || "—"}</Fact>
            <Fact label="Duration">{slot ? `${String(slot.duration_minutes)} min` : "—"}</Fact>
            <Fact label="Cleaning buffer">
              {slot ? `${String(slot.cleaning_buffer_minutes)} min` : "—"}
            </Fact>
            <Fact label="Table released">{slot ? formatTime(slot.release_at, tz) : "—"}</Fact>
            <Fact label="Booking rule">{slot ? slot.rule_name || "Branch defaults" : "—"}</Fact>
            <Fact label="Tables">
              {chooseTables
                ? tables.length
                  ? `${String(tables.length)} selected`
                  : "Not selected"
                : "Automatic"}
            </Fact>
            <Fact label="Guest">{name.trim() || "—"}</Fact>
          </dl>
          {slot && !slot.available && (
            <p className="mt-3 text-xs font-semibold text-red-800">
              This time is fully booked: it will be saved as overbooked with no table yet.
            </p>
          )}
        </section>
      </form>
    </Overlay>
  );
}

function FormSection({
  title,
  step,
  children,
}: {
  title: string;
  step: number;
  children: ReactNode;
}) {
  return (
    <section aria-label={title} className="border-line rounded-xl border p-4">
      <h3 className="text-ink flex items-center gap-2 text-sm font-bold">
        <span className="bg-brand-900 grid size-5 place-items-center rounded-full text-[0.65rem] text-white">
          {step}
        </span>
        {title}
      </h3>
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
