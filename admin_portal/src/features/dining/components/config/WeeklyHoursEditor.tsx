import { CalendarCheck, Copy, CopyCheck, Moon, Plus, X } from "lucide-react";
import { useState, type SyntheticEvent } from "react";

import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Card, CardHeader } from "@/components/ui/Card";
import { ErrorState, Skeleton } from "@/components/ui/Misc";
import { Overlay } from "@/components/ui/Overlay";
import { fetchWeeklyHours, saveWeeklyHours } from "@/features/dining/api/diningApi";
import { FormAlert } from "@/features/dining/components/config/FormAlert";
import { IconButton } from "@/features/dining/components/config/IconButton";
import { ScheduleConflictDialog } from "@/features/dining/components/config/ScheduleConflictDialog";
import {
  isOvernight,
  newKey,
  periodsError,
  scheduleConflicts,
  timeInputClass,
  WEEKDAYS,
  type DraftPeriod,
} from "@/features/dining/components/config/schedule-utils";
import { hhmm } from "@/features/dining/components/config/form-utils";
import { useDiningMutation, useDiningQuery } from "@/features/dining/hooks/useDining";
import type { OperatingPeriod, ScheduleConflict, ScheduleImpact } from "@/features/dining/types";
import type { ApiError } from "@/services/api-error";
import { cn } from "@/utils/cn";

type Week = DraftPeriod[][];

function toWeek(periods: OperatingPeriod[]): Week {
  const week: Week = WEEKDAYS.map(() => []);
  for (const p of [...periods].sort((a, b) => a.opens_at.localeCompare(b.opens_at))) {
    week[p.weekday]?.push({ key: newKey(), opens: hhmm(p.opens_at), closes: hhmm(p.closes_at) });
  }
  return week;
}

function serialise(week: Week): string {
  return JSON.stringify(week.map((day) => day.map((p) => [p.opens, p.closes])));
}

function toPeriods(week: Week): OperatingPeriod[] {
  return week.flatMap((day, weekday) =>
    day.map((p) => ({ weekday, opens_at: p.opens, closes_at: p.closes })),
  );
}

function copyPeriods(periods: DraftPeriod[]): DraftPeriod[] {
  return periods.map((p) => ({ ...p, key: newKey() }));
}

const DEFAULT_PERIOD = { opens: "09:00", closes: "22:00" };

function DayToggle({
  dayName,
  open,
  onChange,
}: {
  dayName: string;
  open: boolean;
  onChange: (open: boolean) => void;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={open}
      aria-label={`${dayName} open`}
      onClick={() => {
        onChange(!open);
      }}
      className={cn(
        "focus-visible:ring-brand-700/30 relative h-6 w-11 shrink-0 rounded-full transition-colors outline-none focus-visible:ring-4",
        open ? "bg-brand-700" : "bg-line-strong",
      )}
    >
      <span
        className={cn(
          "absolute top-0.5 left-0.5 size-5 rounded-full bg-white shadow transition-transform",
          open && "translate-x-5",
        )}
      />
    </button>
  );
}

function CopyDialog({
  source,
  onClose,
  onCopy,
}: {
  source: number | null;
  onClose: () => void;
  onCopy: (targets: number[]) => void;
}) {
  const [targets, setTargets] = useState<number[]>([]);
  const sourceName = source === null ? "" : (WEEKDAYS[source] ?? "");
  return (
    <Overlay
      open={source !== null}
      onClose={onClose}
      size="sm"
      title={`Copy ${sourceName} hours`}
      description="The selected days get exactly the same periods. Save to apply."
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button
            disabled={targets.length === 0}
            onClick={() => {
              onCopy(targets);
              setTargets([]);
            }}
          >
            Copy to {targets.length || ""} day{targets.length === 1 ? "" : "s"}
          </Button>
        </>
      }
    >
      <fieldset>
        <legend className="sr-only">Copy to</legend>
        <ul className="grid grid-cols-2 gap-2">
          {WEEKDAYS.map((name, day) =>
            day === source ? null : (
              <li key={name}>
                <label className="border-line hover:border-line-strong flex cursor-pointer items-center gap-2 rounded-lg border px-3 py-2 text-sm">
                  <input
                    type="checkbox"
                    className="accent-brand-700 size-4"
                    checked={targets.includes(day)}
                    onChange={(e) => {
                      const checked = e.target.checked;
                      setTargets((t) => (checked ? [...t, day] : t.filter((d) => d !== day)));
                    }}
                  />
                  {name}
                </label>
              </li>
            ),
          )}
        </ul>
      </fieldset>
    </Overlay>
  );
}

function HoursEditor({ initial }: { initial: OperatingPeriod[] }) {
  const [baseline, setBaseline] = useState(() => toWeek(initial));
  const [week, setWeek] = useState<Week>(baseline);
  const [remembered, setRemembered] = useState<Record<number, DraftPeriod[]>>({});
  const [showErrors, setShowErrors] = useState(false);
  const [serverError, setServerError] = useState<ApiError | null>(null);
  const [copySource, setCopySource] = useState<number | null>(null);
  const [preview, setPreview] = useState<ScheduleImpact | null>(null);
  const [conflicts, setConflicts] = useState<ScheduleConflict[]>([]);

  const dirty = serialise(week) !== serialise(baseline);
  const dayErrors = week.map((day) => periodsError(day));
  const hasErrors = dayErrors.some(Boolean);

  const check = useDiningMutation((periods: OperatingPeriod[]) => saveWeeklyHours(periods, true), {
    toastError: false,
    onSuccess: (impact) => {
      if (impact.conflict_count > 0) {
        setPreview(null);
        setConflicts(impact.conflicts);
      } else {
        setConflicts([]);
        setPreview(impact);
      }
    },
    onError: setServerError,
  });

  const save = useDiningMutation((periods: OperatingPeriod[]) => saveWeeklyHours(periods), {
    success: "Weekly schedule saved",
    toastError: false,
    onSuccess: (result) => {
      const saved = toWeek(result.periods ?? toPeriods(week));
      setBaseline(saved);
      setWeek(saved);
      setPreview(null);
    },
    onError: (error) => {
      setPreview(null);
      const found = scheduleConflicts(error);
      if (found.length > 0) setConflicts(found);
      else setServerError(error);
    },
  });

  const update = (day: number, fn: (periods: DraftPeriod[]) => DraftPeriod[]) => {
    setWeek((w) => w.map((periods, i) => (i === day ? fn(periods) : periods)));
  };

  const setOpen = (day: number, open: boolean) => {
    const current = week[day] ?? [];
    if (!open) {
      setRemembered((r) => ({ ...r, [day]: current }));
      update(day, () => []);
    } else {
      const restore = remembered[day];
      update(day, () =>
        restore && restore.length > 0
          ? copyPeriods(restore)
          : [{ key: newKey(), ...DEFAULT_PERIOD }],
      );
    }
  };

  const copyTo = (source: number, targets: number[]) => {
    const periods = week[source] ?? [];
    setWeek((w) => w.map((day, i) => (targets.includes(i) ? copyPeriods(periods) : day)));
  };

  const runCheck = () => {
    setServerError(null);
    check.mutate(toPeriods(week));
  };

  const submit = (event: SyntheticEvent) => {
    event.preventDefault();
    if (check.isPending || save.isPending || !dirty) return;
    setShowErrors(true);
    if (hasErrors) return;
    runCheck();
  };

  return (
    <form noValidate onSubmit={submit} className="px-5 pt-4 pb-5">
      <FormAlert error={serverError} className="mb-4" />
      {showErrors && hasErrors && (
        <p role="alert" className="text-danger-700 mb-4 text-sm font-medium">
          Fix the highlighted days before saving.
        </p>
      )}
      <ul className="divide-line divide-y">
        {WEEKDAYS.map((dayName, day) => {
          const periods = week[day] ?? [];
          const open = periods.length > 0;
          const error = showErrors ? dayErrors[day] : null;
          return (
            <li
              key={dayName}
              aria-label={dayName}
              className={cn(
                "flex flex-col gap-3 py-3.5 lg:flex-row lg:items-start",
                error && "bg-danger-50/40 -mx-2 rounded-lg px-2",
              )}
            >
              <div className="flex items-center gap-3 lg:w-44 lg:pt-2">
                <DayToggle
                  dayName={dayName}
                  open={open}
                  onChange={(value) => {
                    setOpen(day, value);
                  }}
                />
                <span className="text-ink text-sm font-semibold">{dayName}</span>
                {!open && <Badge>Closed</Badge>}
              </div>
              <div className="min-w-0 flex-1 space-y-2">
                {periods.map((period, index) => {
                  const label = `${dayName} period ${String(index + 1)}`;
                  return (
                    <div key={period.key} className="flex flex-wrap items-center gap-2">
                      <input
                        type="time"
                        aria-label={`${label} opens`}
                        value={period.opens}
                        className={cn(timeInputClass, "max-w-[8.5rem]")}
                        onChange={(e) => {
                          const value = e.target.value;
                          update(day, (ps) =>
                            ps.map((p) => (p.key === period.key ? { ...p, opens: value } : p)),
                          );
                        }}
                      />
                      <span className="text-muted text-xs" aria-hidden="true">
                        to
                      </span>
                      <input
                        type="time"
                        aria-label={`${label} closes`}
                        value={period.closes}
                        className={cn(timeInputClass, "max-w-[8.5rem]")}
                        onChange={(e) => {
                          const value = e.target.value;
                          update(day, (ps) =>
                            ps.map((p) => (p.key === period.key ? { ...p, closes: value } : p)),
                          );
                        }}
                      />
                      {isOvernight(period) && (
                        <Badge tone="info">
                          <Moon className="size-3" aria-hidden="true" />
                          Ends after midnight
                        </Badge>
                      )}
                      <IconButton
                        label={`Remove ${label}`}
                        tone="danger"
                        onClick={() => {
                          update(day, (ps) => ps.filter((p) => p.key !== period.key));
                        }}
                      >
                        <X className="size-4" aria-hidden="true" />
                      </IconButton>
                    </div>
                  );
                })}
                {error && (
                  <p role="alert" className="text-danger-700 text-xs font-medium">
                    {error}
                  </p>
                )}
                <div className="flex flex-wrap items-center gap-1">
                  <Button
                    variant="ghost"
                    className="h-8 px-2 text-xs"
                    aria-label={`Add period to ${dayName}`}
                    icon={<Plus className="size-3.5" aria-hidden="true" />}
                    onClick={() => {
                      update(day, (ps) => [
                        ...ps,
                        ps.length === 0
                          ? { key: newKey(), ...DEFAULT_PERIOD }
                          : { key: newKey(), opens: "18:00", closes: "22:00" },
                      ]);
                    }}
                  >
                    Add period
                  </Button>
                  <Button
                    variant="ghost"
                    className="h-8 px-2 text-xs"
                    aria-label={`Copy ${dayName} to other days`}
                    icon={<Copy className="size-3.5" aria-hidden="true" />}
                    onClick={() => {
                      setCopySource(day);
                    }}
                  >
                    Copy to…
                  </Button>
                  <Button
                    variant="ghost"
                    className="h-8 px-2 text-xs"
                    aria-label={`Copy ${dayName} to all days`}
                    icon={<CopyCheck className="size-3.5" aria-hidden="true" />}
                    onClick={() => {
                      copyTo(
                        day,
                        WEEKDAYS.map((_, i) => i).filter((i) => i !== day),
                      );
                    }}
                  >
                    Copy to all days
                  </Button>
                </div>
              </div>
            </li>
          );
        })}
      </ul>
      <div className="border-line mt-2 flex flex-wrap items-center justify-end gap-3 border-t pt-4">
        <p aria-live="polite" className="text-warning-700 mr-auto text-xs font-semibold">
          {dirty ? "Unsaved changes" : ""}
        </p>
        <Button
          variant="secondary"
          disabled={!dirty || save.isPending || check.isPending}
          onClick={() => {
            setWeek(baseline);
            setShowErrors(false);
            setServerError(null);
          }}
        >
          Discard
        </Button>
        <Button type="submit" loading={check.isPending} disabled={!dirty}>
          Save opening hours
        </Button>
      </div>

      <CopyDialog
        source={copySource}
        onClose={() => {
          setCopySource(null);
        }}
        onCopy={(targets) => {
          if (copySource !== null) copyTo(copySource, targets);
          setCopySource(null);
        }}
      />

      <Overlay
        open={preview !== null}
        onClose={() => {
          setPreview(null);
        }}
        size="sm"
        title="Apply the new weekly schedule?"
        description="Checked against every upcoming reservation."
        footer={
          <>
            <Button
              variant="secondary"
              onClick={() => {
                setPreview(null);
              }}
            >
              Cancel
            </Button>
            <Button
              loading={save.isPending}
              onClick={() => {
                save.mutate(toPeriods(week));
              }}
            >
              Apply schedule
            </Button>
          </>
        }
      >
        <div className="space-y-3 text-sm">
          <p className="text-ink font-semibold">{preview?.summary}</p>
          <p className="text-success-700 flex items-center gap-2">
            <CalendarCheck className="size-4" aria-hidden="true" />
            No upcoming reservations are affected.
          </p>
          <p className="text-muted text-xs">
            The schedule repeats every week. Dates with their own overrides in Calendar &amp;
            Overrides keep those hours.
          </p>
        </div>
      </Overlay>

      <ScheduleConflictDialog
        open={conflicts.length > 0}
        conflicts={conflicts}
        summary="These upcoming reservations fall outside the new weekly hours."
        onClose={() => {
          setConflicts([]);
        }}
        onRecheck={runCheck}
        rechecking={check.isPending}
      />
    </form>
  );
}

/** Weekly recurring opening hours. Saving replaces the whole week after a conflict check. */
export function WeeklyHoursEditor() {
  const hours = useDiningQuery(["hours"], fetchWeeklyHours);
  return (
    <Card>
      <CardHeader
        title="Weekly opening hours"
        description="Turn each day on or off and add one or more service periods, e.g. lunch and dinner. Times are in the branch time zone; a period that closes at or before it opens ends the next day."
      />
      {hours.isPending ? (
        <div role="status" aria-label="Loading opening hours" className="space-y-3 p-5">
          {WEEKDAYS.map((d) => (
            <Skeleton key={d} className="h-10 w-full" />
          ))}
        </div>
      ) : hours.isError ? (
        <div className="p-5">
          <ErrorState
            message="We couldn't load the opening hours."
            onRetry={() => void hours.refetch()}
          />
        </div>
      ) : (
        <HoursEditor initial={hours.data.periods} />
      )}
    </Card>
  );
}
