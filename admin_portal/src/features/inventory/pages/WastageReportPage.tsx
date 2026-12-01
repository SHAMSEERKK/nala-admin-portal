import { ListChecks, Percent, Recycle } from "lucide-react";
import { useState } from "react";

import { Card } from "@/components/ui/Card";
import { EmptyState } from "@/components/ui/EmptyState";
import { ErrorState, StatCard } from "@/components/ui/Misc";
import { PageHeader } from "@/components/ui/PageHeader";
import { ListSkeleton } from "@/features/dining/components/config/ListSkeleton";
import { fetchReport } from "@/features/inventory/api/inventoryApi";
import { ItemName, StatGrid } from "@/features/inventory/components/PageParts";
import { cell } from "@/features/inventory/tableStyles";
import { ReportRangeControls } from "@/features/inventory/components/ReportRangeControls";
import { formatDate, formatMoney, formatQty, toNumber } from "@/features/inventory/format";
import { useInventoryQuery } from "@/features/inventory/hooks/useInventory";
import type { ReportSummary } from "@/features/inventory/types";
import { useBranch } from "@/providers/branch-context";
import { cn } from "@/utils/cn";
import { todayIn } from "@/utils/datetime";

function TableTitle({ title, description }: { title: string; description: string }) {
  return (
    <div className="border-line border-b px-5 py-4">
      <h2 className="text-ink text-sm font-bold">{title}</h2>
      <p className="text-muted mt-0.5 text-xs">{description}</p>
    </div>
  );
}

/** Wastage cost by reason, item and day for a period. */
export function WastageReportPage() {
  const { activeBranch } = useBranch();
  const today = todayIn(activeBranch.timezone);
  const [range, setRange] = useState({ from: `${today.slice(0, 8)}01`, to: today });
  const report = useInventoryQuery(["report", range.from, range.to], () => fetchReport(range));
  const data = report.data;

  return (
    <>
      <PageHeader
        eyebrow="Reports & Analytics"
        title="Wastage Report"
        description={`What was thrown away at ${activeBranch.name}, why, and what it cost.`}
      />
      <Card className="mb-6 overflow-hidden">
        <ReportRangeControls
          from={range.from}
          to={range.to}
          onChange={(from, to) => {
            setRange({ from, to });
          }}
        />
        {report.isPending && <ListSkeleton label="Loading report" rows={2} />}
        {report.isError && (
          <div className="p-5">
            <ErrorState
              message="We couldn't load the report."
              onRetry={() => void report.refetch()}
            />
          </div>
        )}
      </Card>
      {data && <WasteReport data={data} />}
    </>
  );
}

function WasteReport({ data }: { data: ReportSummary }) {
  const c = data.currency;
  const total = toNumber(data.totals.waste_value);
  const reasonMax = Math.max(...data.waste_by_reason.map((r) => toNumber(r.value)), 0);
  const dayMax = Math.max(...data.waste_by_day.map((d) => toNumber(d.value)), 0);
  const entries = data.waste_by_reason.reduce((n, r) => n + r.count, 0);

  return (
    <div>
      <StatGrid cols={3}>
        <StatCard
          label="Total waste cost"
          tone="danger"
          icon={<Recycle className="size-4" aria-hidden="true" />}
          value={formatMoney(total, c)}
          hint={`${formatDate(data.period.from)} – ${formatDate(data.period.to)}`}
        />
        <StatCard
          label="Waste as % of purchases"
          tone="info"
          icon={<Percent className="size-4" aria-hidden="true" />}
          value={
            data.totals.waste_pct_of_purchases === null
              ? "—"
              : `${data.totals.waste_pct_of_purchases}%`
          }
          hint={`Purchases ${formatMoney(data.totals.purchases_value, c)}`}
        />
        <StatCard
          label="Waste entries"
          tone="warning"
          icon={<ListChecks className="size-4" aria-hidden="true" />}
          value={String(entries)}
          hint="Voided entries excluded"
        />
      </StatGrid>

      <Card className="mb-6 p-5">
        <h2 className="text-ink text-sm font-bold">Daily waste cost</h2>
        {dayMax === 0 ? (
          <p className="text-muted mt-3 text-sm">No waste in this period.</p>
        ) : (
          <>
            <div
              aria-hidden="true"
              className="mt-4 flex h-40 items-end gap-0.5 overflow-hidden"
              data-testid="daily-waste-chart"
            >
              {data.waste_by_day.map((d) => {
                const v = toNumber(d.value);
                return (
                  <div
                    key={d.date}
                    title={`${formatDate(d.date)}: ${formatMoney(v, c)}`}
                    className="bg-danger-600/80 hover:bg-danger-700 max-w-12 min-w-[3px] flex-1 rounded-t"
                    style={{ height: `${String(v === 0 ? 0 : Math.max(2, (v / dayMax) * 100))}%` }}
                  />
                );
              })}
            </div>
            <div className="text-muted mt-1 flex justify-between text-[0.7rem]" aria-hidden="true">
              <span>{formatDate(data.period.from)}</span>
              <span>{formatDate(data.period.to)}</span>
            </div>
            <table className="sr-only">
              <caption>Daily waste cost</caption>
              <thead>
                <tr>
                  <th scope="col">Date</th>
                  <th scope="col">Waste cost</th>
                </tr>
              </thead>
              <tbody>
                {data.waste_by_day.map((d) => (
                  <tr key={d.date}>
                    <th scope="row">{formatDate(d.date)}</th>
                    <td>{formatMoney(d.value, c)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </>
        )}
      </Card>

      <div className="grid gap-6 lg:grid-cols-2">
        <Card className="overflow-hidden">
          <TableTitle title="Waste by reason" description="Share of the waste cost per reason." />
          {data.waste_by_reason.length === 0 ? (
            <EmptyState
              icon={Recycle}
              title="No waste"
              description="Nothing was wasted in this period."
              className="py-10"
            />
          ) : (
            <div className="relative overflow-x-auto">
              <table className="w-full min-w-[360px] text-left text-sm">
                <caption className="sr-only">Waste by reason</caption>
                <thead className={cell.head}>
                  <tr>
                    <th scope="col" className={cell.th}>
                      Reason
                    </th>
                    <th scope="col" className={cell.thRight}>
                      Entries
                    </th>
                    <th scope="col" className={cn(cell.th, "w-2/5")}>
                      Cost
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-line divide-y">
                  {data.waste_by_reason.map((r) => {
                    const v = toNumber(r.value);
                    return (
                      <tr key={r.reason} className="hover:bg-surface-muted">
                        <th scope="row" className={cn(cell.td, "text-ink text-left font-semibold")}>
                          {r.label}
                        </th>
                        <td className={cell.tdNum}>{r.count}</td>
                        <td className={cell.td}>
                          <div className="flex items-center gap-2">
                            <div
                              className="bg-canvas h-2 flex-1 overflow-hidden rounded-full"
                              aria-hidden="true"
                            >
                              <div
                                className="bg-danger-600 h-full rounded-full"
                                style={{
                                  width: `${String(reasonMax ? (v / reasonMax) * 100 : 0)}%`,
                                }}
                              />
                            </div>
                            <span className="w-20 text-right tabular-nums">
                              {formatMoney(v, c)}
                            </span>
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

        <Card className="overflow-hidden">
          <TableTitle title="Most wasted items" description="Top 10 by cost." />
          {data.waste_by_item.length === 0 ? (
            <EmptyState
              icon={Recycle}
              title="No waste"
              description="Nothing was wasted in this period."
              className="py-10"
            />
          ) : (
            <div className="relative overflow-x-auto">
              <table className="w-full min-w-[360px] text-left text-sm">
                <caption className="sr-only">Most wasted items</caption>
                <thead className={cell.head}>
                  <tr>
                    <th scope="col" className={cell.th}>
                      Item
                    </th>
                    <th scope="col" className={cell.thRight}>
                      Quantity
                    </th>
                    <th scope="col" className={cell.thRight}>
                      Cost
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-line divide-y">
                  {data.waste_by_item.map((i) => (
                    <tr key={i.id} className="hover:bg-surface-muted">
                      <th
                        scope="row"
                        className={cn(cell.td, "text-left font-normal whitespace-nowrap")}
                      >
                        <ItemName name={i.name} />
                      </th>
                      <td className={cell.tdNum}>{formatQty(i.quantity, i.unit)}</td>
                      <td className={cn(cell.tdNum, "text-danger-700 font-semibold")}>
                        {formatMoney(i.value, c)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      </div>
    </div>
  );
}
