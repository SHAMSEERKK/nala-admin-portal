import { TriangleAlert } from "lucide-react";

import { ReservationStatusBadge } from "@/features/dining/components/StatusBadges";
import type { Conflict } from "@/features/dining/types";
import { useBranch } from "@/providers/branch-context";
import { formatDateTime } from "@/utils/datetime";
import { guestName } from "@/features/dining/statusStyles";

/** Shown when the server refuses an action because of existing reservations (409). */
export function ConflictList({
  message,
  conflicts,
  onOpen,
}: {
  message: string;
  conflicts: Conflict[];
  onOpen?: (id: string) => void;
}) {
  const { activeBranch } = useBranch();
  return (
    <div
      role="alert"
      className="rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-950"
    >
      <p className="flex items-start gap-2 font-semibold">
        <TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
        {message}
      </p>
      <ul className="mt-3 space-y-1.5">
        {conflicts.map((c) => (
          <li
            key={c.id}
            className="flex flex-wrap items-center gap-2 rounded-lg bg-white/70 px-3 py-2"
          >
            <span className="font-mono text-xs font-bold">{c.reference}</span>
            <span className="min-w-0 flex-1 truncate">
              {guestName(c.customer_name)} · {c.guest_count} guests ·{" "}
              {formatDateTime(c.start_at, activeBranch.timezone)}
            </span>
            <ReservationStatusBadge status={c.status} />
            {onOpen && (
              <button
                type="button"
                onClick={() => {
                  onOpen(c.id);
                }}
                className="text-brand-700 text-xs font-bold hover:underline"
              >
                Open
              </button>
            )}
          </li>
        ))}
      </ul>
      <p className="mt-3 text-xs">
        Reassign or cancel these reservations first. Nothing was changed.
      </p>
    </div>
  );
}
