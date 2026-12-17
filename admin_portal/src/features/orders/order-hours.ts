import { WEEKDAYS } from "@/features/dining/components/config/schedule-utils";
import type { OrderHours } from "@/features/orders/api/ordersApi";

/** One weekday in the form: `on` false means no online orders that day. */
export interface DraftDay {
  on: boolean;
  opens: string;
  closes: string;
}

const DEFAULT_DAY: DraftDay = { on: true, opens: "12:00", closes: "22:30" };

export function toDraft(hours: OrderHours): DraftDay[] {
  if (hours.length !== 7) return WEEKDAYS.map(() => ({ ...DEFAULT_DAY }));
  return hours.map((day) =>
    day ? { on: true, opens: day.opens, closes: day.closes } : { ...DEFAULT_DAY, on: false },
  );
}

export function fromDraft(days: DraftDay[]): OrderHours {
  return days.map((day) => (day.on ? { opens: day.opens, closes: day.closes } : null));
}

/** A message for the first day that can't be saved, or null. */
export function draftError(days: DraftDay[]): string | null {
  for (const [i, day] of days.entries()) {
    if (!day.on) continue;
    if (!/^\d\d:\d\d$/.test(day.opens) || !/^\d\d:\d\d$/.test(day.closes))
      return `${WEEKDAYS[i] ?? ""}: enter an opening and a closing time.`;
    if (day.opens === day.closes)
      return `${WEEKDAYS[i] ?? ""}: the closing time must differ from the opening time.`;
  }
  return null;
}
