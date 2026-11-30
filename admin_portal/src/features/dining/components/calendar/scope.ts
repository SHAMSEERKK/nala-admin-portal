import type { OverrideScope } from "@/features/dining/types";

export interface ScopeValue {
  scope: OverrideScope;
  dates: string[];
  start_date: string;
  end_date: string;
}

export function initialScope(date: string): ScopeValue {
  return { scope: "date", dates: [date], start_date: date, end_date: date };
}

/** Scope -> API fields, plus a client-side validation message. */
export function scopePayload(
  value: ScopeValue,
  date: string,
): { body: Record<string, unknown>; error: string | null } {
  switch (value.scope) {
    case "date":
      return { body: { scope: "date", dates: [date] }, error: null };
    case "dates":
      return {
        body: { scope: "dates", dates: value.dates },
        error: value.dates.length === 0 ? "Add at least one date." : null,
      };
    case "range":
      return {
        body: { scope: "range", start_date: value.start_date, end_date: value.end_date },
        error:
          !value.start_date || !value.end_date
            ? "Choose a start and an end date."
            : value.end_date < value.start_date
              ? "The end date must be on or after the start date."
              : null,
      };
    case "weekday":
      return { body: { scope: "weekday" }, error: null };
  }
}
