import { PackagePlus, Search, Truck } from "lucide-react";
import { useDeferredValue, useState } from "react";

import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { EmptyState } from "@/components/ui/EmptyState";
import { InputField, SelectField } from "@/components/ui/Fields";
import { ErrorState, Pagination } from "@/components/ui/Misc";
import { PageHeader } from "@/components/ui/PageHeader";
import { ListSkeleton } from "@/features/dining/components/config/ListSkeleton";
import {
  fetchBatches,
  fetchSuppliers,
  type BatchFilters,
} from "@/features/inventory/api/inventoryApi";
import { ReceiveStockDialog } from "@/features/inventory/components/ReceiveStockDialog";
import { UpdateUsageDialog } from "@/features/inventory/components/UpdateUsageDialog";
import {
  BatchLink,
  FilterBar,
  ItemName,
  RowAction,
} from "@/features/inventory/components/PageParts";
import { cell } from "@/features/inventory/tableStyles";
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
import type { Batch } from "@/features/inventory/types";
import { useBranch } from "@/providers/branch-context";
import { cn } from "@/utils/cn";

const PAGE_SIZE = 25;

/** Deliveries received at the active branch, newest first, and the Add stock form. */
export function StockInPage() {
  const { activeBranch } = useBranch();
  const currency = activeBranch.currency;
  const { openBatch } = useInventoryLinks();
  const [dialogKey, setDialogKey] = useState<number | null>(null);
  const [updating, setUpdating] = useState<Batch | null>(null);
  const [search, setSearch] = useState("");
  const deferredSearch = useDeferredValue(search);
  const [supplier, setSupplier] = useState("");
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");
  const [page, setPage] = useState(1);
  const suppliers = useInventoryQuery(["suppliers"], () => fetchSuppliers());

  const filters: BatchFilters = {
    ordering: "-received_on",
    search: deferredSearch.trim() || undefined,
    supplier: supplier || undefined,
    received_from: dateFrom || undefined,
    received_to: dateTo || undefined,
    page,
    page_size: PAGE_SIZE,
  };
  const query = useInventoryQuery(["batches", "stock-in", filters], () => fetchBatches(filters));
  const rows = query.data?.results ?? [];
  const reset =
    <T,>(setter: (v: T) => void) =>
    (v: T) => {
      setter(v);
      setPage(1);
    };
  const openDialog = () => {
    setDialogKey(Date.now());
  };

  return (
    <>
      <PageHeader
        eyebrow="Inventory & Stock"
        title="Stock In"
        description={`Record deliveries received at ${activeBranch.name}. Each delivery becomes a batch with its own price and expiry date.`}
        actions={
          <Button
            allow="inventory.receive_stock"
            icon={<PackagePlus className="size-4" aria-hidden="true" />}
            onClick={openDialog}
          >
            Add stock
          </Button>
        }
      />

      <Card className="overflow-hidden">
        <FilterBar
          summary={
            query.data
              ? `${String(query.data.summary.count)} ${query.data.summary.count === 1 ? "delivery" : "deliveries"} · total ${formatMoney(query.data.summary.total_cost, currency)}`
              : undefined
          }
        >
          <div className="relative sm:col-span-2 lg:col-span-1">
            <Search
              className="text-muted pointer-events-none absolute bottom-3 left-3 size-4"
              aria-hidden="true"
            />
            <InputField
              label="Search"
              placeholder="Item, batch code or invoice"
              value={search}
              className="pl-9"
              onChange={(e) => {
                reset(setSearch)(e.target.value);
              }}
            />
          </div>
          <SelectField
            label="Supplier"
            value={supplier}
            onChange={(e) => {
              reset(setSupplier)(e.target.value);
            }}
          >
            <option value="">All suppliers</option>
            {suppliers.data?.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </SelectField>
          <InputField
            label="Received from"
            type="date"
            value={dateFrom}
            onChange={(e) => {
              reset(setDateFrom)(e.target.value);
            }}
          />
          <InputField
            label="Received to"
            type="date"
            value={dateTo}
            min={dateFrom || undefined}
            onChange={(e) => {
              reset(setDateTo)(e.target.value);
            }}
          />
        </FilterBar>

        {query.isPending ? (
          <ListSkeleton label="Loading received stock" />
        ) : query.isError ? (
          <div className="p-5">
            <ErrorState
              message="We couldn't load the received stock."
              onRetry={() => void query.refetch()}
            />
          </div>
        ) : rows.length === 0 ? (
          <EmptyState
            icon={Truck}
            title="No deliveries found"
            description="Add stock when a delivery arrives. It will be listed here with its batch code and expiry date."
            action={
              <Button
                allow="inventory.receive_stock"
                icon={<PackagePlus className="size-4" aria-hidden="true" />}
                onClick={openDialog}
              >
                Add stock
              </Button>
            }
            className="py-14"
          />
        ) : (
          <>
            <div className="relative overflow-x-auto">
              <table className="w-full min-w-[960px] text-left text-sm">
                <caption className="sr-only">Received stock</caption>
                <thead className={cell.head}>
                  <tr>
                    <th scope="col" className={cell.th}>
                      Received
                    </th>
                    <th scope="col" className={cell.th}>
                      Item
                    </th>
                    <th scope="col" className={cell.th}>
                      Supplier / invoice
                    </th>
                    <th scope="col" className={cell.thRight}>
                      Quantity × price
                    </th>
                    <th scope="col" className={cell.thRight}>
                      Total
                    </th>
                    <th scope="col" className={cell.thRight}>
                      Used
                    </th>
                    <th scope="col" className={cell.thRight}>
                      Left
                    </th>
                    <th scope="col" className={cell.thRight}>
                      Waste
                    </th>
                    <th scope="col" className={cell.th}>
                      Expiry / status
                    </th>
                    <th scope="col" className={cell.thRight}>
                      <span className="sr-only">Actions</span>
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-line divide-y">
                  {rows.map((b) => (
                    <tr key={b.id} className="hover:bg-surface-muted">
                      <td className={cell.tdNowrap}>{formatDate(b.received_on)}</td>
                      <th scope="row" className={`${cell.td} text-left font-normal`}>
                        <ItemName
                          name={b.item.name}
                          sub={
                            <BatchLink
                              code={b.batch_code}
                              onClick={() => {
                                openBatch(b.id);
                              }}
                            />
                          }
                        />
                      </th>
                      <td className={`${cell.td} text-ink-soft`}>
                        <span className="block max-w-[8rem] truncate" title={b.supplier?.name}>
                          {b.supplier?.name ?? <span className="text-muted">—</span>}
                        </span>
                        {b.invoice_number && (
                          <span
                            className="text-muted block max-w-[8rem] truncate text-xs"
                            title={b.invoice_number}
                          >
                            {b.invoice_number}
                          </span>
                        )}
                      </td>
                      <td className={cell.tdNum}>
                        {formatQty(b.quantity_received, b.item.unit)}
                        <span className="text-muted block text-xs">
                          × {formatUnitCost(b.unit_cost, currency)}
                        </span>
                      </td>
                      <td className={`${cell.tdNum} text-ink font-semibold`}>
                        {formatMoney(b.total_cost, currency)}
                      </td>
                      <td className={cell.tdNum}>{formatQty(b.used_qty, b.item.unit)}</td>
                      <td className={cell.tdNum}>{formatQty(b.quantity_remaining, b.item.unit)}</td>
                      <td
                        className={cn(
                          cell.tdNum,
                          toNumber(b.wasted_qty) > 0 && "text-danger-700 font-semibold",
                        )}
                      >
                        {formatQty(b.wasted_qty, b.item.unit)}
                        {toNumber(b.waste_cost) > 0 && (
                          <span className="block text-xs">
                            {formatMoney(b.waste_cost, currency)}
                          </span>
                        )}
                      </td>
                      <td className={cell.tdNowrap}>
                        <span
                          className="block"
                          title={
                            b.validity_days === null
                              ? undefined
                              : `${String(b.validity_days)} ${b.validity_days === 1 ? "day" : "days"} validity`
                          }
                        >
                          {b.expires_on ? formatDate(b.expires_on) : "No expiry"}
                        </span>
                        <span className="mt-1 block">
                          <BatchStatusBadge batch={b} />
                        </span>
                      </td>
                      <td className={`${cell.tdNowrap} text-right`}>
                        {(b.status === "active" || (b.status === "wasted" && b.expired_at)) && (
                          <RowAction
                            label={`Update used quantity for ${b.item.name} batch ${b.batch_code}`}
                            onClick={() => {
                              setUpdating(b);
                            }}
                          >
                            Update
                          </RowAction>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <Pagination
              page={page}
              count={query.data.count}
              pageSize={PAGE_SIZE}
              onPage={setPage}
            />
          </>
        )}
      </Card>

      {updating && (
        <UpdateUsageDialog
          key={updating.id}
          batch={updating}
          onClose={() => {
            setUpdating(null);
          }}
        />
      )}
      {dialogKey !== null && (
        <ReceiveStockDialog
          key={dialogKey}
          onClose={() => {
            setDialogKey(null);
          }}
        />
      )}
    </>
  );
}
