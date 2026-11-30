import { AlertTriangle, Ban, Users, Wrench } from "lucide-react";

import { SOURCE_STYLE } from "@/features/dining/components/calendar/calendar-styles";
import type { CalendarDay, ScheduleSource } from "@/features/dining/types";
import { cn } from "@/utils/cn";
import { formatDay } from "@/utils/datetime";

export function SourceChip({ source, className }: { source: ScheduleSource; className?: string }) {
  const style = SOURCE_STYLE[source];
  const Icon = style.icon;
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1 rounded-full px-1.5 py-0.5 text-[0.65rem] font-bold ring-1 ring-inset",
        style.chip,
        className,
      )}
    >
      <Icon className="size-3" aria-hidden="true" />
      {style.label}
    </span>
  );
}

export function CalendarLegend() {
  return (
    <ul aria-label="Legend" className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
      {(Object.keys(SOURCE_STYLE) as ScheduleSource[])
        .filter((s) => s !== "closed")
        .map((s) => (
          <li key={s}>
            <SourceChip source={s} />
          </li>
        ))}
      <li className="text-ink-soft inline-flex items-center gap-1 text-[0.68rem] font-semibold">
        <Ban className="size-3 text-red-700" aria-hidden="true" /> Partial closure
      </li>
      <li className="text-ink-soft inline-flex items-center gap-1 text-[0.68rem] font-semibold">
        <AlertTriangle className="text-warning-700 size-3" aria-hidden="true" /> Conflicts
      </li>
      <li className="text-ink-soft inline-flex items-center gap-1 text-[0.68rem] font-semibold">
        <Wrench className="size-3 text-slate-600" aria-hidden="true" /> Table blocks
      </li>
    </ul>
  );
}

const WEEK_HEADERS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

function dayLabel(day: CalendarDay): string {
  const parts = [formatDay(day.date), SOURCE_STYLE[day.source].label];
  if (day.periods.length > 0) parts.push(day.periods.map((p) => p.label).join(", "));
  if (day.closures.length > 0) parts.push(`${String(day.closures.length)} closure(s)`);
  parts.push(`${String(day.reservations)} reservation(s)`);
  if (day.conflicts > 0) parts.push(`${String(day.conflicts)} conflict(s)`);
  return parts.join(", ");
}

export function MonthGrid({
  days,
  month,
  today,
  selected,
  onSelect,
}: {
  days: CalendarDay[];
  /** "YYYY-MM" of the month being shown (other days are dimmed). */
  month: string;
  today: string;
  selected: string | null;
  onSelect: (date: string) => void;
}) {
  return (
    <div>
      <div className="grid grid-cols-7 gap-1 pb-1" aria-hidden="true">
        {WEEK_HEADERS.map((h) => (
          <div key={h} className="text-muted text-center text-[0.68rem] font-bold uppercase">
            {h}
          </div>
        ))}
      </div>
      <div className="grid grid-cols-7 gap-1" role="group" aria-label="Calendar days">
        {days.map((day) => {
          const inMonth = day.date.startsWith(month);
          const isToday = day.date === today;
          const past = day.date < today;
          const isSelected = day.date === selected;
          const style = SOURCE_STYLE[day.source];
          return (
            <button
              key={day.date}
              type="button"
              aria-pressed={isSelected}
              aria-label={dayLabel(day)}
              onClick={() => {
                onSelect(day.date);
              }}
              className={cn(
                "group focus-visible:ring-brand-700/30 flex min-h-14 flex-col items-stretch rounded-lg border p-1 text-left transition-colors outline-none focus-visible:ring-4 sm:min-h-24 sm:p-1.5",
                isSelected
                  ? "border-brand-700 bg-brand-50 shadow-sm"
                  : "border-line bg-surface hover:border-line-strong",
                !inMonth && "opacity-45",
                past && !isSelected && "bg-surface-muted",
              )}
            >
              <span className="flex items-center justify-between gap-1">
                <span
                  className={cn(
                    "grid size-6 place-items-center rounded-full text-xs font-bold",
                    isToday ? "bg-brand-900 text-white" : "text-ink",
                  )}
                >
                  {Number(day.date.slice(8))}
                </span>
                <span className={cn("size-2 rounded-full sm:hidden", style.dot)} />
                {day.conflicts > 0 && (
                  <AlertTriangle
                    className="text-warning-700 hidden size-3.5 sm:block"
                    aria-hidden="true"
                  />
                )}
              </span>
              <SourceChip source={day.source} className="mt-1 hidden self-start sm:inline-flex" />
              <span className="mt-1 hidden space-y-0.5 sm:block">
                {day.periods.slice(0, 2).map((p) => (
                  <span key={p.starts_at} className="text-ink-soft block truncate text-[0.66rem]">
                    {p.label}
                    {p.ends_next_day ? " +1" : ""}
                  </span>
                ))}
                {day.periods.length > 2 && (
                  <span className="text-muted block text-[0.62rem]">
                    +{day.periods.length - 2} more
                  </span>
                )}
              </span>
              <span className="mt-auto flex flex-wrap items-center gap-1.5 pt-1">
                {day.reservations > 0 && (
                  <span className="text-ink-soft inline-flex items-center gap-0.5 text-[0.62rem] font-semibold sm:text-[0.66rem]">
                    <Users className="size-3" aria-hidden="true" />
                    {day.reservations}
                  </span>
                )}
                {day.closures.length > 0 && (
                  <Ban className="size-3 text-red-700" aria-hidden="true" />
                )}
                {day.table_blocks > 0 && (
                  <Wrench className="size-3 text-slate-600" aria-hidden="true" />
                )}
                {day.conflicts > 0 && (
                  <span className="text-warning-700 inline-flex items-center gap-0.5 text-[0.62rem] font-bold sm:hidden">
                    <AlertTriangle className="size-3" aria-hidden="true" />
                    {day.conflicts}
                  </span>
                )}
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
