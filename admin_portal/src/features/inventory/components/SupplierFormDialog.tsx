import { useState, type SyntheticEvent } from "react";

import { Button } from "@/components/ui/Button";
import { InputField, TextAreaField } from "@/components/ui/Fields";
import { Overlay } from "@/components/ui/Overlay";
import { FormAlert } from "@/features/dining/components/config/FormAlert";
import { mergeErrors } from "@/features/dining/components/config/form-utils";
import {
  createSupplier,
  updateSupplier,
  type SupplierInput,
} from "@/features/inventory/api/inventoryApi";
import { useInventoryMutation } from "@/features/inventory/hooks/useInventory";
import type { Supplier } from "@/features/inventory/types";
import type { ApiError } from "@/services/api-error";

const FIELDS = [
  "name",
  "contact_name",
  "phone",
  "email",
  "address",
  "tax_number",
  "notes",
] as const;

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** Create / edit a supplier. Mount with a `key` so each open starts fresh. */
export function SupplierFormDialog({
  supplier,
  onClose,
}: {
  supplier: Supplier | null;
  onClose: () => void;
}) {
  const [form, setForm] = useState<SupplierInput>({
    name: supplier?.name ?? "",
    contact_name: supplier?.contact_name ?? "",
    phone: supplier?.phone ?? "",
    email: supplier?.email ?? "",
    address: supplier?.address ?? "",
    tax_number: supplier?.tax_number ?? "",
    notes: supplier?.notes ?? "",
  });
  const [clientErrors, setClientErrors] = useState<Record<string, string>>({});
  const [serverError, setServerError] = useState<ApiError | null>(null);

  const save = useInventoryMutation(
    (body: SupplierInput) => (supplier ? updateSupplier(supplier.id, body) : createSupplier(body)),
    {
      success: supplier ? "Supplier updated" : "Supplier added",
      toastError: false,
      onSuccess: onClose,
      onError: setServerError,
    },
  );

  const set = (key: keyof SupplierInput) => (value: string) => {
    setForm((prev) => ({ ...prev, [key]: value }));
  };

  const submit = (event: SyntheticEvent) => {
    event.preventDefault();
    if (save.isPending) return;
    const errors: Record<string, string> = {};
    if (!form.name.trim()) errors.name = "Enter the supplier's name.";
    if (form.email.trim() && !EMAIL.test(form.email.trim()))
      errors.email = "Enter a valid email address.";
    setClientErrors(errors);
    setServerError(null);
    if (Object.keys(errors).length > 0) return;
    save.mutate(
      Object.fromEntries(
        Object.entries(form).map(([k, v]) => [k, v.trim()]),
      ) as unknown as SupplierInput,
    );
  };

  const errors = mergeErrors(clientErrors, serverError);
  const formId = "supplier-form";

  return (
    <Overlay
      open
      onClose={onClose}
      title={supplier ? `Edit ${supplier.name}` : "Add supplier"}
      description="Suppliers are shared by all branches."
      size="lg"
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" form={formId} loading={save.isPending}>
            {supplier ? "Save changes" : "Add supplier"}
          </Button>
        </>
      }
    >
      <form id={formId} noValidate onSubmit={submit} className="space-y-4">
        <FormAlert error={serverError} fields={FIELDS} />
        <div className="grid gap-4 sm:grid-cols-2">
          <InputField
            label="Supplier name"
            required
            maxLength={120}
            value={form.name}
            error={errors.name}
            data-autofocus
            onChange={(e) => {
              set("name")(e.target.value);
            }}
          />
          <InputField
            label="Contact name"
            maxLength={120}
            value={form.contact_name}
            error={errors.contact_name}
            onChange={(e) => {
              set("contact_name")(e.target.value);
            }}
          />
          <InputField
            label="Phone"
            type="tel"
            maxLength={30}
            value={form.phone}
            error={errors.phone}
            onChange={(e) => {
              set("phone")(e.target.value);
            }}
          />
          <InputField
            label="Email"
            type="email"
            maxLength={254}
            value={form.email}
            error={errors.email}
            onChange={(e) => {
              set("email")(e.target.value);
            }}
          />
          <InputField
            label="VAT / tax number"
            maxLength={40}
            value={form.tax_number}
            error={errors.tax_number}
            onChange={(e) => {
              set("tax_number")(e.target.value);
            }}
          />
        </div>
        <TextAreaField
          label="Address"
          maxLength={500}
          rows={2}
          value={form.address}
          error={errors.address}
          onChange={(e) => {
            set("address")(e.target.value);
          }}
        />
        <TextAreaField
          label="Notes"
          maxLength={500}
          rows={2}
          value={form.notes}
          error={errors.notes}
          hint="Delivery days, payment terms, minimum order…"
          onChange={(e) => {
            set("notes")(e.target.value);
          }}
        />
      </form>
    </Overlay>
  );
}
