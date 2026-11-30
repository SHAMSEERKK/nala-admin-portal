import { AlertTriangle, ExternalLink, RefreshCw } from "lucide-react";

import { Button } from "@/components/ui/Button";
import { Overlay } from "@/components/ui/Overlay";
import { useReservationLinks } from "@/features/dining/hooks/useReservationLinks";
import { guestName } from "@/features/dining/statusStyles";
import type { ScheduleConflict } from "@/features/dining/types";
import { formatDay } from "@/utils/datetime";

/** Rows of reservations that a schedule change would invalidate, each with an Open link. */
export function ScheduleConflictRows({
  conflicts,
  onOpen,
}: {
  conflicts: ScheduleConflict[];
  onOpen?: (id: string) => void;
}) {
  const { openReservation } = useReservationLinks();
  return (
    <ul aria-label="Affected reservations" className="divide-line divide-y">
      {conflicts.map((c) => (
        <li key={c.id} className="flex flex-wrap items-start gap-x-3 gap-y-1 py-2.5">
          <div className="min-w-0 flex-1">
            <p className="text-ink text-sm font-semibold">
              <span className="font-mono">{c.reference}</span> · {guestName(c.customer_name)}
            </p>
            <p className="text-muted text-xs">
              {formatDay(c.service_date)} · {c.label} · {c.guest_count}{" "}
              {c.guest_count === 1 ? "guest" : "guests"}
              {c.tables.length > 0 ? ` · ${c.tables.join(" + ")}` : ""}
            </p>
            <p className="text-warning-700 mt-0.5 text-xs font-medium">{c.reason_text}</p>
          </div>
          <button
            type="button"
            onClick={() => {
              onOpen?.(c.id);
              openReservation(c.id);
            }}
            aria-label={`Open reservation ${c.reference}`}
            className="text-brand-700 hover:bg-canvas focus-visible:ring-brand-700/30 inline-flex h-8 items-center gap-1 rounded-lg px-2 text-xs font-semibold outline-none focus-visible:ring-4"
          >
            Open
            <ExternalLink className="size-3.5" aria-hidden="true" />
          </button>
        </li>
      ))}
    </ul>
  );
}

/**
 * Shown when a schedule change (weekly hours, date override, closure) would leave
 * upcoming reservations outside the new hours. Nothing is applied until they are
 * resolved; staff open each reservation to reschedule or cancel it, then re-check.
 */
export function ScheduleConflictDialog({
  open,
  conflicts,
  summary,
  onClose,
  onRecheck,
  rechecking = false,
}: {
  open: boolean;
  conflicts: ScheduleConflict[];
  summary?: string | undefined;
  onClose: () => void;
  onRecheck?: (() => void) | undefined;
  rechecking?: boolean;
}) {
  const count = conflicts.length;
  return (
    <Overlay
      open={open}
      onClose={onClose}
      size="lg"
      title={`${String(count)} reservation${count === 1 ? "" : "s"} would no longer fit`}
      description={summary}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Done
          </Button>
          {onRecheck && (
            <Button
              onClick={onRecheck}
              loading={rechecking}
              icon={<RefreshCw className="size-4" aria-hidden="true" />}
            >
              Re-check
            </Button>
          )}
        </>
      }
    >
      <div>
        <div
          role="alert"
          className="border-warning-700/25 bg-warning-50 text-warning-700 mb-3 flex items-start gap-2 rounded-xl border px-3 py-2.5 text-sm"
        >
          <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
          <p>
            The change was not applied. Reservations are never changed automatically. Reschedule or
            cancel these, then apply again.
          </p>
        </div>
        <ScheduleConflictRows conflicts={conflicts} onOpen={onClose} />
      </div>
    </Overlay>
  );
}
