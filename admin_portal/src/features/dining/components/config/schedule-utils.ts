import type { ScheduleConflict, ScheduleSource } from "@/features/dining/types";
import type { ApiError } from "@/services/api-error";

export const WEEKDAYS = [
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
  "Sunday",
] as const;

export interface DraftPeriod {
  key: number;
  opens: string;
  closes: string;
}

let nextKey = 1;
export function newKey(): number {
  return nextKey++;
}

function minutes(value: string): number {
  const [h, m] = value.split(":").map(Number);
  return (h ?? 0) * 60 + (m ?? 0);
}

/** A period whose closing time is at or before its opening time ends the next day. */
export function isOvernight(p: Pick<DraftPeriod, "opens" | "closes">): boolean {
  return Boolean(p.opens && p.closes && p.closes <= p.opens);
}

/**
 * Same rules as the backend (schedule_admin.validate_day_periods): every period needs
 * both times, open != close, no duplicates, no overlaps (overnight periods run into the
 * next day). Returns a user-facing message or null.
 */
export function periodsError(periods: Pick<DraftPeriod, "opens" | "closes">[]): string | null {
  if (periods.some((p) => !p.opens || !p.closes))
    return "Enter both an opening and a closing time for every period.";
  if (periods.some((p) => p.opens === p.closes))
    return "A period can't open and close at the same time.";
  const keys = periods.map((p) => `${p.opens}-${p.closes}`);
  if (new Set(keys).size !== keys.length) return "The same period is listed twice.";
  const spans = periods
    .map((p) => {
      const start = minutes(p.opens);
      let end = minutes(p.closes);
      if (end <= start) end += 24 * 60;
      return [start, end] as const;
    })
    .sort((a, b) => a[0] - b[0]);
  for (let i = 1; i < spans.length; i++) {
    const prev = spans[i - 1];
    const cur = spans[i];
    if (prev && cur && prev[1] > cur[0]) return "Opening periods overlap.";
  }
  return null;
}

export const SOURCE_LABEL: Record<ScheduleSource, string> = {
  weekly: "Regular weekly hours",
  special_hours: "Special hours",
  holiday: "Holiday",
  closed: "Closed",
  none: "No weekly hours",
};

/** Conflicts carried by a 409 schedule_conflicts error (full schedule-conflict rows). */
export function scheduleConflicts(error: ApiError | null): ScheduleConflict[] {
  if (!error || error.code !== "schedule_conflicts") return [];
  return error.conflicts as unknown as ScheduleConflict[];
}

export const timeInputClass =
  "rounded-control bg-surface text-ink border-line-strong focus:border-brand-700 focus:ring-brand-700/15 h-10 w-full min-w-0 border px-2.5 text-sm outline-none focus:ring-4";
