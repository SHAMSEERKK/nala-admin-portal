import type { ReactNode } from "react";

import { InputField } from "@/components/ui/Fields";
import { useBranch } from "@/providers/branch-context";
import { cn } from "@/utils/cn";
import { addDays, todayIn } from "@/utils/datetime";

function monthStart(day: string): string {
  return `${day.slice(0, 8)}01`;
}

/**
 * Report period: from/to dates plus presets (branch calendar), and any extra filters
 * passed as children, on one wrapping row aligned to the input baseline. Rendered at the
 * top of the report card.
 */
export function ReportRangeControls({
  from,
  to,
  onChange,
  children,
}: {
  from: string;
  to: string;
  onChange: (from: string, to: string) => void;
  children?: ReactNode;
}) {
  const { activeBranch } = useBranch();
  const today = todayIn(activeBranch.timezone);
  const thisMonth = monthStart(today);
  const lastMonthEnd = addDays(thisMonth, -1);
  const presets: { label: string; from: string; to: string }[] = [
    { label: "This month", from: thisMonth, to: today },
    { label: "Last month", from: monthStart(lastMonthEnd), to: lastMonthEnd },
    { label: "Last 7 days", from: addDays(today, -6), to: today },
    { label: "Last 30 days", from: addDays(today, -29), to: today },
  ];
  return (
    <div className="border-line flex flex-wrap items-end gap-3 border-b p-4">
      <InputField
        label="From"
        type="date"
        value={from}
        max={to}
        wrapperClassName="w-full sm:w-40"
        onChange={(e) => {
          if (e.target.value) onChange(e.target.value, to);
        }}
      />
      <InputField
        label="To"
        type="date"
        value={to}
        min={from}
        max={today}
        wrapperClassName="w-full sm:w-40"
        onChange={(e) => {
          if (e.target.value) onChange(from, e.target.value);
        }}
      />
      <div role="group" aria-label="Report period presets" className="flex flex-wrap gap-2">
        {presets.map((p) => {
          const active = p.from === from && p.to === to;
          return (
            <button
              key={p.label}
              type="button"
              aria-pressed={active}
              onClick={() => {
                onChange(p.from, p.to);
              }}
              className={cn(
                "rounded-control h-10 border px-3 text-xs font-semibold whitespace-nowrap transition-colors",
                active
                  ? "border-brand-700 bg-brand-50 text-brand-900"
                  : "border-line-strong bg-surface text-ink-soft hover:border-brand-700/40",
              )}
            >
              {p.label}
            </button>
          );
        })}
      </div>
      {children}
    </div>
  );
}
