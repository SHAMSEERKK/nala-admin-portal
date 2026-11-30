import type { LucideIcon } from "lucide-react";

import { Card } from "@/components/ui/Card";

interface KpiCardProps {
  label: string;
  icon: LucideIcon;
  /** Formatted value, or null when the owning module isn't live yet. */
  value: string | null;
  /** Module that supplies this metric; shown while there is no value. */
  source: string;
  loading?: boolean;
}

export function KpiCard({ label, icon: Icon, value, source, loading = false }: KpiCardProps) {
  return (
    <Card className="p-5">
      <div className="text-muted flex items-center justify-between text-xs font-semibold">
        <span>{label}</span>
        <span className="bg-brand-50 text-brand-700 grid size-9 place-items-center rounded-xl">
          <Icon className="size-[1.1rem]" aria-hidden="true" />
        </span>
      </div>
      {loading ? (
        <div className="mt-3 space-y-2" aria-hidden="true">
          <div className="bg-line h-7 w-20 animate-pulse rounded" />
          <div className="bg-line h-3 w-32 animate-pulse rounded" />
        </div>
      ) : value === null ? (
        <>
          <p className="text-line-strong mt-3 text-[1.6rem] font-extrabold tracking-tight">
            <span aria-hidden="true">—</span>
            <span className="sr-only">No data yet</span>
          </p>
          <p className="text-muted mt-1 text-[0.72rem]">Available when {source} is live</p>
        </>
      ) : (
        <p className="text-ink mt-3 text-[1.6rem] font-extrabold tracking-tight">{value}</p>
      )}
    </Card>
  );
}
