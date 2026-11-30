import { CircleCheck, CircleMinus, TriangleAlert, type LucideIcon } from "lucide-react";

import type { SlotOverview } from "@/features/dining/types";
import { cn } from "@/utils/cn";

export type SlotStatus = SlotOverview["slots"][number]["status"];

const STYLE: Record<SlotStatus, { label: string; icon: LucideIcon; badge: string; bar: string }> = {
  open: {
    label: "Open",
    icon: CircleCheck,
    badge: "bg-emerald-50 text-emerald-800 ring-emerald-600/20",
    bar: "bg-emerald-500",
  },
  full: {
    label: "Full",
    icon: CircleMinus,
    badge: "bg-blue-50 text-blue-800 ring-blue-600/20",
    bar: "bg-blue-500",
  },
  overbooked: {
    label: "Overbooked",
    icon: TriangleAlert,
    badge: "bg-red-50 text-red-800 ring-red-600/20",
    bar: "bg-red-500",
  },
};

export function SlotStatusBadge({ status }: { status: SlotStatus }) {
  const style = STYLE[status];
  const Icon = style.icon;
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[0.7rem] font-bold whitespace-nowrap uppercase ring-1 ring-inset",
        style.badge,
      )}
    >
      <Icon className="size-3" aria-hidden="true" />
      {style.label}
    </span>
  );
}

/** Booked-vs-total seats bar; decorative, the numbers are shown as text next to it. */
export function SeatsBar({
  booked,
  total,
  status,
}: {
  booked: number;
  total: number;
  status: SlotStatus;
}) {
  const pct = total > 0 ? Math.min(100, Math.round((booked / total) * 100)) : booked > 0 ? 100 : 0;
  return (
    <div aria-hidden="true" className="bg-line h-1.5 w-24 overflow-hidden rounded-full">
      <div
        className={cn("h-full rounded-full", STYLE[status].bar)}
        style={{ width: `${String(pct)}%` }}
      />
    </div>
  );
}
