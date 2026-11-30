import { CalendarClock, TriangleAlert } from "lucide-react";
import type { ReactNode } from "react";

import { ErrorState, Skeleton } from "@/components/ui/Misc";
import { fetchAvailability } from "@/features/dining/api/diningApi";
import { useDiningQuery } from "@/features/dining/hooks/useDining";
import type { AlternativeSlot, Alternatives } from "@/features/dining/types";
import { useBranch } from "@/providers/branch-context";
import { formatDay, formatTime } from "@/utils/datetime";

export interface AlternativePick {
  date: string;
  start_at: string;
  duration_minutes: number;
}

/**
 * Alternative availability from the backend engine (earlier / later times, explicitly
 * shorter durations, other dates). Picking one only fills the form: the user still has
 * to confirm, and the server re-validates on submit.
 */
export function AlternativesPanel({
  date,
  guests,
  durationMinutes,
  around,
  section,
  excludeReservation,
  walkIn,
  message,
  onPick,
}: {
  date: string;
  guests: number;
  durationMinutes?: number | null | undefined;
  around?: string | null | undefined;
  section?: string | undefined;
  excludeReservation?: string | undefined;
  walkIn?: boolean;
  message?: string | undefined;
  onPick: (pick: AlternativePick) => void;
}) {
  const query = useDiningQuery(
    [
      "alternatives",
      date,
      guests,
      durationMinutes ?? 0,
      around ?? "",
      section ?? "",
      excludeReservation ?? "",
    ],
    () =>
      fetchAvailability({
        date,
        guests,
        alternatives: true,
        ...(durationMinutes ? { duration_minutes: durationMinutes } : {}),
        ...(around ? { around } : {}),
        ...(section ? { section } : {}),
        ...(excludeReservation ? { exclude_reservation: excludeReservation } : {}),
        ...(walkIn ? { walk_in: true } : {}),
      }),
    { enabled: guests > 0 && Boolean(date) },
  );

  return (
    <section
      role="alert"
      aria-label="Alternative options"
      className="rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-950"
    >
      <p className="flex items-start gap-2 font-semibold">
        <TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
        {message ?? "No table is available for this time and party size."}
      </p>
      <div className="mt-3">
        {query.isPending ? (
          <Skeleton className="h-16 w-full" />
        ) : query.isError ? (
          <ErrorState message="Couldn't load alternatives." onRetry={() => void query.refetch()} />
        ) : query.data.alternatives ? (
          <AlternativesList data={query.data.alternatives} onPick={onPick} />
        ) : (
          <p className="text-xs">No alternatives found within the search window.</p>
        )}
      </div>
    </section>
  );
}

export function AlternativesList({
  data,
  onPick,
}: {
  data: Alternatives;
  onPick: (pick: AlternativePick) => void;
}) {
  const { activeBranch } = useBranch();
  const tz = activeBranch.timezone;
  const pick = (day: string, a: AlternativeSlot) => {
    onPick({ date: day, start_at: a.start_at, duration_minutes: a.duration_minutes });
  };
  const nothing =
    !data.earlier.length &&
    !data.later.length &&
    !data.shorter_durations.length &&
    !data.other_dates.length;
  if (nothing) {
    return (
      <p className="text-xs">
        Nothing else is free for {data.guests} guests within the search window. Try another party
        size or contact the guest.
      </p>
    );
  }
  return (
    <div className="space-y-3">
      <Group title="Earlier">
        {data.earlier.map((a) => (
          <Chip
            key={a.id}
            onClick={() => {
              pick(data.date, a);
            }}
          >
            {formatTime(a.start_at, tz)}
          </Chip>
        ))}
      </Group>
      <Group title="Later">
        {data.later.map((a) => (
          <Chip
            key={a.id}
            onClick={() => {
              pick(data.date, a);
            }}
          >
            {formatTime(a.start_at, tz)}
          </Chip>
        ))}
      </Group>
      <Group title="Shorter duration">
        {data.shorter_durations.map((a) => (
          <Chip
            key={`${a.id}-${String(a.duration_minutes)}`}
            onClick={() => {
              pick(data.date, a);
            }}
          >
            {formatTime(a.start_at, tz)} · shorter: {a.duration_minutes} min
          </Chip>
        ))}
      </Group>
      {data.other_dates.length > 0 && (
        <div>
          <p className="mb-1 text-[0.7rem] font-bold tracking-wider uppercase">Other dates</p>
          <ul className="space-y-1.5">
            {data.other_dates.map((d) => (
              <li key={d.date} className="flex flex-wrap items-center gap-1.5">
                <span className="inline-flex min-w-28 items-center gap-1 text-xs font-semibold">
                  <CalendarClock className="size-3.5" aria-hidden="true" />
                  {formatDay(d.date)}
                </span>
                {d.slots.map((a) => (
                  <Chip
                    key={a.id}
                    onClick={() => {
                      pick(d.date, a);
                    }}
                  >
                    {formatTime(a.start_at, tz)}
                  </Chip>
                ))}
              </li>
            ))}
          </ul>
        </div>
      )}
      <p className="text-xs">
        Choosing an option fills the form; nothing is booked until you confirm.
      </p>
    </div>
  );
}

function Group({ title, children }: { title: string; children: ReactNode[] }) {
  if (children.length === 0) return null;
  return (
    <div>
      <p className="mb-1 text-[0.7rem] font-bold tracking-wider uppercase">{title}</p>
      <div className="flex flex-wrap gap-1.5">{children}</div>
    </div>
  );
}

function Chip({ onClick, children }: { onClick: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="rounded-lg border border-amber-400 bg-white px-2.5 py-1 text-xs font-bold hover:bg-amber-100 focus-visible:ring-4 focus-visible:ring-amber-300/50 focus-visible:outline-none"
    >
      {children}
    </button>
  );
}
