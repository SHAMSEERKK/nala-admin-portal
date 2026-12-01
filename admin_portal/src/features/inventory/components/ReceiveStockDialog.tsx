import { useMemo, useState, type SyntheticEvent } from "react";

import { Button } from "@/components/ui/Button";
import { InputField, SelectField } from "@/components/ui/Fields";
import { Overlay } from "@/components/ui/Overlay";
import { FormAlert } from "@/features/dining/components/config/FormAlert";
import { mergeErrors } from "@/features/dining/components/config/form-utils";
import {
  fetchItemOptions,
  fetchSuppliers,
  receiveStock,
  type ReceiveInput,
} from "@/features/inventory/api/inventoryApi";
import {
  formatDate,
  formatMoney,
  isDecimal,
  toNumber,
  unitShort,
} from "@/features/inventory/format";
import { useInventoryMutation, useInventoryQuery } from "@/features/inventory/hooks/useInventory";
import type { Batch } from "@/features/inventory/types";
import { useBranch } from "@/providers/branch-context";
import type { ApiError } from "@/services/api-error";
import { addDays, newIdempotencyKey, todayIn } from "@/utils/datetime";

const FIELDS = [
  "item",
  "quantity",
  "unit_cost",
  "received_on",
  "validity_days",
  "expires_on",
  "supplier",
  "invoice_number",
] as const;

function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);
}

/**
 * Record a purchase (one batch): item, quantity, unit price, automatic total, received
 * date, validity period and automatic expiry date. Validity and expiry stay in sync:
 * editing one recalculates the other. Mount with a `key` so each open starts fresh.
 */
export function ReceiveStockDialog({
  initialItemId,
  onClose,
  onReceived,
}: {
  initialItemId?: string | undefined;
  onClose: () => void;
  onReceived?: (batch: Batch) => void;
}) {
  const { activeBranch } = useBranch();
  const today = todayIn(activeBranch.timezone);
  const items = useInventoryQuery(["items", "options"], fetchItemOptions);
  const suppliers = useInventoryQuery(["suppliers"], () => fetchSuppliers());

  const [itemId, setItemId] = useState(initialItemId ?? "");
  const [quantity, setQuantity] = useState("");
  const [unitCost, setUnitCost] = useState("");
  const [receivedOn, setReceivedOn] = useState(today);
  const [validity, setValidity] = useState("");
  const [supplierId, setSupplierId] = useState("");
  const [invoice, setInvoice] = useState("");
  const [idempotencyKey] = useState(newIdempotencyKey);
  const [clientErrors, setClientErrors] = useState<Record<string, string>>({});
  const [serverError, setServerError] = useState<ApiError | null>(null);

  const item = useMemo(
    () => items.data?.find((i) => i.id === itemId) ?? null,
    [items.data, itemId],
  );

  // Picking an item (or the options arriving for a pre-selected one) pre-fills its usual
  // price, shelf life and supplier. Adjusting state while rendering, as React recommends
  // for state derived from a changed value.
  const [prefilledFor, setPrefilledFor] = useState<string | null>(null);
  if (item && prefilledFor !== item.id) {
    setPrefilledFor(item.id);
    setUnitCost(item.last_unit_cost ?? item.default_unit_cost ?? "");
    setValidity(item.default_validity_days ? String(item.default_validity_days) : "");
    setSupplierId(item.default_supplier?.id ?? "");
  }

  const validityDays = /^\d+$/.test(validity.trim()) ? Number(validity) : null;
  const expiresOn = validityDays && receivedOn ? addDays(receivedOn, validityDays) : "";
  const lastUsableDay = expiresOn ? addDays(expiresOn, -1) : "";
  const total =
    isDecimal(quantity) && isDecimal(unitCost, 4) ? toNumber(quantity) * toNumber(unitCost) : null;

  const save = useInventoryMutation((body: ReceiveInput) => receiveStock(body), {
    success: (b) => `Received ${b.item.name} (batch ${b.batch_code})`,
    toastError: false,
    onSuccess: (batch) => {
      onReceived?.(batch);
      onClose();
    },
    onError: setServerError,
  });

  const submit = (event: SyntheticEvent) => {
    event.preventDefault();
    if (save.isPending) return;
    const errors: Record<string, string> = {};
    if (!itemId) errors.item = "Choose the item you received.";
    if (!isDecimal(quantity) || toNumber(quantity) <= 0)
      errors.quantity = "Enter a quantity above 0 (up to 3 decimals).";
    if (!isDecimal(unitCost, 4)) errors.unit_cost = "Enter the price per unit (0 or more).";
    if (!receivedOn) errors.received_on = "Enter the date the stock arrived.";
    else if (receivedOn > today) errors.received_on = "The received date can't be in the future.";
    if (validity.trim() && (validityDays === null || validityDays < 1))
      errors.validity_days = "Enter a whole number of days (1 or more), or leave it empty.";
    else if (expiresOn && expiresOn <= today)
      errors.validity_days = "This stock would already be expired.";
    setClientErrors(errors);
    setServerError(null);
    if (Object.keys(errors).length > 0) return;
    save.mutate({
      item: itemId,
      quantity: quantity.trim(),
      unit_cost: unitCost.trim(),
      received_on: receivedOn,
      validity_days: validityDays,
      supplier: supplierId || null,
      invoice_number: invoice.trim(),
      idempotency_key: idempotencyKey,
    });
  };

  const errors = mergeErrors(clientErrors, serverError);
  const unit = item ? unitShort(item.unit) : "unit";
  const formId = "receive-stock-form";

  return (
    <Overlay
      open
      onClose={onClose}
      title="Add stock"
      description={`Record a delivery received at ${activeBranch.name}. Each delivery is tracked as its own batch with its own expiry date.`}
      size="lg"
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" form={formId} loading={save.isPending}>
            Add stock
          </Button>
        </>
      }
    >
      <form id={formId} noValidate onSubmit={submit} className="space-y-4">
        <FormAlert error={serverError} fields={FIELDS} />
        <div className="grid gap-4 sm:grid-cols-2">
          <SelectField
            label="Item"
            required
            value={itemId}
            error={errors.item}
            data-autofocus
            disabled={items.isPending}
            hint={
              items.data?.length === 0 ? "Add the item under Inventory Items first." : undefined
            }
            onChange={(e) => {
              setItemId(e.target.value);
            }}
          >
            <option value="">{items.isPending ? "Loading items…" : "Choose an item"}</option>
            {items.data?.map((i) => (
              <option key={i.id} value={i.id}>
                {i.name}
              </option>
            ))}
          </SelectField>
          <InputField
            label={`Quantity (${unit})`}
            required
            inputMode="decimal"
            value={quantity}
            error={errors.quantity}
            onChange={(e) => {
              setQuantity(e.target.value);
            }}
          />
          <InputField
            label={`Unit price (per ${unit})`}
            required
            inputMode="decimal"
            value={unitCost}
            error={errors.unit_cost}
            hint={item?.last_unit_cost ? "Pre-filled with the last price paid." : undefined}
            onChange={(e) => {
              setUnitCost(e.target.value);
            }}
          />
        </div>

        <div
          aria-live="polite"
          className="bg-brand-50 text-brand-900 flex items-center justify-between rounded-xl px-4 py-3"
        >
          <span className="text-sm font-semibold">Total amount</span>
          <span className="text-lg font-extrabold tabular-nums">
            {total === null ? "—" : formatMoney(total, activeBranch.currency)}
          </span>
        </div>

        <div className="grid gap-4 sm:grid-cols-3">
          <InputField
            label="Received on"
            type="date"
            required
            max={today}
            value={receivedOn}
            error={errors.received_on}
            onChange={(e) => {
              setReceivedOn(e.target.value);
            }}
          />
          <InputField
            label="Validity period (days)"
            inputMode="numeric"
            value={validity}
            error={errors.validity_days}
            hint="Leave empty for stock that doesn't expire."
            onChange={(e) => {
              setValidity(e.target.value);
            }}
          />
          <InputField
            label="Expiry date"
            type="date"
            min={receivedOn ? addDays(receivedOn, 1) : undefined}
            value={expiresOn}
            error={errors.expires_on}
            hint={
              lastUsableDay
                ? `Usable until the end of ${formatDate(lastUsableDay)}; marked wasted on ${formatDate(expiresOn)}.`
                : "Calculated from the validity period."
            }
            onChange={(e) => {
              const value = e.target.value;
              if (!value || !receivedOn) {
                setValidity("");
                return;
              }
              setValidity(String(Math.max(1, daysBetween(receivedOn, value))));
            }}
          />
        </div>

        <div className="grid gap-4 sm:grid-cols-2">
          <SelectField
            label="Supplier"
            value={supplierId}
            error={errors.supplier}
            onChange={(e) => {
              setSupplierId(e.target.value);
            }}
          >
            <option value="">No supplier</option>
            {suppliers.data?.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </SelectField>
          <InputField
            label="Invoice number"
            maxLength={60}
            value={invoice}
            error={errors.invoice_number}
            onChange={(e) => {
              setInvoice(e.target.value);
            }}
          />
        </div>
      </form>
    </Overlay>
  );
}
