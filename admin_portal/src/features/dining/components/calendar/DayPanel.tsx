import {
  Ban,
  CalendarClock,
  CalendarX2,
  Globe,
  Moon,
  PartyPopper,
  RotateCcw,
  Trash2,
} from "lucide-react";
import { useState, type ReactNode } from "react";

import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { ErrorState, Skeleton } from "@/components/ui/Misc";
import { Overlay } from "@/components/ui/Overlay";
import { cancelClosure, fetchCalendarDay } from "@/features/dining/api/diningApi";
import { ClosureDialog } from "@/features/dining/components/calendar/ClosureDialog";
import { SourceChip } from "@/features/dining/components/calendar/MonthGrid";
import {
  OverrideDialog,
  type OverrideRequest,
} from "@/features/dining/components/calendar/OverrideDialog";
import { ScheduleConflictRows } from "@/features/dining/components/config/ScheduleConflictDialog";
import { SOURCE_LABEL } from "@/features/dining/components/config/schedule-utils";
import { useDiningMutation, useDiningQuery } from "@/features/dining/hooks/useDining";
import type { ClosureKind, ScheduleClosureItem } from "@/features/dining/types";
import { useAccess } from "@/providers/access-context";
import { formatDay, localTime } from "@/utils/datetime";

function Stat({ label, value }: { label: string; value: number }) {
  return (
    <div className="bg-canvas rounded-lg px-3 py-2">
      <p className="text-ink text-lg leading-tight font-extrabold">{value}</p>
      <p className="text-muted text-[0.68rem] font-semibold">{label}</p>
    </div>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="space-y-2">
      <h3 className="text-muted text-[0.68rem] font-bold tracking-wide uppercase">{title}</h3>
      {children}
    </section>
  );
}

export function DayPanel({ date, today }: { date: string; today: string }) {
  const canEdit = useAccess().can("dining.manage_booking_settings");
  const day = useDiningQuery(["calendar-day", date], () => fetchCalendarDay(date));
  const [override, setOverride] = useState<OverrideRequest | null>(null);
  const [closureKind, setClosureKind] = useState<ClosureKind | null>(null);
  const [cancelling, setCancelling] = useState<ScheduleClosureItem | null>(null);
  const cancel = useDiningMutation((id: string) => cancelClosure(id), {
    success: "Closure removed",
    onSuccess: () => {
      setCancelling(null);
    },
  });

  if (day.isPending) {
    return (
      <Card className="space-y-3 p-5" role="status" aria-label="Loading day">
        <Skeleton className="h-6 w-2/3" />
        <Skeleton className="h-20 w-full" />
        <Skeleton className="h-32 w-full" />
      </Card>
    );
  }
  if (day.isError) {
    return (
      <Card className="p-5">
        <ErrorState message="We couldn't load this date." onRetry={() => void day.refetch()} />
      </Card>
    );
  }

  const d = day.data;
  const tz = d.timezone;
  const past = d.is_past;
  const overridden =
    d.source === "special_hours" || d.source === "holiday" || d.source === "closed";
  const currentPeriods = d.periods.map((p) => ({
    opens: localTime(p.starts_at, tz),
    closes: localTime(p.ends_at, tz),
  }));

  return (
    <Card
      role="region"
      className="divide-line divide-y"
      aria-label={`Details for ${formatDay(date)}`}
    >
      <div className="space-y-2 p-5">
        <h2 className="text-ink text-base font-bold">{formatDay(date)}</h2>
        <div className="flex flex-wrap items-center gap-2">
          <SourceChip source={d.source} />
          <span className="text-muted text-xs">{SOURCE_LABEL[d.source]}</span>
        </div>
        {d.note && <p className="text-ink-soft text-sm">{d.note}</p>}
      </div>

      <div className="space-y-5 p-5">
        <Section title="Effective hours">
          {d.periods.length === 0 ? (
            <p className="text-ink-soft text-sm">Closed all day.</p>
          ) : (
            <ul className="space-y-1">
              {d.periods.map((p) => (
                <li
                  key={p.starts_at}
                  className="text-ink flex items-center gap-2 text-sm font-semibold"
                >
                  <CalendarClock className="text-muted size-4" aria-hidden="true" />
                  {p.label}
                  {p.ends_next_day && (
                    <span className="text-info-700 inline-flex items-center gap-1 text-xs font-medium">
                      <Moon className="size-3" aria-hidden="true" /> next day
                    </span>
                  )}
                </li>
              ))}
            </ul>
          )}
        </Section>

        {d.closures.length > 0 && (
          <Section title="Closures & booking blocks">
            <ul className="space-y-1.5">
              {d.closures.map((c) => (
                <li
                  key={c.id}
                  className="border-line flex items-center gap-2 rounded-lg border px-3 py-2"
                >
                  {c.online_only ? (
                    <Globe className="text-info-700 size-4 shrink-0" aria-hidden="true" />
                  ) : (
                    <Ban className="size-4 shrink-0 text-red-700" aria-hidden="true" />
                  )}
                  <div className="min-w-0 flex-1">
                    <p className="text-ink text-sm font-semibold">
                      {c.label} · {c.online_only ? "Online booking block" : "Closed"}
                    </p>
                    {c.reason && <p className="text-muted truncate text-xs">{c.reason}</p>}
                  </div>
                  {!past && canEdit && (
                    <button
                      type="button"
                      aria-label={`Remove closure ${c.label}`}
                      className="text-danger-700 hover:bg-danger-50 grid size-8 place-items-center rounded-lg"
                      onClick={() => {
                        setCancelling(c);
                      }}
                    >
                      <Trash2 className="size-4" aria-hidden="true" />
                    </button>
                  )}
                </li>
              ))}
            </ul>
          </Section>
        )}

        {d.segments.some((s) => s.rule_name) && (
          <Section title="Booking rules">
            <ul className="space-y-1">
              {d.segments
                .filter((s) => s.rule_name)
                .map((s) => (
                  <li key={s.starts_at} className="text-ink-soft text-sm">
                    <span className="text-ink font-semibold">{s.rule_name}</span> · {s.label} ·
                    every {s.slot_interval_minutes} min · {s.default_duration_minutes} min dining
                  </li>
                ))}
            </ul>
          </Section>
        )}

        <Section title="Reservations">
          <div className="grid grid-cols-3 gap-2">
            <Stat label="Bookings" value={d.reservation_count} />
            <Stat label="Covers" value={d.covers} />
            <Stat label="Walk-ins" value={d.walk_ins} />
          </div>
        </Section>

        {d.conflicts.length > 0 && (
          <Section title={`Conflicts (${String(d.conflicts.length)})`}>
            <p className="text-warning-700 text-xs">
              These upcoming reservations fall outside the effective hours.
            </p>
            <ScheduleConflictRows conflicts={d.conflicts} />
          </Section>
        )}
      </div>

      <div className="space-y-2 p-5">
        <h3 className="text-muted text-[0.68rem] font-bold tracking-wide uppercase">Actions</h3>
        {past || !canEdit ? (
          <p className="text-muted text-sm">
            {past ? "Past dates can't be changed." : "You can view the schedule but not change it."}
          </p>
        ) : (
          <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-1 xl:grid-cols-2">
            <Button
              variant="secondary"
              icon={<CalendarClock className="size-4" aria-hidden="true" />}
              onClick={() => {
                setOverride({ action: "special_hours", periods: currentPeriods });
              }}
            >
              Edit hours for this date
            </Button>
            <Button
              variant="secondary"
              icon={<CalendarX2 className="size-4" aria-hidden="true" />}
              onClick={() => {
                setOverride({ action: "close", periods: [] });
              }}
            >
              Close restaurant
            </Button>
            <Button
              variant="secondary"
              icon={<PartyPopper className="size-4" aria-hidden="true" />}
              onClick={() => {
                setOverride({ action: "holiday", periods: [] });
              }}
            >
              Mark holiday
            </Button>
            <Button
              variant="secondary"
              icon={<Ban className="size-4" aria-hidden="true" />}
              onClick={() => {
                setClosureKind("partial_closure");
              }}
            >
              Add partial-day closure
            </Button>
            <Button
              variant="secondary"
              icon={<Globe className="size-4" aria-hidden="true" />}
              onClick={() => {
                setClosureKind("booking_block");
              }}
            >
              Add online booking block
            </Button>
            {overridden && (
              <Button
                variant="secondary"
                icon={<RotateCcw className="size-4" aria-hidden="true" />}
                onClick={() => {
                  setOverride({ action: "restore", periods: [] });
                }}
              >
                Restore regular schedule
              </Button>
            )}
          </div>
        )}
      </div>

      <OverrideDialog
        request={override}
        date={date}
        weekday={d.weekday}
        minDate={today}
        onClose={() => {
          setOverride(null);
        }}
      />
      <ClosureDialog
        kind={closureKind}
        date={date}
        weekday={d.weekday}
        minDate={today}
        onClose={() => {
          setClosureKind(null);
        }}
      />
      <Overlay
        open={cancelling !== null}
        onClose={() => {
          setCancelling(null);
        }}
        size="sm"
        title="Remove this closure?"
        description={cancelling ? `${cancelling.label} on ${formatDay(date)}` : undefined}
        footer={
          <>
            <Button
              variant="secondary"
              onClick={() => {
                setCancelling(null);
              }}
            >
              Keep
            </Button>
            <Button
              loading={cancel.isPending}
              onClick={() => {
                if (cancelling) cancel.mutate(cancelling.id);
              }}
            >
              Remove closure
            </Button>
          </>
        }
      >
        <p className="text-ink-soft text-sm">
          The time becomes bookable again according to the opening hours.
        </p>
      </Overlay>
    </Card>
  );
}
