import {
  Banknote,
  Download,
  FileSpreadsheet,
  PackageCheck,
  Recycle,
  ShoppingCart,
} from "lucide-react";
import { useState } from "react";

import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { EmptyState } from "@/components/ui/EmptyState";
import { SelectField } from "@/components/ui/Fields";
import { ErrorState, StatCard } from "@/components/ui/Misc";
import { PageHeader } from "@/components/ui/PageHeader";
import { useToast } from "@/components/ui/toast-context";
import { ListSkeleton } from "@/features/dining/components/config/ListSkeleton";
import {
  downloadBatchReport,
  fetchBatchReport,
  fetchItemOptions,
  type BatchReportParams,
} from "@/features/inventory/api/inventoryApi";
import { ItemName, StatGrid } from "@/features/inventory/components/PageParts";
import { cell } from "@/features/inventory/tableStyles";
import { ReportRangeControls } from "@/features/inventory/components/ReportRangeControls";
import { BatchStatusBadge } from "@/features/inventory/components/StatusBadges";
import {
  formatDate,
  formatMoney,
  formatQty,
  formatUnitCost,
  toNumber,
} from "@/features/inventory/format";
import { useInventoryQuery } from "@/features/inventory/hooks/useInventory";
import { useInventoryLinks } from "@/features/inventory/hooks/useInventoryLinks";
import { useBranch } from "@/providers/branch-context";
import { toApiError } from "@/services/api-error";
import { cn } from "@/utils/cn";
import { todayIn } from "@/utils/datetime";

type StatusFilter = NonNullable<BatchReportParams["status"]> | "";

const STATUS_OPTIONS: { value: StatusFilter; label: string }[] = [
  { value: "", label: "All" },
  { value: "active", label: "Active" },
  { value: "depleted", label: "Used up" },
  { value: "wasted", label: "Waste" },
];

/**
 * Per-purchase inventory report: for every batch received in the period, what was
 * bought (quantity, unit price, cost), used, left and wasted, and what the waste cost.
 * The CSV export comes from the server and contains every row, not just this screen.
 */
export function InventoryReportPage() {
  const { activeBranch } = useBranch();
  const toast = useToast();
  const { openBatch } = useInventoryLinks();
  const today = todayIn(activeBranch.timezone);
  const [from, setFrom] = useState(`${today.slice(0, 8)}01`);
  const [to, setTo] = useState(today);
  const [itemId, setItemId] = useState("");
  const [status, setStatus] = useState<StatusFilter>("");
  const [exporting, setExporting] = useState(false);

  const params: BatchReportParams = {
    from,
    to,
    item: itemId || undefined,
    status: status || undefined,
  };
  const items = useInventoryQuery(["items", "options"], fetchItemOptions);
  const report = useInventoryQuery(["batch-report", params], () => fetchBatchReport(params));
  const data = report.data;
  const currency = data?.currency ?? activeBranch.currency;
  const money = (value: string | number) => formatMoney(value, currency);
  const rows = data?.rows ?? [];

  const exportCsv = async () => {
    if (exporting) return;
    setExporting(true);
    try {
      await downloadBatchReport(params);
    } catch (error) {
      toast.show(toApiError(error).detail, "error");
    } finally {
      setExporting(false);
    }
  };

  return (
    <>
      <PageHeader
        eyebrow="Reports & Analytics"
        title="Inventory Report"
        description={`Every purchase at ${activeBranch.name}: what was bought, used, left and wasted, and what the waste cost.`}
        actions={
          <Button
            icon={<Download className="size-4" aria-hidden="true" />}
            loading={exporting}
            disabled={report.isPending || rows.length === 0}
            onClick={() => void exportCsv()}
          >
            Export to Excel (CSV)
          </Button>
        }
      />

      {data && (
        <StatGrid cols={5}>
          <StatCard
            label="Purchase cost"
            value={money(data.totals.purchase_cost)}
            icon={<ShoppingCart className="size-4" aria-hidden="true" />}
            hint={`${String(data.totals.purchases)} ${data.totals.purchases === 1 ? "purchase" : "purchases"}`}
          />
          <StatCard
            label="Used cost"
            value={money(data.totals.used_cost)}
            tone="info"
            icon={<PackageCheck className="size-4" aria-hidden="true" />}
            hint="Stock used"
          />
          <StatCard
            label="Waste cost"
            value={money(data.totals.waste_cost)}
            tone="danger"
            icon={<Recycle className="size-4" aria-hidden="true" />}
            hint={
              data.totals.waste_pct !== null
                ? `${data.totals.waste_pct}% of purchase cost`
                : "No purchases"
            }
          />
          <StatCard
            label="Remaining stock value"
            value={money(data.totals.remaining_value)}
            tone="success"
            icon={<Banknote className="size-4" aria-hidden="true" />}
            hint="Still in stock"
          />
          <StatCard
            label="Purchases"
            value={data.totals.purchases}
            tone="muted"
            icon={<FileSpreadsheet className="size-4" aria-hidden="true" />}
            hint={`${formatDate(data.period.from)} – ${formatDate(data.period.to)}`}
          />
        </StatGrid>
      )}

      <Card className="overflow-hidden">
        <ReportRangeControls
          from={from}
          to={to}
          onChange={(f, t) => {
            setFrom(f);
            setTo(t);
          }}
        >
          <SelectField
            label="Item"
            value={itemId}
            wrapperClassName="w-full sm:w-48"
            onChange={(e) => {
              setItemId(e.target.value);
            }}
          >
            <option value="">All items</option>
            {items.data?.map((i) => (
              <option key={i.id} value={i.id}>
                {i.name}
              </option>
            ))}
          </SelectField>
          <SelectField
            label="Status"
            value={status}
            wrapperClassName="w-full sm:w-36"
            onChange={(e) => {
              setStatus(e.target.value as StatusFilter);
            }}
          >
            {STATUS_OPTIONS.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </SelectField>
        </ReportRangeControls>

        {report.isPending ? (
          <ListSkeleton label="Loading inventory report" rows={6} />
        ) : report.isError || !data ? (
          <div className="p-5">
            <ErrorState
              message="We couldn't load the inventory report."
              onRetry={() => void report.refetch()}
            />
          </div>
        ) : rows.length === 0 ? (
          <EmptyState
            icon={FileSpreadsheet}
            title="No purchases in this period"
            description="Stock received in the chosen dates appears here. Try a wider date range or another filter."
            className="py-14"
          />
        ) : (
          <div className="relative overflow-x-auto">
            <table className="w-full min-w-[1040px] text-left text-[0.8rem]">
              <caption className="sr-only">Inventory report</caption>
              <thead className={cell.head}>
                <tr>
                  <th scope="col" className={cell.th}>
                    Received
                  </th>
                  <th scope="col" className={cell.th}>
                    Item
                  </th>
                  <th scope="col" className={cell.thRight}>
                    Purchased
                  </th>
                  <th scope="col" className={cell.thRight}>
                    Unit price
                  </th>
                  <th scope="col" className={cell.thRight}>
                    Purchase cost
                  </th>
                  <th scope="col" className={cell.thRight}>
                    Used
                  </th>
                  <th scope="col" className={cell.thRight}>
                    Remaining
                  </th>
                  <th scope="col" className={cell.thRight}>
                    Waste
                  </th>
                  <th scope="col" className={cell.thRight}>
                    Waste cost
                  </th>
                  <th scope="col" className={cell.th}>
                    Expiry
                  </th>
                  <th scope="col" className={cell.th}>
                    Status
                  </th>
                </tr>
              </thead>
              <tbody className="divide-line divide-y">
                {rows.map((r) => {
                  const wasted = toNumber(r.waste_qty) > 0;
                  return (
                    <tr key={r.id} className="hover:bg-surface-muted">
                      <td className={cell.tdNowrap}>{formatDate(r.received_on)}</td>
                      <th
                        scope="row"
                        className={cn(cell.td, "text-left font-normal whitespace-nowrap")}
                      >
                        <ItemName
                          name={r.item.name}
                          sub={
                            <button
                              type="button"
                              className="hover:text-brand-700 font-mono hover:underline"
                              aria-label={`Open batch ${r.batch_code} of ${r.item.name}`}
                              onClick={() => {
                                openBatch(r.id);
                              }}
                            >
                              {r.batch_code}
                            </button>
                          }
                        />
                      </th>
                      <td className={cell.tdNum}>{formatQty(r.purchased_qty, r.item.unit)}</td>
                      <td className={cell.tdNum}>{formatUnitCost(r.unit_price, currency)}</td>
                      <td className={cn(cell.tdNum, "text-ink font-semibold")}>
                        {money(r.purchase_cost)}
                      </td>
                      <td className={cell.tdNum}>{formatQty(r.used_qty, r.item.unit)}</td>
                      <td className={cell.tdNum}>{formatQty(r.remaining_qty, r.item.unit)}</td>
                      <td className={cn(cell.tdNum, wasted && "text-danger-700 font-semibold")}>
                        {formatQty(r.waste_qty, r.item.unit)}
                      </td>
                      <td className={cn(cell.tdNum, wasted && "text-danger-700 font-semibold")}>
                        {money(r.waste_cost)}
                      </td>
                      <td className={cell.tdNowrap}>
                        {r.validity_days === null ? (
                          "No expiry"
                        ) : (
                          <>
                            {formatDate(r.expires_on)}
                            <span className="text-muted block text-xs">
                              {r.validity_days} {r.validity_days === 1 ? "day" : "days"}
                            </span>
                          </>
                        )}
                      </td>
                      <td className={cell.tdNowrap}>
                        <BatchStatusBadge batch={{ status: r.status, expiring_soon: false }} />
                      </td>
                    </tr>
                  );
                })}
              </tbody>
              <tfoot className="border-line bg-surface-muted border-t text-sm font-bold">
                <tr>
                  <th scope="row" colSpan={4} className="text-ink px-4 py-3 text-left">
                    Totals ({data.totals.purchases}{" "}
                    {data.totals.purchases === 1 ? "purchase" : "purchases"})
                  </th>
                  <td className={cn(cell.tdNum, "text-ink")}>{money(data.totals.purchase_cost)}</td>
                  <td className={cn(cell.tdNum, "text-muted font-semibold")}>
                    {money(data.totals.used_cost)} used
                  </td>
                  <td className={cn(cell.tdNum, "text-muted font-semibold")}>
                    {money(data.totals.remaining_value)} left
                  </td>
                  <td className={cell.td} />
                  <td className={cn(cell.tdNum, "text-danger-700")}>
                    {money(data.totals.waste_cost)}
                  </td>
                  <td colSpan={2} className={cell.td} />
                </tr>
              </tfoot>
            </table>
          </div>
        )}
      </Card>
      {data && rows.length > 0 && (
        <p className="text-muted mt-3 text-xs">
          Purchase cost = used cost + waste cost + remaining stock value. Expired stock is written
          off automatically at the start of its expiry date.
        </p>
      )}
    </>
  );
}
