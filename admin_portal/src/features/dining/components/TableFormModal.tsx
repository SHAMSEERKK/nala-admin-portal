import { useState } from "react";

import { Button } from "@/components/ui/Button";
import { InputField, SelectField, SwitchField, TextAreaField } from "@/components/ui/Fields";
import { ErrorState } from "@/components/ui/Misc";
import { Overlay } from "@/components/ui/Overlay";
import {
  createTable,
  fetchSections,
  updateTable,
  type TableInput,
} from "@/features/dining/api/diningApi";
import { ConflictList } from "@/features/dining/components/ConflictList";
import { useDiningMutation, useDiningQuery } from "@/features/dining/hooks/useDining";
import type { Table, TableShape } from "@/features/dining/types";
import type { ApiError } from "@/services/api-error";

const SHAPES: { value: TableShape; label: string }[] = [
  { value: "square", label: "Square" },
  { value: "round", label: "Round" },
  { value: "rectangle", label: "Rectangle" },
  { value: "oval", label: "Oval" },
  { value: "booth", label: "Booth" },
];

interface TableFormState {
  section: string;
  code: string;
  name: string;
  min_capacity: number;
  max_capacity: number;
  shape: TableShape;
  description: string;
  display_order: number;
  online_booking_enabled: boolean;
  combinable: boolean;
}

export function TableFormModal({ table, onClose }: { table: Table | null; onClose: () => void }) {
  const sections = useDiningQuery(["sections"], fetchSections);
  const [form, setForm] = useState<TableFormState>({
    section: table?.section.id ?? "",
    code: table?.code ?? "",
    name: table?.name ?? "",
    min_capacity: table?.min_capacity ?? 1,
    max_capacity: table?.max_capacity ?? 4,
    shape: table?.shape ?? "square",
    description: table?.description ?? "",
    display_order: table?.display_order ?? 0,
    online_booking_enabled: table?.online_booking_enabled ?? true,
    combinable: table?.combinable ?? true,
  });
  const [error, setError] = useState<ApiError | null>(null);
  const [localErrors, setLocalErrors] = useState<Record<string, string>>({});

  const mutation = useDiningMutation(
    (body: TableInput) => (table ? updateTable(table.id, body) : createTable(body)),
    {
      toastError: false,
      success: (t) => (table ? `Table ${t.code} updated.` : `Table ${t.code} created.`),
      onSuccess: onClose,
      onError: setError,
    },
  );

  const submit = () => {
    const errs: Record<string, string> = {};
    if (!form.code.trim()) errs.code = "Enter a table number or code.";
    if (!form.section) errs.section = "Choose a seating area.";
    if (form.max_capacity < 1) errs.max_capacity = "Seats must be at least 1.";
    if (form.min_capacity > form.max_capacity)
      errs.min_capacity = "Minimum can't exceed maximum seats.";
    setLocalErrors(errs);
    if (Object.keys(errs).length) return;
    setError(null);
    mutation.mutate({ ...form, code: form.code.trim().toUpperCase() });
  };

  const fe = { ...error?.fieldErrors, ...localErrors };
  if (error?.code === "duplicate_table_code") fe.code = error.detail;
  const set = <K extends keyof typeof form>(key: K, value: (typeof form)[K]) => {
    setForm((f) => ({ ...f, [key]: value }));
  };

  return (
    <Overlay
      open
      onClose={onClose}
      size="lg"
      title={table ? `Edit table ${table.code}` : "Add table"}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button loading={mutation.isPending} onClick={submit}>
            {table ? "Save changes" : "Create table"}
          </Button>
        </>
      }
    >
      <form
        noValidate
        className="space-y-4"
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
      >
        {error && error.conflicts.length > 0 && (
          <ConflictList message={error.detail} conflicts={error.conflicts} />
        )}
        {error &&
          error.conflicts.length === 0 &&
          Object.keys(error.fieldErrors).length === 0 &&
          error.code !== "duplicate_table_code" && <ErrorState message={error.detail} />}
        <div className="grid gap-4 sm:grid-cols-2">
          <InputField
            label="Table number / code"
            required
            maxLength={20}
            value={form.code}
            error={fe.code}
            onChange={(e) => {
              set("code", e.target.value);
            }}
          />
          <InputField
            label="Name (optional)"
            maxLength={80}
            value={form.name}
            onChange={(e) => {
              set("name", e.target.value);
            }}
          />
          <SelectField
            label="Seating area"
            required
            value={form.section}
            error={fe.section}
            onChange={(e) => {
              set("section", e.target.value);
            }}
          >
            <option value="">Choose…</option>
            {sections.data?.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </SelectField>
          <SelectField
            label="Shape"
            value={form.shape}
            onChange={(e) => {
              set("shape", e.target.value as TableShape);
            }}
          >
            {SHAPES.map((s) => (
              <option key={s.value} value={s.value}>
                {s.label}
              </option>
            ))}
          </SelectField>
          <InputField
            label="Minimum guests"
            type="number"
            min={1}
            value={form.min_capacity}
            error={fe.min_capacity}
            onChange={(e) => {
              set("min_capacity", Number(e.target.value));
            }}
          />
          <InputField
            label="Maximum seats"
            type="number"
            min={1}
            required
            value={form.max_capacity}
            error={fe.max_capacity}
            onChange={(e) => {
              set("max_capacity", Number(e.target.value));
            }}
          />
          <InputField
            label="Display order"
            type="number"
            min={0}
            value={form.display_order}
            onChange={(e) => {
              set("display_order", Number(e.target.value));
            }}
            hint="Lower appears first and is preferred when sizes tie."
          />
        </div>
        <TextAreaField
          label="Description"
          maxLength={255}
          value={form.description}
          onChange={(e) => {
            set("description", e.target.value);
          }}
        />
        <div className="border-line space-y-4 rounded-xl border p-4">
          <SwitchField
            label="Online booking"
            description="Customers can be allocated this table online."
            checked={form.online_booking_enabled}
            onChange={(v) => {
              set("online_booking_enabled", v);
            }}
          />
          <SwitchField
            label="Can be combined"
            description="Allowed in table combinations."
            checked={form.combinable}
            onChange={(v) => {
              set("combinable", v);
            }}
          />
        </div>
        {table && (
          <p className="text-muted text-xs">
            Capacity changes that no longer fit an upcoming reservation are refused until it&apos;s
            reassigned.
          </p>
        )}
      </form>
    </Overlay>
  );
}
