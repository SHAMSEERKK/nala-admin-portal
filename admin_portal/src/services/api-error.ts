import { AxiosError } from "axios";

import type { Conflict, Slot } from "@/features/dining/types";

interface ApiErrorFields {
  status: number | null;
  code: string;
  detail: string;
  fieldErrors: Record<string, string>;
  conflicts: Conflict[];
  alternatives: Pick<Slot, "start_at" | "end_at">[];
  /** Full response body (e.g. `suggestions` for 409 no_availability). */
  payload: Record<string, unknown>;
}

/** Normalised API error for UI handling (see apps.core.exceptions on the backend). */
export class ApiError extends Error implements ApiErrorFields {
  status: number | null;
  code: string;
  detail: string;
  fieldErrors: Record<string, string>;
  conflicts: Conflict[];
  alternatives: Pick<Slot, "start_at" | "end_at">[];
  payload: Record<string, unknown>;

  constructor(fields: ApiErrorFields) {
    super(fields.detail);
    this.name = "ApiError";
    this.status = fields.status;
    this.code = fields.code;
    this.detail = fields.detail;
    this.fieldErrors = fields.fieldErrors;
    this.conflicts = fields.conflicts;
    this.alternatives = fields.alternatives;
    this.payload = fields.payload;
  }
}

const FALLBACK = "Something went wrong. Please try again.";

function firstMessage(value: unknown): string | null {
  if (typeof value === "string") return value;
  if (Array.isArray(value) && value.length > 0) return firstMessage(value[0]);
  if (value && typeof value === "object") {
    const nested = Object.values(value as Record<string, unknown>)[0];
    return firstMessage(nested);
  }
  return null;
}

export function toApiError(error: unknown): ApiError {
  if (error instanceof ApiError) return error;
  return new ApiError(normalise(error));
}

function normalise(error: unknown): ApiErrorFields {
  const base: ApiErrorFields = {
    status: null,
    code: "unknown",
    detail: FALLBACK,
    fieldErrors: {},
    payload: {},
    conflicts: [],
    alternatives: [],
  };
  if (!(error instanceof AxiosError)) return base;
  if (!error.response) {
    return {
      ...base,
      code: "network",
      detail: "Can't reach the server. Check your connection and try again.",
    };
  }
  const { status } = error.response;
  const data = (error.response.data ?? {}) as Record<string, unknown>;
  const result: ApiErrorFields = { ...base, status, payload: data };

  if (typeof data.detail === "string") result.detail = data.detail;
  if (typeof data.code === "string") result.code = data.code;
  if (Array.isArray(data.conflicts)) result.conflicts = data.conflicts as Conflict[];
  if (Array.isArray(data.alternatives))
    result.alternatives = data.alternatives as ApiError["alternatives"];

  if (status === 400) {
    result.code = "validation";
    for (const [field, value] of Object.entries(data)) {
      if (field === "detail" || field === "code") continue;
      const message = firstMessage(value);
      if (message) result.fieldErrors[field] = message;
    }
    const first = Object.values(result.fieldErrors)[0];
    if (typeof data.detail !== "string")
      result.detail = first ?? "Please check the highlighted fields.";
  } else if (status === 422) {
    // Business rule tied to one setting/field (e.g. invalid_settings): show it inline too.
    if (typeof data.field === "string" && typeof data.detail === "string")
      result.fieldErrors[data.field] = data.detail;
  } else if (status === 403) {
    result.detail =
      typeof data.detail === "string" ? data.detail : "You don't have permission to do this.";
  } else if (status === 429) {
    result.detail = "Too many requests. Please wait a moment and try again.";
  } else if (status >= 500) {
    result.detail = typeof data.detail === "string" ? data.detail : FALLBACK;
  }
  return result;
}
