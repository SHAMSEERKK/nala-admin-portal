import {
  CalendarPlus,
  CalendarSearch,
  Footprints,
  Link2,
  Search,
  TriangleAlert,
} from "lucide-react";
import { useDeferredValue, useState } from "react";
import { useSearchParams } from "react-router";

import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { EmptyState } from "@/components/ui/EmptyState";
import { InputField, SelectField } from "@/components/ui/Fields";
import { ErrorState, Pagination, Skeleton } from "@/components/ui/Misc";
import { PageHeader } from "@/components/ui/PageHeader";
import {
  fetchReservations,
  fetchTables,
  type ReservationFilters,
} from "@/features/dining/api/diningApi";
import { ReservationStatusBadge } from "@/features/dining/components/StatusBadges";
import { guestName, RESERVATION_STATUS_STYLE, SOURCE_LABEL } from "@/features/dining/statusStyles";
import { useDiningQuery } from "@/features/dining/hooks/useDining";
import { useReservationLinks } from "@/features/dining/hooks/useReservationLinks";
import type { Reservation } from "@/features/dining/types";
import { useBranch } from "@/providers/branch-context";
import { formatDay, formatTime, localDate, localTime, todayIn } from "@/utils/datetime";

const PAGE_SIZE = 25;

interface Preset {
  title: string;
  description: string;
  status?: string;
  source?: string;
  today?: boolean;
  ordering?: string;
}

function ReservationsList({ preset }: { preset: Preset }) {
  const { activeBranch } = useBranch();
  const tz = activeBranch.timezone;
  const today = todayIn(tz);
  const [params] = useSearchParams();
  const linkedDate = params.get("date");
  const linkedTime = params.get("time");
  const { openReservation, newReservation } = useReservationLinks();

  const [search, setSearch] = useState("");
  const deferredSearch = useDeferredValue(search);
  const [dateFrom, setDateFrom] = useState(linkedDate ?? (preset.today ? today : ""));
  const [dateTo, setDateTo] = useState(linkedDate ?? (preset.today ? today : ""));
  const [status, setStatus] = useState(preset.status ?? "");
  const [source, setSource] = useState(preset.source ?? "");
  const [overbooked, setOverbooked] = useState(false);
  const [table, setTable] = useState("");
  const [guestsMin, setGuestsMin] = useState("");
  const [guestsMax, setGuestsMax] = useState("");
  const [timeFrom, setTimeFrom] = useState("");
  const [timeTo, setTimeTo] = useState("");
  const [page, setPage] = useState(1);
  const tableOptions = useDiningQuery(["tables", "filter-options"], () =>
    fetchTables({ page_size: 200 }),
  );

  const filters: ReservationFilters = {
    search: deferredSearch.trim() || undefined,
    date_from: dateFrom || undefined,
    date_to: dateTo || undefined,
    status: status || undefined,
    source: source || undefined,
    overbooked: overbooked || undefined,
    table: table || undefined,
    guests_min: guestsMin ? Number(guestsMin) : undefined,
    guests_max: guestsMax ? Number(guestsMax) : undefined,
    time_from: timeFrom || undefined,
    time_to: timeTo || undefined,
    ordering: preset.ordering ?? "start_at",
    page,
    page_size: PAGE_SIZE,
  };
  const query = useDiningQuery(["reservations", filters], () => fetchReservations(filters), {
    refetchInterval: 30_000,
  });

  // "View guests" from Time Slots: keep only bookings covering that time.
  const covers = (r: Reservation) => {
    if (!linkedDate || !linkedTime) return true;
    const t = linkedTime;
    return (
      localDate(r.start_at, tz) === linkedDate &&
      localTime(r.start_at, tz) <= t &&
      localTime(r.end_at, tz) > t
    );
  };
  const rows = (query.data?.results ?? []).filter(covers);
  const reset =
    <T,>(setter: (v: T) => void) =>
    (v: T) => {
      setter(v);
      setPage(1);
    };

  return (
    <>
      <PageHeader
        eyebrow="Dining & Reservations"
        title={preset.title}
        description={preset.description}
        actions={
          <>
            <Button
              allow="dining.create_reservations"
              variant="secondary"
              icon={<Footprints className="size-4" aria-hidden="true" />}
              onClick={() => {
                newReservation({ walkIn: true });
              }}
            >
              Walk-in
            </Button>
            <Button
              allow="dining.create_reservations"
              icon={<CalendarPlus className="size-4" aria-hidden="true" />}
              onClick={() => {
                newReservation();
              }}
            >
              New reservation
            </Button>
          </>
        }
      />

      {linkedDate && linkedTime && (
        <p className="text-info-700 bg-info-50 mb-4 rounded-xl px-4 py-2 text-sm">
          Showing guests seated at {linkedTime} on {formatDay(linkedDate)}.
        </p>
      )}

      <div className="mb-4 grid grid-cols-2 gap-2 sm:grid-cols-3 lg:flex lg:flex-wrap lg:items-end">
        <div className="relative col-span-2 sm:col-span-3 lg:col-span-1">
          <Search
            className="text-muted pointer-events-none absolute bottom-3 left-3 size-4"
            aria-hidden="true"
          />
          <InputField
            label="Search"
            placeholder="Reference, name, phone or email"
            value={search}
            className="pl-9"
            wrapperClassName="lg:w-64"
            onChange={(e) => {
              reset(setSearch)(e.target.value);
            }}
          />
        </div>
        <InputField
          label="From"
          type="date"
          value={dateFrom}
          wrapperClassName="lg:w-40"
          onChange={(e) => {
            reset(setDateFrom)(e.target.value);
          }}
        />
        <InputField
          label="To"
          type="date"
          value={dateTo}
          min={dateFrom || undefined}
          wrapperClassName="lg:w-40"
          onChange={(e) => {
            reset(setDateTo)(e.target.value);
          }}
        />
        <SelectField
          label="Status"
          value={status}
          wrapperClassName="lg:w-44"
          onChange={(e) => {
            reset(setStatus)(e.target.value);
          }}
        >
          <option value="">All statuses</option>
          <option value="confirmed,checked_in,pending_approval">Active</option>
          {Object.entries(RESERVATION_STATUS_STYLE).map(([value, s]) => (
            <option key={value} value={value}>
              {s.label}
            </option>
          ))}
        </SelectField>
        <SelectField
          label="Source"
          value={source}
          wrapperClassName="lg:w-40"
          onChange={(e) => {
            reset(setSource)(e.target.value);
          }}
        >
          <option value="">All sources</option>
          <option value="walk_in,phone">Walk-in & phone</option>
          {Object.entries(SOURCE_LABEL).map(([value, label]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </SelectField>
        <SelectField
          label="Table"
          value={table}
          wrapperClassName="lg:w-36"
          onChange={(e) => {
            reset(setTable)(e.target.value);
          }}
        >
          <option value="">All tables</option>
          {tableOptions.data?.results.map((t) => (
            <option key={t.id} value={t.id}>
              {t.code}
            </option>
          ))}
        </SelectField>
        <InputField
          label="Guests from"
          type="number"
          min={1}
          value={guestsMin}
          wrapperClassName="lg:w-28"
          onChange={(e) => {
            reset(setGuestsMin)(e.target.value);
          }}
        />
        <InputField
          label="Guests to"
          type="number"
          min={guestsMin || 1}
          value={guestsMax}
          wrapperClassName="lg:w-28"
          onChange={(e) => {
            reset(setGuestsMax)(e.target.value);
          }}
        />
        <fieldset className="col-span-2 grid grid-cols-2 gap-2 sm:col-span-1 lg:flex">
          <legend className="sr-only">Time (branch time)</legend>
          <InputField
            label="Time from (branch time)"
            type="time"
            value={timeFrom}
            wrapperClassName="lg:w-36"
            onChange={(e) => {
              reset(setTimeFrom)(e.target.value);
            }}
          />
          <InputField
            label="Time to"
            type="time"
            value={timeTo}
            wrapperClassName="lg:w-32"
            onChange={(e) => {
              reset(setTimeTo)(e.target.value);
            }}
          />
        </fieldset>
        <label className="text-ink flex h-10 items-center gap-2 text-sm font-semibold">
          <input
            type="checkbox"
            checked={overbooked}
            onChange={(e) => {
              reset(setOverbooked)(e.target.checked);
            }}
            className="accent-brand-700 size-4"
          />
          Overbooked only
        </label>
      </div>

      {query.isPending ? (
        <Skeleton className="h-80 w-full" />
      ) : query.isError ? (
        <ErrorState message="Couldn't load reservations." onRetry={() => void query.refetch()} />
      ) : rows.length === 0 ? (
        <Card>
          <EmptyState
            icon={CalendarSearch}
            title="No reservations found"
            description="Adjust the filters or create a new reservation."
            className="py-14"
            action={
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
        </Card>
      ) : (
        <Card className="overflow-hidden">
          <div className="relative overflow-x-auto">
            <table className="w-full min-w-[1100px] text-left text-sm">
              <thead className="bg-surface-muted text-muted border-line border-b text-[0.68rem] font-bold tracking-wider uppercase">
                <tr>
                  <th className="px-4 py-3">Reference</th>
                  <th className="px-4 py-3">Guest</th>
                  <th className="px-4 py-3">Guests</th>
                  <th className="px-4 py-3">Source</th>
                  <th className="px-4 py-3">Date</th>
                  <th className="px-4 py-3">Start</th>
                  <th className="px-4 py-3">End</th>
                  <th className="px-4 py-3">Duration</th>
                  <th className="px-4 py-3">Tables</th>
                  <th className="px-4 py-3">Status</th>
                  <th className="px-4 py-3">Branch</th>
                </tr>
              </thead>
              <tbody className="divide-line divide-y">
                {rows.map((r) => (
                  <tr
                    key={r.id}
                    className="hover:bg-canvas/60 cursor-pointer"
                    onClick={() => {
                      openReservation(r.id);
                    }}
                  >
                    <td className="px-4 py-3">
                      <button
                        type="button"
                        className="text-brand-700 font-mono text-xs font-bold hover:underline"
                        onClick={(e) => {
                          e.stopPropagation();
                          openReservation(r.id);
                        }}
                      >
                        {r.reference}
                      </button>
                    </td>
                    <td className="px-4 py-3">
                      <span className="text-ink block font-semibold">
                        {guestName(r.customer_name)}
                      </span>
                      <span className="text-muted text-xs">{r.customer_phone}</span>
                    </td>
                    <td className="px-4 py-3">{r.guest_count}</td>
                    <td className="px-4 py-3 text-xs">{SOURCE_LABEL[r.source]}</td>
                    <td className="text-ink px-4 py-3 text-xs font-semibold whitespace-nowrap">
                      {formatDay(r.service_date)}
                    </td>
                    <td className="px-4 py-3 text-xs tabular-nums">{formatTime(r.start_at, tz)}</td>
                    <td className="px-4 py-3 text-xs tabular-nums">{formatTime(r.end_at, tz)}</td>
                    <td className="px-4 py-3 text-xs tabular-nums">{r.duration_minutes} min</td>
                    <td className="px-4 py-3 text-xs">
                      {r.overbooked ? (
                        <span className="inline-flex items-center gap-1 font-bold text-red-700">
                          <TriangleAlert className="size-3.5" aria-hidden="true" /> Unassigned
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 font-semibold">
                          {r.combination && <Link2 className="size-3.5" aria-label="Combination" />}
                          {r.tables.map((t) => t.code).join(" + ") || "—"}
                        </span>
                      )}
                    </td>
                    <td className="px-4 py-3">
                      <ReservationStatusBadge status={r.status} />
                    </td>
                    <td className="text-muted px-4 py-3 text-xs">{r.branch_name}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <Pagination page={page} count={query.data.count} pageSize={PAGE_SIZE} onPage={setPage} />
        </Card>
      )}
    </>
  );
}

export function AllReservationsPage() {
  return (
    <ReservationsList
      preset={{
        title: "All reservations",
        description: "Every booking for this branch, from all sources.",
      }}
    />
  );
}

export function TodayReservationsPage() {
  return (
    <ReservationsList
      preset={{
        title: "Today's bookings",
        description: "Today's service, in time order.",
        today: true,
      }}
    />
  );
}

export function PendingReservationsPage() {
  return (
    <ReservationsList
      preset={{
        title: "Pending approval",
        description:
          "Online requests waiting for a decision. Each holds its table until it expires.",
        status: "pending_approval",
      }}
    />
  );
}

export function WalkInReservationsPage() {
  return (
    <ReservationsList
      preset={{
        title: "Walk-in & phone",
        description:
          "Guests seated on arrival and bookings taken by phone, including large groups.",
        source: "walk_in,phone",
        ordering: "-start_at",
      }}
    />
  );
}
