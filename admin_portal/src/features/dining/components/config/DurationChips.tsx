import { Plus } from "lucide-react";
import { useState } from "react";

import { COMMON_DURATIONS } from "@/features/dining/components/config/booking-config";
import { parseWhole } from "@/features/dining/components/config/form-utils";
import { cn } from "@/utils/cn";

/** Toggle chips for allowed dining durations, plus a custom value input. */
export function DurationChips({
  value,
  onChange,
  label,
  error,
  defaultDuration,
}: {
  value: number[];
  onChange: (next: number[]) => void;
  label: string;
  error?: string | undefined;
  defaultDuration?: number | null;
}) {
  const [custom, setCustom] = useState("");
  const options = [...new Set([...COMMON_DURATIONS, ...value])].sort((a, b) => a - b);
  const toggle = (minutes: number) => {
    onChange(
      value.includes(minutes)
        ? value.filter((d) => d !== minutes)
        : [...value, minutes].sort((a, b) => a - b),
    );
  };
  const addCustom = () => {
    const minutes = parseWhole(custom);
    if (minutes === null || minutes < 5 || minutes > 720) return;
    if (!value.includes(minutes)) onChange([...value, minutes].sort((a, b) => a - b));
    setCustom("");
  };
  return (
    <fieldset>
      <legend className="text-ink mb-1.5 block text-[0.78rem] font-semibold">{label}</legend>
      <div className="flex flex-wrap gap-1.5">
        {options.map((minutes) => {
          const on = value.includes(minutes);
          return (
            <button
              key={minutes}
              type="button"
              aria-pressed={on}
              onClick={() => {
                toggle(minutes);
              }}
              className={cn(
                "focus-visible:ring-brand-700/30 inline-flex h-8 items-center gap-1 rounded-full border px-3 text-xs font-semibold transition-colors outline-none focus-visible:ring-4",
                on
                  ? "border-brand-700 bg-brand-700 text-white"
                  : "border-line-strong bg-surface text-ink-soft hover:border-brand-700",
              )}
            >
              {minutes} min
              {defaultDuration === minutes && (
                <span className={cn("text-[0.62rem]", on ? "text-white/80" : "text-muted")}>
                  default
                </span>
              )}
            </button>
          );
        })}
        <span className="inline-flex items-center gap-1">
          <input
            aria-label="Custom duration in minutes"
            inputMode="numeric"
            placeholder="Custom"
            value={custom}
            onChange={(e) => {
              setCustom(e.target.value);
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                addCustom();
              }
            }}
            className="border-line-strong rounded-control focus:border-brand-700 h-8 w-20 border px-2 text-xs outline-none"
          />
          <button
            type="button"
            aria-label="Add custom duration"
            onClick={addCustom}
            className="text-brand-700 hover:bg-brand-50 grid size-8 place-items-center rounded-full"
          >
            <Plus className="size-4" aria-hidden="true" />
          </button>
        </span>
      </div>
      {error ? (
        <p className="text-danger-700 mt-1 text-xs font-medium" role="alert">
          {error}
        </p>
      ) : (
        <p className="text-muted mt-1 text-xs">
          Only these durations can be booked. Tap to toggle; the default must be included.
        </p>
      )}
    </fieldset>
  );
}
