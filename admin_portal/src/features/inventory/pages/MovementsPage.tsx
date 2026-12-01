import { History } from "lucide-react";
import { useState } from "react";

import { Card } from "@/components/ui/Card";
import { EmptyState } from "@/components/ui/EmptyState";
import { InputField, SelectField } from "@/components/ui/Fields";
import { ErrorState, Pagination } from "@/components/ui/Misc";
import { PageHeader } from "@/components/ui/PageHeader";
import { ListSkeleton } from "@/features/dining/components/config/ListSkeleton";
import {
  fetchItemOptions,
  fetchMovements,
  type MovementFilters,
} from "@/features/inventory/api/inventoryApi";
import { MovementTable } from "@/features/inventory/components/MovementTable";
import { useInventoryQuery } from "@/features/inventory/hooks/useInventory";
import { useInventoryLinks } from "@/features/inventory/hooks/useInventoryLinks";
import type { MovementKind } from "@/features/inventory/types";
import { useBranch } from "@/providers/branch-context";

const PAGE_SIZE = 50;

const KINDS: { value: MovementKind; label: string }[] = [
  { value: "purchase", label: "Purchases" },
  { value: "usage", label: "Usage" },
  { value: "waste", label: "Waste" },
  { value: "adjustment", label: "Adjustments" },
];

/** The stock ledger of the active branch: every change, newest first. */
export function MovementsPage() {
  const { activeBranch } = useBranch();
  const { openBatch } = useInventoryLinks();
  const [item, setItem] = useState("");
  const [kind, setKind] = useState<MovementKind | "">("");
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");
  const [page, setPage] = useState(1);
  const items = useInventoryQuery(["items", "options"], fetchItemOptions);

  const filters: MovementFilters = {
    item: item || undefined,
    kind: kind || undefined,
    date_from: dateFrom || undefined,
    date_to: dateTo || undefined,
    page,
    page_size: PAGE_SIZE,
  };
  const query = useInventoryQuery(["movements", filters], () => fetchMovements(filters));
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
        title="Stock Movements"
        description={`Every change to stock at ${activeBranch.name}, newest first. Entries are never deleted; corrections appear as reversals.`}
      />

      <div className="mb-4 grid grid-cols-2 gap-2 sm:grid-cols-4 lg:flex lg:flex-wrap lg:items-end">
        <SelectField
          label="Item"
          value={item}
          wrapperClassName="col-span-2 sm:col-span-1 lg:w-56"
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
          label="Type"
          value={kind}
          wrapperClassName="col-span-2 sm:col-span-1 lg:w-44"
          onChange={(e) => {
            reset(setKind)(e.target.value as MovementKind | "");
          }}
        >
          <option value="">All types</option>
          {KINDS.map((k) => (
            <option key={k.value} value={k.value}>
              {k.label}
            </option>
          ))}
        </SelectField>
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
      </div>

      <Card className="overflow-hidden">
        {query.isPending ? (
          <ListSkeleton label="Loading stock movements" />
        ) : query.isError ? (
          <div className="p-5">
            <ErrorState
              message="We couldn't load the stock movements."
              onRetry={() => void query.refetch()}
            />
          </div>
        ) : query.data.results.length === 0 ? (
          <EmptyState
            icon={History}
            title="No stock movements"
            description="Purchases, usage, waste and adjustments will appear here as they happen."
            className="py-14"
          />
        ) : (
          <>
            <MovementTable
              movements={query.data.results}
              currency={activeBranch.currency}
              caption="Stock movements"
              showItem
              onOpenBatch={openBatch}
            />
            <Pagination
              page={page}
              count={query.data.count}
              pageSize={PAGE_SIZE}
              onPage={setPage}
            />
          </>
        )}
      </Card>
    </>
  );
}
