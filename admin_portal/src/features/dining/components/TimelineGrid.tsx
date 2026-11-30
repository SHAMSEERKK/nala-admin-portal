import { DoorOpen, Link2, Plus, Wrench } from "lucide-react";

import {
  BLOCK_REASON_LABEL,
  guestName,
  RESERVATION_STATUS_STYLE,
} from "@/features/dining/statusStyles";
import type {
  ScheduleClosureItem,
  Timeline,
  TimelineGap,
  TimelineItem,
} from "@/features/dining/types";
import { formatTime } from "@/utils/datetime";
import { cn } from "@/utils/cn";

const DEFAULT_PX_PER_MIN = 2;
const ROW = 48;
const LABEL_W = 132;

type Row = Pick<
  Timeline["tables"][number],
  "id" | "code" | "name" | "max_capacity" | "section" | "is_active"
> & {
  items: TimelineItem[];
  gaps?: TimelineGap[];
};

interface TimelineGridProps {
  windowStart: string;
  windowEnd: string;
  now: string;
  timeZone: string;
  rows: Row[];
  onSelectReservation: (id: string) => void;
  onSelectTable?: (id: string) => void;
  /** Hide the table label column (single-table day view). */
  hideLabels?: boolean;
  /** Zoom: horizontal pixels per minute. */
  pxPerMin?: number;
  /** Branch-wide closures / online booking blocks shaded across all rows. */
  closures?: ScheduleClosureItem[];
  /** Show free gaps; clicking a usable one calls this with the table and start time. */
  onSelectGap?: (tableId: string, startIso: string) => void;
}

function minutes(fromIso: string, toIso: string) {
  return (new Date(toIso).getTime() - new Date(fromIso).getTime()) / 60_000;
}

export function TimelineGrid({
  windowStart,
  windowEnd,
  now,
  timeZone,
  rows,
  onSelectReservation,
  onSelectTable,
  hideLabels = false,
  pxPerMin = DEFAULT_PX_PER_MIN,
  closures = [],
  onSelectGap,
}: TimelineGridProps) {
  const PX_PER_MIN = pxPerMin;
  const total = Math.max(60, minutes(windowStart, windowEnd));
  const width = total * PX_PER_MIN;
  const start = new Date(windowStart).getTime();
  const firstTick = Math.ceil(start / 3_600_000) * 3_600_000;
  const ticks: string[] = [];
  for (let t = firstTick; t <= new Date(windowEnd).getTime(); t += 3_600_000) {
    ticks.push(new Date(t).toISOString());
  }
  const nowOffset = minutes(windowStart, now);
  const showNow = nowOffset >= 0 && nowOffset <= total;

  const position = (fromIso: string, toIso: string) => {
    const left = Math.max(0, minutes(windowStart, fromIso));
    const right = Math.min(total, minutes(windowStart, toIso));
    return { left: left * PX_PER_MIN, width: Math.max(6, (right - left) * PX_PER_MIN) };
  };

  return (
    <div className="border-line bg-surface relative overflow-x-auto rounded-xl border">
      <div className="relative" style={{ width: width + (hideLabels ? 0 : LABEL_W) }}>
        {/* Header */}
        <div
          className="border-line bg-surface-muted sticky top-0 z-20 flex border-b"
          style={{ height: 32 }}
        >
          {!hideLabels && (
            <div
              className="border-line bg-surface-muted text-muted sticky left-0 z-30 flex items-center border-r px-3 text-[0.68rem] font-bold tracking-wider uppercase"
              style={{ width: LABEL_W }}
            >
              Table
            </div>
          )}
          <div className="relative flex-1">
            {ticks.map((t) => (
              <span
                key={t}
                className={cn(
                  "text-muted absolute top-2 text-[0.7rem] font-semibold whitespace-nowrap",
                  // Keep the first/last label inside the grid instead of half cut off.
                  minutes(windowStart, t) * PX_PER_MIN < 24
                    ? "translate-x-1"
                    : (total - minutes(windowStart, t)) * PX_PER_MIN < 24
                      ? "-translate-x-full"
                      : "-translate-x-1/2",
                )}
                style={{ left: minutes(windowStart, t) * PX_PER_MIN }}
              >
                {formatTime(t, timeZone)}
              </span>
            ))}
          </div>
        </div>

        {rows.length === 0 && (
          <p className="text-muted px-4 py-8 text-center text-sm">No tables match these filters.</p>
        )}

        {rows.map((row) => (
          <div
            key={row.id}
            className="border-line flex border-b last:border-b-0"
            style={{ height: ROW }}
          >
            {!hideLabels && (
              <div
                className="border-line bg-surface sticky left-0 z-10 flex flex-col justify-center border-r px-3"
                style={{ width: LABEL_W }}
              >
                {onSelectTable ? (
                  <button
                    type="button"
                    onClick={() => {
                      onSelectTable(row.id);
                    }}
                    className="text-ink truncate text-left text-[0.8rem] font-bold hover:underline"
                  >
                    {row.code}
                  </button>
                ) : (
                  <span className="text-ink truncate text-[0.8rem] font-bold">{row.code}</span>
                )}
                <span
                  className={cn(
                    "truncate text-[0.68rem]",
                    row.is_active ? "text-muted" : "text-slate-500",
                  )}
                >
                  {row.max_capacity} seats · {row.is_active ? row.section : "Inactive"}
                </span>
              </div>
            )}
            <div
              className={cn(
                "relative flex-1",
                !row.is_active &&
                  "bg-[repeating-linear-gradient(135deg,transparent,transparent_6px,rgb(148_163_184/0.12)_6px,rgb(148_163_184/0.12)_12px)]",
              )}
            >
              {ticks.map((t) => (
                <span
                  key={t}
                  aria-hidden="true"
                  className="border-line absolute inset-y-0 border-l border-dashed"
                  style={{ left: minutes(windowStart, t) * PX_PER_MIN }}
                />
              ))}
              {closures.map((c) => (
                <div
                  key={`c-${c.id}`}
                  title={`${c.online_only ? "Online booking block" : "Closed"} ${c.label}${c.reason ? ` · ${c.reason}` : ""}`}
                  aria-hidden="true"
                  className={cn(
                    "absolute inset-y-0",
                    c.online_only
                      ? "bg-amber-100/40 bg-[repeating-linear-gradient(90deg,transparent,transparent_8px,rgb(251_191_36/0.18)_8px,rgb(251_191_36/0.18)_10px)]"
                      : "bg-slate-200/70 bg-[repeating-linear-gradient(135deg,transparent,transparent_6px,rgb(100_116_139/0.18)_6px,rgb(100_116_139/0.18)_12px)]",
                  )}
                  style={position(c.starts_at, c.ends_at)}
                />
              ))}
              {onSelectGap &&
                row.is_active &&
                (row.gaps ?? []).map((gap) => {
                  const pos = position(gap.start_at, gap.end_at);
                  if (!gap.usable || !gap.first_start_at) {
                    return pos.width >= 24 ? (
                      <div
                        key={`g-${gap.start_at}`}
                        aria-hidden="true"
                        title={`${String(gap.minutes)} min free — too short to book`}
                        className="absolute top-4 bottom-4 rounded border border-dashed border-slate-300"
                        style={pos}
                      />
                    ) : null;
                  }
                  const first = gap.first_start_at;
                  return (
                    <button
                      key={`g-${gap.start_at}`}
                      type="button"
                      onClick={() => {
                        onSelectGap(row.id, first);
                      }}
                      title={`Free ${formatTime(gap.start_at, timeZone)}–${formatTime(gap.end_at, timeZone)} (${String(gap.minutes)} min). Click to book from ${formatTime(first, timeZone)}.`}
                      aria-label={`Book ${row.code} from ${formatTime(first, timeZone)}, free until ${formatTime(gap.end_at, timeZone)}`}
                      className="group/gap absolute top-2.5 bottom-2.5 flex items-center justify-center rounded-md border border-dashed border-emerald-300 bg-emerald-50/60 text-emerald-700 opacity-70 transition hover:opacity-100 focus-visible:opacity-100"
                      style={pos}
                    >
                      {pos.width >= 28 && (
                        <span className="flex items-center gap-0.5 text-[0.65rem] font-bold">
                          <Plus className="size-3" aria-hidden="true" />
                          {pos.width >= 90 && formatTime(first, timeZone)}
                        </span>
                      )}
                    </button>
                  );
                })}
              {row.items.map((item) => {
                if (item.kind === "block") {
                  const pos = position(item.start_at, item.end_at);
                  return (
                    <div
                      key={`b-${item.id}`}
                      title={`${BLOCK_REASON_LABEL[item.reason]} ${formatTime(item.start_at, timeZone)}–${formatTime(item.end_at, timeZone)}`}
                      className="absolute top-1.5 bottom-1.5 flex items-center gap-1 overflow-hidden rounded-md border border-red-300 bg-[repeating-linear-gradient(135deg,rgb(254_226_226),rgb(254_226_226)_6px,rgb(254_202_202)_6px,rgb(254_202_202)_12px)] px-2 text-[0.7rem] font-bold text-red-900"
                      style={pos}
                    >
                      <Wrench className="size-3 shrink-0" aria-hidden="true" />
                      <span className="truncate">{BLOCK_REASON_LABEL[item.reason]}</span>
                    </div>
                  );
                }
                const pos = position(item.start_at, item.end_at);
                const buffer = position(item.end_at, item.buffer_end_at);
                const style = RESERVATION_STATUS_STYLE[item.status];
                const Icon = style.icon;
                return (
                  <div key={`r-${item.id}`}>
                    {buffer.width > 6 && (
                      <div
                        aria-hidden="true"
                        title="Cleaning buffer"
                        className="absolute top-3 bottom-3 rounded-r-md border border-l-0 border-cyan-300 bg-[repeating-linear-gradient(135deg,rgb(207_250_254),rgb(207_250_254)_4px,rgb(165_243_252)_4px,rgb(165_243_252)_8px)]"
                        style={buffer}
                      />
                    )}
                    <button
                      type="button"
                      onClick={() => {
                        onSelectReservation(item.id);
                      }}
                      aria-label={`${item.reference}, ${guestName(item.customer_name)}, ${String(item.guest_count)} guests, ${formatTime(item.start_at, timeZone)} to ${formatTime(item.end_at, timeZone)}, ${style.label}${item.combination ? `, combined tables ${item.tables.join(" and ")}` : ""}`}
                      className={cn(
                        "absolute top-1.5 bottom-1.5 flex items-center gap-1 overflow-hidden rounded-md border px-2 text-left text-[0.7rem] font-semibold shadow-sm transition-shadow hover:shadow-md focus-visible:z-10",
                        style.bar,
                        item.overrun && "ring-2 ring-violet-500",
                      )}
                      style={pos}
                    >
                      <Icon className="size-3 shrink-0" aria-hidden="true" />
                      <span className="truncate">
                        {guestName(item.customer_name)} · {item.guest_count}
                      </span>
                      {item.combination && (
                        <Link2 className="size-3 shrink-0" aria-label="Combined tables" />
                      )}
                      {item.source === "walk_in" && (
                        <DoorOpen className="size-3 shrink-0" aria-label="Walk-in" />
                      )}
                    </button>
                  </div>
                );
              })}
              {showNow && (
                <span
                  aria-hidden="true"
                  className="absolute inset-y-0 z-10 w-0.5 bg-red-500"
                  style={{ left: nowOffset * PX_PER_MIN }}
                />
              )}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

export function TimelineLegend() {
  const entries = [
    { label: "Confirmed", cls: RESERVATION_STATUS_STYLE.confirmed.bar },
    { label: "Seated", cls: RESERVATION_STATUS_STYLE.checked_in.bar },
    { label: "Pending / hold", cls: RESERVATION_STATUS_STYLE.pending_approval.bar },
    { label: "Completed", cls: RESERVATION_STATUS_STYLE.completed.bar },
    { label: "Cleaning buffer", cls: "border-cyan-300 bg-cyan-100" },
    { label: "Blocked / maintenance", cls: "border-red-300 bg-red-100" },
    { label: "Free – click to book", cls: "border-dashed border-emerald-300 bg-emerald-50" },
    { label: "Closed", cls: "border-slate-300 bg-slate-200" },
    { label: "Online booking block", cls: "border-amber-300 bg-amber-100" },
  ];
  return (
    <ul className="text-muted flex flex-wrap gap-x-4 gap-y-1.5 text-[0.72rem]">
      {entries.map((e) => (
        <li key={e.label} className="flex items-center gap-1.5">
          <span aria-hidden="true" className={cn("size-3 rounded-sm border", e.cls)} />
          {e.label}
        </li>
      ))}
      <li className="flex items-center gap-1.5">
        <span aria-hidden="true" className="h-3 w-0.5 bg-red-500" />
        Now
      </li>
    </ul>
  );
}
