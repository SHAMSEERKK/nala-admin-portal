import { useState, type SyntheticEvent } from "react";

import { Button } from "@/components/ui/Button";
import { InputField, TextAreaField } from "@/components/ui/Fields";
import { Overlay } from "@/components/ui/Overlay";
import { FormAlert } from "@/features/dining/components/config/FormAlert";
import { mergeErrors } from "@/features/dining/components/config/form-utils";
import { updateUsedQuantity } from "@/features/inventory/api/inventoryApi";
import {
  formatMoney,
  formatQty,
  isDecimal,
  toNumber,
  unitShort,
} from "@/features/inventory/format";
import { useInventoryMutation } from "@/features/inventory/hooks/useInventory";
import type { Batch } from "@/features/inventory/types";
import { useBranch } from "@/providers/branch-context";
import type { ApiError } from "@/services/api-error";

const FIELDS = ["used_quantity", "remarks"] as const;

/**
 * Set the TOTAL quantity of one purchase used so far. Before expiry the rest stays in
 * stock; once expired, whatever wasn't used is waste (10 kg bought, 7 kg used -> 3 kg
 * waste at the unit price).
 */
export function UpdateUsageDialog({ batch, onClose }: { batch: Batch; onClose: () => void }) {
  const { activeBranch } = useBranch();
  const unit = unitShort(batch.item.unit);
  const received = toNumber(batch.quantity_received);
  const usedNow = toNumber(batch.used_qty);
  const wastedNow = toNumber(batch.wasted_qty);
  const remaining = toNumber(batch.quantity_remaining);
  const expired = batch.status === "wasted" && batch.expired_at !== null;
  // Before expiry the used quantity can grow by what's left; after expiry, by what was
  // written off (other waste such as "dropped" stays waste).
  const maxUsed = usedNow + (expired ? wastedNow : remaining);

  const [used, setUsed] = useState(String(usedNow));
  const [remarks, setRemarks] = useState("");
  const [clientErrors, setClientErrors] = useState<Record<string, string>>({});
  const [serverError, setServerError] = useState<ApiError | null>(null);

  const usedNumber = isDecimal(used) ? toNumber(used) : null;
  const diff = usedNumber === null ? 0 : Math.max(0, usedNumber - usedNow);
  const newRemaining = expired ? 0 : Math.max(0, remaining - diff);
  const newWaste = expired ? Math.max(0, wastedNow - diff) : wastedNow;
  const unitCost = toNumber(batch.unit_cost);

  const save = useInventoryMutation(
    (body: { used_quantity: string; remarks: string }) => updateUsedQuantity(batch.id, body),
    {
      success: `Used quantity updated for ${batch.item.name}`,
      toastError: false,
      onSuccess: onClose,
      onError: setServerError,
    },
  );

  const submit = (event: SyntheticEvent) => {
    event.preventDefault();
    if (save.isPending) return;
    const errors: Record<string, string> = {};
    if (usedNumber === null) errors.used_quantity = "Enter a quantity (up to 3 decimals).";
    else if (usedNumber < usedNow)
      errors.used_quantity = `${formatQty(usedNow, batch.item.unit)} is already recorded as used. To lower it, void the usage entry under Stock Out.`;
    else if (usedNumber > maxUsed)
      errors.used_quantity = `The used quantity can be at most ${formatQty(maxUsed, batch.item.unit)}.`;
    setClientErrors(errors);
    setServerError(null);
    if (Object.keys(errors).length > 0) return;
    save.mutate({ used_quantity: used.trim(), remarks: remarks.trim() });
  };

  const errors = mergeErrors(clientErrors, serverError);
  const formId = "update-usage-form";
  const money = (v: number) => formatMoney(v, activeBranch.currency);

  return (
    <Overlay
      open
      onClose={onClose}
      title={`Update used quantity: ${batch.item.name}`}
      description={
        expired
          ? `Batch ${batch.batch_code} has expired. Enter how much was used before it expired; only the rest counts as waste.`
          : `Batch ${batch.batch_code}. Enter the total used so far; what is left when it expires becomes waste.`
      }
      size="md"
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" form={formId} loading={save.isPending}>
            Save
          </Button>
        </>
      }
    >
      <form id={formId} noValidate onSubmit={submit} className="space-y-4">
        <FormAlert error={serverError} fields={FIELDS} />
        <InputField
          label={`Total used (${unit})`}
          required
          inputMode="decimal"
          value={used}
          error={errors.used_quantity}
          data-autofocus
          hint={`Purchased ${formatQty(received, batch.item.unit)}. Up to ${formatQty(maxUsed, batch.item.unit)}.`}
          onChange={(e) => {
            setUsed(e.target.value);
          }}
        />
        <dl
          aria-live="polite"
          className="bg-canvas grid grid-cols-3 gap-3 rounded-xl px-4 py-3 text-sm"
        >
          <div>
            <dt className="text-muted text-xs font-semibold">Remaining</dt>
            <dd className="text-ink font-bold tabular-nums">
              {formatQty(newRemaining, batch.item.unit)}
            </dd>
          </div>
          <div>
            <dt className="text-muted text-xs font-semibold">Waste</dt>
            <dd className="text-danger-700 font-bold tabular-nums">
              {formatQty(newWaste, batch.item.unit)}
            </dd>
          </div>
          <div>
            <dt className="text-muted text-xs font-semibold">Waste cost</dt>
            <dd className="text-danger-700 font-bold tabular-nums">{money(newWaste * unitCost)}</dd>
          </div>
        </dl>
        <TextAreaField
          label="Remarks"
          maxLength={500}
          rows={2}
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
