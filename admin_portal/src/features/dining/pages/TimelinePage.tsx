import {
  CalendarOff,
  CalendarPlus,
  ChevronLeft,
  ChevronRight,
  Clock,
  TriangleAlert,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import { useMemo, useState } from "react";

import { Button } from "@/components/ui/Button";
import { InputField, SelectField } from "@/components/ui/Fields";
import { ErrorState, Skeleton } from "@/components/ui/Misc";
import { PageHeader } from "@/components/ui/PageHeader";
import { fetchSections, fetchTimeline } from "@/features/dining/api/diningApi";
import { TableDrawer } from "@/features/dining/components/TableDrawer";
import { TimelineGrid, TimelineLegend } from "@/features/dining/components/TimelineGrid";
import { useDiningQuery } from "@/features/dining/hooks/useDining";
import { useReservationLinks } from "@/features/dining/hooks/useReservationLinks";
import { useAccess } from "@/providers/access-context";
import { useBranch } from "@/providers/branch-context";
import { addDays, formatDay, formatTime, todayIn } from "@/utils/datetime";
import { guestName } from "@/features/dining/statusStyles";
import type { ReservationStatus, TimelineItem } from "@/features/dining/types";
import { cn } from "@/utils/cn";

const ZOOMS = [1, 2, 3.5] as const;

type StatusFilter = "confirmed" | "seated" | "pending" | "completed" | "blocks";
const STATUS_FILTERS: { key: StatusFilter; label: string; statuses?: ReservationStatus[] }[] = [
  { key: "confirmed", label: "Confirmed", statuses: ["confirmed"] },
  { key: "seated", label: "Seated", statuses: ["checked_in"] },
  { key: "pending", label: "Pending / held", statuses: ["pending_approval", "held"] },
  { key: "completed", label: "Completed", statuses: ["completed"] },
  { key: "blocks", label: "Blocks" },
];

function visible(item: TimelineItem, on: Set<StatusFilter>) {
  if (item.kind === "block") return on.has("blocks");
  return STATUS_FILTERS.some((f) => on.has(f.key) && f.statuses?.includes(item.status));
}

export function TimelinePage() {
  const { activeBranch } = useBranch();
  const tz = activeBranch.timezone;
  const today = todayIn(tz);
  const [date, setDate] = useState(today);
  const [section, setSection] = useState("");
  const [minCapacity, setMinCapacity] = useState("");
  const [tableId, setTableId] = useState<string | null>(null);
  const [onlyTable, setOnlyTable] = useState("");
  const [zoom, setZoom] = useState(1);
  const [statuses, setStatuses] = useState<Set<StatusFilter>>(
    () => new Set(STATUS_FILTERS.map((f) => f.key)),
  );
  const { openReservation, newReservation } = useReservationLinks();

  const sections = useDiningQuery(["sections"], fetchSections);
  const query = useDiningQuery(
    ["timeline", date, section, minCapacity],
    () =>
      fetchTimeline({
        date,
        ...(section ? { section } : {}),
        ...(minCapacity ? { min_capacity: Number(minCapacity) } : {}),
      }),
    { refetchInterval: 30_000 },
  );

  const rows = useMemo(
    () =>
      (query.data?.tables ?? [])
        .filter((t) => !onlyTable || t.id === onlyTable)
        .map((t) => ({ ...t, items: t.items.filter((i) => visible(i, statuses)) })),
    [query.data, onlyTable, statuses],
  );
  const isPast = date < today;
  const { can } = useAccess();

  const toggleStatus = (key: StatusFilter) => {
    setStatuses((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  return (
    <>
      <PageHeader
        eyebrow="Dining & Reservations"
        title="Reservation timeline"
        description={`${formatDay(date)} · ${activeBranch.name} · times in ${tz}`}
        actions={
          <Button
            allow="dining.create_reservations"
            icon={<CalendarPlus className="size-4" aria-hidden="true" />}
            onClick={() => {
              newReservation();
            }}
          >
            New reservation
          </Button>
        }
      />

      <div className="mb-4 flex flex-wrap items-end gap-2">
        <div className="flex items-end gap-1">
          <Button
            variant="secondary"
            aria-label="Previous day"
            onClick={() => {
              setDate(addDays(date, -1));
            }}
          >
            <ChevronLeft className="size-4" aria-hidden="true" />
          </Button>
          <InputField
            label="Date"
            type="date"
            value={date}
            onChange={(e) => {
              if (e.target.value) setDate(e.target.value);
            }}
            wrapperClassName="w-40"
          />
          <Button
            variant="secondary"
            aria-label="Next day"
            onClick={() => {
              setDate(addDays(date, 1));
            }}
          >
            <ChevronRight className="size-4" aria-hidden="true" />
          </Button>
          <Button
            variant="secondary"
            disabled={date === today}
            onClick={() => {
              setDate(today);
            }}
          >
            Today
          </Button>
        </div>
        <SelectField
          label="Area"
          value={section}
          onChange={(e) => {
            setSection(e.target.value);
          }}
          wrapperClassName="w-44"
        >
          <option value="">All areas</option>
          {sections.data?.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name}
            </option>
          ))}
        </SelectField>
        <SelectField
          label="Min. seats"
          value={minCapacity}
          onChange={(e) => {
            setMinCapacity(e.target.value);
          }}
          wrapperClassName="w-32"
        >
          <option value="">Any</option>
          {[2, 4, 6, 8, 10].map((n) => (
            <option key={n} value={n}>
              {n}+
            </option>
          ))}
        </SelectField>
        <SelectField
          label="Table"
          value={onlyTable}
          onChange={(e) => {
            setOnlyTable(e.target.value);
          }}
          wrapperClassName="w-36"
        >
          <option value="">All tables</option>
          {query.data?.tables.map((t) => (
            <option key={t.id} value={t.id}>
              {t.code}
            </option>
          ))}
        </SelectField>
        <div className="flex items-end gap-1" role="group" aria-label="Zoom">
          <Button
            variant="secondary"
            aria-label="Zoom out"
            disabled={zoom === 0}
            onClick={() => {
              setZoom((z) => Math.max(0, z - 1));
            }}
          >
            <ZoomOut className="size-4" aria-hidden="true" />
          </Button>
          <Button
            variant="secondary"
            aria-label="Zoom in"
            disabled={zoom === ZOOMS.length - 1}
            onClick={() => {
              setZoom((z) => Math.min(ZOOMS.length - 1, z + 1));
            }}
          >
            <ZoomIn className="size-4" aria-hidden="true" />
          </Button>
        </div>
      </div>

      <div className="mb-4 flex flex-wrap items-center gap-2" role="group" aria-label="Show">
        <span className="text-muted text-xs font-semibold">Show:</span>
        {STATUS_FILTERS.map((f) => (
          <button
            key={f.key}
            type="button"
            aria-pressed={statuses.has(f.key)}
            onClick={() => {
              toggleStatus(f.key);
            }}
            className={cn(
              "rounded-full border px-3 py-1 text-xs font-semibold transition",
              statuses.has(f.key)
                ? "border-brand-700 bg-brand-50 text-brand-800"
                : "border-line text-muted bg-surface hover:border-line-strong",
            )}
          >
            {f.label}
          </button>
        ))}
        <div className="ml-auto">
          <TimelineLegend />
        </div>
      </div>

      {query.isPending ? (
        <Skeleton className="h-96 w-full" />
      ) : query.isError ? (
        <ErrorState message="Couldn't load the timeline." onRetry={() => void query.refetch()} />
      ) : (
        <div className="space-y-4">
          {query.data.closed ? (
            <div
              role="status"
              className="flex items-center gap-2 rounded-xl border border-slate-200 bg-slate-50 p-4 text-sm text-slate-800"
            >
              <CalendarOff className="size-4" aria-hidden="true" />
              <span>
                <span className="font-bold">Closed</span> · {query.data.closed_reason}
              </span>
            </div>
          ) : (
            <p className="text-ink-soft flex flex-wrap items-center gap-2 text-sm">
              <Clock className="size-4" aria-hidden="true" />
              <span className="font-semibold">Open</span>
              {query.data.periods.map((p) => (
                <span
                  key={p.starts_at}
                  className="border-line bg-surface rounded-full border px-2.5 py-0.5 text-xs font-semibold"
                >
                  {p.label}
                  {p.ends_next_day ? " (next day)" : ""}
                </span>
              ))}
              {query.data.closures.map((c) => (
                <span
                  key={c.id}
                  className={cn(
                    "rounded-full border px-2.5 py-0.5 text-xs font-semibold",
                    c.online_only
                      ? "border-amber-300 bg-amber-50 text-amber-900"
                      : "border-slate-300 bg-slate-100 text-slate-800",
                  )}
                >
                  {c.online_only ? "Online block" : "Closed"} {c.label}
                </span>
              ))}
              {!isPast && (
                <span className="text-muted text-xs">
                  · Click a green free slot on a table to start a booking there.
                </span>
              )}
            </p>
          )}
          {query.data.unassigned.length > 0 && (
            <div
              role="alert"
              className="rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-900"
            >
              <p className="flex items-center gap-2 font-bold">
                <TriangleAlert className="size-4" aria-hidden="true" />
                {query.data.unassigned.length} overbooked reservation(s) without a table
              </p>
              <ul className="mt-2 flex flex-wrap gap-2">
                {query.data.unassigned.map((r) => (
                  <li key={r.id}>
                    <button
                      type="button"
                      onClick={() => {
                        openReservation(r.id);
                      }}
                      className="rounded-lg border border-red-300 bg-white px-3 py-1.5 text-xs font-semibold hover:bg-red-100"
                    >
                      {formatTime(r.start_at, tz)} · {guestName(r.customer_name)} · {r.guest_count}{" "}
                      guests
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          )}
          <TimelineGrid
            windowStart={query.data.window_start}
            windowEnd={query.data.window_end}
            now={query.data.now}
            timeZone={tz}
            rows={rows}
            pxPerMin={ZOOMS[zoom] ?? 2}
            closures={query.data.closures}
            onSelectReservation={openReservation}
            onSelectTable={setTableId}
            {...(isPast || !can("dining.create_reservations")
              ? {}
              : {
                  onSelectGap: (table: string, start: string) => {
                    newReservation({ start, table });
                  },
                })}
          />
          <p className="text-muted text-xs">
            Combined reservations appear on every table they use. Hatched cyan = cleaning buffer (
            {query.data.buffer_minutes} min).
          </p>
        </div>
      )}

      {tableId && (
        <TableDrawer
          id={tableId}
          onClose={() => {
            setTableId(null);
          }}
        />
      )}
    </>
  );
}
