/** Shared booking-configuration constants and client-side checks. */

export const INTERVAL_OPTIONS = [5, 10, 15, 20, 30, 45, 60];
export const COMMON_DURATIONS = [15, 30, 45, 60, 75, 90, 105, 120, 150, 180];
export const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
export const WEEKDAY_NAMES = [
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
  "Sunday",
];

/** Client-side mirror of the backend duration rules (the server stays authoritative). */
export function validateDurations(values: {
  flexible: boolean;
  min: number | null;
  max: number | null;
  defaultDuration: number | null;
  allowed: number[];
}): Record<string, string> {
  const errors: Record<string, string> = {};
  const { flexible, min, max, defaultDuration, allowed } = values;
  if (min !== null && max !== null && min > max) {
    errors.min_duration_minutes = "Minimum duration can't exceed the maximum.";
  }
  if (!flexible) return errors;
  if (allowed.length === 0) {
    errors.allowed_durations = "Add at least one allowed dining duration.";
    return errors;
  }
  if (min !== null && max !== null) {
    const outside = allowed.filter((d) => d < min || d > max);
    if (outside.length > 0) {
      errors.allowed_durations = `Allowed durations must be between ${String(min)} and ${String(max)} minutes (${outside.join(", ")} min is outside).`;
    }
  }
  if (defaultDuration !== null && !allowed.includes(defaultDuration)) {
    errors.dining_duration_minutes = "The default duration must be one of the allowed durations.";
  }
  return errors;
}
