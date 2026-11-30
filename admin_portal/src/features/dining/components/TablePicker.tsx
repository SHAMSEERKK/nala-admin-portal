import { Check, Link2 } from "lucide-react";

import { Skeleton, ErrorState } from "@/components/ui/Misc";
import { fetchTableAvailability } from "@/features/dining/api/diningApi";
import { useDiningQuery } from "@/features/dining/hooks/useDining";
import { useBranch } from "@/providers/branch-context";
import { cn } from "@/utils/cn";
import { formatTime } from "@/utils/datetime";

/**
 * Manual table selection for a time window. Shows which tables are free and fit the
 * party, plus allowed combinations. The server re-validates everything on submit.
 */
export function TablePicker({
  startIso,
  durationMinutes,
  guests,
  excludeReservation,
  value,
  onChange,
}: {
  startIso: string;
  durationMinutes: number;
  guests: number;
  excludeReservation?: string;
  value: string[];
  onChange: (tables: string[]) => void;
}) {
  const { activeBranch } = useBranch();
  const query = useDiningQuery(
    ["table-availability", startIso, durationMinutes, guests, excludeReservation ?? ""],
    () =>
      fetchTableAvailability({
        start_at: startIso,
        duration_minutes: durationMinutes,
        guests,
        ...(excludeReservation ? { exclude_reservation: excludeReservation } : {}),
      }),
  );

  if (query.isPending) return <Skeleton className="h-28 w-full" />;
  if (query.isError)
    return (
      <ErrorState
        message="Couldn't load table availability."
        onRetry={() => void query.refetch()}
      />
    );

  const { tables, combinations } = query.data;
  const selected = new Set(value);
  const toggle = (id: string) => {
    onChange(selected.has(id) ? value.filter((v) => v !== id) : [id]);
  };
  const sameSet = (ids: string[]) =>
    ids.length === value.length && ids.every((i) => selected.has(i));

  return (
    <div className="space-y-3">
      <div role="group" aria-label="Tables" className="grid grid-cols-2 gap-2 sm:grid-cols-3">
        {tables.map((t) => {
          // Busy and too-small tables can't be picked; the server re-checks anyway.
          const disabled = !t.free || !t.fits;
          const isSelected = selected.has(t.id) && value.length === 1;
          return (
            <button
              key={t.id}
              type="button"
              disabled={disabled}
              aria-pressed={isSelected}
              aria-label={`${t.code}, ${String(t.max_capacity)} seats, ${t.section}, ${
                t.reason ?? "available"
              }`}
              onClick={() => {
                toggle(t.id);
              }}
              className={cn(
                "rounded-lg border px-3 py-2 text-left text-xs transition-colors disabled:cursor-not-allowed",
                isSelected
                  ? "border-brand-700 bg-brand-50 ring-brand-700/20 ring-2"
                  : "border-line hover:border-brand-700/40",
                disabled && "bg-canvas opacity-60",
              )}
            >
              <span className="flex items-center justify-between gap-1">
                <span className="text-ink text-sm font-bold">{t.code}</span>
                {isSelected && <Check className="text-brand-700 size-4" aria-hidden="true" />}
              </span>
              <span className="text-muted block">
                {t.min_capacity > 1 ? `${String(t.min_capacity)}–` : "up to "}
                {t.max_capacity} · {t.section}
              </span>
              <span
                className={cn(
                  "mt-0.5 block font-semibold",
                  t.free ? (t.fits ? "text-emerald-700" : "text-amber-700") : "text-red-700",
                )}
              >
                {t.reason ?? "Available"}
              </span>
              {t.next_booking && (
                <span className="text-muted block">
                  Next booking {formatTime(t.next_booking.start_at, activeBranch.timezone)}
                </span>
              )}
            </button>
          );
        })}
      </div>
      {combinations.length > 0 && (
        <div>
          <p className="text-muted mb-1.5 text-[0.7rem] font-bold tracking-wider uppercase">
            Combinations
          </p>
          <div className="flex flex-wrap gap-2">
            {combinations.map((c) => {
              const active = sameSet(c.tables);
              return (
                <button
                  key={c.id}
                  type="button"
                  disabled={!c.free || !c.fits}
                  aria-pressed={active}
                  onClick={() => {
                    onChange(active ? [] : c.tables);
                  }}
                  className={cn(
                    "flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-semibold disabled:cursor-not-allowed disabled:opacity-50",
                    active
                      ? "border-brand-700 bg-brand-50 text-brand-900"
                      : "border-line text-ink-soft hover:border-brand-700/40",
                  )}
                >
                  <Link2 className="size-3.5" aria-hidden="true" />
                  {c.name} · {c.capacity} seats
                  {c.reason ? ` · ${c.reason}` : ""}
                </button>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
