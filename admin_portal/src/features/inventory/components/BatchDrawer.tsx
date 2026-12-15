import { Ban, ClipboardCheck, Pencil, Recycle, SlidersHorizontal } from "lucide-react";
import { useState, type ReactNode } from "react";

import { Button } from "@/components/ui/Button";
import { ErrorState, Skeleton } from "@/components/ui/Misc";
import { Overlay } from "@/components/ui/Overlay";
import { fetchBatch, voidBatch } from "@/features/inventory/api/inventoryApi";
import { AdjustBatchDialog } from "@/features/inventory/components/AdjustBatchDialog";
import { EditBatchDialog } from "@/features/inventory/components/EditBatchDialog";
import { MovementTable } from "@/features/inventory/components/MovementTable";
import { BatchStatusBadge } from "@/features/inventory/components/StatusBadges";
import { StockOutDialog } from "@/features/inventory/components/StockOutDialog";
import { UpdateUsageDialog } from "@/features/inventory/components/UpdateUsageDialog";
import { VoidDialog } from "@/features/inventory/components/VoidDialog";
import {
  expiryText,
  formatDate,
  formatMoney,
  formatQty,
  formatUnitCost,
  toNumber,
} from "@/features/inventory/format";
import { useInventoryMutation, useInventoryQuery } from "@/features/inventory/hooks/useInventory";
import type { BatchDetail } from "@/features/inventory/types";
import { useBranch } from "@/providers/branch-context";
import type { ApiError } from "@/services/api-error";

type Action = "update-usage" | "waste" | "adjust" | "edit" | "void";

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="text-muted text-[0.7rem] font-semibold tracking-wide uppercase">{label}</dt>
      <dd className="text-ink mt-1 truncate text-sm font-semibold tabular-nums">{children}</dd>
    </div>
  );
}

/** One batch: what was received, what is left, its expiry, history and actions. */
export function BatchDrawer({
  id,
  onClose,
  onOpenItem,
}: {
  id: string;
  onClose: () => void;
  onOpenItem?: (id: string) => void;
}) {
  const { activeBranch } = useBranch();
  const currency = activeBranch.currency;
  const query = useInventoryQuery(["batch", id], () => fetchBatch(id));
  const [action, setAction] = useState<Action | null>(null);
  const [voidError, setVoidError] = useState<ApiError | null>(null);
  const voiding = useInventoryMutation((reason: string) => voidBatch(id, reason), {
    success: "Receipt voided",
    toastError: false,
    onSuccess: () => {
      setAction(null);
    },
    onError: setVoidError,
  });

  const b = query.data;
  const usable = b?.status === "active" && toNumber(b.quantity_remaining) > 0;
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
        title={b ? `${b.item.name} · ${b.batch_code}` : "Batch"}
        description={b ? `Received ${formatDate(b.received_on)}` : undefined}
      >
        {query.isPending ? (
          <div role="status" aria-label="Loading batch" className="space-y-3">
            <Skeleton className="h-24 w-full" />
            <Skeleton className="h-40 w-full" />
          </div>
        ) : query.isError || !b ? (
          <ErrorState message="We couldn't load this batch." onRetry={() => void query.refetch()} />
        ) : (
          <div className="space-y-6">
            <BatchSummary batch={b} currency={currency} onOpenItem={onOpenItem} />
            <BatchActions batch={b} usable={usable} onAction={setAction} />
            <section className="border-line border-t pt-5">
              <h3 className="text-ink mb-3 text-sm font-bold">History</h3>
              <MovementTable
                movements={b.movements}
                currency={currency}
                caption={`Stock movements for batch ${b.batch_code}`}
                showBatch={false}
              />
            </section>
          </div>
        )}
      </Overlay>

      {b && action === "waste" && (
        <StockOutDialog
          kind="waste"
          initialItemId={b.item.id}
          initialBatchId={b.id}
          onClose={close}
        />
      )}
      {b && action === "update-usage" && <UpdateUsageDialog batch={b} onClose={close} />}
      {b && action === "adjust" && <AdjustBatchDialog batch={b} onClose={close} />}
      {b && action === "edit" && <EditBatchDialog batch={b} onClose={close} />}
      {b && action === "void" && (
        <VoidDialog
          title={`Void receipt ${b.batch_code}?`}
          body={
            <p>
              Use this when the delivery was entered by mistake. The batch is removed from stock and
              purchases; it stays visible as voided.
            </p>
          }
          pending={voiding.isPending}
          error={voidError}
          onConfirm={(reason) => {
            setVoidError(null);
            voiding.mutate(reason);
          }}
          onClose={close}
        />
      )}
    </>
  );
}

function BatchSummary({
  batch: b,
  currency,
  onOpenItem,
}: {
  batch: BatchDetail;
  currency: string;
  onOpenItem: ((id: string) => void) | undefined;
}) {
  const unit = b.item.unit;
  return (
    <section className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <BatchStatusBadge batch={b} />
        <span className="text-muted text-xs">{expiryText(b.days_to_expiry)}</span>
        {onOpenItem && (
          <button
            type="button"
            className="text-brand-700 ml-auto text-xs font-semibold hover:underline"
            onClick={() => {
              onOpenItem(b.item.id);
            }}
          >
            View item
          </button>
        )}
      </div>
      {b.status === "wasted" && b.expired_at && (
        <p className="bg-danger-50 text-danger-700 rounded-xl px-3 py-2 text-sm">
          Expired on {formatDate(b.expires_on)}: the stock that was left was written off as waste (
          {formatQty(b.wasted_qty, unit)}, {formatMoney(b.waste_cost, currency)}). If some of it had
          been used, use Update used quantity.
        </p>
      )}
      {b.voided_at && (
        <p className="bg-canvas text-ink-soft rounded-xl px-3 py-2 text-sm">
          Voided: {b.void_reason}
        </p>
      )}
      <dl className="border-line bg-surface-muted grid grid-cols-2 gap-x-4 gap-y-4 rounded-xl border p-4 sm:grid-cols-3">
        <Fact label="Purchased">{formatQty(b.quantity_received, unit)}</Fact>
        <Fact label="Unit price">{formatUnitCost(b.unit_cost, currency)}</Fact>
        <Fact label="Purchase cost">{formatMoney(b.total_cost, currency)}</Fact>
        <Fact label="Used">{formatQty(b.used_qty, unit)}</Fact>
        <Fact label="Remaining">{formatQty(b.quantity_remaining, unit)}</Fact>
        <Fact label="Waste">{formatQty(b.wasted_qty, unit)}</Fact>
        <Fact label="Waste cost">{formatMoney(b.waste_cost, currency)}</Fact>
        <Fact label="Validity">
          {b.validity_days === null ? "No expiry" : `${String(b.validity_days)} days`}
        </Fact>
        <Fact label="Expiry date">{formatDate(b.expires_on)}</Fact>
        <Fact label="Supplier">{b.supplier?.name ?? "—"}</Fact>
        <Fact label="Invoice">{b.invoice_number || "—"}</Fact>
        <Fact label="Received by">{b.received_by ?? "—"}</Fact>
      </dl>
      {b.notes && <p className="text-ink-soft text-sm">{b.notes}</p>}
    </section>
  );
}

function BatchActions({
  batch: b,
  usable,
  onAction,
}: {
  batch: BatchDetail;
  usable: boolean;
  onAction: (action: Action) => void;
}) {
  if (b.status === "voided") return null;
  return (
    <div className="flex flex-wrap gap-2">
      {(usable || (b.status === "wasted" && b.expired_at)) && (
        <Button
          allow="inventory.record_usage"
          icon={<ClipboardCheck className="size-4" aria-hidden="true" />}
          onClick={() => {
            onAction("update-usage");
          }}
        >
          Update used quantity
        </Button>
      )}
      {usable && (
        <Button
          allow="inventory.record_waste"
          variant="secondary"
          icon={<Recycle className="size-4" aria-hidden="true" />}
          onClick={() => {
            onAction("waste");
          }}
        >
          Log wastage
        </Button>
      )}
      <Button
        allow="inventory.adjust_stock"
        variant="secondary"
        icon={<SlidersHorizontal className="size-4" aria-hidden="true" />}
        onClick={() => {
          onAction("adjust");
        }}
      >
        Adjust
      </Button>
      <Button
        allow="inventory.receive_stock"
        variant="secondary"
        icon={<Pencil className="size-4" aria-hidden="true" />}
        onClick={() => {
          onAction("edit");
        }}
      >
        Edit
      </Button>
      {b.editable_quantity && (
        <Button
          allow="inventory.receive_stock"
          variant="ghost"
          className="text-danger-700"
          icon={<Ban className="size-4" aria-hidden="true" />}
          onClick={() => {
            onAction("void");
          }}
        >
          Void receipt
        </Button>
      )}
    </div>
  );
}
