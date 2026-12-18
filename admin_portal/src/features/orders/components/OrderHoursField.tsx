import { Copy, Moon } from "lucide-react";

import { Button } from "@/components/ui/Button";
import { SwitchField } from "@/components/ui/Fields";
import { timeInputClass, WEEKDAYS } from "@/features/dining/components/config/schedule-utils";
import type { DraftDay } from "@/features/orders/order-hours";
import { cn } from "@/utils/cn";

/** When the website takes orders, day by day (in the branch's own time). */
export function OrderHoursField({
  limited,
  onLimitedChange,
  days,
  onChange,
  error,
}: {
  limited: boolean;
  onLimitedChange: (value: boolean) => void;
  days: DraftDay[];
  onChange: (days: DraftDay[]) => void;
  error?: string | undefined;
}) {
  const update = (index: number, change: Partial<DraftDay>) => {
    onChange(days.map((day, i) => (i === index ? { ...day, ...change } : day)));
  };
  const first = days[0];

  return (
    <fieldset className="border-line rounded-control space-y-3 border p-3">
      <legend className="text-ink px-1 text-sm font-semibold">Order hours</legend>
      <SwitchField
        label="Only take orders during these hours"
        description="Outside them the website shows when ordering opens again. Switch off to take orders at any time."
        checked={limited}
        onChange={onLimitedChange}
      />
      {limited && (
        <>
          <ul className="space-y-1.5">
            {days.map((day, i) => {
              const overnight = day.on && day.closes <= day.opens;
              const label = WEEKDAYS[i] ?? "";
              return (
                <li
                  key={label}
                  className="grid grid-cols-[6.5rem_1fr] items-center gap-2 sm:grid-cols-[7rem_1fr]"
                >
                  <label className="text-ink flex items-center gap-2 text-sm">
                    <input
                      type="checkbox"
                      checked={day.on}
                      onChange={(e) => {
                        update(i, { on: e.target.checked });
                      }}
                      className="accent-brand-700 size-4"
                    />
                    {label}
                  </label>
                  {day.on ? (
                    <div className="flex items-center gap-2">
                      <input
                        type="time"
                        aria-label={`${label} opens`}
                        value={day.opens}
                        onChange={(e) => {
                          update(i, { opens: e.target.value });
                        }}
                        className={cn(timeInputClass, "max-w-32")}
                      />
                      <span className="text-muted text-sm">to</span>
                      <input
                        type="time"
                        aria-label={`${label} closes`}
                        value={day.closes}
                        onChange={(e) => {
                          update(i, { closes: e.target.value });
                        }}
                        className={cn(timeInputClass, "max-w-32")}
                      />
                      {overnight && (
                        <span
                          className="text-muted inline-flex items-center gap-1 text-xs"
                          title="Closes after midnight"
                        >
                          <Moon className="size-3.5" aria-hidden="true" />
                          next day
                        </span>
                      )}
                    </div>
                  ) : (
                    <span className="text-muted text-sm">No online orders</span>
                  )}
                </li>
              );
            })}
          </ul>
          {first && (
            <Button
              variant="secondary"
              icon={<Copy className="size-4" aria-hidden="true" />}
              onClick={() => {
                onChange(days.map(() => ({ ...first })));
              }}
            >
              Use Monday&rsquo;s hours every day
            </Button>
          )}
        </>
      )}
      {error && (
        <p role="alert" className="text-danger-700 text-sm">
          {error}
        </p>
      )}
    </fieldset>
  );
}
