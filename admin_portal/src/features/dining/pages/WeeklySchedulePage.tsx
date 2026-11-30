import {
  CalendarDays,
  Clock,
  Moon,
  Repeat,
  ShieldCheck,
  SplitSquareHorizontal,
} from "lucide-react";
import type { ReactNode } from "react";
import { Link } from "react-router";

import { Card } from "@/components/ui/Card";
import { PageHeader } from "@/components/ui/PageHeader";
import { WeeklyHoursEditor } from "@/features/dining/components/config/WeeklyHoursEditor";
import { useBranch } from "@/providers/branch-context";

function Tip({ icon, title, children }: { icon: ReactNode; title: string; children: ReactNode }) {
  return (
    <li className="flex gap-3">
      <span className="bg-brand-50 text-brand-700 grid size-8 shrink-0 place-items-center rounded-lg">
        {icon}
      </span>
      <div>
        <p className="text-ink text-sm font-semibold">{title}</p>
        <p className="text-muted text-xs leading-relaxed">{children}</p>
      </div>
    </li>
  );
}

/** Recurring weekly operating hours of the active branch. */
export function WeeklySchedulePage() {
  const { activeBranch } = useBranch();
  return (
    <>
      <PageHeader
        eyebrow="Table Management"
        title="Weekly Schedule"
        description={`Regular opening hours for ${activeBranch.name}, repeated every week. Times are in ${activeBranch.timezone}.`}
      />
      <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_20rem]">
        <WeeklyHoursEditor />
        <Card className="h-fit p-5">
          <h2 className="text-ink mb-4 text-sm font-bold">How the weekly schedule works</h2>
          <ul className="space-y-4">
            <Tip icon={<Repeat className="size-4" aria-hidden="true" />} title="Repeats every week">
              Set each day once. Booking times are generated automatically from these hours: no
              daily slot creation.
            </Tip>
            <Tip
              icon={<SplitSquareHorizontal className="size-4" aria-hidden="true" />}
              title="Split hours"
            >
              Add several periods, e.g. 09:00-15:00 and 17:00-22:00. No booking can run into the
              closed gap between them.
            </Tip>
            <Tip icon={<Moon className="size-4" aria-hidden="true" />} title="After midnight">
              A period closing at or before it opens (18:00-02:00) ends the next day and belongs to
              the day it starts.
            </Tip>
            <Tip
              icon={<ShieldCheck className="size-4" aria-hidden="true" />}
              title="Existing reservations are protected"
            >
              Every change is checked first. If upcoming reservations would fall outside the new
              hours, nothing is applied until they are rescheduled or cancelled.
            </Tip>
            <Tip icon={<Clock className="size-4" aria-hidden="true" />} title="Booking intervals">
              How often bookings can start and how long they last are set in{" "}
              <Link to="/tables/booking-settings" className="text-brand-700 font-semibold">
                Booking Settings
              </Link>{" "}
              and{" "}
              <Link to="/tables/booking-rules" className="text-brand-700 font-semibold">
                Booking Rules
              </Link>
              .
            </Tip>
            <Tip
              icon={<CalendarDays className="size-4" aria-hidden="true" />}
              title="One-off changes"
            >
              Holidays, special hours for a single date and partial-day closures belong in{" "}
              <Link to="/tables/calendar" className="text-brand-700 font-semibold">
                Calendar &amp; Overrides
              </Link>
              .
            </Tip>
          </ul>
        </Card>
      </div>
    </>
  );
}
