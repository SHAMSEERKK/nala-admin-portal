import { Globe, Link2 } from "lucide-react";

import { TableStateBadge } from "@/features/dining/components/StatusBadges";
import { guestName, TABLE_STATE_STYLE } from "@/features/dining/statusStyles";
import type { TableWithState } from "@/features/dining/types";
import { formatTime } from "@/utils/datetime";
import { cn } from "@/utils/cn";

/** Visual seats around a table, by shape and capacity (max 12 drawn). */
export function SeatGlyph({
  shape,
  seats,
  className,
}: {
  shape: TableWithState["shape"];
  seats: number;
  className?: string;
}) {
  const n = Math.min(12, seats);
  const round = shape === "round" || shape === "oval";
  const dots = Array.from({ length: n }, (_, i) => {
    const angle = (i / n) * Math.PI * 2 - Math.PI / 2;
    return { x: 50 + Math.cos(angle) * 40, y: 50 + Math.sin(angle) * 40 };
  });
  return (
    <svg viewBox="0 0 100 100" aria-hidden="true" className={cn("size-14", className)}>
      {dots.map((d, i) => (
        <circle key={i} cx={d.x} cy={d.y} r={6} className="fill-current opacity-40" />
      ))}
      {round ? (
        <ellipse
          cx="50"
          cy="50"
          rx={shape === "oval" ? 30 : 24}
          ry="24"
          className="fill-white stroke-current"
          strokeWidth="3"
        />
      ) : (
        <rect
          x={shape === "rectangle" || shape === "booth" ? 18 : 26}
          y="28"
          width={shape === "rectangle" || shape === "booth" ? 64 : 48}
          height="44"
          rx={shape === "booth" ? 14 : 6}
          className="fill-white stroke-current"
          strokeWidth="3"
        />
      )}
    </svg>
  );
}

export function TableCard({
  table,
  timeZone,
  onOpen,
  compact = false,
}: {
  table: TableWithState;
  timeZone: string;
  onOpen: (id: string) => void;
  compact?: boolean;
}) {
  const style = TABLE_STATE_STYLE[table.state];
  const current = table.current_reservation;
  const next = table.next_reservation;
  return (
    <button
      type="button"
      onClick={() => {
        onOpen(table.id);
      }}
      aria-label={`Table ${table.code}, ${String(table.max_capacity)} seats, ${style.label}`}
      className={cn(
        "group flex w-full flex-col rounded-xl border-2 bg-white p-3 text-left transition-shadow hover:shadow-md",
        style.card,
      )}
    >
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="text-ink text-base leading-tight font-extrabold">{table.code}</p>
          <p className="text-muted truncate text-[0.7rem]">{table.name || table.section.name}</p>
        </div>
        <SeatGlyph
          shape={table.shape}
          seats={table.max_capacity}
          className={cn("shrink-0 text-slate-500", compact && "size-10")}
        />
      </div>
      <div className="mt-1 flex flex-wrap items-center gap-1.5">
        <TableStateBadge state={table.state} />
        <span className="text-ink-soft text-[0.7rem] font-semibold">
          {table.min_capacity > 1 ? `${String(table.min_capacity)}–` : ""}
          {table.max_capacity} seats
        </span>
      </div>
      {!compact && (
        <div className="text-ink-soft mt-2 space-y-0.5 text-[0.72rem]">
          {current && (
            <p className="truncate">
              <span className="font-semibold">Now:</span> {guestName(current.customer_name)} ·{" "}
              {current.guest_count} guests · {formatTime(current.start_at, timeZone)}–
              {formatTime(current.end_at, timeZone)}
              {table.overrun && <span className="font-bold text-violet-700"> · over time</span>}
              {table.next_conflict && (
                <span className="font-bold text-violet-700"> · next booking waiting</span>
              )}
            </p>
          )}
          {table.block && (
            <p className="truncate text-red-800">
              Blocked until {formatTime(table.block.ends_at, timeZone)}
            </p>
          )}
          {table.state !== "inactive" && (table.release_at || table.free_until) && (
            <p className="truncate font-semibold">
              {table.state === "available"
                ? `Free until ${formatTime(table.free_until ?? "", timeZone)}`
                : `Free from ${formatTime(table.release_at ?? "", timeZone)}`}
            </p>
          )}
          {next ? (
            <p className="truncate">
              <span className="font-semibold">Next:</span> {formatTime(next.start_at, timeZone)} ·{" "}
              {next.guest_count} guests
            </p>
          ) : (
            <p className="text-muted">No upcoming bookings</p>
          )}
          <p className="text-muted flex items-center gap-2 pt-0.5">
            <span className="truncate">{table.section.name}</span>
            {table.online_booking_enabled && (
              <Globe className="size-3" aria-label="Online booking" />
            )}
            {table.combinable && <Link2 className="size-3" aria-label="Combinable" />}
          </p>
        </div>
      )}
    </button>
  );
}
