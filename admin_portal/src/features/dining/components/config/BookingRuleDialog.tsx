import { useState, type SyntheticEvent } from "react";

import { Button } from "@/components/ui/Button";
import { InputField, SelectField, SwitchField } from "@/components/ui/Fields";
import { Overlay } from "@/components/ui/Overlay";
import {
  createBookingRule,
  updateBookingRule,
  type BookingRuleInput,
  type RuleImpact,
} from "@/features/dining/api/diningApi";
import { DurationChips } from "@/features/dining/components/config/DurationChips";
import { FormAlert } from "@/features/dining/components/config/FormAlert";
import {
  INTERVAL_OPTIONS,
  WEEKDAYS,
  WEEKDAY_NAMES,
} from "@/features/dining/components/config/booking-config";
import { hhmm, mergeErrors, parseWhole } from "@/features/dining/components/config/form-utils";
import { useDiningMutation } from "@/features/dining/hooks/useDining";
import type { BookingRule } from "@/features/dining/types";
import type { ApiError } from "@/services/api-error";
import { cn } from "@/utils/cn";

type AppliesTo = "every_day" | "weekdays" | "date";
type Flexible = "inherit" | "on" | "off";

const FIELDS = [
  "name",
  "weekdays",
  "specific_date",
  "start_time",
  "end_time",
  "slot_interval_minutes",
  "dining_duration_minutes",
  "flexible_duration_enabled",
  "allowed_durations",
  "min_duration_minutes",
  "max_duration_minutes",
  "cleaning_buffer_minutes",
  "restrict_to_period",
  "is_active",
] as const;

const optional = (value: number | null) => (value === null ? "" : String(value));

/** Blank = inherit (null); otherwise a whole number, or "invalid". */
function parseOptional(value: string): number | null | "invalid" {
  if (!value.trim()) return null;
  return parseWhole(value) ?? "invalid";
}

/** Create / edit a service-period booking rule. Mount with a `key` so each open starts fresh. */
export function BookingRuleDialog({
  rule,
  onClose,
  onSaved,
}: {
  rule: BookingRule | null;
  onClose: () => void;
  onSaved?: (impact: RuleImpact) => void;
}) {
  const [name, setName] = useState(rule?.name ?? "");
  const [appliesTo, setAppliesTo] = useState<AppliesTo>(
    rule?.specific_date ? "date" : rule && rule.weekdays.length > 0 ? "weekdays" : "every_day",
  );
  const [weekdays, setWeekdays] = useState<number[]>(rule?.weekdays ?? []);
  const [specificDate, setSpecificDate] = useState(rule?.specific_date ?? "");
  const [start, setStart] = useState(hhmm(rule?.start_time) || "");
  const [end, setEnd] = useState(hhmm(rule?.end_time) || "");
  const [interval, setInterval] = useState(optional(rule?.slot_interval_minutes ?? null));
  const [duration, setDuration] = useState(optional(rule?.dining_duration_minutes ?? null));
  const [minDuration, setMinDuration] = useState(optional(rule?.min_duration_minutes ?? null));
  const [maxDuration, setMaxDuration] = useState(optional(rule?.max_duration_minutes ?? null));
  const [buffer, setBuffer] = useState(optional(rule?.cleaning_buffer_minutes ?? null));
  const [flexible, setFlexible] = useState<Flexible>(
    rule?.flexible_duration_enabled == null
      ? "inherit"
      : rule.flexible_duration_enabled
        ? "on"
        : "off",
  );
  const [customAllowed, setCustomAllowed] = useState(rule?.allowed_durations != null);
  const [allowed, setAllowed] = useState<number[]>(rule?.allowed_durations ?? []);
  const [restrict, setRestrict] = useState(rule?.restrict_to_period ?? false);
  const [isActive, setIsActive] = useState(rule?.is_active ?? true);
  const [clientErrors, setClientErrors] = useState<Record<string, string>>({});
  const [serverError, setServerError] = useState<ApiError | null>(null);

  const save = useDiningMutation(
    (body: BookingRuleInput) => (rule ? updateBookingRule(rule.id, body) : createBookingRule(body)),
    {
      success: (result) => `${result.name} saved. ${result.impact.summary}`,
      toastError: false,
      onSuccess: (result) => {
        onSaved?.(result.impact);
        onClose();
      },
      onError: setServerError,
    },
  );

  const submit = (event: SyntheticEvent) => {
    event.preventDefault();
    if (save.isPending) return;
    const errors: Record<string, string> = {};
    if (!name.trim()) errors.name = "Give the rule a name, e.g. Dinner.";
    if (!start) errors.start_time = "Choose a start time.";
    if (!end) errors.end_time = "Choose an end time.";
    if (start && end && end <= start) errors.end_time = "Must end after it starts (same day).";
    if (appliesTo === "weekdays" && weekdays.length === 0)
      errors.weekdays = "Choose at least one weekday.";
    if (appliesTo === "date" && !specificDate) errors.specific_date = "Choose a date.";
    const numbers = {
      dining_duration_minutes: parseOptional(duration),
      min_duration_minutes: parseOptional(minDuration),
      max_duration_minutes: parseOptional(maxDuration),
      cleaning_buffer_minutes: parseOptional(buffer),
    };
    for (const [key, value] of Object.entries(numbers)) {
      if (value === "invalid") errors[key] = "Enter whole minutes or leave blank.";
    }
    const {
      min_duration_minutes: lo,
      max_duration_minutes: hi,
      dining_duration_minutes: def,
    } = numbers;
    if (typeof lo === "number" && typeof hi === "number" && lo > hi)
      errors.min_duration_minutes = "Minimum can't exceed maximum.";
    if (customAllowed) {
      if (allowed.length === 0) errors.allowed_durations = "Choose at least one duration.";
      else if (typeof def === "number" && flexible !== "off" && !allowed.includes(def))
        errors.allowed_durations = "Include the default duration.";
    }
    setClientErrors(errors);
    setServerError(null);
    if (Object.keys(errors).length > 0) return;
    const num = (v: number | null | "invalid") => (v === "invalid" ? null : v);
    save.mutate({
      name: name.trim(),
      weekdays: appliesTo === "weekdays" ? [...weekdays].sort((a, b) => a - b) : [],
      specific_date: appliesTo === "date" ? specificDate : null,
      start_time: start,
      end_time: end,
      slot_interval_minutes: interval ? Number(interval) : null,
      dining_duration_minutes: num(numbers.dining_duration_minutes),
      flexible_duration_enabled: flexible === "inherit" ? null : flexible === "on",
      allowed_durations: customAllowed ? allowed : null,
      min_duration_minutes: num(numbers.min_duration_minutes),
      max_duration_minutes: num(numbers.max_duration_minutes),
      cleaning_buffer_minutes: num(numbers.cleaning_buffer_minutes),
      restrict_to_period: restrict,
      is_active: isActive,
    });
  };

  const errors = mergeErrors(clientErrors, serverError);
  const formId = "booking-rule-form";
  const minutesField = (
    label: string,
    value: string,
    set: (v: string) => void,
    key: string,
    hint = "Blank = branch default",
  ) => (
    <InputField
      label={label}
      type="number"
      inputMode="numeric"
      min={0}
      placeholder="Inherit"
      value={value}
      error={errors[key]}
      hint={hint}
      onChange={(e) => {
        set(e.target.value);
      }}
    />
  );

  return (
    <Overlay
      open
      onClose={onClose}
      size="lg"
      title={rule ? `Edit ${rule.name}` : "Add booking rule"}
      description="Override the booking interval, durations or cleaning buffer for a service period."
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" form={formId} loading={save.isPending}>
            {rule ? "Save rule" : "Add rule"}
          </Button>
        </>
      }
    >
      <form id={formId} noValidate onSubmit={submit} className="space-y-5">
        <FormAlert error={serverError} fields={FIELDS} />
        <InputField
          label="Name"
          required
          maxLength={80}
          placeholder="e.g. Dinner"
          value={name}
          error={errors.name}
          data-autofocus
          onChange={(e) => {
            setName(e.target.value);
          }}
        />

        <fieldset className="space-y-3">
          <legend className="text-ink text-[0.82rem] font-bold">When it applies</legend>
          <SelectField
            label="Applies to"
            value={appliesTo}
            onChange={(e) => {
              setAppliesTo(e.target.value as AppliesTo);
            }}
          >
            <option value="every_day">Every day</option>
            <option value="weekdays">Selected weekdays</option>
            <option value="date">A specific date</option>
          </SelectField>
          {appliesTo === "weekdays" && (
            <div>
              <div className="flex flex-wrap gap-1.5" role="group" aria-label="Weekdays">
                {WEEKDAYS.map((label, index) => {
                  const on = weekdays.includes(index);
                  return (
                    <button
                      key={label}
                      type="button"
                      aria-pressed={on}
                      aria-label={WEEKDAY_NAMES[index]}
                      onClick={() => {
                        setWeekdays(
                          on ? weekdays.filter((d) => d !== index) : [...weekdays, index],
                        );
                      }}
                      className={cn(
                        "h-9 w-12 rounded-lg border text-xs font-bold transition-colors",
                        on
                          ? "border-brand-700 bg-brand-700 text-white"
                          : "border-line-strong text-ink-soft hover:border-brand-700",
                      )}
                    >
                      {label}
                    </button>
                  );
                })}
              </div>
              {errors.weekdays && (
                <p className="text-danger-700 mt-1 text-xs font-medium">{errors.weekdays}</p>
              )}
            </div>
          )}
          {appliesTo === "date" && (
            <InputField
              label="Date"
              type="date"
              value={specificDate}
              error={errors.specific_date}
              hint="Date rules take priority over weekday rules."
              onChange={(e) => {
                setSpecificDate(e.target.value);
              }}
            />
          )}
          <div className="grid gap-4 sm:grid-cols-2">
            <InputField
              label="Starts at"
              type="time"
              value={start}
              error={errors.start_time}
              hint="Applies to bookings starting from this time."
              onChange={(e) => {
                setStart(e.target.value);
              }}
            />
            <InputField
              label="Ends at"
              type="time"
              value={end}
              error={errors.end_time}
              onChange={(e) => {
                setEnd(e.target.value);
              }}
            />
          </div>
        </fieldset>

        <fieldset className="space-y-3">
          <legend className="text-ink text-[0.82rem] font-bold">Overrides</legend>
          <p className="text-muted -mt-1 text-xs">
            Leave a field blank to use the branch default from Booking Settings.
          </p>
          <div className="grid gap-4 sm:grid-cols-2">
            <SelectField
              label="Booking start interval"
              value={interval}
              error={errors.slot_interval_minutes}
              onChange={(e) => {
                setInterval(e.target.value);
              }}
            >
              <option value="">Inherit branch default</option>
              {INTERVAL_OPTIONS.map((m) => (
                <option key={m} value={String(m)}>
                  Every {m} minutes
                </option>
              ))}
            </SelectField>
            {minutesField(
              "Default dining duration (minutes)",
              duration,
              setDuration,
              "dining_duration_minutes",
            )}
            {minutesField(
              "Cleaning buffer (minutes)",
              buffer,
              setBuffer,
              "cleaning_buffer_minutes",
            )}
            <SelectField
              label="Flexible dining duration"
              value={flexible}
              error={errors.flexible_duration_enabled}
              onChange={(e) => {
                setFlexible(e.target.value as Flexible);
              }}
            >
              <option value="inherit">Inherit branch default</option>
              <option value="on">On: choose from allowed durations</option>
              <option value="off">Off: always the default duration</option>
            </SelectField>
            {minutesField(
              "Minimum duration (minutes)",
              minDuration,
              setMinDuration,
              "min_duration_minutes",
            )}
            {minutesField(
              "Maximum duration (minutes)",
              maxDuration,
              setMaxDuration,
              "max_duration_minutes",
            )}
          </div>
          <SwitchField
            label="Custom allowed durations"
            description={
              customAllowed
                ? "Only these durations can be booked in this period."
                : "Uses the branch's allowed durations."
            }
            checked={customAllowed}
            onChange={setCustomAllowed}
          />
          {customAllowed && (
            <DurationChips
              label="Allowed durations for this rule"
              value={allowed}
              error={errors.allowed_durations}
              defaultDuration={parseWhole(duration)}
              onChange={setAllowed}
            />
          )}
        </fieldset>

        <div className="space-y-4">
          <SwitchField
            label="Keep bookings inside this period"
            description="Bookings starting in this period must also end before it ends (e.g. lunch can't run into dinner)."
            checked={restrict}
            onChange={setRestrict}
          />
          <SwitchField
            label="Active"
            description="Inactive rules are ignored."
            checked={isActive}
            onChange={setIsActive}
          />
        </div>
      </form>
    </Overlay>
  );
}
