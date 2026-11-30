import { AlertTriangle, CalendarCheck } from "lucide-react";

import { ScheduleConflictRows } from "@/features/dining/components/config/ScheduleConflictDialog";
import type { ScheduleImpact } from "@/features/dining/types";

/** Result of a dry run: what would change and which reservations block it. */
export function ImpactPanel({ impact, onOpen }: { impact: ScheduleImpact; onOpen?: () => void }) {
  const blocked = impact.conflict_count > 0;
  return (
    <section
      aria-label="Impact preview"
      className={
        blocked
          ? "border-warning-700/25 bg-warning-50 rounded-xl border p-3"
          : "border-success-700/20 bg-success-50 rounded-xl border p-3"
      }
    >
      <p className="text-ink text-sm font-semibold">{impact.summary}</p>
      {blocked ? (
        <>
          <p className="text-warning-700 mt-1 flex items-start gap-1.5 text-xs font-medium">
            <AlertTriangle className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
            {impact.conflict_count} upcoming reservation{impact.conflict_count === 1 ? "" : "s"}{" "}
            would no longer fit. Reservations are never changed automatically. Reschedule or cancel
            these, then apply again.
          </p>
          <div className="bg-surface mt-2 rounded-lg px-3">
            <ScheduleConflictRows conflicts={impact.conflicts} {...(onOpen ? { onOpen } : {})} />
          </div>
        </>
      ) : (
        <p className="text-success-700 mt-1 flex items-center gap-1.5 text-xs font-medium">
          <CalendarCheck className="size-3.5" aria-hidden="true" />
          No upcoming reservations are affected.
        </p>
      )}
    </section>
  );
}
