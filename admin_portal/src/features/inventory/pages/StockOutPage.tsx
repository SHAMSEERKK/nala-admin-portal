import { Ban, ClipboardMinus, Minus, Search } from "lucide-react";
import { useDeferredValue, useState } from "react";

import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { EmptyState } from "@/components/ui/EmptyState";
import { InputField, SelectField } from "@/components/ui/Fields";
import { ErrorState, Pagination } from "@/components/ui/Misc";
import { PageHeader } from "@/components/ui/PageHeader";
import { IconButton } from "@/features/dining/components/config/IconButton";
import { ListSkeleton } from "@/features/dining/components/config/ListSkeleton";
import {
  fetchTransactions,
  voidTransaction,
  type TransactionFilters,
} from "@/features/inventory/api/inventoryApi";
import {
  BatchLink,
  FilterBar,
  ItemName,
  ToggleFilter,
} from "@/features/inventory/components/PageParts";
import { cell } from "@/features/inventory/tableStyles";
import { StockOutDialog } from "@/features/inventory/components/StockOutDialog";
import { VoidDialog } from "@/features/inventory/components/VoidDialog";
import {
  formatDate,
  formatMoney,
  formatQty,
  SOURCE_LABEL,
  toNumber,
  USAGE_REASONS,
} from "@/features/inventory/format";
import { useInventoryMutation, useInventoryQuery } from "@/features/inventory/hooks/useInventory";
import { useInventoryLinks } from "@/features/inventory/hooks/useInventoryLinks";
import type { StockTransaction } from "@/features/inventory/types";
import { useBranch } from "@/providers/branch-context";
import type { ApiError } from "@/services/api-error";
import { cn } from "@/utils/cn";

const PAGE_SIZE = 25;
const REASON_OPTIONS = [...USAGE_REASONS, { value: "unrecorded", label: "Used, not logged" }];

/** Stock taken out for the kitchen (usage) at the active branch, with voids. */
export function StockOutPage() {
  const { activeBranch } = useBranch();
  const currency = activeBranch.currency;
  const { openBatch } = useInventoryLinks();
  const [dialogKey, setDialogKey] = useState<number | null>(null);
  const [voiding, setVoiding] = useState<StockTransaction | null>(null);
  const [voidError, setVoidError] = useState<ApiError | null>(null);
  const [search, setSearch] = useState("");
  const deferredSearch = useDeferredValue(search);
  const [reason, setReason] = useState("");
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");
  const [showVoided, setShowVoided] = useState(true);
  const [page, setPage] = useState(1);

  const filters: TransactionFilters = {
    kind: "usage",
    search: deferredSearch.trim() || undefined,
    reason: reason || undefined,
    date_from: dateFrom || undefined,
    date_to: dateTo || undefined,
    voided: showVoided ? undefined : "false",
    page,
    page_size: PAGE_SIZE,
  };
  const query = useInventoryQuery(["transactions", filters], () => fetchTransactions(filters));
  const rows = query.data?.results ?? [];

  const voidMutation = useInventoryMutation(
    ({ id, reason: why }: { id: string; reason: string }) => voidTransaction(id, why),
    {
      success: "Usage voided; the stock is back in its batches",
      toastError: false,
      onSuccess: () => {
        setVoiding(null);
      },
      onError: setVoidError,
    },
  );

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
        title="Stock Out"
        description={`Stock taken out for the kitchen at ${activeBranch.name}. The batch that expires first is used first.`}
        actions={
          <Button
            allow="inventory.record_usage"
            icon={<Minus className="size-4" aria-hidden="true" />}
            onClick={openDialog}
          >
            Record usage
          </Button>
        }
      />

      <Card className="overflow-hidden">
        <FilterBar
          summary={
            query.data
              ? `${String(query.data.summary.count)} ${query.data.summary.count === 1 ? "entry" : "entries"} · cost ${formatMoney(query.data.summary.value, currency)}`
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
              placeholder="Item or remarks"
              value={search}
              className="pl-9"
              onChange={(e) => {
                reset(setSearch)(e.target.value);
              }}
            />
          </div>
          <SelectField
            label="Reason"
            value={reason}
            onChange={(e) => {
              reset(setReason)(e.target.value);
            }}
          >
            <option value="">All reasons</option>
            {REASON_OPTIONS.map((r) => (
              <option key={r.value} value={r.value}>
                {r.label}
              </option>
            ))}
          </SelectField>
          <InputField
            label="From"
            type="date"
            value={dateFrom}
            onChange={(e) => {
              reset(setDateFrom)(e.target.value);
            }}
          />
          <InputField
            label="To"
            type="date"
            value={dateTo}
            min={dateFrom || undefined}
            onChange={(e) => {
              reset(setDateTo)(e.target.value);
            }}
          />
          <ToggleFilter
            label="Show voided"
            checked={showVoided}
            onChange={(v) => {
              reset(setShowVoided)(v);
            }}
          />
        </FilterBar>

        {query.isPending ? (
          <ListSkeleton label="Loading stock usage" />
        ) : query.isError ? (
          <div className="p-5">
            <ErrorState
              message="We couldn't load the stock usage."
              onRetry={() => void query.refetch()}
            />
          </div>
        ) : rows.length === 0 ? (
          <EmptyState
            icon={ClipboardMinus}
            title="No usage recorded"
            description="Record stock taken out for the kitchen. Used quantities updated on a purchase also appear here."
            action={
              <Button
                allow="inventory.record_usage"
                icon={<Minus className="size-4" aria-hidden="true" />}
                onClick={openDialog}
              >
                Record usage
              </Button>
            }
            className="py-14"
          />
        ) : (
          <>
            <div className="relative overflow-x-auto">
              <table className="w-full min-w-[1080px] text-left text-sm">
                <caption className="sr-only">Stock usage</caption>
                <thead className={cell.head}>
                  <tr>
                    <th scope="col" className={cell.th}>
                      Date
                    </th>
                    <th scope="col" className={cell.th}>
                      Item
                    </th>
                    <th scope="col" className={cell.thRight}>
                      Quantity
                    </th>
                    <th scope="col" className={cell.th}>
                      Reason
                    </th>
                    <th scope="col" className={cell.th}>
                      Batches
                    </th>
                    <th scope="col" className={cell.thRight}>
                      Cost
                    </th>
                    <th scope="col" className={cell.th}>
                      By
                    </th>
                    <th scope="col" className={cell.thRight}>
                      <span className="sr-only">Actions</span>
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-line divide-y">
                  {rows.map((t) => {
                    const voided = t.voided_at !== null;
                    const detail = [SOURCE_LABEL[t.source], t.remarks].filter(Boolean).join(" · ");
                    return (
                      <tr
                        key={t.id}
                        className={cn("hover:bg-surface-muted", voided && "text-muted")}
                      >
                        <td className={cell.tdNowrap}>{formatDate(t.business_date)}</td>
                        <th scope="row" className={`${cell.td} text-left font-normal`}>
                          <span className="flex flex-wrap items-center gap-2">
                            <span className={cn(voided && "line-through")}>
                              <ItemName name={t.item.name} />
                            </span>
                            {voided && <Badge>Voided</Badge>}
                          </span>
                        </th>
                        <td className={cn(cell.tdNum, voided && "line-through")}>
                          {formatQty(Math.abs(toNumber(t.quantity)), t.item.unit)}
                        </td>
                        <td className={cell.td}>
                          <span className="block whitespace-nowrap">{t.reason_label}</span>
                          <span
                            className="text-muted block max-w-[18rem] truncate text-xs"
                            title={detail}
                          >
                            {detail}
                          </span>
                        </td>
                        <td className={cell.td}>
                          <div className="flex flex-wrap gap-x-2 gap-y-1">
                            {t.batches.map((b) => (
                              <BatchLink
                                key={b.id}
                                code={b.batch_code}
                                onClick={() => {
                                  openBatch(b.id);
                                }}
                              />
                            ))}
                          </div>
                        </td>
                        <td className={cn(cell.tdNum, voided && "line-through")}>
                          {formatMoney(Math.abs(toNumber(t.value)), currency)}
                        </td>
                        <td className={`${cell.tdNowrap} text-muted`}>{t.actor ?? "System"}</td>
                        <td className={`${cell.tdNowrap} py-2`}>
                          <div className="flex justify-end">
                            {!voided && t.source !== "stocktake" && (
                              <IconButton
                                allow="inventory.adjust_stock"
                                label={`Void usage of ${t.item.name}`}
                                tone="danger"
                                onClick={() => {
                                  voidMutation.reset();
                                  setVoidError(null);
                                  setVoiding(t);
                                }}
                              >
                                <Ban className="size-4" aria-hidden="true" />
                              </IconButton>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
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

      {dialogKey !== null && (
        <StockOutDialog
          key={dialogKey}
          kind="usage"
          onClose={() => {
            setDialogKey(null);
          }}
        />
      )}

      {voiding && (
        <VoidDialog
          key={voiding.id}
          title={`Void usage of ${voiding.item.name}?`}
          body={
            <p>
              {formatQty(Math.abs(toNumber(voiding.quantity)), voiding.item.unit)} goes back into
              the batches it was taken from. The entry stays in the list as voided.
            </p>
          }
          pending={voidMutation.isPending}
          error={voidError}
          onConfirm={(why) => {
            setVoidError(null);
            voidMutation.mutate({ id: voiding.id, reason: why });
          }}
          onClose={() => {
            setVoiding(null);
          }}
        />
      )}
    </>
  );
}
