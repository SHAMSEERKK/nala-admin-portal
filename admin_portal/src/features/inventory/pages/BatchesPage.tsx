import { ClipboardCheck, Layers, Search } from "lucide-react";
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
  fetchItemOptions,
  type BatchFilters,
} from "@/features/inventory/api/inventoryApi";
import { UpdateUsageDialog } from "@/features/inventory/components/UpdateUsageDialog";
import { BatchStatusBadge } from "@/features/inventory/components/StatusBadges";
import { expiryText, formatDate, formatMoney, formatQty } from "@/features/inventory/format";
import { useInventoryQuery } from "@/features/inventory/hooks/useInventory";
import { useInventoryLinks } from "@/features/inventory/hooks/useInventoryLinks";
import type { Batch, BatchStatusFilter } from "@/features/inventory/types";
import { useBranch } from "@/providers/branch-context";

const PAGE_SIZE = 25;

const STATUS_OPTIONS: { value: BatchStatusFilter | "all"; label: string }[] = [
  { value: "open", label: "With stock left" },
  { value: "active", label: "Active" },
  { value: "expiring", label: "Expiring soon" },
  { value: "depleted", label: "Used up" },
  { value: "wasted", label: "Waste" },
  { value: "voided", label: "Voided" },
  { value: "all", label: "All batches" },
];

const ORDERING = [
  { value: "-received_on", label: "Newest received" },
  { value: "expires_on", label: "Expiring soonest" },
  { value: "-total_cost", label: "Highest value" },
];

/** Every batch (delivery) at the active branch with its remaining stock and expiry. */
export function BatchesPage() {
  const { activeBranch } = useBranch();
  const currency = activeBranch.currency;
  const { openBatch } = useInventoryLinks();
  const [status, setStatus] = useState<BatchStatusFilter | "all">("open");
  const [search, setSearch] = useState("");
  const deferredSearch = useDeferredValue(search);
  const [item, setItem] = useState("");
  const [ordering, setOrdering] = useState("-received_on");
  const [page, setPage] = useState(1);
  const [reviewing, setReviewing] = useState<Batch | null>(null);
  const items = useInventoryQuery(["items", "options"], fetchItemOptions);

  const filters: BatchFilters = {
    status: status === "all" ? undefined : status,
    search: deferredSearch.trim() || undefined,
    item: item || undefined,
    ordering,
    page,
    page_size: PAGE_SIZE,
  };
  const query = useInventoryQuery(["batches", "list", filters], () => fetchBatches(filters));
  const rows = query.data?.results ?? [];
  const reset =
    <T,>(setter: (v: T) => void) =>
    (v: T) => {
      setter(v);
      setPage(1);
    };

  return (
    <>
      <PageHeader
        eyebrow="Inventory & Stock"
        title="Batch Management"
        description={`Each delivery at ${activeBranch.name} is a batch with its own price and expiry. Open one to use, waste, adjust or correct it.`}
      />

      <div className="mb-4 grid grid-cols-2 gap-2 sm:grid-cols-4 lg:flex lg:flex-wrap lg:items-end">
        <div className="relative col-span-2 lg:col-span-1">
          <Search
            className="text-muted pointer-events-none absolute bottom-3 left-3 size-4"
            aria-hidden="true"
          />
          <InputField
            label="Search"
            placeholder="Item, batch code or invoice"
            value={search}
            className="pl-9"
            wrapperClassName="lg:w-60"
            onChange={(e) => {
              reset(setSearch)(e.target.value);
            }}
          />
        </div>
        <SelectField
          label="Status"
          value={status}
          wrapperClassName="lg:w-48"
          onChange={(e) => {
            reset(setStatus)(e.target.value as BatchStatusFilter | "all");
          }}
        >
          {STATUS_OPTIONS.map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </SelectField>
        <SelectField
          label="Item"
          value={item}
          wrapperClassName="lg:w-52"
          onChange={(e) => {
            reset(setItem)(e.target.value);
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
          label="Sort by"
          value={ordering}
          wrapperClassName="col-span-2 sm:col-span-1 lg:w-48"
          onChange={(e) => {
            reset(setOrdering)(e.target.value);
          }}
        >
          {ORDERING.map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </SelectField>
      </div>

      <Card className="overflow-hidden">
        {query.isPending ? (
          <ListSkeleton label="Loading batches" />
        ) : query.isError ? (
          <div className="p-5">
            <ErrorState
              message="We couldn't load the batches."
              onRetry={() => void query.refetch()}
            />
          </div>
        ) : rows.length === 0 ? (
          <EmptyState
            icon={Layers}
            title="No batches match"
            description="Change the filters, or add stock under Stock In to create a batch."
            className="py-14"
          />
        ) : (
          <>
            <div className="relative overflow-x-auto">
              <table className="w-full min-w-[880px] text-left text-sm">
                <caption className="sr-only">Stock batches</caption>
                <thead className="bg-surface-muted text-muted border-line border-b text-xs">
                  <tr>
                    <th scope="col" className="px-4 py-3 font-semibold">
                      Batch
                    </th>
                    <th scope="col" className="px-3 py-3 font-semibold">
                      Item
                    </th>
                    <th scope="col" className="px-3 py-3 font-semibold">
                      Received
                    </th>
                    <th scope="col" className="px-3 py-3 font-semibold">
                      Expiry
                    </th>
                    <th scope="col" className="px-3 py-3 text-right font-semibold">
                      Remaining / received
                    </th>
                    <th scope="col" className="px-3 py-3 text-right font-semibold">
                      Value left
                    </th>
                    <th scope="col" className="px-3 py-3 font-semibold">
                      Status
                    </th>
                    <th scope="col" className="px-4 py-3 text-right font-semibold">
                      <span className="sr-only">Actions</span>
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-line divide-y">
                  {rows.map((b) => (
                    <tr key={b.id} className="hover:bg-surface-muted">
                      <td className="px-4 py-3">
                        <button
                          type="button"
                          className="text-brand-700 font-semibold hover:underline"
                          onClick={() => {
                            openBatch(b.id);
                          }}
                        >
                          {b.batch_code}
                        </button>
                      </td>
                      <th scope="row" className="text-ink px-3 py-3 font-semibold">
                        {b.item.name}
                      </th>
                      <td className="px-3 py-3 whitespace-nowrap">{formatDate(b.received_on)}</td>
                      <td className="px-3 py-3 whitespace-nowrap">
                        {b.expires_on ? formatDate(b.expires_on) : "No expiry"}
                        {b.expires_on && b.status !== "voided" && (
                          <span className="text-muted block text-xs">
                            {expiryText(b.days_to_expiry)}
                          </span>
                        )}
                      </td>
                      <td className="px-3 py-3 text-right whitespace-nowrap tabular-nums">
                        <span className="text-ink font-semibold">
                          {formatQty(b.quantity_remaining, b.item.unit)}
                        </span>{" "}
                        <span className="text-muted">/ {formatQty(b.quantity_received)}</span>
                      </td>
                      <td className="px-3 py-3 text-right whitespace-nowrap tabular-nums">
                        {formatMoney(b.remaining_value, currency)}
                      </td>
                      <td className="px-3 py-3">
                        <BatchStatusBadge batch={b} />
                      </td>
                      <td className="px-4 py-2 text-right">
                        {(b.status === "active" || (b.status === "wasted" && b.expired_at)) && (
                          <Button
                            allow="inventory.record_usage"
                            variant="secondary"
                            className="h-8 px-3 text-xs"
                            icon={<ClipboardCheck className="size-4" aria-hidden="true" />}
                            aria-label={`Update used quantity for ${b.item.name} batch ${b.batch_code}`}
                            onClick={() => {
                              setReviewing(b);
                            }}
                          >
                            Update used
                          </Button>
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

      {reviewing && (
        <UpdateUsageDialog
          key={reviewing.id}
          batch={reviewing}
          onClose={() => {
            setReviewing(null);
          }}
        />
      )}
    </>
  );
}
