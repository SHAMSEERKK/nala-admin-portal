import {
  CalendarDays,
  CalendarX2,
  ChevronLeft,
  ChevronRight,
  Clock,
  RefreshCw,
  ShieldAlert,
  UserPlus,
  Users,
} from "lucide-react";
import type { ReactNode } from "react";
import { Link, useSearchParams } from "react-router";

import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { EmptyState } from "@/components/ui/EmptyState";
import { ErrorState, StatCard } from "@/components/ui/Misc";
import { PageHeader } from "@/components/ui/PageHeader";
import { fetchSlotOverview } from "@/features/dining/api/diningApi";
import { ListSkeleton } from "@/features/dining/components/config/ListSkeleton";
import { SeatsBar, SlotStatusBadge } from "@/features/dining/components/config/SlotStatusBadge";
import { useDiningQuery } from "@/features/dining/hooks/useDining";
import { useBranch } from "@/providers/branch-context";
import type { Permission } from "@/config/permissions";
import { useAllowed } from "@/providers/access-context";
import { cn } from "@/utils/cn";
import { addDays, formatDay, formatTime, localTime, todayIn } from "@/utils/datetime";

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function ActionLink({
  to,
  icon,
  children,
  label,
  tone = "default",
  allow,
}: {
  to: string;
  icon: ReactNode;
  children: ReactNode;
  label: string;
  tone?: "default" | "danger";
  allow?: Permission;
}) {
  const allowed = useAllowed(allow);
  if (!allowed) return null;
  return (
    <Link
      to={to}
      aria-label={label}
      className={cn(
        "rounded-control focus-visible:ring-brand-700/30 inline-flex h-8 items-center gap-1.5 px-2.5 text-xs font-semibold whitespace-nowrap outline-none focus-visible:ring-4",
        tone === "danger"
          ? "text-danger-700 hover:bg-danger-50"
          : "text-ink-soft border-line bg-surface hover:border-line-strong border",
      )}
    >
      {icon}
      {children}
    </Link>
  );
}

/** Per-slot seat occupancy for a day: booked vs total seats, with shortcuts to act. */
export function TimeSlotsPage() {
  const { activeBranch } = useBranch();
  const tz = activeBranch.timezone;
  const [params, setParams] = useSearchParams();
  const today = todayIn(tz);
  const requested = params.get("date");
  const date = requested && DATE_RE.test(requested) ? requested : today;

  const overview = useDiningQuery(["slot-overview", date], () => fetchSlotOverview(date), {
    refetchInterval: 30_000,
  });

  const go = (next: string) => {
    if (!DATE_RE.test(next)) return;
    setParams(next === today ? {} : { date: next }, { replace: true });
  };

  const slots = overview.data?.slots ?? [];
  const upcoming = slots.filter((s) => !s.passed);
  const openCount = upcoming.filter((s) => s.status === "open").length;
  const fullCount = slots.filter((s) => s.status !== "open").length;
  const peak = slots.reduce((max, s) => Math.max(max, s.booked_guests), 0);
  const updated = overview.dataUpdatedAt
    ? formatTime(new Date(overview.dataUpdatedAt).toISOString(), tz)
    : null;

  return (
    <>
      <PageHeader
        eyebrow="Table Management"
        title="Time Slots"
        description={`Booked seats per time slot at ${activeBranch.name}. Times are in ${tz}.`}
      />

      <Card className="mb-4 flex flex-wrap items-center gap-3 p-3">
        <div className="flex items-center gap-1">
          <button
            type="button"
            aria-label="Previous day"
            onClick={() => {
              go(addDays(date, -1));
            }}
            className="hover:bg-canvas focus-visible:ring-brand-700/30 grid size-10 place-items-center rounded-lg outline-none focus-visible:ring-4"
          >
            <ChevronLeft className="size-4" aria-hidden="true" />
          </button>
          <Button
            variant="secondary"
            disabled={date === today}
            onClick={() => {
              go(today);
            }}
          >
            Today
          </Button>
          <button
            type="button"
            aria-label="Next day"
            onClick={() => {
              go(addDays(date, 1));
            }}
            className="hover:bg-canvas focus-visible:ring-brand-700/30 grid size-10 place-items-center rounded-lg outline-none focus-visible:ring-4"
          >
            <ChevronRight className="size-4" aria-hidden="true" />
          </button>
        </div>
        <label className="flex items-center gap-2">
          <span className="sr-only">Date</span>
          <input
            type="date"
            value={date}
            onChange={(e) => {
              go(e.target.value);
            }}
            className="rounded-control bg-surface text-ink border-line-strong focus:border-brand-700 focus:ring-brand-700/15 h-10 border px-2.5 text-sm outline-none focus:ring-4"
          />
        </label>
        <h2 className="text-ink min-w-0 flex-1 basis-48 text-sm font-bold">
          {formatDay(date)}
          {date === today && (
            <span className="text-brand-700 ml-2 text-xs font-semibold">Today</span>
          )}
        </h2>
        <p aria-live="polite" className="text-muted flex items-center gap-1.5 text-xs">
          <RefreshCw
            className={cn("size-3.5", overview.isFetching && "animate-spin")}
            aria-hidden="true"
          />
          {updated ? `Updated ${updated} · refreshes every 30 s` : "Refreshes every 30 s"}
        </p>
      </Card>

      {overview.data && !overview.data.closed && slots.length > 0 && (
        <section aria-label="Day summary" className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
          <StatCard
            label="Total seats"
            value={overview.data.total_seats}
            icon={<Users className="size-4" aria-hidden="true" />}
          />
          <StatCard
            label="Peak booked"
            value={peak}
            hint="Most guests seated in one slot"
            tone="info"
            icon={<CalendarDays className="size-4" aria-hidden="true" />}
          />
          <StatCard
            label="Open slots left"
            value={openCount}
            tone="success"
            icon={<Clock className="size-4" aria-hidden="true" />}
          />
          <StatCard
            label="Full or overbooked"
            value={fullCount}
            tone={fullCount > 0 ? "warning" : "muted"}
            icon={<ShieldAlert className="size-4" aria-hidden="true" />}
          />
        </section>
      )}

      <Card className="overflow-hidden">
        {overview.isPending ? (
          <ListSkeleton rows={6} label="Loading time slots" />
        ) : overview.isError ? (
          <div className="p-5">
            <ErrorState
              message="We couldn't load the time slots."
              onRetry={() => void overview.refetch()}
            />
          </div>
        ) : overview.data.closed ? (
          <EmptyState
            icon={CalendarX2}
            title="Closed on this day"
            description="The restaurant has no opening hours on this date. Change it under Booking Settings."
            className="py-14"
          />
        ) : slots.length === 0 ? (
          <EmptyState
            icon={Clock}
            title="No time slots"
            description="No bookable slots were found for this date."
            className="py-14"
          />
        ) : (
          <div className="relative overflow-x-auto">
            <table className="w-full min-w-[760px] text-left text-sm">
              <caption className="sr-only">Time slots for {formatDay(date)}</caption>
              <thead className="bg-surface-muted text-muted border-line border-b text-xs">
                <tr>
                  <th scope="col" className="px-5 py-3 font-semibold">
                    Time slot
                  </th>
                  <th scope="col" className="px-3 py-3 font-semibold">
                    Booked / total
                  </th>
                  <th scope="col" className="px-3 py-3 text-right font-semibold">
                    Bookings
                  </th>
                  <th scope="col" className="px-3 py-3 font-semibold">
                    Status
                  </th>
                  <th scope="col" className="px-5 py-3 text-right font-semibold">
                    Actions
                  </th>
                </tr>
              </thead>
              <tbody className="divide-line divide-y">
                {slots.map((slot) => {
                  const range = `${formatTime(slot.start_at, tz)} – ${formatTime(slot.end_at, tz)}`;
                  const start = encodeURIComponent(slot.start_at);
                  return (
                    <tr
                      key={slot.start_at}
                      className={cn("hover:bg-surface-muted", slot.passed && "opacity-55")}
                    >
                      <th
                        scope="row"
                        className="text-ink px-5 py-3 font-semibold whitespace-nowrap tabular-nums"
                      >
                        {range}
                        {slot.passed && (
                          <span className="text-muted ml-2 text-xs font-normal">Passed</span>
                        )}
                      </th>
                      <td className="px-3 py-3">
                        <div className="flex items-center gap-3">
                          <span className="text-ink w-24 font-semibold tabular-nums">
                            {slot.booked_guests} / {slot.total_seats}{" "}
                            <span className="text-muted font-normal">seats</span>
                          </span>
                          <SeatsBar
                            booked={slot.booked_guests}
                            total={slot.total_seats}
                            status={slot.status}
                          />
                        </div>
                      </td>
                      <td className="text-ink-soft px-3 py-3 text-right tabular-nums">
                        {slot.reservations}
                      </td>
                      <td className="px-3 py-3">
                        <SlotStatusBadge status={slot.status} />
                      </td>
                      <td className="px-5 py-2">
                        <div className="flex justify-end gap-1.5">
                          <ActionLink
                            to={`/reservations/all?date=${date}&time=${localTime(slot.start_at, tz)}`}
                            label={`View guests ${range}`}
                            icon={<Users className="size-3.5" aria-hidden="true" />}
                          >
                            View guests
                          </ActionLink>
                          {!slot.passed && (
                            <ActionLink
                              allow="dining.create_reservations"
                              to={`/reservations/all?new=1&start=${start}`}
                              label={`Manual add ${range}`}
                              icon={<UserPlus className="size-3.5" aria-hidden="true" />}
                            >
                              Manual add
                            </ActionLink>
                          )}
                          {!slot.passed && slot.status !== "open" && (
                            <ActionLink
                              allow="dining.confirm_reservations"
                              to={`/reservations/all?new=1&override=1&start=${start}`}
                              label={`Force override ${range}`}
                              tone="danger"
                              icon={<ShieldAlert className="size-3.5" aria-hidden="true" />}
                            >
                              Force override
                            </ActionLink>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </>
  );
}
