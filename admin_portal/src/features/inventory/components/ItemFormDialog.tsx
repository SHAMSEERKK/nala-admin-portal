import { useState, type SyntheticEvent } from "react";

import { Button } from "@/components/ui/Button";
import { InputField, SelectField } from "@/components/ui/Fields";
import { Overlay } from "@/components/ui/Overlay";
import { FormAlert } from "@/features/dining/components/config/FormAlert";
import { mergeErrors } from "@/features/dining/components/config/form-utils";
import {
  createItem,
  fetchCategories,
  fetchSuppliers,
  updateItem,
  type ItemInput,
} from "@/features/inventory/api/inventoryApi";
import { isDecimal, toNumber, UNIT_OPTIONS } from "@/features/inventory/format";
import { useInventoryMutation, useInventoryQuery } from "@/features/inventory/hooks/useInventory";
import type { InventoryItem, Unit } from "@/features/inventory/types";
import { useBranch } from "@/providers/branch-context";
import type { ApiError } from "@/services/api-error";

const FIELDS = [
  "name",
  "category",
  "unit",
  "default_supplier",
  "default_unit_cost",
  "default_validity_days",
  "reorder_level",
] as const;

function numText(value: string | null | undefined): string {
  return value === null || value === undefined ? "" : String(toNumber(value));
}

/**
 * Create or edit a catalogue item. The catalogue is shared by every branch; reorder and
 * par levels apply to the selected branch only. Mount with a `key`.
 */
export function ItemFormDialog({
  item,
  onClose,
  onSaved,
}: {
  item: InventoryItem | null;
  onClose: () => void;
  onSaved?: (item: InventoryItem) => void;
}) {
  const { activeBranch } = useBranch();
  const categories = useInventoryQuery(["categories"], fetchCategories);
  const suppliers = useInventoryQuery(["suppliers"], () => fetchSuppliers());

  const [name, setName] = useState(item?.name ?? "");
  const [category, setCategory] = useState(item?.category?.id ?? "");
  const [unit, setUnit] = useState<Unit | "">(item?.unit ?? "");
  const [supplier, setSupplier] = useState(item?.default_supplier?.id ?? "");
  const [cost, setCost] = useState(numText(item?.default_unit_cost));
  const [validity, setValidity] = useState(
    item?.default_validity_days ? String(item.default_validity_days) : "",
  );
  const [reorder, setReorder] = useState(numText(item?.reorder_level));
  const [clientErrors, setClientErrors] = useState<Record<string, string>>({});
  const [serverError, setServerError] = useState<ApiError | null>(null);

  const save = useInventoryMutation(
    (body: ItemInput) => (item ? updateItem(item.id, body) : createItem(body)),
    {
      success: item ? "Item updated" : "Item added",
      toastError: false,
      onSuccess: (saved) => {
        onSaved?.(saved);
        onClose();
      },
      onError: setServerError,
    },
  );

  const submit = (event: SyntheticEvent) => {
    event.preventDefault();
    if (save.isPending) return;
    const errors: Record<string, string> = {};
    if (!name.trim()) errors.name = "Enter the item name, e.g. Tomato.";
    if (!unit) errors.unit = "Choose the measurement unit.";
    if (cost.trim() && !isDecimal(cost, 4)) errors.default_unit_cost = "Enter a price (0 or more).";
    if (validity.trim() && !/^[1-9]\d*$/.test(validity.trim()))
      errors.default_validity_days = "Enter a whole number of days, or leave it empty.";
    if (reorder.trim() && !isDecimal(reorder)) errors.reorder_level = "Enter 0 or more.";
    setClientErrors(errors);
    setServerError(null);
    if (Object.keys(errors).length > 0 || !unit) return;
    save.mutate({
      name: name.trim(),
      category: category || null,
      unit,
      default_supplier: supplier || null,
      default_unit_cost: cost.trim() || null,
      default_validity_days: validity.trim() ? Number(validity) : null,
      // Stock levels are set per branch from Edit item, not when the item is created.
      ...(item ? { reorder_level: reorder.trim() || null } : {}),
    });
  };

  const errors = mergeErrors(clientErrors, serverError);
  const formId = "item-form";

  return (
    <Overlay
      open
      onClose={onClose}
      title={item ? `Edit ${item.name}` : "Add inventory item"}
      description="Items are shared by all branches. Stock is added per branch with Add stock."
      size="lg"
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" form={formId} loading={save.isPending}>
            {item ? "Save changes" : "Add item"}
          </Button>
        </>
      }
    >
      <form id={formId} noValidate onSubmit={submit} className="space-y-4">
        <FormAlert error={serverError} fields={FIELDS} />
        <div className="grid gap-4 sm:grid-cols-2">
          <InputField
            label="Item name"
            required
            maxLength={120}
            value={name}
            error={errors.name}
            data-autofocus
            onChange={(e) => {
              setName(e.target.value);
            }}
          />
          <SelectField
            label="Measurement unit"
            required
            value={unit}
            error={errors.unit}
            hint={item ? "Can't change once stock has been received." : undefined}
            onChange={(e) => {
              setUnit(e.target.value as Unit);
            }}
          >
            <option value="">Choose a unit</option>
            {UNIT_OPTIONS.map((u) => (
              <option key={u.value} value={u.value}>
                {u.label}
              </option>
            ))}
          </SelectField>
          <SelectField
            label="Category"
            value={category}
            error={errors.category}
            onChange={(e) => {
              setCategory(e.target.value);
            }}
          >
            <option value="">No category</option>
            {categories.data?.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </SelectField>
          <SelectField
            label="Default supplier"
            value={supplier}
            error={errors.default_supplier}
            onChange={(e) => {
              setSupplier(e.target.value);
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
            label={`Purchase price per unit (${activeBranch.currency})`}
            inputMode="decimal"
            value={cost}
            error={errors.default_unit_cost}
            hint="Pre-fills the unit price when stock is added."
            onChange={(e) => {
              setCost(e.target.value);
            }}
          />
          <InputField
            label="Validity period (days)"
            inputMode="numeric"
            value={validity}
            error={errors.default_validity_days}
            hint="Usual shelf life. Leave empty for items that don't expire."
            onChange={(e) => {
              setValidity(e.target.value);
            }}
          />
          {item && (
            <InputField
              label="Reorder level"
              inputMode="decimal"
              value={reorder}
              error={errors.reorder_level}
              hint={`Low stock at or below this quantity (${activeBranch.name} only).`}
              onChange={(e) => {
                setReorder(e.target.value);
              }}
            />
          )}
        </div>
      </form>
    </Overlay>
  );
}
