import {
  Armchair,
  CalendarClock,
  CalendarDays,
  DoorOpen,
  Gauge,
  Sparkles,
  Users,
} from "lucide-react";
import { Link } from "react-router";

import { Card, CardHeader } from "@/components/ui/Card";
import { EmptyState } from "@/components/ui/EmptyState";
import { Skeleton } from "@/components/ui/Misc";
import { fetchReservations, fetchStats } from "@/features/dining/api/diningApi";
import { ReservationStatusBadge } from "@/features/dining/components/StatusBadges";
import { useDiningQuery } from "@/features/dining/hooks/useDining";
import { guestName, TABLE_STATE_STYLE } from "@/features/dining/statusStyles";
import type { TableState } from "@/features/dining/types";
import { useBranch } from "@/providers/branch-context";
import { cn } from "@/utils/cn";
import { formatTime, todayIn } from "@/utils/datetime";

const STATE_ORDER: TableState[] = [
  "available",
  "reserved",
  "occupied",
  "pending",
  "cleaning",
  "blocked",
  "inactive",
];

function Metric({
  icon: Icon,
  label,
  value,
  hint,
}: {
  icon: typeof Users;
  label: string;
  value: string | number;
  hint?: string;
}) {
  return (
    <div className="border-line bg-surface rounded-xl border p-3.5">
      <p className="text-muted flex items-center gap-1.5 text-[0.7rem] font-bold tracking-wider uppercase">
        <Icon className="size-3.5" aria-hidden="true" />
        {label}
      </p>
      <p className="text-ink mt-1 text-2xl leading-none font-extrabold tabular-nums">{value}</p>
      {hint && <p className="text-muted mt-1 text-[0.72rem]">{hint}</p>}
    </div>
  );
}

/**
 * Live dining figures for the active branch (same engine as the Tables / Timeline pages).
 * Current occupancy (table states now) is kept separate from future reservations.
 */
export function DiningOverview() {
  const stats = useDiningQuery(["stats"], () => fetchStats(), { refetchInterval: 30_000 });

  if (stats.isPending) return <Skeleton className="h-44 w-full" />;
  if (stats.isError) return null; // no dining permission or module unavailable
  const { tables, today, upcoming_window: soon } = stats.data;

  return (
    <Card>
      <CardHeader
        title="Dining today"
        description={
          today.closed
            ? "Closed today"
            : `${String(today.reservations)} reservations · ${String(today.covers)} covers`
        }
        action={
          <Link to="/tables/all" className="text-brand-700 text-xs font-semibold hover:underline">
            Open tables
          </Link>
        }
      />
      <div className="space-y-4 p-5">
        <div>
          <p className="text-muted mb-2 text-[0.7rem] font-bold tracking-wider uppercase">
            Tables right now · {tables.active} active
          </p>
          <ul className="flex flex-wrap gap-2" aria-label="Current table status">
            {STATE_ORDER.filter((s) => tables.by_state[s] > 0 || s === "available").map((s) => {
              const style = TABLE_STATE_STYLE[s];
              return (
                <li
                  key={s}
                  className={cn(
                    "flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-semibold ring-1 ring-inset",
                    style.badge,
                  )}
                >
                  <style.icon className="size-3.5" aria-hidden="true" />
                  {style.label}
                  <span className="tabular-nums">{tables.by_state[s]}</span>
                </li>
              );
            })}
          </ul>
        </div>
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-3">
          <Metric
            icon={CalendarClock}
            label="Upcoming today"
            value={today.upcoming}
            hint={`${String(soon.reservations)} in the next ${String(soon.hours)} h`}
          />
          <Metric
            icon={Armchair}
            label="Free now, booked soon"
            value={soon.free_now_reserved_soon}
            hint={`Booking within ${String(soon.hours)} h`}
          />
          <Metric icon={DoorOpen} label="Walk-ins today" value={today.walk_ins} />
          <Metric icon={Users} label="Seated now" value={today.checked_in} />
          <Metric
            icon={Sparkles}
            label="Open booking times"
            value={today.booking_opportunities}
            hint="Still bookable today (2 guests)"
          />
          <Metric
            icon={Gauge}
            label="Utilisation"
            value={`${String(today.utilization_percent)}%`}
            hint="Booked table time / open table time"
          />
        </div>
      </div>
    </Card>
  );
}

export function UpcomingReservations() {
  const { activeBranch } = useBranch();
  const tz = activeBranch.timezone;
  const today = todayIn(tz);
  const query = useDiningQuery(
    ["reservations", "dashboard-upcoming", today],
    () =>
      fetchReservations({
        date_from: today,
        date_to: today,
        status: "confirmed,pending_approval,checked_in",
        ordering: "start_at",
        page_size: 6,
      }),
    { refetchInterval: 60_000 },
  );
  return (
    <Card>
      <CardHeader
        title="Upcoming Reservations"
        description="Today's dining schedule"
        action={
          <Link
            to="/reservations/today"
            className="text-brand-700 text-xs font-semibold hover:underline"
          >
            View all
          </Link>
        }
      />
      {query.isPending ? (
        <div className="space-y-2 p-5 pt-0">
          <Skeleton className="h-10 w-full" />
          <Skeleton className="h-10 w-full" />
        </div>
      ) : query.isError || query.data.results.length === 0 ? (
        <EmptyState
          icon={CalendarDays}
          title="No reservations today"
          description="Confirmed bookings for today will be listed here."
        />
      ) : (
        <ul className="divide-line divide-y px-5 pb-3">
          {query.data.results.map((r) => (
            <li key={r.id} className="flex items-center gap-3 py-2.5 text-sm">
              <span className="text-ink w-24 shrink-0 font-bold tabular-nums">
                {formatTime(r.start_at, tz)}–{formatTime(r.end_at, tz)}
              </span>
              <Link
                to={`?reservation=${r.id}`}
                className="text-ink min-w-0 flex-1 truncate font-semibold hover:underline"
              >
                {guestName(r.customer_name)}
                <span className="text-muted font-normal">
                  {" "}
                  · {r.guest_count} guests
                  {r.tables.length ? ` · ${r.tables.map((t) => t.code).join("+")}` : ""}
                </span>
              </Link>
              <ReservationStatusBadge status={r.status} />
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}
