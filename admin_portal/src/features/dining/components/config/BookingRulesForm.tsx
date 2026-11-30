import { Info, X } from "lucide-react";
import { useEffect, useState, type SyntheticEvent } from "react";

import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Card, CardHeader } from "@/components/ui/Card";
import { InputField, SelectField, SwitchField, TextAreaField } from "@/components/ui/Fields";
import { ErrorState, Skeleton } from "@/components/ui/Misc";
import { fetchBookingSettings, updateBookingSettings } from "@/features/dining/api/diningApi";
import { DurationChips } from "@/features/dining/components/config/DurationChips";
import { FormAlert } from "@/features/dining/components/config/FormAlert";
import {
  INTERVAL_OPTIONS,
  validateDurations,
} from "@/features/dining/components/config/booking-config";
import { mergeErrors, parseWhole } from "@/features/dining/components/config/form-utils";
import { useDiningMutation, useDiningQuery } from "@/features/dining/hooks/useDining";
import type {
  AllocationStrategy,
  BookingSettings,
  ClosingPolicy,
  ConfirmationMode,
} from "@/features/dining/types";
import { useBranch } from "@/providers/branch-context";
import type { ApiError } from "@/services/api-error";

type Editable = Omit<BookingSettings, "walk_in_slot_selection">;

type NumberKey = {
  [K in keyof Editable]: Editable[K] extends number ? K : never;
}[keyof Editable];

interface NumberSpec {
  key: NumberKey;
  label: string;
  hint?: string;
  min?: number;
}

const DURATION_FIELDS: NumberSpec[] = [
  {
    key: "dining_duration_minutes",
    label: "Default dining duration (minutes)",
    hint: "Used when no other duration is chosen. E.g. 60.",
    min: 5,
  },
  {
    key: "cleaning_buffer_minutes",
    label: "Cleaning buffer (minutes)",
    hint: "Kept free after each booking to reset the table. 0 = none.",
    min: 0,
  },
  { key: "min_duration_minutes", label: "Minimum duration (minutes)", min: 5 },
  { key: "max_duration_minutes", label: "Maximum duration (minutes)", min: 5 },
];

const GROUPS: { title: string; description?: string; fields: NumberSpec[] }[] = [
  {
    title: "Advance booking",
    fields: [
      {
        key: "min_advance_minutes",
        label: "Minimum notice (minutes)",
        hint: "How soon before the start time guests can book online.",
        min: 0,
      },
      { key: "max_advance_days", label: "Book up to (days ahead)", min: 1 },
      {
        key: "alternative_search_days",
        label: "Alternative dates search (days)",
        hint: "How many days ahead other dates are suggested when a time is full.",
        min: 1,
      },
    ],
  },
  {
    title: "Party size",
    fields: [
      { key: "min_guests", label: "Minimum guests", min: 1 },
      { key: "max_guests", label: "Maximum guests", min: 1 },
      {
        key: "max_online_guests",
        label: "Group booking threshold",
        hint: "Larger parties are asked to call the restaurant.",
        min: 1,
      },
    ],
  },
  {
    title: "Holds & grace periods",
    fields: [
      {
        key: "hold_minutes",
        label: "Checkout hold (minutes)",
        hint: "How long a table is held while a guest completes an online booking.",
        min: 1,
      },
      {
        key: "pending_approval_hold_minutes",
        label: "Approval hold (minutes)",
        hint: "How long a request waiting for staff approval keeps its table.",
        min: 1,
      },
      { key: "late_arrival_grace_minutes", label: "Late arrival grace (minutes)", min: 0 },
      {
        key: "no_show_grace_minutes",
        label: "No-show after (minutes)",
        hint: "When a guest who hasn't arrived can be marked as a no-show.",
        min: 0,
      },
    ],
  },
];

const NUMBER_KEYS: NumberKey[] = [
  "slot_interval_minutes",
  ...DURATION_FIELDS.map((f) => f.key),
  ...GROUPS.flatMap((g) => g.fields.map((f) => f.key)),
];

const CONFIRMATION: Record<ConfirmationMode, { label: string; description: string }> = {
  automatic: {
    label: "Automatic",
    description: "Online bookings are confirmed instantly when a table is free.",
  },
  manual: {
    label: "Manual",
    description: "Every online booking waits for staff approval.",
  },
  hybrid: {
    label: "Hybrid (recommended)",
    description:
      "Bookings are confirmed instantly when a table fits; the rest (e.g. large groups) wait for approval.",
  },
};

const ALLOCATION: Record<AllocationStrategy, { label: string; description: string }> = {
  single_table_priority: {
    label: "Single table first (default)",
    description: "Prefer one table that fits the party; combine tables only when none fits.",
  },
  minimum_wasted_seats: {
    label: "Fewest empty seats",
    description: "Pick the table or combination that leaves the fewest seats unused.",
  },
};

const CLOSING: Record<ClosingPolicy, { label: string; description: string }> = {
  dining_within_hours: {
    label: "Dining must end by closing time",
    description: "Cleaning may continue after closing.",
  },
  cleaning_within_hours: {
    label: "Dining and cleaning must end by closing time",
    description: "The last start time leaves room for the cleaning buffer too.",
  },
};

type Draft = Omit<Editable, NumberKey> & Record<NumberKey, string>;

function toDraft(settings: BookingSettings): Draft {
  const rest = Object.fromEntries(
    Object.entries(settings).filter(([k]) => k !== "walk_in_slot_selection"),
  );
  const numbers = Object.fromEntries(NUMBER_KEYS.map((k) => [k, String(settings[k])])) as Record<
    NumberKey,
    string
  >;
  return {
    ...(rest as unknown as Editable),
    allowed_durations: [...settings.allowed_durations],
    ...numbers,
  };
}

const FIELD_KEYS: readonly string[] = [
  ...NUMBER_KEYS,
  "allowed_durations",
  "online_booking_enabled",
  "combinations_enabled",
  "flexible_duration_enabled",
  "gap_optimization_enabled",
  "closing_policy",
  "confirmation_mode",
  "allocation_strategy",
  "cancellation_policy",
];

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/** Settings fields the slot preview reacts to, parsed (invalid values left out). */
export type PreviewChanges = Partial<BookingSettings>;

const PREVIEW_KEYS = [
  "slot_interval_minutes",
  "dining_duration_minutes",
  "cleaning_buffer_minutes",
  "flexible_duration_enabled",
  "min_duration_minutes",
  "max_duration_minutes",
  "allowed_durations",
  "closing_policy",
] as const;

function SettingsEditor({
  initial,
  onPreviewChange,
}: {
  initial: BookingSettings;
  onPreviewChange?: ((changes: PreviewChanges) => void) | undefined;
}) {
  const [baseline, setBaseline] = useState(initial);
  const [draft, setDraft] = useState<Draft>(() => toDraft(initial));
  const [clientErrors, setClientErrors] = useState<Record<string, string>>({});
  const [serverError, setServerError] = useState<ApiError | null>(null);

  const save = useDiningMutation((body: Partial<BookingSettings>) => updateBookingSettings(body), {
    success: "Booking settings saved. They apply to new bookings only.",
    toastError: false,
    onSuccess: (result) => {
      setBaseline(result);
      setDraft(toDraft(result));
    },
    onError: setServerError,
  });

  const baseDraft = toDraft(baseline);
  const changedKeys = (Object.keys(draft) as (keyof Draft)[]).filter(
    (k) => !same(draft[k], baseDraft[k]),
  );
  const dirty = changedKeys.length > 0;

  useEffect(() => {
    if (!dirty) return;
    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault();
    };
    window.addEventListener("beforeunload", warn);
    return () => {
      window.removeEventListener("beforeunload", warn);
    };
  }, [dirty]);

  const previewJson = JSON.stringify(
    Object.fromEntries(
      PREVIEW_KEYS.filter((k) => changedKeys.includes(k)).flatMap((k): [string, unknown][] => {
        if ((NUMBER_KEYS as string[]).includes(k)) {
          const v = parseWhole(draft[k as NumberKey]);
          return v === null ? [] : [[k, v]];
        }
        return [[k, draft[k as keyof Draft]]];
      }),
    ),
  );
  useEffect(() => {
    onPreviewChange?.(JSON.parse(previewJson) as PreviewChanges);
  }, [previewJson, onPreviewChange]);

  const set = <K extends keyof Draft>(key: K, value: Draft[K]) => {
    setDraft((d) => ({ ...d, [key]: value }));
  };

  const submit = (event: SyntheticEvent) => {
    event.preventDefault();
    if (save.isPending || !dirty) return;
    const errors: Record<string, string> = {};
    const body: Record<string, unknown> = {};
    for (const key of changedKeys) {
      if ((NUMBER_KEYS as string[]).includes(key)) {
        const value = parseWhole(draft[key as NumberKey]);
        if (value === null) errors[key] = "Enter a whole number.";
        else body[key] = value;
      } else {
        body[key] = draft[key];
      }
    }
    Object.assign(
      errors,
      validateDurations({
        flexible: draft.flexible_duration_enabled,
        min: parseWhole(draft.min_duration_minutes),
        max: parseWhole(draft.max_duration_minutes),
        defaultDuration: parseWhole(draft.dining_duration_minutes),
        allowed: draft.allowed_durations,
      }),
    );
    setClientErrors(errors);
    setServerError(null);
    if (Object.keys(errors).length > 0) return;
    save.mutate(body);
  };

  const discard = () => {
    setDraft(toDraft(baseline));
    setClientErrors({});
    setServerError(null);
  };

  const errors = mergeErrors(clientErrors, serverError);
  const numberInput = (spec: NumberSpec) => (
    <InputField
      key={spec.key}
      label={spec.label}
      type="number"
      inputMode="numeric"
      min={spec.min}
      required
      value={draft[spec.key]}
      error={errors[spec.key]}
      hint={spec.hint}
      onChange={(e) => {
        set(spec.key, e.target.value);
      }}
    />
  );

  return (
    <form noValidate onSubmit={submit} className="space-y-6 px-5 pt-4 pb-5">
      <div className="border-info-700/15 bg-info-50 text-info-700 flex items-start gap-2 rounded-xl border px-3 py-2.5 text-xs">
        <Info className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
        <p>
          Changes apply to new bookings only. Existing reservations keep their agreed times,
          durations and cleaning buffers. Service-period overrides live in Booking Rules.
        </p>
      </div>
      <FormAlert error={serverError} fields={FIELD_KEYS} />

      <fieldset className="space-y-4">
        <legend className="text-ink text-[0.82rem] font-bold">Slots & durations</legend>
        <p className="text-muted -mt-2 text-xs">
          The start interval is how often a booking can begin (e.g. every 15 min: 09:00, 09:15,
          09:30…). Dining duration is how long the table is used. They are independent: a 60-min
          booking can start every 15 minutes.
        </p>
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          <SelectField
            label="Booking start interval"
            value={draft.slot_interval_minutes}
            error={errors.slot_interval_minutes}
            hint="How often a reservation can start."
            onChange={(e) => {
              set("slot_interval_minutes", e.target.value);
            }}
          >
            {[...new Set([...INTERVAL_OPTIONS, Number(baseDraft.slot_interval_minutes)])]
              .sort((a, b) => a - b)
              .map((m) => (
                <option key={m} value={String(m)}>
                  Every {m} minutes
                </option>
              ))}
          </SelectField>
          {DURATION_FIELDS.slice(0, 2).map(numberInput)}
        </div>
        <SwitchField
          label="Flexible dining duration"
          description={
            draft.flexible_duration_enabled
              ? "Staff and guests choose one of the allowed durations below."
              : "Every booking lasts the default dining duration."
          }
          checked={draft.flexible_duration_enabled}
          onChange={(v) => {
            set("flexible_duration_enabled", v);
          }}
        />
        {draft.flexible_duration_enabled && (
          <div className="border-line bg-surface-muted space-y-4 rounded-xl border p-4">
            <div className="grid gap-4 sm:grid-cols-2">
              {DURATION_FIELDS.slice(2).map(numberInput)}
            </div>
            <DurationChips
              label="Allowed dining durations"
              value={draft.allowed_durations}
              defaultDuration={parseWhole(draft.dining_duration_minutes)}
              error={errors.allowed_durations}
              onChange={(next) => {
                set("allowed_durations", next);
              }}
            />
          </div>
        )}
        <div className="grid gap-4 lg:grid-cols-2">
          <SelectField
            label="Closing time policy"
            value={draft.closing_policy}
            error={errors.closing_policy}
            hint={CLOSING[draft.closing_policy].description}
            onChange={(e) => {
              set("closing_policy", e.target.value as ClosingPolicy);
            }}
          >
            {(Object.keys(CLOSING) as ClosingPolicy[]).map((m) => (
              <option key={m} value={m}>
                {CLOSING[m].label}
              </option>
            ))}
          </SelectField>
          <div>
            <p className="text-ink mb-1.5 text-[0.78rem] font-semibold">Walk-in slot selection</p>
            <div className="border-line bg-canvas text-ink-soft rounded-control flex h-10 items-center gap-2 border px-3 text-sm">
              Manual (always)
              <Badge tone="info">Required</Badge>
            </div>
            <p className="text-muted mt-1 text-xs">
              Staff always choose the walk-in time slot; it is never filled in automatically.
            </p>
          </div>
        </div>
      </fieldset>

      <fieldset className="space-y-4">
        <legend className="text-ink text-[0.82rem] font-bold">Table allocation</legend>
        <div className="grid gap-4 lg:grid-cols-2">
          <SelectField
            label="Table allocation strategy"
            value={draft.allocation_strategy}
            error={errors.allocation_strategy}
            hint={ALLOCATION[draft.allocation_strategy].description}
            onChange={(e) => {
              set("allocation_strategy", e.target.value as AllocationStrategy);
            }}
          >
            {(Object.keys(ALLOCATION) as AllocationStrategy[]).map((m) => (
              <option key={m} value={m}>
                {ALLOCATION[m].label}
              </option>
            ))}
          </SelectField>
          <div className="space-y-4">
            <SwitchField
              label="Smart gap optimization"
              description="Among equally good tables, fill short free gaps first to keep long free periods open."
              checked={draft.gap_optimization_enabled}
              onChange={(v) => {
                set("gap_optimization_enabled", v);
              }}
            />
            <SwitchField
              label="Table combinations"
              description="Allow joined tables for parties that don't fit one table."
              checked={draft.combinations_enabled}
              onChange={(v) => {
                set("combinations_enabled", v);
              }}
            />
          </div>
        </div>
      </fieldset>

      <fieldset className="space-y-4">
        <legend className="text-ink text-[0.82rem] font-bold">Online booking & confirmation</legend>
        <div className="grid gap-4 lg:grid-cols-2">
          <SwitchField
            label="Online booking"
            description="Let guests book through the website."
            checked={draft.online_booking_enabled}
            onChange={(v) => {
              set("online_booking_enabled", v);
            }}
          />
          <SelectField
            label="Confirmation mode"
            value={draft.confirmation_mode}
            error={errors.confirmation_mode}
            hint={CONFIRMATION[draft.confirmation_mode].description}
            onChange={(e) => {
              set("confirmation_mode", e.target.value as ConfirmationMode);
            }}
          >
            {(Object.keys(CONFIRMATION) as ConfirmationMode[]).map((m) => (
              <option key={m} value={m}>
                {CONFIRMATION[m].label}
              </option>
            ))}
          </SelectField>
        </div>
      </fieldset>

      {GROUPS.map((group) => (
        <fieldset key={group.title} className="space-y-3">
          <legend className="text-ink text-[0.82rem] font-bold">{group.title}</legend>
          {group.description && <p className="text-muted -mt-1 text-xs">{group.description}</p>}
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {group.fields.map(numberInput)}
          </div>
        </fieldset>
      ))}

      <TextAreaField
        label="Cancellation policy"
        rows={4}
        value={draft.cancellation_policy}
        error={errors.cancellation_policy}
        hint="Shown to guests when they book."
        onChange={(e) => {
          set("cancellation_policy", e.target.value);
        }}
      />

      <div className="border-line bg-surface sticky bottom-0 -mx-5 flex flex-wrap items-center justify-end gap-3 border-t px-5 pt-4 pb-1">
        <p aria-live="polite" className="mr-auto">
          {dirty && <Badge tone="warning">Unsaved changes ({String(changedKeys.length)})</Badge>}
        </p>
        <Button
          variant="secondary"
          icon={<X className="size-4" aria-hidden="true" />}
          disabled={!dirty || save.isPending}
          onClick={discard}
        >
          Discard changes
        </Button>
        <Button type="submit" loading={save.isPending} disabled={!dirty}>
          Save changes
        </Button>
      </div>
    </form>
  );
}

/** Branch booking settings. Saves only the fields that changed. */
export function BookingRulesForm({
  onPreviewChange,
}: {
  onPreviewChange?: (changes: PreviewChanges) => void;
}) {
  const settings = useDiningQuery(["settings"], fetchBookingSettings);
  const { activeBranch } = useBranch();
  return (
    <Card>
      <CardHeader
        title="Booking settings"
        description="Start interval, dining durations, cleaning buffer, allocation and online booking for this branch."
      />
      {settings.isPending ? (
        <div
          role="status"
          aria-label="Loading booking settings"
          className="grid gap-4 p-5 sm:grid-cols-3"
        >
          {Array.from({ length: 9 }, (_, i) => (
            <Skeleton key={i} className="h-16 w-full" />
          ))}
        </div>
      ) : settings.isError ? (
        <div className="p-5">
          <ErrorState
            message="We couldn't load the booking settings."
            onRetry={() => void settings.refetch()}
          />
        </div>
      ) : (
        <SettingsEditor
          key={activeBranch.id}
          initial={settings.data}
          onPreviewChange={onPreviewChange}
        />
      )}
    </Card>
  );
}
