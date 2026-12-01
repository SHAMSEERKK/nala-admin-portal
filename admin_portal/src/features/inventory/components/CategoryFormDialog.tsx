import { useState, type SyntheticEvent } from "react";

import { Button } from "@/components/ui/Button";
import { InputField, TextAreaField } from "@/components/ui/Fields";
import { Overlay } from "@/components/ui/Overlay";
import { FormAlert } from "@/features/dining/components/config/FormAlert";
import { mergeErrors, parseWhole } from "@/features/dining/components/config/form-utils";
import {
  createCategory,
  updateCategory,
  type CategoryInput,
} from "@/features/inventory/api/inventoryApi";
import { useInventoryMutation } from "@/features/inventory/hooks/useInventory";
import type { Category } from "@/features/inventory/types";
import type { ApiError } from "@/services/api-error";

const FIELDS = ["name", "description", "display_order"] as const;

/** Create / edit an inventory category. Mount with a `key` so each open starts fresh. */
export function CategoryFormDialog({
  category,
  nextOrder,
  onClose,
}: {
  category: Category | null;
  nextOrder: number;
  onClose: () => void;
}) {
  const [name, setName] = useState(category?.name ?? "");
  const [description, setDescription] = useState(category?.description ?? "");
  const [order, setOrder] = useState(String(category?.display_order ?? nextOrder));
  const [clientErrors, setClientErrors] = useState<Record<string, string>>({});
  const [serverError, setServerError] = useState<ApiError | null>(null);

  const save = useInventoryMutation(
    (body: CategoryInput) => (category ? updateCategory(category.id, body) : createCategory(body)),
    {
      success: category ? "Category updated" : "Category added",
      toastError: false,
      onSuccess: onClose,
      onError: setServerError,
    },
  );

  const submit = (event: SyntheticEvent) => {
    event.preventDefault();
    if (save.isPending) return;
    const errors: Record<string, string> = {};
    if (!name.trim()) errors.name = "Enter a name for the category.";
    const displayOrder = parseWhole(order);
    if (displayOrder === null) errors.display_order = "Enter a whole number (0 or more).";
    setClientErrors(errors);
    setServerError(null);
    if (Object.keys(errors).length > 0 || displayOrder === null) return;
    save.mutate({
      name: name.trim(),
      description: description.trim(),
      display_order: displayOrder,
    });
  };

  const errors = mergeErrors(clientErrors, serverError);
  const formId = "category-form";

  return (
    <Overlay
      open
      onClose={onClose}
      title={category ? `Edit ${category.name}` : "Add category"}
      description="Categories group inventory items, e.g. Vegetables, Dairy or Meat & Poultry."
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" form={formId} loading={save.isPending}>
            {category ? "Save changes" : "Add category"}
          </Button>
        </>
      }
    >
      <form id={formId} noValidate onSubmit={submit} className="space-y-4">
        <FormAlert error={serverError} fields={FIELDS} />
        <InputField
          label="Name"
          required
          maxLength={80}
          value={name}
          error={errors.name}
          data-autofocus
          onChange={(e) => {
            setName(e.target.value);
          }}
        />
        <TextAreaField
          label="Description"
          maxLength={255}
          value={description}
          error={errors.description}
          hint="Optional."
          onChange={(e) => {
            setDescription(e.target.value);
          }}
        />
        <InputField
          label="Display order"
          type="number"
          inputMode="numeric"
          min={0}
          value={order}
          error={errors.display_order}
          hint="Lower numbers are listed first."
          onChange={(e) => {
            setOrder(e.target.value);
          }}
        />
      </form>
    </Overlay>
  );
}
