import { useState, type SyntheticEvent } from "react";

import { Button } from "@/components/ui/Button";
import { InputField, SwitchField, TextAreaField } from "@/components/ui/Fields";
import { Overlay } from "@/components/ui/Overlay";
import { createSection, updateSection, type SectionInput } from "@/features/dining/api/diningApi";
import { FormAlert } from "@/features/dining/components/config/FormAlert";
import { mergeErrors, parseWhole } from "@/features/dining/components/config/form-utils";
import { useDiningMutation } from "@/features/dining/hooks/useDining";
import type { Section } from "@/features/dining/types";
import type { ApiError } from "@/services/api-error";

const FIELDS = ["name", "description", "display_order", "is_active"] as const;

/** Create / edit a seating area. Mount with a `key` so each open starts fresh. */
export function SectionFormDialog({
  section,
  nextOrder,
  onClose,
}: {
  section: Section | null;
  nextOrder: number;
  onClose: () => void;
}) {
  const [name, setName] = useState(section?.name ?? "");
  const [description, setDescription] = useState(section?.description ?? "");
  const [order, setOrder] = useState(String(section?.display_order ?? nextOrder));
  const [isActive, setIsActive] = useState(section?.is_active ?? true);
  const [clientErrors, setClientErrors] = useState<Record<string, string>>({});
  const [serverError, setServerError] = useState<ApiError | null>(null);

  const save = useDiningMutation(
    (body: SectionInput) => (section ? updateSection(section.id, body) : createSection(body)),
    {
      success: section ? "Seating area updated" : "Seating area added",
      toastError: false,
      onSuccess: onClose,
      onError: setServerError,
    },
  );

  const submit = (event: SyntheticEvent) => {
    event.preventDefault();
    if (save.isPending) return;
    const errors: Record<string, string> = {};
    if (!name.trim()) errors.name = "Enter a name for the seating area.";
    const displayOrder = parseWhole(order);
    if (displayOrder === null) errors.display_order = "Enter a whole number (0 or more).";
    setClientErrors(errors);
    setServerError(null);
    if (Object.keys(errors).length > 0 || displayOrder === null) return;
    save.mutate({
      name: name.trim(),
      description: description.trim(),
      display_order: displayOrder,
      is_active: isActive,
    });
  };

  const errors = mergeErrors(clientErrors, serverError);
  const formId = "section-form";

  return (
    <Overlay
      open
      onClose={onClose}
      title={section ? `Edit ${section.name}` : "Add seating area"}
      description="Seating areas group tables, e.g. Indoor, Outdoor, Family area or VIP."
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" form={formId} loading={save.isPending}>
            {section ? "Save changes" : "Add seating area"}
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
          hint="Optional. Shown to staff when choosing a seating area."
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
        <SwitchField
          label="Active"
          description="Inactive areas are hidden from booking but keep their tables."
          checked={isActive}
          onChange={setIsActive}
        />
      </form>
    </Overlay>
  );
}
