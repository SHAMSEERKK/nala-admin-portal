import { useState, type SyntheticEvent } from "react";

import { Button } from "@/components/ui/Button";
import { InputField, SwitchField } from "@/components/ui/Fields";
import { ErrorState, Skeleton } from "@/components/ui/Misc";
import { Overlay } from "@/components/ui/Overlay";
import {
  createCombination,
  fetchTables,
  updateCombination,
  type CombinationInput,
} from "@/features/dining/api/diningApi";
import { ConflictList } from "@/features/dining/components/ConflictList";
import { FormAlert } from "@/features/dining/components/config/FormAlert";
import { mergeErrors, parseWhole } from "@/features/dining/components/config/form-utils";
import { useDiningMutation, useDiningQuery } from "@/features/dining/hooks/useDining";
import type { Combination, TableWithState } from "@/features/dining/types";
import type { ApiError } from "@/services/api-error";
import { cn } from "@/utils/cn";

const FIELDS = ["name", "tables", "capacity", "min_capacity", "priority", "is_active"] as const;

/** Create / edit a table combination. Mount with a `key` so each open starts fresh. */
export function CombinationFormDialog({
  combination,
  onClose,
  onOpenReservation,
}: {
  combination: Combination | null;
  onClose: () => void;
  onOpenReservation: (id: string) => void;
}) {
  const tables = useDiningQuery(["tables", "combinable-picker"], () =>
    fetchTables({ page_size: 100, active: true }),
  );
  const [name, setName] = useState(combination?.name ?? "");
  const [selected, setSelected] = useState<string[]>(combination?.tables.map((t) => t.id) ?? []);
  const [capacity, setCapacity] = useState(combination ? String(combination.capacity) : "");
  const [capacityTouched, setCapacityTouched] = useState(combination !== null);
  const [minCapacity, setMinCapacity] = useState(String(combination?.min_capacity ?? 1));
  const [priority, setPriority] = useState(String(combination?.priority ?? 100));
  const [isActive, setIsActive] = useState(combination?.is_active ?? true);
  const [clientErrors, setClientErrors] = useState<Record<string, string>>({});
  const [serverError, setServerError] = useState<ApiError | null>(null);

  const save = useDiningMutation(
    (body: CombinationInput) =>
      combination ? updateCombination(combination.id, body) : createCombination(body),
    {
      success: combination ? "Combination updated" : "Combination added",
      toastError: false,
      onSuccess: onClose,
      onError: setServerError,
    },
  );

  const list: TableWithState[] = tables.data?.results ?? [];
  const capacityOf = (id: string) =>
    list.find((t) => t.id === id)?.max_capacity ??
    combination?.tables.find((t) => t.id === id)?.max_capacity ??
    0;
  const seatsSum = selected.reduce((sum, id) => sum + capacityOf(id), 0);

  const toggle = (id: string, on: boolean) => {
    const next = on ? [...selected, id] : selected.filter((x) => x !== id);
    setSelected(next);
    if (!capacityTouched) {
      const sum = next.reduce((total, x) => total + capacityOf(x), 0);
      setCapacity(sum > 0 ? String(sum) : "");
    }
  };

  const submit = (event: SyntheticEvent) => {
    event.preventDefault();
    if (save.isPending) return;
    const errors: Record<string, string> = {};
    if (!name.trim()) errors.name = "Enter a name, e.g. T1 + T2.";
    if (selected.length < 2) errors.tables = "Select at least two tables.";
    const cap = parseWhole(capacity);
    if (cap === null || cap < 1) errors.capacity = "Enter the number of guests this seats.";
    const min = parseWhole(minCapacity);
    if (min === null || min < 1) errors.min_capacity = "Enter at least 1.";
    else if (cap !== null && min > cap) errors.min_capacity = "Can't exceed the capacity.";
    const prio = parseWhole(priority);
    if (prio === null) errors.priority = "Enter a whole number (0 or more).";
    setClientErrors(errors);
    setServerError(null);
    if (Object.keys(errors).length > 0 || cap === null || min === null || prio === null) return;
    save.mutate({
      name: name.trim(),
      tables: selected,
      capacity: cap,
      min_capacity: min,
      priority: prio,
      is_active: isActive,
    });
  };

  const errors = mergeErrors(clientErrors, serverError);
  const formId = "combination-form";
  const capValue = parseWhole(capacity);

  return (
    <Overlay
      open
      onClose={onClose}
      size="lg"
      title={combination ? `Edit ${combination.name}` : "Add combination"}
      description="Join two or more tables to seat larger parties."
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" form={formId} loading={save.isPending}>
            {combination ? "Save changes" : "Add combination"}
          </Button>
        </>
      }
    >
      <form id={formId} noValidate onSubmit={submit} className="space-y-4">
        <FormAlert error={serverError} fields={FIELDS} />
        {serverError && serverError.conflicts.length > 0 && (
          <ConflictList
            message={serverError.detail}
            conflicts={serverError.conflicts}
            onOpen={onOpenReservation}
          />
        )}
        <InputField
          label="Name"
          required
          maxLength={80}
          value={name}
          error={errors.name}
          placeholder="e.g. T1 + T2"
          data-autofocus
          onChange={(e) => {
            setName(e.target.value);
          }}
        />

        <fieldset aria-describedby={errors.tables ? "combination-tables-error" : undefined}>
          <legend className="text-ink mb-1.5 text-[0.78rem] font-semibold">
            Tables <span className="text-muted font-normal">({selected.length} selected)</span>
          </legend>
          {tables.isPending ? (
            <div className="space-y-2" role="status" aria-label="Loading tables">
              <Skeleton className="h-10 w-full" />
              <Skeleton className="h-10 w-full" />
              <Skeleton className="h-10 w-full" />
            </div>
          ) : tables.isError ? (
            <ErrorState
              message="We couldn't load the tables."
              onRetry={() => void tables.refetch()}
            />
          ) : list.length === 0 ? (
            <p className="text-muted text-sm">No active tables in this branch yet.</p>
          ) : (
            <ul
              className={cn(
                "divide-line max-h-64 divide-y overflow-y-auto rounded-xl border",
                errors.tables ? "border-danger-600" : "border-line-strong",
              )}
            >
              {list.map((table) => {
                const checked = selected.includes(table.id);
                const disabled = !table.combinable && !checked;
                const id = `combo-table-${table.id}`;
                return (
                  <li key={table.id}>
                    <label
                      htmlFor={id}
                      className={cn(
                        "flex items-center gap-3 px-3 py-2.5 text-sm",
                        disabled
                          ? "cursor-not-allowed opacity-60"
                          : "hover:bg-surface-muted cursor-pointer",
                      )}
                    >
                      <input
                        id={id}
                        type="checkbox"
                        className="accent-brand-700 size-4"
                        checked={checked}
                        disabled={disabled}
                        onChange={(e) => {
                          toggle(table.id, e.target.checked);
                        }}
                      />
                      <span className="text-ink font-mono font-bold">{table.code}</span>
                      <span className="text-ink-soft">{table.max_capacity} seats</span>
                      <span className="text-muted min-w-0 flex-1 truncate">
                        {table.section.name}
                      </span>
                      {!table.combinable && (
                        <span className="text-muted text-xs">Not combinable</span>
                      )}
                    </label>
                  </li>
                );
              })}
            </ul>
          )}
          {errors.tables ? (
            <p id="combination-tables-error" className="text-danger-700 mt-1 text-xs font-medium">
              {errors.tables}
            </p>
          ) : (
            <p className="text-muted mt-1 text-xs">
              Only tables marked as combinable can be joined. Change that on the Tables page.
            </p>
          )}
        </fieldset>

        <div className="grid gap-4 sm:grid-cols-3">
          <InputField
            label="Capacity"
            type="number"
            inputMode="numeric"
            min={1}
            required
            value={capacity}
            error={errors.capacity}
            hint={seatsSum > 0 ? `Tables seat ${String(seatsSum)} in total.` : undefined}
            onChange={(e) => {
              setCapacityTouched(true);
              setCapacity(e.target.value);
            }}
          />
          <InputField
            label="Minimum guests"
            type="number"
            inputMode="numeric"
            min={1}
            value={minCapacity}
            error={errors.min_capacity}
            onChange={(e) => {
              setMinCapacity(e.target.value);
            }}
          />
          <InputField
            label="Priority"
            type="number"
            inputMode="numeric"
            min={0}
            value={priority}
            error={errors.priority}
            hint="Lower = preferred."
            onChange={(e) => {
              setPriority(e.target.value);
            }}
          />
        </div>
        {capValue !== null && seatsSum > 0 && capValue !== seatsSum && (
          <p className="text-info-700 bg-info-50 rounded-lg px-3 py-2 text-xs">
            Effective seating differs from the sum of tables ({seatsSum}).
          </p>
        )}
        <SwitchField
          label="Active"
          description="Inactive combinations are never offered for new bookings."
          checked={isActive}
          onChange={setIsActive}
        />
      </form>
    </Overlay>
  );
}
