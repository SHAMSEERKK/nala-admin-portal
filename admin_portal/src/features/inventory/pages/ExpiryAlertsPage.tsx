import { CalendarClock, Clock, Minus, PackageX, Recycle, Settings2 } from "lucide-react";
import { useState, type SyntheticEvent } from "react";

import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { EmptyState } from "@/components/ui/EmptyState";
import { InputField } from "@/components/ui/Fields";
import { ErrorState } from "@/components/ui/Misc";
import { Overlay } from "@/components/ui/Overlay";
import { PageHeader } from "@/components/ui/PageHeader";
import { FormAlert } from "@/features/dining/components/config/FormAlert";
import { ListSkeleton } from "@/features/dining/components/config/ListSkeleton";
import { fetchAlerts, updateInventorySettings } from "@/features/inventory/api/inventoryApi";
import { BatchLink, ItemName, RowAction } from "@/features/inventory/components/PageParts";
import { cell } from "@/features/inventory/tableStyles";
import { StockStatusBadge } from "@/features/inventory/components/StatusBadges";
import { StockOutDialog } from "@/features/inventory/components/StockOutDialog";
import { expiryText, formatDate, formatMoney, formatQty } from "@/features/inventory/format";
import { useInventoryMutation, useInventoryQuery } from "@/features/inventory/hooks/useInventory";
import { useInventoryLinks } from "@/features/inventory/hooks/useInventoryLinks";
import type { Batch } from "@/features/inventory/types";
import { useBranch } from "@/providers/branch-context";
import type { ApiError } from "@/services/api-error";
import { cn } from "@/utils/cn";

type Dialog = { kind: "usage" | "waste"; batch: Batch } | { kind: "window"; days: number };

/** Card heading used above each alert table. */
function CardTitle({ title, description }: { title: string; description: string }) {
  return (
    <>
      <h2 className="text-ink text-sm font-bold">{title}</h2>
      <p className="text-muted mt-0.5 text-xs">{description}</p>
    </>
  );
}

/** Stock about to expire, plus items running low. */
export function ExpiryAlertsPage() {
  const { activeBranch } = useBranch();
  const currency = activeBranch.currency;
  const alerts = useInventoryQuery(["alerts"], fetchAlerts, { refetchInterval: 60_000 });
  const { openBatch, openItem } = useInventoryLinks();
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const close = () => {
    setDialog(null);
  };
  const data = alerts.data;

  return (
    <>
      <PageHeader
        eyebrow="Expiry & Wastage"
        title="Expiry Alerts"
        description={`Stock at ${activeBranch.name} that expires soon or is running low. Expired stock is written off automatically — see Wastage Logs.`}
        actions={
          data && (
            <Button
              allow="inventory.manage_inventory_settings"
              variant="secondary"
              icon={<Settings2 className="size-4" aria-hidden="true" />}
              onClick={() => {
                setDialog({ kind: "window", days: data.expiry_alert_days });
              }}
            >
              Alert window: {data.expiry_alert_days} {data.expiry_alert_days === 1 ? "day" : "days"}
            </Button>
          )
        }
      />

      {alerts.isPending ? (
        <Card>
          <ListSkeleton label="Loading alerts" />
        </Card>
      ) : alerts.isError || !data ? (
        <ErrorState message="We couldn't load the alerts." onRetry={() => void alerts.refetch()} />
      ) : (
        <div className="space-y-6">
          <Card className="overflow-hidden">
            <div className="border-line border-b px-5 py-4">
              <CardTitle
                title={`Expiring soon (${String(data.expiring_soon.length)})`}
                description={`Usable stock that expires within ${String(data.expiry_alert_days)} ${data.expiry_alert_days === 1 ? "day" : "days"}. Use these first.`}
              />
            </div>
            {data.expiring_soon.length === 0 ? (
              <EmptyState
                icon={Clock}
                title="Nothing expiring soon"
                description={`No usable stock expires within ${String(data.expiry_alert_days)} days.`}
                className="py-10"
              />
            ) : (
              <div className="relative overflow-x-auto">
                <table className="w-full min-w-[820px] text-left text-sm">
                  <caption className="sr-only">Batches expiring soon</caption>
                  <thead className={cell.head}>
                    <tr>
                      <th scope="col" className={cell.th}>
                        Item
                      </th>
                      <th scope="col" className={cell.th}>
                        Batch
                      </th>
                      <th scope="col" className={cell.th}>
                        Expiry
                      </th>
                      <th scope="col" className={cell.thRight}>
                        Remaining
                      </th>
                      <th scope="col" className={cell.thRight}>
                        Value
                      </th>
                      <th scope="col" className={cell.thRight}>
                        <span className="sr-only">Actions</span>
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-line divide-y">
                    {data.expiring_soon.map((b) => (
                      <tr key={b.id} className="hover:bg-surface-muted">
                        <th scope="row" className={cn(cell.td, "text-left font-normal")}>
                          <ItemName name={b.item.name} />
                        </th>
                        <td className={cell.td}>
                          <BatchLink
                            code={b.batch_code}
                            onClick={() => {
                              openBatch(b.id);
                            }}
                          />
                        </td>
                        <td className={cell.tdNowrap}>
                          <span className="text-warning-700 inline-flex items-center gap-1 font-semibold">
                            <CalendarClock className="size-3.5" aria-hidden="true" />
                            {expiryText(b.days_to_expiry)}
                          </span>
                          <span className="text-muted block text-xs">
                            {formatDate(b.expires_on)}
                          </span>
                        </td>
                        <td className={cell.tdNum}>
                          {formatQty(b.quantity_remaining, b.item.unit)}
                        </td>
                        <td className={cell.tdNum}>{formatMoney(b.remaining_value, currency)}</td>
                        <td className={cn(cell.td, "text-right")}>
                          <span className="inline-flex justify-end gap-2">
                            <RowAction
                              allow="inventory.record_usage"
                              label={`Record usage of ${b.item.name} ${b.batch_code}`}
                              icon={<Minus className="size-3.5" aria-hidden="true" />}
                              onClick={() => {
                                setDialog({ kind: "usage", batch: b });
                              }}
                            >
                              Record usage
                            </RowAction>
                            <RowAction
                              allow="inventory.record_waste"
                              label={`Log wastage of ${b.item.name} ${b.batch_code}`}
                              icon={<Recycle className="size-3.5" aria-hidden="true" />}
                              onClick={() => {
                                setDialog({ kind: "waste", batch: b });
                              }}
                            >
                              Log wastage
                            </RowAction>
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Card>

          <Card className="overflow-hidden">
            <div className="border-line border-b px-5 py-4">
              <CardTitle
                title={`Low & out of stock (${String(data.low_stock.length)})`}
                description="At or below the reorder level set for this branch."
              />
            </div>
            {data.low_stock.length === 0 ? (
              <EmptyState
                icon={PackageX}
                title="Stock levels look healthy"
                description="No item is at or below its reorder level."
                className="py-10"
              />
            ) : (
              <div className="relative overflow-x-auto">
                <table className="w-full min-w-[560px] text-left text-sm">
                  <caption className="sr-only">Low and out of stock items</caption>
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
                      <th scope="col" className={cell.th}>
                        Status
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-line divide-y">
                    {data.low_stock.map((item) => (
                      <tr key={item.id} className="hover:bg-surface-muted">
                        <th scope="row" className={cn(cell.td, "text-left font-normal")}>
                          <ItemName
                            name={item.name}
                            sub={item.category?.name}
                            onClick={() => {
                              openItem(item.id);
                            }}
                          />
                        </th>
                        <td className={cn(cell.tdNum, "text-ink font-semibold")}>
                          {formatQty(item.on_hand, item.unit)}
                        </td>
                        <td className={cell.tdNum}>
                          {item.reorder_level === null
                            ? "—"
                            : formatQty(item.reorder_level, item.unit)}
                        </td>
                        <td className={cell.tdNowrap}>
                          <StockStatusBadge status={item.stock_status} />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Card>
        </div>
      )}

      {(dialog?.kind === "usage" || dialog?.kind === "waste") && (
        <StockOutDialog
          key={`${dialog.kind}-${dialog.batch.id}`}
          kind={dialog.kind}
          initialItemId={dialog.batch.item.id}
          initialBatchId={dialog.batch.id}
          onClose={close}
        />
      )}
      {dialog?.kind === "window" && (
        <AlertWindowDialog key="window" days={dialog.days} onClose={close} />
      )}
    </>
  );
}

function AlertWindowDialog({ days, onClose }: { days: number; onClose: () => void }) {
  const [value, setValue] = useState(String(days));
  const [error, setError] = useState<string | null>(null);
  const [serverError, setServerError] = useState<ApiError | null>(null);
  const save = useInventoryMutation(
    (expiry_alert_days: number) => updateInventorySettings({ expiry_alert_days }),
    {
      success: "Alert window updated",
      toastError: false,
      onSuccess: onClose,
      onError: setServerError,
    },
  );

  const submit = (event: SyntheticEvent) => {
    event.preventDefault();
    if (save.isPending) return;
    const trimmed = value.trim();
    if (!/^\d+$/.test(trimmed) || Number(trimmed) > 60) {
      setError("Enter a whole number of days from 0 to 60.");
      return;
    }
    setError(null);
    setServerError(null);
    save.mutate(Number(trimmed));
  };

  return (
    <Overlay
      open
      onClose={onClose}
      title="Expiry alert window"
      description="How many days ahead stock is flagged as expiring soon at this branch."
      size="sm"
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" form="alert-window-form" loading={save.isPending}>
            Save
          </Button>
        </>
      }
    >
      <form id="alert-window-form" noValidate onSubmit={submit} className="space-y-4">
        <FormAlert error={serverError} fields={["expiry_alert_days"]} />
        <InputField
          label="Days before expiry"
          inputMode="numeric"
          value={value}
          data-autofocus
          error={error ?? serverError?.fieldErrors.expiry_alert_days}
          hint="0 turns off expiring-soon alerts; expired stock is always flagged."
          onChange={(e) => {
            setValue(e.target.value);
          }}
        />
      </form>
    </Overlay>
  );
}
