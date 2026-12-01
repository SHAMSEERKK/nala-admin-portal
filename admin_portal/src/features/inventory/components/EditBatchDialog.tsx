import { useState, type SyntheticEvent } from "react";

import { Button } from "@/components/ui/Button";
import { InputField, SelectField, TextAreaField } from "@/components/ui/Fields";
import { Overlay } from "@/components/ui/Overlay";
import { FormAlert } from "@/features/dining/components/config/FormAlert";
import { mergeErrors } from "@/features/dining/components/config/form-utils";
import {
  fetchSuppliers,
  updateBatch,
  type BatchUpdateInput,
} from "@/features/inventory/api/inventoryApi";
import { isDecimal, toNumber, unitShort } from "@/features/inventory/format";
import { useInventoryMutation, useInventoryQuery } from "@/features/inventory/hooks/useInventory";
import type { BatchDetail } from "@/features/inventory/types";
import { useBranch } from "@/providers/branch-context";
import type { ApiError } from "@/services/api-error";
import { todayIn } from "@/utils/datetime";

const FIELDS = [
  "supplier",
  "invoice_number",
  "batch_code",
  "notes",
  "received_on",
  "expires_on",
  "quantity_received",
  "unit_cost",
] as const;

/**
 * Edit a receipt. Supplier, invoice, code, notes and expiry can always change; quantity,
 * unit price and received date only while none of the batch has been used.
 */
export function EditBatchDialog({ batch, onClose }: { batch: BatchDetail; onClose: () => void }) {
  const { activeBranch } = useBranch();
  const today = todayIn(activeBranch.timezone);
  const suppliers = useInventoryQuery(["suppliers"], () => fetchSuppliers());
  const locked = !batch.editable_quantity;

  const [supplier, setSupplier] = useState(batch.supplier?.id ?? "");
  const [invoice, setInvoice] = useState(batch.invoice_number);
  const [code, setCode] = useState(batch.batch_code);
  const [notes, setNotes] = useState(batch.notes);
  const [receivedOn, setReceivedOn] = useState(batch.received_on);
  const [expiresOn, setExpiresOn] = useState(batch.expires_on ?? "");
  const [quantity, setQuantity] = useState(String(toNumber(batch.quantity_received)));
  const [unitCost, setUnitCost] = useState(String(toNumber(batch.unit_cost)));
  const [clientErrors, setClientErrors] = useState<Record<string, string>>({});
  const [serverError, setServerError] = useState<ApiError | null>(null);

  const save = useInventoryMutation((body: BatchUpdateInput) => updateBatch(batch.id, body), {
    success: "Batch updated",
    toastError: false,
    onSuccess: onClose,
    onError: setServerError,
  });

  const submit = (event: SyntheticEvent) => {
    event.preventDefault();
    if (save.isPending) return;
    const errors: Record<string, string> = {};
    if (!code.trim()) errors.batch_code = "Enter a batch code.";
    if (expiresOn && expiresOn <= receivedOn)
      errors.expires_on = "The expiry date must be after the received date.";
    if (!locked) {
      if (!isDecimal(quantity) || toNumber(quantity) <= 0)
        errors.quantity_received = "Enter a quantity above 0.";
      if (!isDecimal(unitCost, 4)) errors.unit_cost = "Enter the price per unit (0 or more).";
      if (!receivedOn || receivedOn > today)
        errors.received_on = "Choose today or an earlier date.";
    }
    setClientErrors(errors);
    setServerError(null);
    if (Object.keys(errors).length > 0) return;
    const body: BatchUpdateInput = {
      supplier: supplier || null,
      invoice_number: invoice.trim(),
      batch_code: code.trim(),
      notes: notes.trim(),
      expires_on: expiresOn || null,
    };
    if (!locked) {
      body.received_on = receivedOn;
      body.quantity_received = quantity.trim();
      body.unit_cost = unitCost.trim();
    }
    save.mutate(body);
  };

  const errors = mergeErrors(clientErrors, serverError);
  const formId = "edit-batch-form";
  const unit = unitShort(batch.item.unit);

  return (
    <Overlay
      open
      onClose={onClose}
      title={`Edit batch ${batch.batch_code}`}
      description={batch.item.name}
      size="lg"
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" form={formId} loading={save.isPending}>
            Save changes
          </Button>
        </>
      }
    >
      <form id={formId} noValidate onSubmit={submit} className="space-y-4">
        <FormAlert error={serverError} fields={FIELDS} />
        {locked && (
          <p className="bg-info-50 text-info-700 rounded-xl px-3 py-2 text-sm">
            Stock from this batch has been used, wasted or adjusted, so the quantity, unit price and
            received date are locked. Use Adjust to correct the quantity.
          </p>
        )}
        <div className="grid gap-4 sm:grid-cols-2">
          <InputField
            label={`Quantity received (${unit})`}
            inputMode="decimal"
            value={quantity}
            disabled={locked}
            error={errors.quantity_received}
            onChange={(e) => {
              setQuantity(e.target.value);
            }}
          />
          <InputField
            label={`Unit price (per ${unit})`}
            inputMode="decimal"
            value={unitCost}
            disabled={locked}
            error={errors.unit_cost}
            onChange={(e) => {
              setUnitCost(e.target.value);
            }}
          />
          <InputField
            label="Received on"
            type="date"
            max={today}
            value={receivedOn}
            disabled={locked}
            error={errors.received_on}
            onChange={(e) => {
              setReceivedOn(e.target.value);
            }}
          />
          <InputField
            label="Expiry date"
            type="date"
            value={expiresOn}
            error={errors.expires_on}
            hint="Clear it for stock that doesn't expire."
            onChange={(e) => {
              setExpiresOn(e.target.value);
            }}
          />
          <SelectField
            label="Supplier"
            value={supplier}
            error={errors.supplier}
            onChange={(e) => {
              setSupplier(e.target.value);
            }}
          >
            <option value="">No supplier</option>
            {batch.supplier && !suppliers.data?.some((s) => s.id === batch.supplier?.id) && (
              <option value={batch.supplier.id}>{batch.supplier.name}</option>
            )}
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
          <InputField
            label="Batch code"
            maxLength={40}
            value={code}
            error={errors.batch_code}
            onChange={(e) => {
              setCode(e.target.value);
            }}
          />
        </div>
        <TextAreaField
          label="Notes"
          maxLength={255}
          rows={2}
          value={notes}
          error={errors.notes}
          onChange={(e) => {
            setNotes(e.target.value);
          }}
        />
      </form>
    </Overlay>
  );
}
