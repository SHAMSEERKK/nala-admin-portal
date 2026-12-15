import { useState, type SyntheticEvent } from "react";

import { Button } from "@/components/ui/Button";
import { InputField, SelectField } from "@/components/ui/Fields";
import { Overlay } from "@/components/ui/Overlay";
import type { Permission } from "@/config/permissions";
import { FormAlert } from "@/features/dining/components/config/FormAlert";
import { mergeErrors } from "@/features/dining/components/config/form-utils";
import {
  saveRole,
  type CatalogueModule,
  type CataloguePermission,
  type Role,
  type RoleInput,
} from "@/features/staff/api/staffApi";
import { useStaffMutation } from "@/features/staff/useStaffMutation";
import type { ApiError } from "@/services/api-error";

/** `code` plus everything it needs; the server applies the same rule when saving. */
function withRequired(code: Permission, all: Map<Permission, CataloguePermission>): Permission[] {
  const requires = all.get(code)?.requires ?? [];
  return [code, ...requires.flatMap((r) => withRequired(r, all))];
}

/** Create, edit, copy or (when `readOnly`) just read a role. */
export function RoleDialog({
  role,
  copy = false,
  readOnly = false,
  catalogue,
  onClose,
}: {
  role: Role | null;
  /** Start a new role from `role`. */
  copy?: boolean;
  readOnly?: boolean;
  catalogue: CatalogueModule[];
  onClose: () => void;
}) {
  const editing = role !== null && !copy;
  const all = new Map(catalogue.flatMap((m) => m.permissions).map((p) => [p.code, p]));
  const [name, setName] = useState(role ? (copy ? `${role.name} (copy)` : role.name) : "");
  const [description, setDescription] = useState(role?.description ?? "");
  const [scope, setScope] = useState<Role["scope"]>(role?.scope ?? "branch");
  const [codes, setCodes] = useState<Set<Permission>>(
    () => new Set(role?.permissions.filter((c) => !copy || all.get(c)?.grantable)),
  );
  const [clientErrors, setClientErrors] = useState<Record<string, string>>({});
  const [serverError, setServerError] = useState<ApiError | null>(null);
  const save = useStaffMutation((body: RoleInput) => saveRole(editing ? role.id : null, body), {
    success: editing ? "Role saved" : "Role created",
    onSuccess: onClose,
    onError: setServerError,
  });

  const toggle = (code: Permission) => {
    const next = new Set(codes);
    if (next.has(code)) {
      // Without this one, everything that needs it goes too.
      for (const other of codes) if (withRequired(other, all).includes(code)) next.delete(other);
    } else {
      for (const needed of withRequired(code, all)) next.add(needed);
    }
    setCodes(next);
  };

  const submit = (event: SyntheticEvent) => {
    event.preventDefault();
    if (save.isPending || readOnly) return;
    // central permissions can't stay when the role was switched to single branches
    const permissions = [...codes].filter((c) => scope === "all" || !all.get(c)?.central);
    const errors: Record<string, string> = {};
    if (!name.trim()) errors.name = "Enter a name.";
    if (permissions.length === 0) errors.permissions = "Choose at least one permission.";
    setClientErrors(errors);
    setServerError(null);
    if (Object.keys(errors).length > 0) return;
    save.mutate({ name: name.trim(), description: description.trim(), scope, permissions });
  };
  const errors = mergeErrors(clientErrors, serverError);

  return (
    <Overlay
      open
      onClose={onClose}
      size="xl"
      title={readOnly ? (role?.name ?? "Role") : editing ? `Edit ${role.name}` : "New role"}
      description={
        editing && role.people > 0
          ? `${String(role.people)} ${role.people === 1 ? "person has" : "people have"} this role. Changes apply to them right away.`
          : "Roles are shared by all branches; you choose per person where a role applies."
      }
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            {readOnly ? "Close" : "Cancel"}
          </Button>
          {!readOnly && (
            <Button type="submit" form="role-form" loading={save.isPending}>
              {editing ? "Save role" : "Create role"}
            </Button>
          )}
        </>
      }
    >
      <form id="role-form" noValidate onSubmit={submit}>
        <fieldset disabled={readOnly} className="space-y-4">
          <FormAlert error={serverError} fields={["name", "description", "scope", "permissions"]} />
          <div className="grid gap-4 sm:grid-cols-2">
            <InputField
              label="Role name"
              maxLength={80}
              value={name}
              error={errors.name}
              onChange={(e) => {
                setName(e.target.value);
              }}
            />
            <SelectField
              label="Applies to"
              value={scope}
              error={errors.scope}
              hint={
                scope === "all"
                  ? "Holders get it at every branch, including new ones."
                  : "You choose the branches for each person."
              }
              onChange={(e) => {
                setScope(e.target.value as Role["scope"]);
              }}
            >
              <option value="branch">Chosen branches</option>
              <option value="all">All branches</option>
            </SelectField>
            <InputField
              label="Description"
              maxLength={255}
              value={description}
              error={errors.description}
              wrapperClassName="sm:col-span-2"
              onChange={(e) => {
                setDescription(e.target.value);
              }}
            />
          </div>
          {errors.permissions && (
            <p role="alert" className="text-danger-700 text-sm font-medium">
              {errors.permissions}
            </p>
          )}
          <div className="grid gap-4 lg:grid-cols-2">
            {catalogue.map((module) => (
              <fieldset key={module.key} className="border-line rounded-xl border p-4">
                <legend className="text-ink px-1 text-sm font-bold">{module.label}</legend>
                <div className="space-y-2.5">
                  {module.permissions.map((p) => {
                    const blocked = p.central && scope !== "all";
                    return (
                      <label key={p.code} className="flex items-start gap-2.5">
                        <input
                          type="checkbox"
                          className="accent-brand-700 mt-0.5 size-4 shrink-0"
                          aria-label={`${module.label}: ${p.label}`}
                          checked={codes.has(p.code) && !blocked}
                          disabled={blocked || (!p.grantable && !codes.has(p.code))}
                          onChange={() => {
                            toggle(p.code);
                          }}
                        />
                        <span>
                          <span className="text-ink block text-[0.82rem] font-semibold">
                            {p.label}
                          </span>
                          {(p.description || blocked) && (
                            <span className="text-muted block text-xs">
                              {blocked ? "Only for all-branch roles." : p.description}
                            </span>
                          )}
                        </span>
                      </label>
                    );
                  })}
                </div>
              </fieldset>
            ))}
          </div>
        </fieldset>
      </form>
    </Overlay>
  );
}
