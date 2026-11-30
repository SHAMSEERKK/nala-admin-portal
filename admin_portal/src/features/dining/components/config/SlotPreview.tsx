import { keepPreviousData } from "@tanstack/react-query";
import { CalendarX2, Eye } from "lucide-react";
import { useEffect, useState } from "react";

import { Badge } from "@/components/ui/Badge";
import { Card, CardHeader } from "@/components/ui/Card";
import { InputField, SelectField } from "@/components/ui/Fields";
import { ErrorState, Skeleton } from "@/components/ui/Misc";
import { previewSettings } from "@/features/dining/api/diningApi";
import type { PreviewChanges } from "@/features/dining/components/config/BookingRulesForm";
import type { Slot } from "@/features/dining/types";
import { useBranchQuery } from "@/hooks/useBranchQuery";
import { useBranch } from "@/providers/branch-context";
import { cn } from "@/utils/cn";
import { formatDay, todayIn } from "@/utils/datetime";

function useDebounced<T>(value: T, ms: number): T {
  const [current, setCurrent] = useState(value);
  useEffect(() => {
    const id = window.setTimeout(() => {
      setCurrent(value);
    }, ms);
    return () => {
      window.clearTimeout(id);
    };
  }, [value, ms]);
  return current;
}

function SlotChip({ slot }: { slot: Slot }) {
  const ok = slot.available;
  return (
    <li
      title={ok ? `${String(slot.duration_minutes)} min` : slot.reason_text || "Unavailable"}
      className={cn(
        "rounded-lg border px-2 py-1 text-center text-[0.72rem] font-semibold tabular-nums",
        ok
          ? "border-emerald-200 bg-emerald-50 text-emerald-900"
          : "border-line bg-canvas text-muted line-through decoration-1",
      )}
    >
      {slot.label}
      {!ok && <span className="sr-only"> (unavailable: {slot.reason_text})</span>}
    </li>
  );
}

/**
 * Live preview of the candidate start times the backend would generate for a date with the
 * current (possibly unsaved) settings. Uses the real generator via POST settings/preview.
 */
export function SlotPreview({ changes }: { changes: PreviewChanges }) {
  const { activeBranch } = useBranch();
  const tz = activeBranch.timezone;
  const [date, setDate] = useState(() => todayIn(tz));
  const [duration, setDuration] = useState<number | null>(null);
  const debounced = useDebounced(JSON.stringify(changes), 400);

  const preview = useBranchQuery(
    ["dining", "settings-preview", date, duration ?? 0, debounced],
    () =>
      previewSettings({
        ...(JSON.parse(debounced) as PreviewChanges),
        date,
        ...(duration ? { duration_minutes: duration } : {}),
      }),
    { placeholderData: keepPreviousData, enabled: /^\d{4}-\d{2}-\d{2}$/.test(date) },
  );

  const data = preview.data;
  const slots = data?.slots ?? [];
  const available = slots.filter((s) => s.available).length;
  const pendingChanges = Object.keys(changes).length > 0;

  return (
    <Card className="lg:sticky lg:top-4">
      <CardHeader
        title="Generated time slot preview"
        description="Start times the booking engine would offer, before tables are checked."
        action={
          pendingChanges ? (
            <Badge tone="warning">Unsaved values</Badge>
          ) : (
            <Badge tone="success">Saved values</Badge>
          )
        }
      />
      <div className="space-y-4 p-5">
        <div className="grid grid-cols-2 gap-3">
          <InputField
            label="Preview date"
            type="date"
            value={date}
            onChange={(e) => {
              setDate(e.target.value);
            }}
          />
          <SelectField
            label="Duration"
            value={duration === null ? "" : String(duration)}
            onChange={(e) => {
              setDuration(e.target.value ? Number(e.target.value) : null);
            }}
          >
            <option value="">Default</option>
            {(data?.allowed_durations ?? []).map((d) => (
              <option key={d} value={String(d)}>
                {d} min
              </option>
            ))}
          </SelectField>
        </div>

        {preview.isPending ? (
          <div role="status" aria-label="Loading slot preview" className="space-y-2">
            <Skeleton className="h-5 w-40" />
            <div className="grid grid-cols-3 gap-1.5">
              {Array.from({ length: 12 }, (_, i) => (
                <Skeleton key={i} className="h-7 w-full" />
              ))}
            </div>
          </div>
        ) : preview.isError ? (
          <ErrorState
            message="We couldn't generate the preview. Check the values and try again."
            onRetry={() => void preview.refetch()}
          />
        ) : data?.closed ? (
          <div className="bg-canvas text-ink-soft flex items-center gap-2 rounded-xl p-4 text-sm">
            <CalendarX2 className="size-4 shrink-0" aria-hidden="true" />
            Closed: {data.closed_reason || "no opening hours on this date"}
          </div>
        ) : data ? (
          <div className={cn("space-y-4", preview.isFetching && "opacity-60")}>
            <div>
              <p className="text-ink text-xs font-bold">{formatDay(date)}</p>
              <ul className="mt-1.5 flex flex-wrap gap-1.5" aria-label="Opening periods">
                {data.periods.map((p) => (
                  <li key={p.starts_at}>
                    <Badge tone="info">
                      {p.label}
                      {p.ends_next_day && " (next day)"}
                    </Badge>
                  </li>
                ))}
                {data.closures.map((c) => (
                  <li key={c.id}>
                    <Badge tone="warning">
                      {c.kind === "booking_block" ? "Online block" : "Closed"} {c.label}
                    </Badge>
                  </li>
                ))}
              </ul>
            </div>
            <ul className="space-y-1.5" aria-label="Service periods">
              {data.segments.map((seg) => (
                <li
                  key={seg.starts_at}
                  className="border-line flex flex-wrap items-center justify-between gap-2 rounded-lg border px-3 py-2 text-xs"
                >
                  <span className="text-ink font-semibold">
                    {seg.label} · {seg.rule_name || "Branch defaults"}
                  </span>
                  <span className="text-muted">
                    every {seg.slot_interval_minutes} min · {seg.default_duration_minutes} min ·{" "}
                    {seg.cleaning_buffer_minutes} min clean
                  </span>
                </li>
              ))}
            </ul>
            <div>
              <p className="text-muted mb-1.5 flex items-center gap-1.5 text-xs">
                <Eye className="size-3.5" aria-hidden="true" />
                {available} of {slots.length} start times bookable
              </p>
              {slots.length === 0 ? (
                <p className="text-muted text-xs">No start times fit this duration.</p>
              ) : (
                <ul
                  className="grid max-h-80 grid-cols-3 gap-1.5 overflow-y-auto pr-1"
                  aria-label="Generated time slots"
                >
                  {slots.map((slot) => (
                    <SlotChip key={slot.id} slot={slot} />
                  ))}
                </ul>
              )}
            </div>
          </div>
        ) : null}
      </div>
    </Card>
  );
}
