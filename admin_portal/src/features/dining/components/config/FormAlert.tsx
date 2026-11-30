import { CircleAlert } from "lucide-react";

import type { ApiError } from "@/services/api-error";
import { cn } from "@/utils/cn";

/**
 * Inline error for dialogs and forms. Conflicts (409 with reservations) are rendered by
 * ConflictList instead; field errors for fields listed in `fields` are shown next to
 * those fields, so they are not repeated here.
 */
export function FormAlert({
  error,
  fields = [],
  className,
}: {
  error: ApiError | null;
  fields?: readonly string[];
  className?: string;
}) {
  if (!error || error.conflicts.length > 0) return null;
  const keys = Object.keys(error.fieldErrors);
  const unknown = keys.filter((k) => !fields.includes(k));
  if (keys.length > 0 && unknown.length === 0) return null;
  const firstUnknown = unknown[0];
  const message =
    firstUnknown !== undefined ? (error.fieldErrors[firstUnknown] ?? error.detail) : error.detail;
  return (
    <div
      role="alert"
      className={cn(
        "border-danger-600/25 bg-danger-50 text-danger-700 flex items-start gap-2 rounded-xl border px-3 py-2.5 text-sm",
        className,
      )}
    >
      <CircleAlert className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
      <p>{message}</p>
    </div>
  );
}
