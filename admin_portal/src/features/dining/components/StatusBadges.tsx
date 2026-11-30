import { RESERVATION_STATUS_STYLE, TABLE_STATE_STYLE } from "@/features/dining/statusStyles";
import type { ReservationStatus, TableState } from "@/features/dining/types";
import { cn } from "@/utils/cn";

const badgeBase =
  "inline-flex items-center gap-1 whitespace-nowrap rounded-full px-2 py-0.5 text-[0.7rem] font-bold ring-1 ring-inset";

export function TableStateBadge({ state, className }: { state: TableState; className?: string }) {
  const style = TABLE_STATE_STYLE[state];
  const Icon = style.icon;
  return (
    <span className={cn(badgeBase, style.badge, className)}>
      <Icon className="size-3" aria-hidden="true" />
      {style.label}
    </span>
  );
}

export function ReservationStatusBadge({ status }: { status: ReservationStatus }) {
  const style = RESERVATION_STATUS_STYLE[status];
  const Icon = style.icon;
  return (
    <span className={cn(badgeBase, style.badge)}>
      <Icon className="size-3" aria-hidden="true" />
      {style.label}
    </span>
  );
}
