import { useState, type SyntheticEvent } from "react";

import { Button } from "@/components/ui/Button";
import { InputField, SelectField, TextAreaField } from "@/components/ui/Fields";
import { Overlay } from "@/components/ui/Overlay";
import { SegmentedTabs } from "@/components/ui/Misc";
import { FormAlert } from "@/features/dining/components/config/FormAlert";
import { mergeErrors } from "@/features/dining/components/config/form-utils";
import { adjustBatch, type AdjustInput } from "@/features/inventory/api/inventoryApi";
import {
  ADJUST_REASONS,
  formatQty,
  isDecimal,
  toNumber,
  unitShort,
} from "@/features/inventory/format";
import { useInventoryMutation } from "@/features/inventory/hooks/useInventory";
import type { Batch } from "@/features/inventory/types";
import { useBranch } from "@/providers/branch-context";
import type { ApiError } from "@/services/api-error";
import { newIdempotencyKey, todayIn } from "@/utils/datetime";

const FIELDS = ["quantity_change", "reason", "business_date", "remarks"] as const;

/** Correct one batch's quantity up (stock found) or down (stock missing). */
export function AdjustBatchDialog({ batch, onClose }: { batch: Batch; onClose: () => void }) {
  const { activeBranch } = useBranch();
  const today = todayIn(activeBranch.timezone);
  const [direction, setDirection] = useState<"add" | "remove">("remove");
  const [quantity, setQuantity] = useState("");
  const [reason, setReason] = useState<AdjustInput["reason"]>("count_correction");
  const [date, setDate] = useState(today);
  const [remarks, setRemarks] = useState("");
  const [idempotencyKey] = useState(newIdempotencyKey);
  const [clientErrors, setClientErrors] = useState<Record<string, string>>({});
  const [serverError, setServerError] = useState<ApiError | null>(null);

  const save = useInventoryMutation((body: AdjustInput) => adjustBatch(batch.id, body), {
    success: "Stock adjusted",
    toastError: false,
    onSuccess: onClose,
    onError: setServerError,
  });

  const submit = (event: SyntheticEvent) => {
    event.preventDefault();
    if (save.isPending) return;
    const errors: Record<string, string> = {};
    if (!isDecimal(quantity) || toNumber(quantity) <= 0)
      errors.quantity_change = "Enter a quantity above 0 (up to 3 decimals).";
    else if (direction === "remove" && toNumber(quantity) > toNumber(batch.quantity_remaining))
      errors.quantity_change = `Only ${formatQty(batch.quantity_remaining, batch.item.unit)} is left.`;
    if (reason === "other" && !remarks.trim()) errors.remarks = "Add remarks to explain.";
    if (!date || date > today) errors.business_date = "Choose today or an earlier date.";
    setClientErrors(errors);
    setServerError(null);
    if (Object.keys(errors).length > 0) return;
    save.mutate({
      quantity_change: `${direction === "remove" ? "-" : ""}${quantity.trim()}`,
      reason,
      business_date: date,
      remarks: remarks.trim(),
      idempotency_key: idempotencyKey,
    });
  };

  const errors = mergeErrors(clientErrors, serverError);
  const formId = "adjust-batch-form";

  return (
    <Overlay
      open
      onClose={onClose}
      title={`Adjust ${batch.item.name}`}
      description={`Batch ${batch.batch_code}: ${formatQty(batch.quantity_remaining, batch.item.unit)} left. Use this to correct counting or entry mistakes.`}
      size="md"
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" form={formId} loading={save.isPending}>
            Save adjustment
          </Button>
        </>
      }
    >
      <form id={formId} noValidate onSubmit={submit} className="space-y-4">
        <FormAlert error={serverError} fields={FIELDS} />
        <SegmentedTabs
          label="Adjustment direction"
          value={direction}
          onChange={setDirection}
          options={[
            { value: "remove", label: "Remove stock" },
            { value: "add", label: "Add stock" },
          ]}
        />
        <div className="grid gap-4 sm:grid-cols-2">
          <InputField
            label={`Quantity (${unitShort(batch.item.unit)})`}
            required
            inputMode="decimal"
            value={quantity}
            error={errors.quantity_change}
            data-autofocus
            onChange={(e) => {
              setQuantity(e.target.value);
            }}
          />
          <SelectField
            label="Reason"
            value={reason}
            error={errors.reason}
            onChange={(e) => {
              setReason(e.target.value as AdjustInput["reason"]);
            }}
          >
            {ADJUST_REASONS.map((r) => (
              <option key={r.value} value={r.value}>
                {r.label}
              </option>
            ))}
          </SelectField>
          <InputField
            label="Date"
            type="date"
            max={today}
            min={batch.received_on}
            value={date}
            error={errors.business_date}
            onChange={(e) => {
              setDate(e.target.value);
            }}
          />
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
