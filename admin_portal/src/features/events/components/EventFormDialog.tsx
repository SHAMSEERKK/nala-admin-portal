import { ImageOff, Plus, X } from "lucide-react";
import { useEffect, useMemo, useState, type ReactNode, type SyntheticEvent } from "react";

import { Button } from "@/components/ui/Button";
import { InputField, SelectField, SwitchField, TextAreaField } from "@/components/ui/Fields";
import { SegmentedTabs } from "@/components/ui/Misc";
import { Overlay } from "@/components/ui/Overlay";
import { FormAlert } from "@/features/dining/components/config/FormAlert";
import { IconButton } from "@/features/dining/components/config/IconButton";
import { mergeErrors, parseWhole } from "@/features/dining/components/config/form-utils";
import {
  createEvent,
  removeEventImage,
  toLocalInput,
  updateEvent,
  uploadEventImage,
  type EventInput,
  type NalaEvent,
  type Pricing,
} from "@/features/events/api/eventsApi";
import { useBranchMutation } from "@/hooks/useBranchMutation";
import type { ApiError } from "@/services/api-error";
import { parseMoney } from "@/utils/money";

const FIELDS = [
  "title",
  "summary",
  "description",
  "starts_at",
  "ends_at",
  "pricing",
  "ticket_price",
  "ticket_capacity",
  "max_tickets_per_booking",
  "slot_first",
  "slot_last",
  "slot_interval_minutes",
  "slot_capacity",
  "good_to_know",
  "table_types",
  "menu_items",
  "image",
] as const;

type TableRow = {
  key: string;
  id: string | null;
  name: string;
  seats: string;
  quantity: string;
  price: string;
};
type MenuRow = { key: string; name: string; note: string; price: string };

function Section({ title, hint, children }: { title: string; hint?: string; children: ReactNode }) {
  return (
    <fieldset className="border-line rounded-xl border p-4">
      <legend className="text-ink px-1 text-[0.78rem] font-semibold">{title}</legend>
      {hint && <p className="text-muted mb-3 text-xs">{hint}</p>}
      <div className="space-y-3">{children}</div>
    </fieldset>
  );
}

/** Create or edit an event: details, poster, pricing, tickets, tables, time slots and menu. */
export function EventFormDialog({
  event,
  onClose,
}: {
  event: NalaEvent | null;
  onClose: () => void;
}) {
  const [title, setTitle] = useState(event?.title ?? "");
  const [summary, setSummary] = useState(event?.summary ?? "");
  const [description, setDescription] = useState(event?.description ?? "");
  const [startsAt, setStartsAt] = useState(event ? toLocalInput(event.starts_at) : "");
  const [endsAt, setEndsAt] = useState(event ? toLocalInput(event.ends_at) : "");
  const [pricing, setPricing] = useState<Pricing>(event?.pricing ?? "free");
  const [ticketsOn, setTicketsOn] = useState(event?.tickets_enabled ?? true);
  const [ticketPrice, setTicketPrice] = useState(event?.ticket_price ?? "");
  const [ticketCapacity, setTicketCapacity] = useState(String(event?.ticket_capacity ?? 50));
  const [maxPerBooking, setMaxPerBooking] = useState(String(event?.max_tickets_per_booking ?? 8));
  const [tables, setTables] = useState<TableRow[]>(
    (event?.table_types ?? []).map((t) => ({
      key: t.id ?? crypto.randomUUID(),
      id: t.id ?? null,
      name: t.name,
      seats: String(t.seats),
      quantity: String(t.quantity),
      price: t.price ?? "",
    })),
  );
  const [slotsOn, setSlotsOn] = useState(event?.slots_enabled ?? false);
  const [slotFirst, setSlotFirst] = useState(event?.slot_first ?? "12:00");
  const [slotLast, setSlotLast] = useState(event?.slot_last ?? "15:00");
  const [slotEvery, setSlotEvery] = useState(String(event?.slot_interval_minutes ?? 30));
  const [slotCapacity, setSlotCapacity] = useState(String(event?.slot_capacity || 20));
  const [goodToKnow, setGoodToKnow] = useState((event?.good_to_know ?? []).join("\n"));
  const [menu, setMenu] = useState<MenuRow[]>(
    (event?.menu_items ?? []).map((m) => ({
      key: crypto.randomUUID(),
      name: m.name,
      note: m.note,
      price: m.price ?? "",
    })),
  );
  const [file, setFile] = useState<File | null>(null);
  const [removeImage, setRemoveImage] = useState(false);
  const [clientErrors, setClientErrors] = useState<Record<string, string>>({});
  const [serverError, setServerError] = useState<ApiError | null>(null);

  const filePreview = useMemo(() => (file ? URL.createObjectURL(file) : null), [file]);
  useEffect(
    () => () => {
      if (filePreview) URL.revokeObjectURL(filePreview);
    },
    [filePreview],
  );
  const preview = removeImage ? null : (filePreview ?? event?.image_url ?? null);
  const paid = pricing === "paid";

  const save = useBranchMutation(
    async (body: EventInput) => {
      const saved = event ? await updateEvent(event.id, body) : await createEvent(body);
      if (file) return uploadEventImage(saved.id, file);
      if (removeImage && event?.image_url) return removeEventImage(saved.id);
      return saved;
    },
    {
      success: event ? "Event updated" : "Event saved as a draft",
      toastError: false,
      onSuccess: onClose,
      onError: setServerError,
    },
  );

  const submit = (e: SyntheticEvent) => {
    e.preventDefault();
    if (save.isPending) return;
    const errors: Record<string, string> = {};
    if (!title.trim()) errors.title = "Enter a title.";
    if (!startsAt) errors.starts_at = "Choose when it starts.";
    if (!endsAt) errors.ends_at = "Choose when it ends.";
    else if (startsAt && endsAt <= startsAt) errors.ends_at = "The end must be after the start.";

    const price = paid && ticketsOn ? parseMoney(ticketPrice) : null;
    if (paid && ticketsOn && price === null) errors.ticket_price = "Enter a price, e.g. 10.";
    const capacity = parseWhole(ticketCapacity);
    if (ticketsOn && !capacity) errors.ticket_capacity = "Enter how many tickets (1 or more).";
    const perBooking = parseWhole(maxPerBooking);
    if (ticketsOn && !perBooking) errors.max_tickets_per_booking = "1 or more.";

    const tableTypes = [];
    for (const row of tables) {
      const seats = parseWhole(row.seats);
      const quantity = parseWhole(row.quantity);
      const tablePrice = paid ? parseMoney(row.price) : null;
      if (!row.name.trim() || !seats || !quantity || (paid && tablePrice === null)) {
        errors.table_types = paid
          ? "Every table type needs a name, seats, how many and a price."
          : "Every table type needs a name, seats and how many.";
        break;
      }
      tableTypes.push({ id: row.id, name: row.name.trim(), seats, quantity, price: tablePrice });
    }

    const slotCap = parseWhole(slotCapacity);
    if (slotsOn) {
      if (!slotFirst || !slotLast) errors.slot_first = "Set the first and last time.";
      else if (slotLast < slotFirst) errors.slot_last = "Must be after the first time.";
      if (!slotCap) errors.slot_capacity = "1 or more.";
    }

    const menuItems = [];
    for (const row of menu) {
      const itemPrice = row.price.trim() ? parseMoney(row.price) : null;
      if (!row.name.trim() || (row.price.trim() && itemPrice === null)) {
        errors.menu_items = "Every menu line needs a name; prices are optional.";
        break;
      }
      menuItems.push({ name: row.name.trim(), note: row.note.trim(), price: itemPrice });
    }

    setClientErrors(errors);
    setServerError(null);
    if (Object.keys(errors).length > 0) return;
    save.mutate({
      title: title.trim(),
      summary: summary.trim(),
      description: description.trim(),
      starts_at: startsAt,
      ends_at: endsAt,
      pricing,
      tickets_enabled: ticketsOn,
      ticket_price: price,
      ticket_capacity: ticketsOn ? (capacity ?? 0) : (capacity ?? 0),
      max_tickets_per_booking: perBooking ?? 8,
      slots_enabled: slotsOn,
      slot_first: slotsOn ? slotFirst : null,
      slot_last: slotsOn ? slotLast : null,
      slot_interval_minutes: Number(slotEvery),
      slot_capacity: slotCap ?? 0,
      good_to_know: goodToKnow
        .split("\n")
        .map((s) => s.trim())
        .filter(Boolean),
      table_types: tableTypes,
      menu_items: menuItems,
    });
  };

  const errors = mergeErrors(clientErrors, serverError);
  const formId = "event-form";
  const setTable = (key: string, patch: Partial<TableRow>) => {
    setTables((rows) => rows.map((r) => (r.key === key ? { ...r, ...patch } : r)));
  };
  const setMenuRow = (key: string, patch: Partial<MenuRow>) => {
    setMenu((rows) => rows.map((r) => (r.key === key ? { ...r, ...patch } : r)));
  };

  return (
    <Overlay
      open
      onClose={onClose}
      variant="drawer"
      size="lg"
      title={event ? `Edit ${event.title}` : "Create event"}
      description={
        event?.status === "published"
          ? "This event is live on the website. Changes show straight away."
          : "Saved as a draft. Publish it from the events list when it's ready."
      }
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" form={formId} loading={save.isPending}>
            {event ? "Save changes" : "Save draft"}
          </Button>
        </>
      }
    >
      <form id={formId} noValidate onSubmit={submit} className="space-y-5">
        <FormAlert error={serverError} fields={FIELDS} />

        <Section title="Event details">
          <InputField
            label="Title"
            required
            maxLength={120}
            value={title}
            error={errors.title}
            data-autofocus
            onChange={(e) => {
              setTitle(e.target.value);
            }}
          />
          <InputField
            label="Short summary"
            maxLength={200}
            value={summary}
            error={errors.summary}
            hint="One line, shown on the event card on the home page."
            onChange={(e) => {
              setSummary(e.target.value);
            }}
          />
          <TextAreaField
            label="Description"
            maxLength={4000}
            value={description}
            error={errors.description}
            hint="Shown on the event's own page. Leave a blank line between paragraphs."
            onChange={(e) => {
              setDescription(e.target.value);
            }}
          />
          <div className="grid gap-3 sm:grid-cols-2">
            <InputField
              label="Starts"
              type="datetime-local"
              value={startsAt}
              error={errors.starts_at}
              onChange={(e) => {
                setStartsAt(e.target.value);
              }}
            />
            <InputField
              label="Ends"
              type="datetime-local"
              value={endsAt}
              error={errors.ends_at}
              onChange={(e) => {
                setEndsAt(e.target.value);
              }}
            />
          </div>
          <div className="flex flex-wrap items-center gap-4">
            {preview ? (
              <img src={preview} alt="" className="h-20 w-28 rounded-xl object-cover" />
            ) : (
              <span className="bg-canvas text-muted grid h-20 w-28 place-items-center rounded-xl">
                <ImageOff className="size-5" aria-hidden="true" />
              </span>
            )}
            <div className="space-y-2">
              <label className="text-ink block text-[0.78rem] font-semibold" htmlFor="event-image">
                Poster photo
              </label>
              <input
                id="event-image"
                type="file"
                accept="image/jpeg,image/png,image/webp"
                className="text-ink-soft block text-xs"
                onChange={(e) => {
                  const chosen = e.target.files?.[0] ?? null;
                  if (chosen && chosen.size > 5 * 1024 * 1024) {
                    setClientErrors((c) => ({ ...c, image: "Images must be 5 MB or smaller." }));
                    return;
                  }
                  setFile(chosen);
                  setRemoveImage(false);
                }}
              />
              <p className="text-muted text-xs">
                JPG, PNG or WebP, up to 5 MB. Landscape works best.
              </p>
              {errors.image && (
                <p className="text-danger-700 text-xs font-medium">{errors.image}</p>
              )}
              {(file ?? event?.image_url) && !removeImage && (
                <Button
                  variant="ghost"
                  onClick={() => {
                    setFile(null);
                    setRemoveImage(true);
                  }}
                >
                  Remove photo
                </Button>
              )}
            </div>
          </div>
        </Section>

        <Section
          title="Pricing"
          hint={
            paid
              ? "Prices show on the website. Guests pay at the venue."
              : "No prices anywhere. The website shows “Free” and guests just book their place."
          }
        >
          <SegmentedTabs<Pricing>
            label="Pricing"
            value={pricing}
            onChange={setPricing}
            options={[
              { value: "free", label: "Free" },
              { value: "paid", label: "Paid" },
            ]}
          />
        </Section>

        <Section title="Individual tickets">
          <SwitchField
            label="Sell individual tickets"
            description="Guests book a number of places, without a table of their own."
            checked={ticketsOn}
            onChange={setTicketsOn}
          />
          {ticketsOn && (
            <div className={`grid gap-3 ${paid ? "sm:grid-cols-3" : "sm:grid-cols-2"}`}>
              {paid && (
                <InputField
                  label="Price per person"
                  inputMode="decimal"
                  value={ticketPrice}
                  error={errors.ticket_price}
                  onChange={(e) => {
                    setTicketPrice(e.target.value);
                  }}
                />
              )}
              <InputField
                label="Tickets available"
                type="number"
                min={1}
                value={ticketCapacity}
                error={errors.ticket_capacity}
                onChange={(e) => {
                  setTicketCapacity(e.target.value);
                }}
              />
              <InputField
                label="Max per booking"
                type="number"
                min={1}
                value={maxPerBooking}
                error={errors.max_tickets_per_booking}
                onChange={(e) => {
                  setMaxPerBooking(e.target.value);
                }}
              />
            </div>
          )}
        </Section>

        <Section
          title="Tables"
          hint="Optional. Sell whole tables, e.g. “Table for 4”. Each booking takes one table."
        >
          {tables.map((row) => (
            <div
              key={row.key}
              className={`grid items-end gap-2 ${paid ? "grid-cols-[1fr_4.5rem_5rem_6rem_auto]" : "grid-cols-[1fr_4.5rem_5rem_auto]"}`}
            >
              <InputField
                label="Table type"
                value={row.name}
                maxLength={60}
                onChange={(e) => {
                  setTable(row.key, { name: e.target.value });
                }}
              />
              <InputField
                label="Seats"
                type="number"
                min={1}
                value={row.seats}
                onChange={(e) => {
                  setTable(row.key, { seats: e.target.value });
                }}
              />
              <InputField
                label="How many"
                type="number"
                min={1}
                value={row.quantity}
                onChange={(e) => {
                  setTable(row.key, { quantity: e.target.value });
                }}
              />
              {paid && (
                <InputField
                  label="Price"
                  inputMode="decimal"
                  value={row.price}
                  onChange={(e) => {
                    setTable(row.key, { price: e.target.value });
                  }}
                />
              )}
              <IconButton
                label={`Remove ${row.name || "table type"}`}
                tone="danger"
                onClick={() => {
                  setTables((rows) => rows.filter((r) => r.key !== row.key));
                }}
              >
                <X className="size-4" aria-hidden="true" />
              </IconButton>
            </div>
          ))}
          {errors.table_types && (
            <p className="text-danger-700 text-xs font-medium">{errors.table_types}</p>
          )}
          <Button
            variant="ghost"
            icon={<Plus className="size-4" aria-hidden="true" />}
            onClick={() => {
              setTables((rows) => [
                ...rows,
                {
                  key: crypto.randomUUID(),
                  id: null,
                  name: rows.length ? "" : "Table for 4",
                  seats: "4",
                  quantity: "5",
                  price: "",
                },
              ]);
            }}
          >
            Add table type
          </Button>
        </Section>

        <Section title="Arrival times">
          <SwitchField
            label="Guests choose a time"
            description="Like a dining booking: guests pick when they arrive, and each time has a limit."
            checked={slotsOn}
            onChange={setSlotsOn}
          />
          {slotsOn && (
            <div className="grid gap-3 sm:grid-cols-4">
              <InputField
                label="First time"
                type="time"
                value={slotFirst}
                error={errors.slot_first}
                onChange={(e) => {
                  setSlotFirst(e.target.value);
                }}
              />
              <InputField
                label="Last time"
                type="time"
                value={slotLast}
                error={errors.slot_last}
                onChange={(e) => {
                  setSlotLast(e.target.value);
                }}
              />
              <SelectField
                label="Every"
                value={slotEvery}
                onChange={(e) => {
                  setSlotEvery(e.target.value);
                }}
              >
                <option value="15">15 minutes</option>
                <option value="30">30 minutes</option>
                <option value="45">45 minutes</option>
                <option value="60">1 hour</option>
              </SelectField>
              <InputField
                label="Guests per time"
                type="number"
                min={1}
                value={slotCapacity}
                error={errors.slot_capacity}
                onChange={(e) => {
                  setSlotCapacity(e.target.value);
                }}
              />
            </div>
          )}
        </Section>

        <Section
          title="Good to know"
          hint="Optional. Short notes shown as tags, one per line (e.g. Over 18s only)."
        >
          <TextAreaField
            label="Notes"
            value={goodToKnow}
            error={errors.good_to_know}
            onChange={(e) => {
              setGoodToKnow(e.target.value);
            }}
          />
        </Section>

        <Section
          title="Event menu"
          hint="Optional. Dishes or drinks for this event; prices can be left blank."
        >
          {menu.map((row) => (
            <div key={row.key} className="grid grid-cols-[1fr_1fr_5.5rem_auto] items-end gap-2">
              <InputField
                label="Dish or drink"
                value={row.name}
                maxLength={120}
                onChange={(e) => {
                  setMenuRow(row.key, { name: e.target.value });
                }}
              />
              <InputField
                label="Note"
                value={row.note}
                maxLength={200}
                onChange={(e) => {
                  setMenuRow(row.key, { note: e.target.value });
                }}
              />
              <InputField
                label="Price"
                inputMode="decimal"
                value={row.price}
                onChange={(e) => {
                  setMenuRow(row.key, { price: e.target.value });
                }}
              />
              <IconButton
                label={`Remove ${row.name || "menu line"}`}
                tone="danger"
                onClick={() => {
                  setMenu((rows) => rows.filter((r) => r.key !== row.key));
                }}
              >
                <X className="size-4" aria-hidden="true" />
              </IconButton>
            </div>
          ))}
          {errors.menu_items && (
            <p className="text-danger-700 text-xs font-medium">{errors.menu_items}</p>
          )}
          <Button
            variant="ghost"
            icon={<Plus className="size-4" aria-hidden="true" />}
            onClick={() => {
              setMenu((rows) => [
                ...rows,
                { key: crypto.randomUUID(), name: "", note: "", price: "" },
              ]);
            }}
          >
            Add menu line
          </Button>
        </Section>
      </form>
    </Overlay>
  );
}
