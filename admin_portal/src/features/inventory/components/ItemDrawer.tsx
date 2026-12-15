import { Archive, Minus, PackagePlus, Pencil, Recycle } from "lucide-react";
import { useState, type ReactNode } from "react";

import { Button } from "@/components/ui/Button";
import { ErrorState, Skeleton } from "@/components/ui/Misc";
import { Overlay } from "@/components/ui/Overlay";
import { ConfirmAction } from "@/features/dining/components/ConfirmAction";
import { FormAlert } from "@/features/dining/components/config/FormAlert";
import { archiveItem, fetchItem } from "@/features/inventory/api/inventoryApi";
import { ItemFormDialog } from "@/features/inventory/components/ItemFormDialog";
import { MovementTable } from "@/features/inventory/components/MovementTable";
import { BatchLink } from "@/features/inventory/components/PageParts";
import { cell } from "@/features/inventory/tableStyles";
import { ReceiveStockDialog } from "@/features/inventory/components/ReceiveStockDialog";
import { BatchStatusBadge, StockStatusBadge } from "@/features/inventory/components/StatusBadges";
import { StockOutDialog } from "@/features/inventory/components/StockOutDialog";
import {
  formatDate,
  formatMoney,
  formatQty,
  formatUnitCost,
  toNumber,
} from "@/features/inventory/format";
import { useInventoryMutation, useInventoryQuery } from "@/features/inventory/hooks/useInventory";
import type { ItemDetail } from "@/features/inventory/types";
import { useBranch } from "@/providers/branch-context";
import type { ApiError } from "@/services/api-error";

type Action = "receive" | "usage" | "waste" | "edit" | "archive";

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="text-muted text-[0.7rem] font-semibold tracking-wide uppercase">{label}</dt>
      <dd className="text-ink mt-1 truncate text-sm font-semibold tabular-nums">{children}</dd>
    </div>
  );
}

/** One catalogue item at the selected branch: stock position, batches, history, actions. */
export function ItemDrawer({
  id,
  onClose,
  onOpenBatch,
}: {
  id: string;
  onClose: () => void;
  onOpenBatch: (id: string) => void;
}) {
  const { activeBranch } = useBranch();
  const currency = activeBranch.currency;
  const query = useInventoryQuery(["item", id], () => fetchItem(id));
  const [action, setAction] = useState<Action | null>(null);
  const [archiveError, setArchiveError] = useState<ApiError | null>(null);

  const archive = useInventoryMutation(() => archiveItem(id), {
    success: "Item archived",
    toastError: false,
    onSuccess: () => {
      setAction(null);
      onClose();
    },
    onError: setArchiveError,
  });

  const item = query.data;
  const close = () => {
    setAction(null);
  };

  return (
    <>
      <Overlay
        open
        variant="drawer"
        size="lg"
        onClose={onClose}
        title={item?.name ?? "Item"}
        description={item ? (item.category?.name ?? "No category") : undefined}
      >
        {query.isPending ? (
          <div role="status" aria-label="Loading item" className="space-y-3">
            <Skeleton className="h-24 w-full" />
            <Skeleton className="h-40 w-full" />
          </div>
        ) : query.isError || !item ? (
          <ErrorState message="We couldn't load this item." onRetry={() => void query.refetch()} />
        ) : (
          <div className="space-y-6">
            <ItemSummary item={item} currency={currency} />
            <div className="flex flex-wrap gap-2">
              <Button
                allow="inventory.receive_stock"
                icon={<PackagePlus className="size-4" aria-hidden="true" />}
                onClick={() => {
                  setAction("receive");
                }}
              >
                Add stock
              </Button>
              <Button
                allow="inventory.record_usage"
                variant="secondary"
                icon={<Minus className="size-4" aria-hidden="true" />}
                disabled={toNumber(item.on_hand) <= 0}
                onClick={() => {
                  setAction("usage");
                }}
              >
                Record usage
              </Button>
              <Button
                allow="inventory.record_waste"
                variant="secondary"
                icon={<Recycle className="size-4" aria-hidden="true" />}
                disabled={toNumber(item.on_hand) <= 0}
                onClick={() => {
                  setAction("waste");
                }}
              >
                Log wastage
              </Button>
              <Button
                allow="inventory.manage_catalogue"
                variant="secondary"
                icon={<Pencil className="size-4" aria-hidden="true" />}
                onClick={() => {
                  setAction("edit");
                }}
              >
                Edit item
              </Button>
              <Button
                allow="inventory.manage_catalogue"
                variant="ghost"
                className="text-danger-700"
                icon={<Archive className="size-4" aria-hidden="true" />}
                onClick={() => {
                  archive.reset();
                  setArchiveError(null);
                  setAction("archive");
                }}
              >
                Archive item
              </Button>
            </div>
            <BatchList item={item} currency={currency} onOpenBatch={onOpenBatch} />
            <section className="border-line border-t pt-5">
              <h3 className="text-ink mb-3 text-sm font-bold">Recent movements</h3>
              <MovementTable
                movements={item.movements}
                currency={currency}
                caption={`Recent stock movements for ${item.name}`}
                onOpenBatch={onOpenBatch}
              />
            </section>
          </div>
        )}
      </Overlay>

      {item && action === "receive" && (
        <ReceiveStockDialog key={`receive-${item.id}`} initialItemId={item.id} onClose={close} />
      )}
      {item && (action === "usage" || action === "waste") && (
        <StockOutDialog
          key={`${action}-${item.id}`}
          kind={action}
          initialItemId={item.id}
          onClose={close}
        />
      )}
      {item && action === "edit" && (
        <ItemFormDialog key={`edit-${item.id}`} item={item} onClose={close} />
      )}
      {item && (
        <ConfirmAction
          open={action === "archive"}
          title={`Archive ${item.name}?`}
          confirmLabel="Archive"
          danger
          pending={archive.isPending}
          error={archiveError}
          body={
            <div className="space-y-3">
              <p>
                The item is removed from the catalogue for every branch. Its past batches, movements
                and reports are kept. Items that still have stock at any branch can&apos;t be
                archived.
              </p>
              <FormAlert error={archiveError} />
            </div>
          }
          onConfirm={() => {
            if (!archive.isPending) archive.mutate(undefined);
          }}
          onClose={close}
        />
      )}
    </>
  );
}

function ItemSummary({ item, currency }: { item: ItemDetail; currency: string }) {
  const unit = item.unit;
  return (
    <section className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <StockStatusBadge status={item.stock_status} />
      </div>
      <dl className="border-line bg-surface-muted grid grid-cols-2 gap-x-4 gap-y-4 rounded-xl border p-4 sm:grid-cols-3">
        <Fact label="On hand">{formatQty(item.on_hand, unit)}</Fact>
        <Fact label="Stock value">{formatMoney(item.stock_value, currency)}</Fact>
        <Fact label="Next expiry">{formatDate(item.next_expiry)}</Fact>
        <Fact label="Reorder level">
          {item.reorder_level === null ? "—" : formatQty(item.reorder_level, unit)}
        </Fact>
        <Fact label="Last unit price">
          {item.last_unit_cost === null ? "—" : formatUnitCost(item.last_unit_cost, currency)}
        </Fact>
        <Fact label="Purchase price">
          {item.default_unit_cost === null ? "—" : formatUnitCost(item.default_unit_cost, currency)}
        </Fact>
        <Fact label="Validity period">
          {item.default_validity_days === null
            ? "Doesn't expire"
            : `${String(item.default_validity_days)} days`}
        </Fact>
        <Fact label="Unit">{item.unit_label}</Fact>
        <Fact label="Category">{item.category?.name ?? "—"}</Fact>
        <Fact label="Default supplier">{item.default_supplier?.name ?? "—"}</Fact>
      </dl>
    </section>
  );
}

function BatchList({
  item,
  currency,
  onOpenBatch,
}: {
  item: ItemDetail;
  currency: string;
  onOpenBatch: (id: string) => void;
}) {
  return (
    <section className="border-line border-t pt-5">
      <h3 className="text-ink mb-3 text-sm font-bold">Batches</h3>
      {item.batches.length === 0 ? (
        <p className="text-muted px-1 py-4 text-sm">No stock received at this branch yet.</p>
      ) : (
        <div className="border-line relative overflow-x-auto rounded-xl border">
          <table className="w-full min-w-[600px] text-left text-sm">
            <caption className="sr-only">{`Batches of ${item.name}`}</caption>
            <thead className={cell.head}>
              <tr>
                <th scope="col" className="px-3 py-2.5 font-semibold whitespace-nowrap">
                  Batch
                </th>
                <th scope="col" className="px-3 py-2.5 font-semibold whitespace-nowrap">
                  Received
                </th>
                <th scope="col" className="px-3 py-2.5 font-semibold whitespace-nowrap">
                  Expiry
                </th>
                <th scope="col" className="px-3 py-2.5 text-right font-semibold whitespace-nowrap">
                  Remaining
                </th>
                <th scope="col" className="px-3 py-2.5 text-right font-semibold whitespace-nowrap">
                  Value
                </th>
                <th scope="col" className="px-3 py-2.5 font-semibold whitespace-nowrap">
                  Status
                </th>
              </tr>
            </thead>
            <tbody className="divide-line divide-y">
              {item.batches.map((b) => (
                <tr key={b.id} className="hover:bg-surface-muted">
                  <td className="px-3 py-2.5">
                    <BatchLink
                      code={b.batch_code}
                      onClick={() => {
                        onOpenBatch(b.id);
                      }}
                    />
                  </td>
                  <td className="px-3 py-2.5 whitespace-nowrap">{formatDate(b.received_on)}</td>
                  <td className="px-3 py-2.5 whitespace-nowrap">{formatDate(b.expires_on)}</td>
                  <td className="px-3 py-2.5 text-right whitespace-nowrap tabular-nums">
                    {formatQty(b.quantity_remaining, b.item.unit)}
                  </td>
                  <td className="px-3 py-2.5 text-right whitespace-nowrap tabular-nums">
                    {formatMoney(b.remaining_value, currency)}
                  </td>
                  <td className="px-3 py-2.5 whitespace-nowrap">
                    <BatchStatusBadge batch={b} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
