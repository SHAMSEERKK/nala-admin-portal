import { CalendarDays, ChevronLeft, ChevronRight } from "lucide-react";
import { useSearchParams } from "react-router";

import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { ErrorState, Skeleton } from "@/components/ui/Misc";
import { PageHeader } from "@/components/ui/PageHeader";
import { fetchCalendar } from "@/features/dining/api/diningApi";
import { DayPanel } from "@/features/dining/components/calendar/DayPanel";
import { CalendarLegend, MonthGrid } from "@/features/dining/components/calendar/MonthGrid";
import { useDiningQuery } from "@/features/dining/hooks/useDining";
import { useBranch } from "@/providers/branch-context";
import { addDays, todayIn } from "@/utils/datetime";

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const MONTH_RE = /^\d{4}-\d{2}$/;

/** Monday on or before the 1st of the month: the grid always shows 6 full weeks. */
function gridStart(month: string): string {
  const first = `${month}-01`;
  const [y, m] = month.split("-").map(Number);
  const weekday = (new Date(Date.UTC(y ?? 0, (m ?? 1) - 1, 1)).getUTCDay() + 6) % 7;
  return addDays(first, -weekday);
}

function shiftMonth(month: string, delta: number): string {
  const [y, m] = month.split("-").map(Number);
  const d = new Date(Date.UTC(y ?? 0, (m ?? 1) - 1 + delta, 1));
  return d.toISOString().slice(0, 7);
}

function monthTitle(month: string): string {
  const [y, m] = month.split("-").map(Number);
  return new Intl.DateTimeFormat("en-GB", {
    timeZone: "UTC",
    month: "long",
    year: "numeric",
  }).format(new Date(Date.UTC(y ?? 0, (m ?? 1) - 1, 1)));
}

/** Calendar & Overrides: the effective schedule per date and one-off changes. */
export function CalendarPage() {
  const { activeBranch } = useBranch();
  const tz = activeBranch.timezone;
  const today = todayIn(tz);
  const [params, setParams] = useSearchParams();
  const rawMonth = params.get("month");
  const rawDate = params.get("date");
  const selected = rawDate && DATE_RE.test(rawDate) ? rawDate : today;
  const month = rawMonth && MONTH_RE.test(rawMonth) ? rawMonth : selected.slice(0, 7);
  const first = gridStart(month);
  const last = addDays(first, 41);

  const calendar = useDiningQuery(["calendar", first, last], () => fetchCalendar(first, last));

  const go = (next: { month?: string; date?: string }) => {
    setParams(
      (prev) => {
        const p = new URLSearchParams(prev);
        if (next.month) p.set("month", next.month);
        if (next.date) p.set("date", next.date);
        return p;
      },
      { replace: true },
    );
  };

  return (
    <>
      <PageHeader
        eyebrow="Table Management"
        title="Calendar & Overrides"
        description={`Effective opening hours, holidays and closures for ${activeBranch.name}. Times are in ${tz}.`}
      />
      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_23rem]">
        <Card className="p-3 sm:p-5">
          <div className="mb-4 flex flex-wrap items-center gap-2">
            <h2 className="text-ink mr-auto flex items-center gap-2 text-lg font-bold">
              <CalendarDays className="text-muted size-5" aria-hidden="true" />
              {monthTitle(month)}
            </h2>
            <Button
              variant="secondary"
              className="h-9 px-2.5"
              aria-label="Previous month"
              onClick={() => {
                go({ month: shiftMonth(month, -1) });
              }}
            >
              <ChevronLeft className="size-4" aria-hidden="true" />
            </Button>
            <Button
              variant="secondary"
              className="h-9 px-3 text-xs"
              onClick={() => {
                go({ month: today.slice(0, 7), date: today });
              }}
            >
              Today
            </Button>
            <Button
              variant="secondary"
              className="h-9 px-2.5"
              aria-label="Next month"
              onClick={() => {
                go({ month: shiftMonth(month, 1) });
              }}
            >
              <ChevronRight className="size-4" aria-hidden="true" />
            </Button>
          </div>
          <div className="mb-4">
            <CalendarLegend />
          </div>
          {calendar.isPending ? (
            <div role="status" aria-label="Loading calendar" className="grid grid-cols-7 gap-1">
              {Array.from({ length: 42 }, (_, i) => (
                <Skeleton key={i} className="h-14 sm:h-24" />
              ))}
            </div>
          ) : calendar.isError ? (
            <ErrorState
              message="We couldn't load the calendar."
              onRetry={() => void calendar.refetch()}
            />
          ) : (
            <MonthGrid
              days={calendar.data.days}
              month={month}
              today={today}
              selected={selected}
              onSelect={(date) => {
                // Keep the visible month: picking a dimmed day from the next/previous month
                // selects it without moving the grid.
                go({ date, month });
              }}
            />
          )}
        </Card>
        <div className="lg:sticky lg:top-4 lg:self-start">
          <DayPanel key={selected} date={selected} today={today} />
        </div>
      </div>
    </>
  );
}
