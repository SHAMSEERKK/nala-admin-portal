import { Ban, CalendarDays, ListChecks, Plus, Recycle, Search } from "lucide-react";
import { useDeferredValue, useState } from "react";

import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { EmptyState } from "@/components/ui/EmptyState";
import { InputField, SelectField } from "@/components/ui/Fields";
import { ErrorState, Pagination, StatCard } from "@/components/ui/Misc";
import { PageHeader } from "@/components/ui/PageHeader";
import { ListSkeleton } from "@/features/dining/components/config/ListSkeleton";
import {
  fetchOverview,
  fetchTransactions,
  voidTransaction,
  type TransactionFilters,
} from "@/features/inventory/api/inventoryApi";
import {
  BatchLink,
  FilterBar,
  ItemName,
  RowAction,
  StatGrid,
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
  WASTE_REASONS,
} from "@/features/inventory/format";
import { useInventoryMutation, useInventoryQuery } from "@/features/inventory/hooks/useInventory";
import { useInventoryLinks } from "@/features/inventory/hooks/useInventoryLinks";
import type { StockTransaction } from "@/features/inventory/types";
import { useBranch } from "@/providers/branch-context";
import type { ApiError } from "@/services/api-error";
import { todayIn } from "@/utils/datetime";
import { cn } from "@/utils/cn";

const PAGE_SIZE = 25;

/** Every waste entry (manual, automatic expiry write-offs, stocktakes) with its loss. */
export function WastageLogsPage() {
  const { activeBranch } = useBranch();
  const currency = activeBranch.currency;
  const today = todayIn(activeBranch.timezone);
  const { openBatch } = useInventoryLinks();

  const [dateFrom, setDateFrom] = useState(`${today.slice(0, 8)}01`);
  const [dateTo, setDateTo] = useState(today);
  const [reason, setReason] = useState("");
  const [search, setSearch] = useState("");
  const deferredSearch = useDeferredValue(search);
  const [showVoided, setShowVoided] = useState(true);
  const [page, setPage] = useState(1);
  const [logging, setLogging] = useState(false);
  const [voiding, setVoiding] = useState<StockTransaction | null>(null);
  const [voidError, setVoidError] = useState<ApiError | null>(null);

  const filters: TransactionFilters = {
    kind: "waste",
    date_from: dateFrom || undefined,
    date_to: dateTo || undefined,
    reason: reason || undefined,
    search: deferredSearch.trim() || undefined,
    voided: showVoided ? undefined : "false",
    page,
    page_size: PAGE_SIZE,
  };
  const logs = useInventoryQuery(["transactions", filters], () => fetchTransactions(filters));
  const overview = useInventoryQuery(["overview"], fetchOverview);

  const voidMutation = useInventoryMutation(
    ({ id, reason: why }: { id: string; reason: string }) => voidTransaction(id, why),
    {
      success: "Waste entry voided",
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
  const rows = logs.data?.results ?? [];

  return (
    <>
      <PageHeader
        eyebrow="Expiry & Wastage"
        title="Wastage Logs"
        description={`Stock thrown away at ${activeBranch.name}, with the reason and the financial loss.`}
        actions={
          <Button
            allow="inventory.record_waste"
            icon={<Plus className="size-4" aria-hidden="true" />}
            onClick={() => {
              setLogging(true);
            }}
          >
            Log wastage
          </Button>
        }
      />

      <StatGrid cols={3}>
        <StatCard
          label="Loss in this view"
          tone="danger"
          icon={<Recycle className="size-4" aria-hidden="true" />}
          value={logs.data?.summary.value ? formatMoney(logs.data.summary.value, currency) : "—"}
          hint="Voided entries excluded"
        />
        <StatCard
          label="Waste entries"
          tone="warning"
          icon={<ListChecks className="size-4" aria-hidden="true" />}
          value={logs.data ? String(logs.data.summary.count) : "—"}
          hint="For these filters"
        />
        <StatCard
          label="Wasted today"
          tone="danger"
          icon={<CalendarDays className="size-4" aria-hidden="true" />}
          value={overview.data ? formatMoney(overview.data.waste_today, currency) : "—"}
          hint={formatDate(today)}
        />
      </StatGrid>

      <Card className="overflow-hidden">
        <FilterBar
          summary={
            logs.data
              ? `${String(logs.data.summary.count)} ${logs.data.summary.count === 1 ? "entry" : "entries"} · loss ${formatMoney(logs.data.summary.value ?? 0, currency)}`
              : undefined
          }
        >
          <InputField
            label="From"
            type="date"
            value={dateFrom}
            max={dateTo || today}
            onChange={(e) => {
              reset(setDateFrom)(e.target.value);
            }}
          />
          <InputField
            label="To"
            type="date"
            value={dateTo}
            min={dateFrom}
            max={today}
            onChange={(e) => {
              reset(setDateTo)(e.target.value);
            }}
          />
          <SelectField
            label="Reason"
            value={reason}
            onChange={(e) => {
              reset(setReason)(e.target.value);
            }}
          >
            <option value="">All reasons</option>
            {WASTE_REASONS.map((r) => (
              <option key={r.value} value={r.value}>
                {r.label}
              </option>
            ))}
          </SelectField>
          <div className="relative">
            <InputField
              label="Search"
              placeholder="Item or remarks"
              value={search}
              className="pl-9"
              onChange={(e) => {
                reset(setSearch)(e.target.value);
              }}
            />
            <Search
              className="text-muted pointer-events-none absolute bottom-3 left-3 size-4"
              aria-hidden="true"
            />
          </div>
          <ToggleFilter
            label="Show voided"
            checked={showVoided}
            onChange={(v) => {
              reset(setShowVoided)(v);
            }}
          />
        </FilterBar>

        {logs.isPending ? (
          <ListSkeleton label="Loading wastage log" />
        ) : logs.isError ? (
          <div className="p-5">
            <ErrorState
              message="We couldn't load the wastage log."
              onRetry={() => void logs.refetch()}
            />
          </div>
        ) : rows.length === 0 ? (
          <EmptyState
            icon={Recycle}
            title="No waste recorded"
            description="Nothing was logged as waste for these filters."
            className="py-14"
          />
        ) : (
          <>
            <div className="relative overflow-x-auto">
              <table className="w-full min-w-[1080px] text-left text-sm">
                <caption className="sr-only">Wastage log</caption>
                <thead className={cell.head}>
                  <tr>
                    <th scope="col" className={cell.th}>
                      Waste date
                    </th>
                    <th scope="col" className={cell.th}>
                      Item
                    </th>
                    <th scope="col" className={cell.thRight}>
                      Quantity
                    </th>
                    <th scope="col" className={cell.thRight}>
                      Loss
                    </th>
                    <th scope="col" className={cell.th}>
                      Reason
                    </th>
                    <th scope="col" className={cell.th}>
                      Source
                    </th>
                    <th scope="col" className={cell.th}>
                      Batch
                    </th>
                    <th scope="col" className={cell.th}>
                      Recorded by
                    </th>
                    <th scope="col" className={cell.th}>
                      Remarks
                    </th>
                    <th scope="col" className={cell.thRight}>
                      <span className="sr-only">Actions</span>
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-line divide-y">
                  {rows.map((t) => {
                    const voided = Boolean(t.voided_at);
                    const remarks =
                      voided && t.void_reason
                        ? `${t.remarks ? `${t.remarks} · ` : ""}Void reason: ${t.void_reason}`
                        : t.remarks;
                    return (
                      <tr
                        key={t.id}
                        className={cn("hover:bg-surface-muted", voided && "text-muted")}
                      >
                        <td className={cell.tdNowrap}>{formatDate(t.business_date)}</td>
                        <th scope="row" className={cn(cell.td, "text-left font-normal")}>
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
                        <td
                          className={cn(
                            cell.tdNum,
                            "font-semibold",
                            voided ? "line-through" : "text-danger-700",
                          )}
                        >
                          {formatMoney(Math.abs(toNumber(t.value)), currency)}
                        </td>
                        <td className={cell.tdNowrap}>{t.reason_label}</td>
                        <td className={cell.tdNowrap}>
                          {SOURCE_LABEL[t.source]}
                          {t.stocktake && (
                            <span className="text-muted block text-xs">
                              {t.stocktake.reference}
                            </span>
                          )}
                        </td>
                        <td className={cell.td}>
                          <span className="flex flex-col items-start gap-1">
                            {t.batches.map((b) => (
                              <BatchLink
                                key={b.id}
                                code={b.batch_code}
                                onClick={() => {
                                  openBatch(b.id);
                                }}
                              />
                            ))}
                          </span>
                        </td>
                        <td className={cell.tdNowrap}>{t.actor ?? "System"}</td>
                        <td className={cell.td}>
                          {remarks ? (
                            <span className="block max-w-[14rem] truncate" title={remarks}>
                              {remarks}
                            </span>
                          ) : (
                            <span className="text-muted">—</span>
                          )}
                        </td>
                        <td className={cn(cell.td, "text-right")}>
                          {!voided && t.source !== "stocktake" && t.source !== "expired" && (
                            <RowAction
                              allow="inventory.adjust_stock"
                              label={`Void waste entry for ${t.item.name}`}
                              icon={<Ban className="size-3.5" aria-hidden="true" />}
                              onClick={() => {
                                voidMutation.reset();
                                setVoidError(null);
                                setVoiding(t);
                              }}
                            >
                              Void
                            </RowAction>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <Pagination page={page} count={logs.data.count} pageSize={PAGE_SIZE} onPage={setPage} />
          </>
        )}
      </Card>

      {logging && (
        <StockOutDialog
          key="log-waste"
          kind="waste"
          onClose={() => {
            setLogging(false);
          }}
        />
      )}
      {voiding && (
        <VoidDialog
          key={voiding.id}
          title={`Void waste of ${voiding.item.name}?`}
          body={
            <p>
              The {formatQty(Math.abs(toNumber(voiding.quantity)), voiding.item.unit)} goes back to
              the same batches and the loss is removed from reports. The entry stays visible as
              voided.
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
