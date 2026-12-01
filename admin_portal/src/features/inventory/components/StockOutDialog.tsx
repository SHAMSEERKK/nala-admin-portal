import { useMemo, useState, type SyntheticEvent } from "react";

import { Button } from "@/components/ui/Button";
import { InputField, SelectField, TextAreaField } from "@/components/ui/Fields";
import { Overlay } from "@/components/ui/Overlay";
import { FormAlert } from "@/features/dining/components/config/FormAlert";
import { mergeErrors } from "@/features/dining/components/config/form-utils";
import {
  fetchBatches,
  fetchItemOptions,
  recordUsage,
  recordWaste,
  type StockOutInput,
} from "@/features/inventory/api/inventoryApi";
import {
  formatDate,
  formatMoney,
  formatQty,
  isDecimal,
  toNumber,
  unitShort,
  WASTE_REASONS,
} from "@/features/inventory/format";
import { useInventoryMutation, useInventoryQuery } from "@/features/inventory/hooks/useInventory";
import type { StockTransaction } from "@/features/inventory/types";
import { useBranch } from "@/providers/branch-context";
import type { ApiError } from "@/services/api-error";
import { newIdempotencyKey, todayIn } from "@/utils/datetime";

const FIELDS = ["item", "quantity", "reason", "business_date", "batch", "remarks"] as const;

/**
 * Record usage (stock out) or waste of in-date stock. Stock is taken from the batch that
 * expires first unless a batch is chosen. Mount with a `key` so each open starts fresh.
 */
export function StockOutDialog({
  kind,
  initialItemId,
  initialBatchId,
  onClose,
  onRecorded,
}: {
  kind: "usage" | "waste";
  initialItemId?: string | undefined;
  initialBatchId?: string | undefined;
  onClose: () => void;
  onRecorded?: (txn: StockTransaction) => void;
}) {
  const { activeBranch } = useBranch();
  const today = todayIn(activeBranch.timezone);
  const waste = kind === "waste";
  const items = useInventoryQuery(["items", "options"], fetchItemOptions);

  const [itemId, setItemId] = useState(initialItemId ?? "");
  const [batchId, setBatchId] = useState(initialBatchId ?? "");
  const [quantity, setQuantity] = useState("");
  const [reason, setReason] = useState<string>(waste ? "" : "kitchen");
  const [date, setDate] = useState(today);
  const [remarks, setRemarks] = useState("");
  const [idempotencyKey] = useState(newIdempotencyKey);
  const [clientErrors, setClientErrors] = useState<Record<string, string>>({});
  const [serverError, setServerError] = useState<ApiError | null>(null);

  const item = useMemo(
    () => items.data?.find((i) => i.id === itemId) ?? null,
    [items.data, itemId],
  );
  const batches = useInventoryQuery(
    ["batches", "usable", itemId],
    () => fetchBatches({ item: itemId, status: "active", ordering: "expires_on", page_size: 50 }),
    { enabled: Boolean(itemId) },
  );
  const batch = batches.data?.results.find((b) => b.id === batchId) ?? null;
  const available = batch ? batch.quantity_remaining : (item?.on_hand ?? "0");
  const unitCost = batch?.unit_cost ?? item?.last_unit_cost ?? null;
  const estimate =
    isDecimal(quantity) && unitCost !== null ? toNumber(quantity) * toNumber(unitCost) : null;

  const save = useInventoryMutation(
    (body: StockOutInput) => (waste ? recordWaste(body) : recordUsage(body)),
    {
      success: (t) =>
        `${waste ? "Waste" : "Usage"} recorded: ${formatQty(Math.abs(toNumber(t.quantity)), t.item.unit)} ${t.item.name}`,
      toastError: false,
      onSuccess: (txn) => {
        onRecorded?.(txn);
        onClose();
      },
      onError: setServerError,
    },
  );

  const submit = (event: SyntheticEvent) => {
    event.preventDefault();
    if (save.isPending) return;
    const errors: Record<string, string> = {};
    if (!itemId) errors.item = "Choose an item.";
    if (!isDecimal(quantity) || toNumber(quantity) <= 0)
      errors.quantity = "Enter a quantity above 0 (up to 3 decimals).";
    else if (item && toNumber(quantity) > toNumber(available))
      errors.quantity = `Only ${formatQty(available, item.unit)} is available.`;
    if (!reason) errors.reason = "Choose a reason.";
    if (reason === "other" && !remarks.trim()) errors.remarks = "Add remarks to explain.";
    if (!date || date > today) errors.business_date = "Choose today or an earlier date.";
    setClientErrors(errors);
    setServerError(null);
    if (Object.keys(errors).length > 0) return;
    save.mutate({
      item: itemId,
      quantity: quantity.trim(),
      reason: reason as StockOutInput["reason"],
      business_date: date,
      batch: batchId || null,
      remarks: remarks.trim(),
      idempotency_key: idempotencyKey,
    });
  };

  const errors = mergeErrors(clientErrors, serverError);
  const unit = item ? unitShort(item.unit) : "unit";
  const formId = `stock-${kind}-form`;

  return (
    <Overlay
      open
      onClose={onClose}
      title={waste ? "Log wastage" : "Record usage"}
      description={
        waste
          ? "Record stock that was thrown away. The loss is calculated from the batch price."
          : "Record stock taken out for the kitchen. The batch that expires first is used first."
      }
      size="lg"
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button
            type="submit"
            form={formId}
            loading={save.isPending}
            className={waste ? "bg-danger-600 hover:bg-danger-700" : undefined}
          >
            {waste ? "Log wastage" : "Record usage"}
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
            onChange={(e) => {
              setItemId(e.target.value);
              setBatchId("");
            }}
          >
            <option value="">{items.isPending ? "Loading items…" : "Choose an item"}</option>
            {items.data?.map((i) => (
              <option key={i.id} value={i.id}>
                {i.name} — {formatQty(i.on_hand, i.unit)} in stock
              </option>
            ))}
          </SelectField>
          <SelectField
            label="Batch"
            value={batchId}
            error={errors.batch}
            disabled={!itemId || batches.isPending}
            hint="Leave on automatic to use the batch that expires first."
            onChange={(e) => {
              setBatchId(e.target.value);
            }}
          >
            <option value="">Automatic (first to expire)</option>
            {batches.data?.results.map((b) => (
              <option key={b.id} value={b.id}>
                {b.batch_code} — {formatQty(b.quantity_remaining, b.item.unit)}
                {b.expires_on ? `, expires ${formatDate(b.expires_on)}` : ""}
              </option>
            ))}
          </SelectField>
          <InputField
            label={`${waste ? "Wasted quantity" : "Quantity used"} (${unit})`}
            required
            inputMode="decimal"
            value={quantity}
            error={errors.quantity}
            hint={item ? `${formatQty(available, item.unit)} available` : undefined}
            onChange={(e) => {
              setQuantity(e.target.value);
            }}
          />
          {waste && (
            <SelectField
              label="Reason"
              required
              value={reason}
              error={errors.reason}
              onChange={(e) => {
                setReason(e.target.value);
              }}
            >
              <option value="">Choose a reason</option>
              {WASTE_REASONS.map((r) => (
                <option key={r.value} value={r.value}>
                  {r.label}
                </option>
              ))}
            </SelectField>
          )}
          <InputField
            label={waste ? "Waste date" : "Date used"}
            type="date"
            required
            max={today}
            value={date}
            error={errors.business_date}
            onChange={(e) => {
              setDate(e.target.value);
            }}
          />
          <div
            className="bg-canvas flex flex-col justify-center rounded-xl px-4 py-2"
            aria-live="polite"
          >
            <span className="text-muted text-xs font-semibold">
              {waste ? "Estimated loss" : "Estimated cost"}
            </span>
            <span className="text-ink text-lg font-extrabold tabular-nums">
              {estimate === null ? "—" : formatMoney(estimate, activeBranch.currency)}
            </span>
          </div>
        </div>
        <TextAreaField
          label={reason === "other" ? "Remarks (required)" : "Remarks"}
          maxLength={500}
          value={remarks}
          error={errors.remarks}
          onChange={(e) => {
            setRemarks(e.target.value);
          }}
        />
      </form>
    </Overlay>
  );
}
