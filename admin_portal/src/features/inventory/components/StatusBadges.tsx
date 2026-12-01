import { Clock } from "lucide-react";

import { BATCH_STATUS_STYLE, STOCK_STATUS_STYLE } from "@/features/inventory/format";
import type { Batch, StockStatus } from "@/features/inventory/types";
import { cn } from "@/utils/cn";

const base =
  "inline-flex items-center gap-1 whitespace-nowrap rounded-full px-2 py-0.5 text-[0.7rem] font-bold ring-1 ring-inset";

export function StockStatusBadge({ status }: { status: StockStatus }) {
  const style = STOCK_STATUS_STYLE[status];
  const Icon = style.icon;
  return (
    <span className={cn(base, style.badge)}>
      <Icon className="size-3" aria-hidden="true" />
      {style.label}
    </span>
  );
}

/** Batch status: Active, Used up, Waste (expired stock is written off) or Voided. */
export function BatchStatusBadge({ batch }: { batch: Pick<Batch, "status" | "expiring_soon"> }) {
  const style = BATCH_STATUS_STYLE[batch.status];
  const Icon = style.icon;
  return (
    <span className="inline-flex flex-wrap items-center gap-1">
      <span className={cn(base, style.badge)}>
        <Icon className="size-3" aria-hidden="true" />
        {style.label}
      </span>
      {batch.expiring_soon && <ExpiringBadge />}
    </span>
  );
}

export function ExpiringBadge() {
  return (
    <span className={cn(base, "bg-amber-50 text-amber-800 ring-amber-600/25")}>
      <Clock className="size-3" aria-hidden="true" />
      Expiring soon
    </span>
  );
}
