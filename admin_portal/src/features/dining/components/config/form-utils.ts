import type { ApiError } from "@/services/api-error";

/** Parses a whole-number input. Returns null for empty or invalid values. */
export function parseWhole(value: string): number | null {
  const trimmed = value.trim();
  if (!/^\d+$/.test(trimmed)) return null;
  return Number(trimmed);
}

/** Drops seconds from "HH:MM:SS" (the API returns seconds, inputs use "HH:MM"). */
export function hhmm(value: string | null | undefined): string {
  return value ? value.slice(0, 5) : "";
}

/** Client and server field errors merged; server messages win. */
export function mergeErrors(
  client: Record<string, string>,
  server: ApiError | null,
): Record<string, string> {
  return { ...client, ...(server?.fieldErrors ?? {}) };
}

export function reservationLink(id: string): string {
  return `/reservations/all?open=${encodeURIComponent(id)}`;
}
