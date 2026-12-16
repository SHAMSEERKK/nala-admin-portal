import {
  Boxes,
  CircleAlert,
  Clock,
  PackagePlus,
  PackageX,
  Plus,
  Search,
  Wallet,
} from "lucide-react";
import { useDeferredValue, useState } from "react";

import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { EmptyState } from "@/components/ui/EmptyState";
import { InputField, SelectField } from "@/components/ui/Fields";
import { ErrorState, Pagination, StatCard } from "@/components/ui/Misc";
import { PageHeader } from "@/components/ui/PageHeader";
import { ListSkeleton } from "@/features/dining/components/config/ListSkeleton";
import {
  fetchCategories,
  fetchItems,
  fetchOverview,
  type ItemFilters,
} from "@/features/inventory/api/inventoryApi";
import { ItemFormDialog } from "@/features/inventory/components/ItemFormDialog";
import { FilterBar, ItemName, StatGrid } from "@/features/inventory/components/PageParts";
import { cell } from "@/features/inventory/tableStyles";
import { ReceiveStockDialog } from "@/features/inventory/components/ReceiveStockDialog";
import { ExpiringBadge, StockStatusBadge } from "@/features/inventory/components/StatusBadges";
import { formatDate, formatMoney, formatQty } from "@/features/inventory/format";
import { useInventoryQuery } from "@/features/inventory/hooks/useInventory";
import { useInventoryLinks } from "@/features/inventory/hooks/useInventoryLinks";
import { useBranch } from "@/providers/branch-context";

const PAGE_SIZE = 25;

const STATUS_OPTIONS: { value: NonNullable<ItemFilters["status"]> | ""; label: string }[] = [
  { value: "", label: "All items" },
  { value: "attention", label: "Needs attention (low or out)" },
  { value: "in_stock", label: "In stock" },
  { value: "low_stock", label: "Low stock" },
  { value: "out_of_stock", label: "Out of stock" },
  { value: "not_stocked", label: "Not stocked here" },
];

const ORDERING_OPTIONS = [
  { value: "name", label: "Name (A–Z)" },
  { value: "-name", label: "Name (Z–A)" },
  { value: "on_hand", label: "On hand (lowest first)" },
  { value: "-on_hand", label: "On hand (highest first)" },
  { value: "-stock_value", label: "Stock value (highest first)" },
  { value: "next_expiry", label: "Next expiry (soonest first)" },
];

type Dialog = "item" | "receive" | null;

/** Catalogue items with the selected branch's stock position. */
export function InventoryItemsPage() {
  const { activeBranch } = useBranch();
  const currency = activeBranch.currency;
  const { openItem } = useInventoryLinks();

  const [search, setSearch] = useState("");
  const deferredSearch = useDeferredValue(search);
  const [category, setCategory] = useState("");
  const [status, setStatus] = useState<ItemFilters["status"] | "">("");
  const [ordering, setOrdering] = useState("name");
  const [page, setPage] = useState(1);
  const [dialog, setDialog] = useState<Dialog>(null);

  const filters: ItemFilters = {
    search: deferredSearch.trim() || undefined,
    category: category || undefined,
    status: status || undefined,
    ordering,
    page,
    page_size: PAGE_SIZE,
  };
  const overview = useInventoryQuery(["overview"], fetchOverview);
  const categories = useInventoryQuery(["categories"], fetchCategories);
  const items = useInventoryQuery(["items", filters], () => fetchItems(filters));

  const reset =
    <T,>(setter: (v: T) => void) =>
    (v: T) => {
      setter(v);
      setPage(1);
    };
  const rows = items.data?.results ?? [];
  const filtered = Boolean(filters.search ?? filters.category ?? filters.status);
  const o = overview.data;

  return (
    <>
      <PageHeader
        eyebrow="Inventory & Stock"
        title="Inventory Items"
        description={`Stock levels, reorder points and expiry at ${activeBranch.name}. Items are shared by all branches.`}
        actions={
          <>
            <Button
              allow="inventory.receive_stock"
              variant="secondary"
              icon={<PackagePlus className="size-4" aria-hidden="true" />}
              onClick={() => {
                setDialog("receive");
              }}
            >
              Add stock
            </Button>
            <Button
              allow="inventory.manage_catalogue"
              icon={<Plus className="size-4" aria-hidden="true" />}
              onClick={() => {
                setDialog("item");
              }}
            >
              Add item
            </Button>
          </>
        }
      />

      <StatGrid cols={5}>
        <StatCard
          label="Items tracked"
          value={o ? o.items_tracked : "—"}
          icon={<Boxes className="size-4" aria-hidden="true" />}
        />
        <StatCard
          label="Low stock"
          value={o ? o.low_stock : "—"}
          tone="warning"
          icon={<CircleAlert className="size-4" aria-hidden="true" />}
        />
        <StatCard
          label="Out of stock"
          value={o ? o.out_of_stock : "—"}
          tone="danger"
          icon={<PackageX className="size-4" aria-hidden="true" />}
        />
        <StatCard
          label="Stock value"
          value={o ? formatMoney(o.stock_value, currency) : "—"}
          tone="success"
          icon={<Wallet className="size-4" aria-hidden="true" />}
          hint="Usable stock at cost"
        />
        <StatCard
          label="Expiring soon"
          value={o ? o.expiring_soon : "—"}
          tone="warning"
          icon={<Clock className="size-4" aria-hidden="true" />}
          {...(o ? { hint: `Within ${String(o.expiry_alert_days)} days` } : {})}
        />
      </StatGrid>

      <Card className="overflow-hidden">
        <FilterBar
          summary={
            items.data
              ? `${String(items.data.count)} ${items.data.count === 1 ? "item" : "items"}`
              : undefined
          }
        >
          <div className="relative">
            <Search
              className="text-muted pointer-events-none absolute bottom-3 left-3 size-4"
              aria-hidden="true"
            />
            <InputField
              label="Search"
              type="search"
              placeholder="Item name"
              className="pl-9"
              value={search}
              onChange={(e) => {
                reset(setSearch)(e.target.value);
              }}
            />
          </div>
          <SelectField
            label="Category"
            value={category}
            onChange={(e) => {
              reset(setCategory)(e.target.value);
            }}
          >
            <option value="">All categories</option>
            {categories.data?.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
            <option value="none">No category</option>
          </SelectField>
          <SelectField
            label="Stock status"
            value={status ?? ""}
            onChange={(e) => {
              reset(setStatus)(e.target.value as ItemFilters["status"] | "");
            }}
          >
            {STATUS_OPTIONS.map((s) => (
              <option key={s.value} value={s.value}>
                {s.label}
              </option>
            ))}
          </SelectField>
          <SelectField
            label="Sort by"
            value={ordering}
            onChange={(e) => {
              reset(setOrdering)(e.target.value);
            }}
          >
            {ORDERING_OPTIONS.map((s) => (
              <option key={s.value} value={s.value}>
                {s.label}
              </option>
            ))}
          </SelectField>
        </FilterBar>

        {items.isPending ? (
          <ListSkeleton label="Loading inventory items" />
        ) : items.isError ? (
          <div className="p-5">
            <ErrorState
              message="We couldn't load the inventory items."
              onRetry={() => void items.refetch()}
            />
          </div>
        ) : rows.length === 0 ? (
          <EmptyState
            icon={Boxes}
            title={filtered ? "No items match these filters" : "No inventory items yet"}
            description={
              filtered
                ? "Try a different search, category or status."
                : "Add your first item, for example Tomato in kilograms, then add stock for it."
            }
            action={
              filtered ? undefined : (
                <Button
                  allow="inventory.manage_catalogue"
                  icon={<Plus className="size-4" aria-hidden="true" />}
                  onClick={() => {
                    setDialog("item");
                  }}
                >
                  Add item
                </Button>
              )
            }
            className="py-14"
          />
        ) : (
          <>
            <div className="relative overflow-x-auto">
              <table className="w-full min-w-[900px] text-left text-sm">
                <caption className="sr-only">Inventory items</caption>
                <thead className={cell.head}>
                  <tr>
                    <th scope="col" className={cell.th}>
                      Item
                    </th>
                    <th scope="col" className={cell.thRight}>
                      On hand
                    </th>
                    <th scope="col" className={cell.thRight}>
                      Reorder level
                    </th>
                    <th scope="col" className={cell.thRight}>
                      Stock value
                    </th>
                    <th scope="col" className={cell.th}>
                      Next expiry
                    </th>
                    <th scope="col" className={cell.th}>
                      Status
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-line divide-y">
                  {rows.map((item) => (
                    <tr key={item.id} className="hover:bg-surface-muted">
                      <th scope="row" className={`${cell.td} text-left font-normal`}>
                        <ItemName
                          name={item.name}
                          sub={item.category?.name ?? "No category"}
                          onClick={() => {
                            openItem(item.id);
                          }}
                        />
                      </th>
                      <td className={`${cell.tdNum} text-ink font-semibold`}>
                        {formatQty(item.on_hand, item.unit)}
                      </td>
                      <td className={`${cell.tdNum} text-ink-soft`}>
                        {item.reorder_level === null
                          ? "—"
                          : formatQty(item.reorder_level, item.unit)}
                      </td>
                      <td className={`${cell.tdNum} text-ink-soft`}>
                        {formatMoney(item.stock_value, currency)}
                      </td>
                      <td className={cell.tdNowrap}>
                        <span className="flex items-center gap-1.5">
                          <span className="text-ink-soft">{formatDate(item.next_expiry)}</span>
                          {item.expiring_soon && <ExpiringBadge />}
                        </span>
                      </td>
                      <td className={cell.tdNowrap}>
                        <StockStatusBadge status={item.stock_status} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <Pagination
              page={page}
              count={items.data.count}
              pageSize={PAGE_SIZE}
              onPage={setPage}
            />
          </>
        )}
      </Card>

      {dialog === "item" && (
        <ItemFormDialog
          key="new-item"
          item={null}
          onClose={() => {
            setDialog(null);
          }}
        />
      )}
      {dialog === "receive" && (
        <ReceiveStockDialog
          key="receive"
          onClose={() => {
            setDialog(null);
          }}
        />
      )}
    </>
  );
}
