import {
  CalendarClock,
  CalendarDays,
  Grid3x3,
  LayoutList,
  Map as MapIcon,
  Plus,
  Search,
  Users,
} from "lucide-react";
import { useDeferredValue, useState } from "react";
import { useSearchParams } from "react-router";

import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { EmptyState } from "@/components/ui/EmptyState";
import { InputField, SelectField } from "@/components/ui/Fields";
import { ErrorState, Pagination, SegmentedTabs, Skeleton, StatCard } from "@/components/ui/Misc";
import { PageHeader } from "@/components/ui/PageHeader";
import {
  fetchSections,
  fetchStats,
  fetchTables,
  fetchTimeline,
  type TableFilters,
} from "@/features/dining/api/diningApi";
import { FloorView } from "@/features/dining/components/FloorView";
import { positionsFrom } from "@/features/dining/floorLayout";
import { TableStateBadge } from "@/features/dining/components/StatusBadges";
import { guestName, TABLE_STATE_STYLE } from "@/features/dining/statusStyles";
import { TableCard } from "@/features/dining/components/TableCard";
import { TableDrawer } from "@/features/dining/components/TableDrawer";
import { TableFormModal } from "@/features/dining/components/TableFormModal";
import { TimelineGrid, TimelineLegend } from "@/features/dining/components/TimelineGrid";
import { useDiningQuery } from "@/features/dining/hooks/useDining";
import { useReservationLinks } from "@/features/dining/hooks/useReservationLinks";
import type { TableState, TableWithState } from "@/features/dining/types";
import { useAccess } from "@/providers/access-context";
import { useBranch } from "@/providers/branch-context";
import { formatDateTime, formatTime, localTime, todayIn, zonedToIso } from "@/utils/datetime";

type View = "list" | "grid" | "floor" | "timeline";
const PAGE_SIZE = 25;

export function TablesPage() {
  const { activeBranch } = useBranch();
  const tz = activeBranch.timezone;
  const [params, setParams] = useSearchParams();
  const view = (params.get("view") as View | null) ?? "list";
  const setView = (v: View) => {
    setParams((p) => {
      const next = new URLSearchParams(p);
      next.set("view", v);
      return next;
    });
  };

  // "Now" vs a selected moment (statuses and stats follow this).
  const [atMode, setAtMode] = useState<"now" | "custom">("now");
  const [atDate, setAtDate] = useState(todayIn(tz));
  const [atTime, setAtTime] = useState(localTime(new Date(), tz));
  const at = atMode === "custom" ? zonedToIso(atDate, atTime, tz) : undefined;

  const [search, setSearch] = useState("");
  const deferredSearch = useDeferredValue(search);
  const [section, setSection] = useState("");
  const [minCapacity, setMinCapacity] = useState("");
  const [state, setState] = useState("");
  const [active, setActive] = useState("");
  const [online, setOnline] = useState("");
  const [ordering, setOrdering] = useState("display_order");
  const [page, setPage] = useState(1);
  const [drawerId, setDrawerId] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const { openReservation, newReservation } = useReservationLinks();
  const { can } = useAccess();

  const filters: TableFilters = {
    at,
    search: deferredSearch.trim() || undefined,
    section: section || undefined,
    min_capacity: minCapacity ? Number(minCapacity) : undefined,
    state: state || undefined,
    active: active === "" ? undefined : active === "true",
    online: online === "" ? undefined : online === "true",
    ordering,
  };
  const paged = view === "list";
  const tablesQuery = useDiningQuery(
    ["tables", filters, paged ? page : "all"],
    () => fetchTables({ ...filters, page: paged ? page : 1, page_size: paged ? PAGE_SIZE : 100 }),
    { refetchInterval: atMode === "now" ? 30_000 : false },
  );
  const stats = useDiningQuery(["stats", at ?? "now"], () => fetchStats(at), {
    refetchInterval: atMode === "now" ? 30_000 : false,
  });
  const sections = useDiningQuery(["sections"], fetchSections);
  const timelineDate = atMode === "custom" ? atDate : todayIn(tz);
  const timeline = useDiningQuery(
    ["timeline", timelineDate, section, minCapacity],
    () =>
      fetchTimeline({
        date: timelineDate,
        ...(section ? { section } : {}),
        ...(minCapacity ? { min_capacity: Number(minCapacity) } : {}),
      }),
    { enabled: view === "timeline", refetchInterval: 30_000 },
  );

  const resetPage =
    <T,>(setter: (v: T) => void) =>
    (v: T) => {
      setter(v);
      setPage(1);
    };
  const s = stats.data;
  const atLabel = s ? (s.is_now ? "Now" : `At ${formatDateTime(s.at, tz)}`) : "";
  const rows: TableWithState[] = tablesQuery.data?.results ?? [];

  return (
    <>
      <PageHeader
        eyebrow="Table Management"
        title="Tables"
        description={`Live table status, availability and reservations for ${activeBranch.name}.`}
        actions={
          <>
            <Button
              allow="dining.create_reservations"
              variant="secondary"
              icon={<Users className="size-4" aria-hidden="true" />}
              onClick={() => {
                newReservation({ walkIn: true });
              }}
            >
              Walk-in
            </Button>
            <Button
              allow="dining.manage_tables"
              icon={<Plus className="size-4" aria-hidden="true" />}
              onClick={() => {
                setCreating(true);
              }}
            >
              Add table
            </Button>
          </>
        }
      />

      {/* Time context */}
      <Card className="mb-4 flex flex-wrap items-end gap-3 p-4">
        <SegmentedTabs<"now" | "custom">
          label="Status time"
          value={atMode}
          onChange={(v) => {
            setAtMode(v);
            setPage(1);
          }}
          options={[
            {
              value: "now",
              label: "Now",
              icon: <CalendarClock className="size-4" aria-hidden="true" />,
            },
            {
              value: "custom",
              label: "Pick a time",
              icon: <CalendarDays className="size-4" aria-hidden="true" />,
            },
          ]}
        />
        {atMode === "custom" && (
          <>
            <InputField
              label="Date"
              type="date"
              value={atDate}
              onChange={(e) => {
                setAtDate(e.target.value);
              }}
              wrapperClassName="w-40"
            />
            <InputField
              label="Time"
              type="time"
              value={atTime}
              onChange={(e) => {
                setAtTime(e.target.value);
              }}
              wrapperClassName="w-32"
            />
          </>
        )}
        <p className="text-muted ml-auto text-xs" aria-live="polite">
          Statuses shown for <strong className="text-ink">{atLabel || "…"}</strong> · {tz}
        </p>
      </Card>

      {/* Summary */}
      {/* Columns follow the space the page content actually has (container query), not the screen:
          the sidebar takes a share of the screen, so 8 cards in a row only once each has room for
          its label. */}
      <div className="@container mb-5">
        <section
          aria-label="Table summary"
          className="grid grid-cols-2 gap-3 @2xl:grid-cols-4 @min-[96rem]:grid-cols-8"
        >
          {stats.isPending || !s ? (
            Array.from({ length: 8 }, (_, i) => <Skeleton key={i} className="h-24" />)
          ) : (
            <>
              <StatCard
                label="Total tables"
                value={s.tables.total}
                hint={`${String(s.tables.active)} active`}
              />
              <StatCard
                label="Seating capacity"
                value={s.tables.seating_capacity}
                hint="Active tables"
              />
              {(["available", "reserved", "occupied", "blocked", "inactive"] as TableState[]).map(
                (st) => {
                  const Icon = TABLE_STATE_STYLE[st].icon;
                  const tone = (
                    {
                      available: "success",
                      reserved: "info",
                      occupied: "violet",
                      blocked: "danger",
                      inactive: "muted",
                    } as const
                  )[st as "available" | "reserved" | "occupied" | "blocked" | "inactive"];
                  return (
                    <StatCard
                      key={st}
                      label={TABLE_STATE_STYLE[st].label}
                      value={s.tables.by_state[st]}
                      hint={atLabel}
                      tone={tone}
                      icon={<Icon className="size-4" aria-hidden="true" />}
                    />
                  );
                },
              )}
              <StatCard
                label="Upcoming today"
                value={s.today.upcoming}
                hint={`${String(s.today.covers)} covers booked today`}
                tone="warning"
              />
            </>
          )}
        </section>
      </div>

      {/* Toolbar: the view switch on its own row, the filters in an even grid below it (side by side
          only when the content is wide enough for both on one line). */}
      <div className="@container mb-4">
        <div className="flex flex-col gap-3 @min-[110rem]:flex-row @min-[110rem]:items-end @min-[110rem]:justify-between">
          <SegmentedTabs<View>
            label="View"
            value={view}
            onChange={setView}
            options={[
              {
                value: "list",
                label: "List",
                icon: <LayoutList className="size-4" aria-hidden="true" />,
              },
              {
                value: "grid",
                label: "Grid",
                icon: <Grid3x3 className="size-4" aria-hidden="true" />,
              },
              {
                value: "floor",
                label: "Floor",
                icon: <MapIcon className="size-4" aria-hidden="true" />,
              },
              ...(can("dining.view_reservations")
                ? [
                    {
                      value: "timeline" as const,
                      label: "Timeline",
                      icon: <CalendarClock className="size-4" aria-hidden="true" />,
                    },
                  ]
                : []),
            ]}
          />
          <div className="grid grid-cols-2 gap-2 @xl:grid-cols-3 @5xl:grid-cols-6 @min-[110rem]:flex @min-[110rem]:items-end">
            <div className="relative col-span-2 @xl:col-span-1">
              <Search
                className="text-muted pointer-events-none absolute bottom-3 left-3 size-4"
                aria-hidden="true"
              />
              <InputField
                label="Search"
                placeholder="Table name or number"
                value={search}
                onChange={(e) => {
                  resetPage(setSearch)(e.target.value);
                }}
                className="pl-9"
                wrapperClassName="@min-[110rem]:w-52"
              />
            </div>
            <SelectField
              label="Area"
              value={section}
              onChange={(e) => {
                resetPage(setSection)(e.target.value);
              }}
              wrapperClassName="@min-[110rem]:w-40"
            >
              <option value="">All areas</option>
              {sections.data?.map((sec) => (
                <option key={sec.id} value={sec.id}>
                  {sec.name}
                </option>
              ))}
            </SelectField>
            <SelectField
              label="Min. seats"
              value={minCapacity}
              onChange={(e) => {
                resetPage(setMinCapacity)(e.target.value);
              }}
              wrapperClassName="@min-[110rem]:w-28"
            >
              <option value="">Any</option>
              {[2, 4, 6, 8, 10, 12].map((n) => (
                <option key={n} value={n}>
                  {n}+
                </option>
              ))}
            </SelectField>
            <SelectField
              label="Status"
              value={state}
              onChange={(e) => {
                resetPage(setState)(e.target.value);
              }}
              wrapperClassName="@min-[110rem]:w-36"
            >
              <option value="">Any status</option>
              {Object.entries(TABLE_STATE_STYLE).map(([value, v]) => (
                <option key={value} value={value}>
                  {v.label}
                </option>
              ))}
            </SelectField>
            <SelectField
              label="Active"
              value={active}
              onChange={(e) => {
                resetPage(setActive)(e.target.value);
              }}
              wrapperClassName="@min-[110rem]:w-28"
            >
              <option value="">All</option>
              <option value="true">Active</option>
              <option value="false">Inactive</option>
            </SelectField>
            <SelectField
              label="Online"
              value={online}
              onChange={(e) => {
                resetPage(setOnline)(e.target.value);
              }}
              wrapperClassName="@min-[110rem]:w-32"
            >
              <option value="">All</option>
              <option value="true">Bookable online</option>
              <option value="false">Staff only</option>
            </SelectField>
          </div>
        </div>
      </div>

      {view === "timeline" ? (
        timeline.isPending ? (
          <Skeleton className="h-80 w-full" />
        ) : timeline.isError ? (
          <ErrorState
            message="Couldn't load the timeline."
            onRetry={() => void timeline.refetch()}
          />
        ) : (
          <div className="space-y-3">
            <TimelineLegend />
            <TimelineGrid
              windowStart={timeline.data.window_start}
              windowEnd={timeline.data.window_end}
              now={timeline.data.now}
              timeZone={tz}
              rows={timeline.data.tables}
              onSelectReservation={openReservation}
              onSelectTable={setDrawerId}
            />
          </div>
        )
      ) : tablesQuery.isPending ? (
        <Skeleton className="h-80 w-full" />
      ) : tablesQuery.isError ? (
        <ErrorState message="Couldn't load tables." onRetry={() => void tablesQuery.refetch()} />
      ) : rows.length === 0 ? (
        <Card>
          <EmptyState
            icon={LayoutList}
            title="No tables found"
            description={
              search || section || state
                ? "Try clearing some filters."
                : "Add your first table to start taking reservations."
            }
            action={
              <Button
                allow="dining.manage_tables"
                icon={<Plus className="size-4" aria-hidden="true" />}
                onClick={() => {
                  setCreating(true);
                }}
              >
                Add table
              </Button>
            }
            className="py-14"
          />
        </Card>
      ) : view === "grid" ? (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-4">
          {rows.map((t) => (
            <TableCard key={t.id} table={t} timeZone={tz} onOpen={setDrawerId} />
          ))}
        </div>
      ) : view === "floor" ? (
        <FloorView tables={rows} positions={positionsFrom(rows)} onSelect={setDrawerId} />
      ) : (
        <Card className="overflow-hidden">
          <div className="relative overflow-x-auto">
            <table className="w-full min-w-[860px] text-left text-sm">
              <thead className="bg-surface-muted text-muted border-line border-b text-[0.68rem] font-bold tracking-wider uppercase">
                <tr>
                  <SortableTh
                    label="Table"
                    asc="code"
                    desc="-code"
                    ordering={ordering}
                    onSort={resetPage(setOrdering)}
                  />
                  <SortableTh
                    label="Seats"
                    asc="capacity"
                    desc="-capacity"
                    ordering={ordering}
                    onSort={resetPage(setOrdering)}
                  />
                  <th className="px-4 py-3">Area</th>
                  <th className="px-4 py-3">Status</th>
                  <th className="px-4 py-3">Current</th>
                  <th className="px-4 py-3">Next</th>
                  <th className="px-4 py-3">Availability</th>
                  <th className="px-4 py-3">Online</th>
                  <th className="px-4 py-3">
                    <span className="sr-only">Actions</span>
                  </th>
                </tr>
              </thead>
              <tbody className="divide-line divide-y">
                {rows.map((t) => (
                  <tr key={t.id} className="hover:bg-canvas/60">
                    <td className="px-4 py-3">
                      <button
                        type="button"
                        onClick={() => {
                          setDrawerId(t.id);
                        }}
                        className="text-left"
                      >
                        <span className="text-ink block font-bold hover:underline">{t.code}</span>
                        <span className="text-muted text-xs">{t.name}</span>
                      </button>
                    </td>
                    <td className="px-4 py-3">
                      {t.min_capacity > 1 ? `${String(t.min_capacity)}–` : ""}
                      {t.max_capacity}
                    </td>
                    <td className="px-4 py-3">{t.section.name}</td>
                    <td className="px-4 py-3">
                      <TableStateBadge state={t.state} />
                      {t.overrun && (
                        <span className="ml-1 text-[0.68rem] font-bold text-violet-700">
                          over time
                        </span>
                      )}
                    </td>
                    <td className="px-4 py-3 text-xs">
                      {t.current_reservation ? (
                        <button
                          type="button"
                          className="text-brand-700 hover:underline"
                          onClick={() => {
                            if (t.current_reservation) openReservation(t.current_reservation.id);
                          }}
                        >
                          {guestName(t.current_reservation.customer_name)} ·{" "}
                          {t.current_reservation.guest_count} ·{" "}
                          {formatTime(t.current_reservation.start_at, tz)}–
                          {formatTime(t.current_reservation.end_at, tz)}
                        </button>
                      ) : (
                        <span className="text-muted">—</span>
                      )}
                    </td>
                    <td className="px-4 py-3 text-xs">
                      {t.next_reservation ? (
                        <button
                          type="button"
                          className="text-brand-700 hover:underline"
                          onClick={() => {
                            if (t.next_reservation) openReservation(t.next_reservation.id);
                          }}
                        >
                          {formatDateTime(t.next_reservation.start_at, tz)} ·{" "}
                          {t.next_reservation.guest_count}
                        </button>
                      ) : (
                        <span className="text-muted">—</span>
                      )}
                    </td>
                    <td className="px-4 py-3 text-xs">
                      <AvailabilityNote table={t} timeZone={tz} />
                    </td>
                    <td className="px-4 py-3 text-xs">
                      {t.online_booking_enabled ? "Yes" : "Staff only"}
                    </td>
                    <td className="px-4 py-3 text-right">
                      <Button
                        variant="ghost"
                        onClick={() => {
                          setDrawerId(t.id);
                        }}
                      >
                        Details
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <Pagination
            page={page}
            count={tablesQuery.data.count}
            pageSize={PAGE_SIZE}
            onPage={setPage}
          />
        </Card>
      )}

      {drawerId && (
        <TableDrawer
          id={drawerId}
          at={at}
          onClose={() => {
            setDrawerId(null);
          }}
        />
      )}
      {creating && (
        <TableFormModal
          table={null}
          onClose={() => {
            setCreating(false);
          }}
        />
      )}
    </>
  );
}

function SortableTh({
  label,
  asc,
  desc,
  ordering,
  onSort,
}: {
  label: string;
  asc: string;
  desc: string;
  ordering: string;
  onSort: (value: string) => void;
}) {
  const direction = ordering === asc ? "ascending" : ordering === desc ? "descending" : "none";
  return (
    <th className="px-4 py-3" aria-sort={direction}>
      <button
        type="button"
        onClick={() => {
          onSort(ordering === asc ? desc : asc);
        }}
        className="hover:text-ink inline-flex items-center gap-1 uppercase"
      >
        {label}
        <span aria-hidden="true">
          {direction === "ascending" ? "↑" : direction === "descending" ? "↓" : "↕"}
        </span>
      </button>
    </th>
  );
}

/** Expected release (busy tables) or how long a free table stays free. */
export function AvailabilityNote({
  table,
  timeZone,
}: {
  table: Pick<TableWithState, "state" | "release_at" | "free_until">;
  timeZone: string;
}) {
  if (table.state === "inactive") return <span className="text-muted">Inactive</span>;
  if (table.state === "available") {
    return table.free_until ? (
      <span className="text-emerald-800">Free until {formatTime(table.free_until, timeZone)}</span>
    ) : (
      <span className="text-emerald-800">Free for the rest of the day</span>
    );
  }
  if (table.release_at) {
    return (
      <span className="text-ink-soft">
        Free from {formatTime(table.release_at, timeZone)}
        {table.state === "cleaning" ? " (after cleaning)" : ""}
      </span>
    );
  }
  return <span className="text-muted">—</span>;
}
