import { Moon, Plus, X } from "lucide-react";
import { useState } from "react";

import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { IconButton } from "@/features/dining/components/config/IconButton";
import {
  isOvernight,
  newKey,
  timeInputClass,
  WEEKDAYS,
  type DraftPeriod,
} from "@/features/dining/components/config/schedule-utils";
import type { ScopeValue } from "@/features/dining/components/calendar/scope";
import type { OverrideScope } from "@/features/dining/types";
import { cn } from "@/utils/cn";
import { formatDay } from "@/utils/datetime";

const dateInput =
  "rounded-control bg-surface text-ink border-line-strong focus:border-brand-700 focus:ring-brand-700/15 h-10 border px-2.5 text-sm outline-none focus:ring-4";

export function ScopeFields({
  value,
  onChange,
  date,
  weekday,
  allowWeekday,
  minDate,
}: {
  value: ScopeValue;
  onChange: (value: ScopeValue) => void;
  date: string;
  weekday: number;
  allowWeekday: boolean;
  minDate: string;
}) {
  const [extra, setExtra] = useState("");
  const options: { value: OverrideScope; label: string }[] = [
    { value: "date", label: "This date only" },
    { value: "dates", label: "Selected dates" },
    { value: "range", label: "Date range" },
    ...(allowWeekday
      ? [{ value: "weekday" as const, label: `Every ${WEEKDAYS[weekday] ?? ""}` }]
      : []),
  ];
  return (
    <fieldset className="space-y-3">
      <legend className="text-ink mb-1.5 text-[0.78rem] font-semibold">Apply to</legend>
      <div className="grid gap-2 sm:grid-cols-2">
        {options.map((o) => (
          <label
            key={o.value}
            className={cn(
              "flex cursor-pointer items-center gap-2 rounded-lg border px-3 py-2 text-sm",
              value.scope === o.value
                ? "border-brand-700 bg-brand-50 text-brand-900 font-semibold"
                : "border-line hover:border-line-strong text-ink-soft",
            )}
          >
            <input
              type="radio"
              name="scope"
              className="accent-brand-700"
              checked={value.scope === o.value}
              onChange={() => {
                onChange({ ...value, scope: o.value });
              }}
            />
            {o.label}
          </label>
        ))}
      </div>

      {value.scope === "date" && <p className="text-muted text-xs">{formatDay(date)} only.</p>}

      {value.scope === "dates" && (
        <div className="space-y-2">
          <div className="flex flex-wrap gap-1.5" aria-label="Selected dates">
            {value.dates.map((d) => (
              <span
                key={d}
                className="bg-canvas text-ink-soft inline-flex items-center gap-1 rounded-full py-0.5 pr-1 pl-2.5 text-xs font-semibold"
              >
                {d}
                <button
                  type="button"
                  aria-label={`Remove ${d}`}
                  className="hover:bg-line grid size-5 place-items-center rounded-full"
                  onClick={() => {
                    onChange({ ...value, dates: value.dates.filter((x) => x !== d) });
                  }}
                >
                  <X className="size-3" aria-hidden="true" />
                </button>
              </span>
            ))}
          </div>
          <div className="flex items-center gap-2">
            <input
              type="date"
              aria-label="Add a date"
              value={extra}
              min={minDate}
              className={dateInput}
              onChange={(e) => {
                setExtra(e.target.value);
              }}
            />
            <Button
              variant="secondary"
              className="h-10"
              disabled={!extra}
              onClick={() => {
                if (extra && !value.dates.includes(extra))
                  onChange({ ...value, dates: [...value.dates, extra].sort() });
                setExtra("");
              }}
            >
              Add date
            </Button>
          </div>
        </div>
      )}

      {value.scope === "range" && (
        <div className="flex flex-wrap items-center gap-2">
          <input
            type="date"
            aria-label="From"
            value={value.start_date}
            min={minDate}
            className={dateInput}
            onChange={(e) => {
              onChange({ ...value, start_date: e.target.value });
            }}
          />
          <span className="text-muted text-xs">to</span>
          <input
            type="date"
            aria-label="To"
            value={value.end_date}
            min={value.start_date || minDate}
            className={dateInput}
            onChange={(e) => {
              onChange({ ...value, end_date: e.target.value });
            }}
          />
        </div>
      )}

      {value.scope === "weekday" && (
        <p className="border-info-700/20 bg-info-50 text-info-700 rounded-lg border px-3 py-2 text-xs">
          This changes the recurring weekly schedule for every {WEEKDAYS[weekday]}, not individual
          dates. Dates with their own overrides keep them.
        </p>
      )}
    </fieldset>
  );
}

/** Editable list of opening periods for a single date. */
export function PeriodsEditor({
  periods,
  onChange,
}: {
  periods: DraftPeriod[];
  onChange: (periods: DraftPeriod[]) => void;
}) {
  return (
    <fieldset className="space-y-2">
      <legend className="text-ink mb-1.5 text-[0.78rem] font-semibold">Operating periods</legend>
      {periods.map((p, i) => (
        <div key={p.key} className="flex flex-wrap items-center gap-2">
          <input
            type="time"
            aria-label={`Period ${String(i + 1)} opens`}
            value={p.opens}
            className={cn(timeInputClass, "max-w-[8.5rem]")}
            onChange={(e) => {
              const v = e.target.value;
              onChange(periods.map((x) => (x.key === p.key ? { ...x, opens: v } : x)));
            }}
          />
          <span className="text-muted text-xs">to</span>
          <input
            type="time"
            aria-label={`Period ${String(i + 1)} closes`}
            value={p.closes}
            className={cn(timeInputClass, "max-w-[8.5rem]")}
            onChange={(e) => {
              const v = e.target.value;
              onChange(periods.map((x) => (x.key === p.key ? { ...x, closes: v } : x)));
            }}
          />
          {isOvernight(p) && (
            <Badge tone="info">
              <Moon className="size-3" aria-hidden="true" />
              Next day
            </Badge>
          )}
          <IconButton
            label={`Remove period ${String(i + 1)}`}
            tone="danger"
            disabled={periods.length === 1}
            onClick={() => {
              onChange(periods.filter((x) => x.key !== p.key));
            }}
          >
            <X className="size-4" aria-hidden="true" />
          </IconButton>
        </div>
      ))}
      <Button
        variant="ghost"
        className="h-8 px-2 text-xs"
        icon={<Plus className="size-3.5" aria-hidden="true" />}
        onClick={() => {
          onChange([...periods, { key: newKey(), opens: "18:00", closes: "22:00" }]);
        }}
      >
        Add period
      </Button>
    </fieldset>
  );
}
