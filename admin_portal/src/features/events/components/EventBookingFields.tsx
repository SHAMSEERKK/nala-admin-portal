import { useState, type SyntheticEvent } from "react";

import { InputField, SelectField, TextAreaField } from "@/components/ui/Fields";
import { SegmentedTabs } from "@/components/ui/Misc";
import { FormAlert } from "@/features/dining/components/config/FormAlert";
import { mergeErrors, parseWhole } from "@/features/dining/components/config/form-utils";
import {
  createEventBooking,
  type BookingKind,
  type EventBooking,
  type NalaEvent,
} from "@/features/events/api/eventsApi";
import { useBranchMutation } from "@/hooks/useBranchMutation";
import { useBranch } from "@/providers/branch-context";
import type { ApiError } from "@/services/api-error";
import { formatMoney } from "@/utils/money";

const FIELDS = [
  "kind",
  "table_type",
  "quantity",
  "guest_count",
  "slot_time",
  "customer_name",
  "customer_phone",
  "customer_email",
  "special_requests",
  "internal_notes",
] as const;

/**
 * The fields of a staff booking for one event: tickets or a table, how many, arrival time
 * (when the event has times), and the guest. Rendered inside a form with `formId`; the
 * caller places the submit button (drawer footer).
 */
export function EventBookingFields({
  event,
  formId,
  onCreated,
  onPendingChange,
}: {
  event: NalaEvent;
  formId: string;
  onCreated: (booking: EventBooking) => void;
  onPendingChange?: (pending: boolean) => void;
}) {
  const { activeBranch } = useBranch();
  const currency = activeBranch.currency;
  const canTickets = event.tickets_enabled;
  const [kind, setKind] = useState<BookingKind>(canTickets ? "tickets" : "table");
  const [tableId, setTableId] = useState(event.table_types[0]?.id ?? "");
  const [quantity, setQuantity] = useState("2");
  const [guests, setGuests] = useState("");
  const [slot, setSlot] = useState("");
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [email, setEmail] = useState("");
  const [requests, setRequests] = useState("");
  const [notes, setNotes] = useState("");
  const [clientErrors, setClientErrors] = useState<Record<string, string>>({});
  const [serverError, setServerError] = useState<ApiError | null>(null);

  const save = useBranchMutation(
    (body: Parameters<typeof createEventBooking>[1]) => createEventBooking(event.id, body),
    {
      success: (b) => `Booked: ${b.reference}`,
      toastError: false,
      onSuccess: (b) => {
        onPendingChange?.(false);
        onCreated(b);
      },
      onError: (e) => {
        onPendingChange?.(false);
        setServerError(e);
      },
    },
  );

  const table = event.table_types.find((t) => t.id === tableId);
  const count = parseWhole(quantity) ?? 0;
  const unit =
    event.pricing === "free"
      ? null
      : kind === "tickets"
        ? event.ticket_price
        : (table?.price ?? null);
  const total = unit !== null ? Number(unit) * (kind === "tickets" ? count : 1) : null;

  const submit = (e: SyntheticEvent) => {
    e.preventDefault();
    if (save.isPending) return;
    const errors: Record<string, string> = {};
    if (kind === "tickets" && !count) errors.quantity = "1 or more.";
    if (kind === "table" && !tableId) errors.table_type = "Choose a table type.";
    const guestCount = guests.trim() ? parseWhole(guests) : null;
    if (guests.trim() && !guestCount) errors.guest_count = "1 or more.";
    if (event.slots_enabled && !slot) errors.slot_time = "Choose a time.";
    if (!name.trim()) errors.customer_name = "Enter a name.";
    if (!phone.trim()) errors.customer_phone = "Enter a phone number.";
    setClientErrors(errors);
    setServerError(null);
    if (Object.keys(errors).length > 0) return;
    onPendingChange?.(true);
    save.mutate({
      kind,
      table_type: kind === "table" ? tableId : null,
      quantity: kind === "tickets" ? count : 1,
      guest_count: kind === "table" ? guestCount : null,
      slot_time: event.slots_enabled ? slot : null,
      customer_name: name.trim(),
      customer_phone: phone.trim(),
      customer_email: email.trim(),
      special_requests: requests.trim(),
      internal_notes: notes.trim(),
    });
  };

  const errors = mergeErrors(clientErrors, serverError);

  return (
    <form id={formId} noValidate onSubmit={submit} className="space-y-4">
      <FormAlert error={serverError} fields={FIELDS} />

      {canTickets && event.table_types.length > 0 && (
        <SegmentedTabs<BookingKind>
          label="Tickets or table"
          value={kind}
          onChange={setKind}
          options={[
            { value: "tickets", label: "Individual tickets" },
            { value: "table", label: "Table" },
          ]}
        />
      )}

      {kind === "tickets" ? (
        <InputField
          label="Number of tickets"
          type="number"
          min={1}
          value={quantity}
          error={errors.quantity}
          hint={`${String(event.stats.tickets_left)} left${
            event.ticket_price && event.pricing === "paid"
              ? ` · ${formatMoney(event.ticket_price, currency)} each`
              : ""
          }`}
          onChange={(e) => {
            setQuantity(e.target.value);
          }}
        />
      ) : (
        <div className="grid gap-3 sm:grid-cols-2">
          <SelectField
            label="Table type"
            value={tableId}
            error={errors.table_type}
            onChange={(e) => {
              setTableId(e.target.value);
            }}
          >
            {event.table_types.map((t) => (
              <option key={t.id ?? t.name} value={t.id ?? ""} disabled={t.left === 0}>
                {t.name} · {t.left ?? 0} left
                {event.pricing === "paid" && t.price ? ` · ${formatMoney(t.price, currency)}` : ""}
              </option>
            ))}
          </SelectField>
          <InputField
            label="Guests"
            type="number"
            min={1}
            placeholder={table ? String(table.seats) : ""}
            value={guests}
            error={errors.guest_count}
            hint={table ? `Up to ${String(table.seats)}` : undefined}
            onChange={(e) => {
              setGuests(e.target.value);
            }}
          />
        </div>
      )}

      {event.slots_enabled && (
        <div>
          <p className="text-ink mb-1.5 text-[0.78rem] font-semibold">Arrival time</p>
          <div className="grid grid-cols-4 gap-1.5 sm:grid-cols-6">
            {event.slots.map((s) => (
              <button
                key={s.time}
                type="button"
                disabled={s.left === 0}
                aria-pressed={slot === s.time}
                onClick={() => {
                  setSlot(s.time);
                }}
                className={`rounded-lg border px-2 py-1.5 text-xs font-semibold tabular-nums transition-colors disabled:cursor-not-allowed disabled:line-through disabled:opacity-40 ${
                  slot === s.time
                    ? "border-brand-700 bg-brand-700 text-white"
                    : "border-line text-ink hover:border-brand-700"
                }`}
              >
                {s.time}
                <span className="block text-[0.65rem] font-normal opacity-80">{s.left} left</span>
              </button>
            ))}
          </div>
          {errors.slot_time && (
            <p className="text-danger-700 mt-1 text-xs font-medium">{errors.slot_time}</p>
          )}
        </div>
      )}

      <div className="grid gap-3 sm:grid-cols-2">
        <InputField
          label="Guest name"
          value={name}
          maxLength={150}
          error={errors.customer_name}
          onChange={(e) => {
            setName(e.target.value);
          }}
        />
        <InputField
          label="Phone"
          type="tel"
          value={phone}
          maxLength={30}
          error={errors.customer_phone}
          onChange={(e) => {
            setPhone(e.target.value);
          }}
        />
      </div>
      <InputField
        label="Email (optional)"
        type="email"
        value={email}
        error={errors.customer_email}
        onChange={(e) => {
          setEmail(e.target.value);
        }}
      />
      <TextAreaField
        label="Guest requests (optional)"
        value={requests}
        error={errors.special_requests}
        onChange={(e) => {
          setRequests(e.target.value);
        }}
      />
      <TextAreaField
        label="Staff notes (optional)"
        value={notes}
        error={errors.internal_notes}
        hint="Only staff see these."
        onChange={(e) => {
          setNotes(e.target.value);
        }}
      />

      <p className="bg-canvas text-ink rounded-xl px-4 py-3 text-sm">
        Total: <strong>{total === null ? "Free" : formatMoney(total, currency)}</strong>
        {total !== null && <span className="text-muted"> · paid at the venue</span>}
      </p>
    </form>
  );
}
