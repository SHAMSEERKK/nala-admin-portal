import { useState, type SyntheticEvent } from "react";

import { Button } from "@/components/ui/Button";
import { InputField } from "@/components/ui/Fields";
import { Overlay } from "@/components/ui/Overlay";
import { PasswordField } from "@/components/ui/PasswordField";
import { FormAlert } from "@/features/dining/components/config/FormAlert";
import { mergeErrors } from "@/features/dining/components/config/form-utils";
import {
  createStaff,
  resetStaffPassword,
  setStaffAccess,
  updateStaff,
  type Grant,
  type StaffInput,
  type StaffMember,
} from "@/features/staff/api/staffApi";
import { AccessEditor } from "@/features/staff/components/AccessEditor";
import { useStaffMutation } from "@/features/staff/useStaffMutation";
import type { ApiError } from "@/services/api-error";

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const PASSWORD_HINT =
  "At least 8 characters, not a common word or only numbers. Pass it on safely: they choose their own when they first sign in.";

function Actions({
  form,
  label,
  saving,
  onClose,
}: {
  form: string;
  label: string;
  saving: boolean;
  onClose: () => void;
}) {
  return (
    <>
      <Button variant="secondary" onClick={onClose}>
        Cancel
      </Button>
      <Button type="submit" form={form} loading={saving}>
        {label}
      </Button>
    </>
  );
}

/** Create a person (with a first role and temporary password) or edit their details. */
export function PersonDialog({
  person,
  onClose,
}: {
  person: StaffMember | null;
  onClose: () => void;
}) {
  const [form, setForm] = useState<StaffInput>({
    full_name: person?.full_name ?? "",
    email: person?.email ?? "",
    phone: person?.phone ?? "",
  });
  const [password, setPassword] = useState("");
  const [access, setAccess] = useState<Grant[]>([]);
  const [clientErrors, setClientErrors] = useState<Record<string, string>>({});
  const [serverError, setServerError] = useState<ApiError | null>(null);
  const save = useStaffMutation(
    (body: StaffInput) =>
      person ? updateStaff(person.id, body) : createStaff({ ...body, password, access }),
    {
      success: person ? "Details saved" : "Staff member added",
      onSuccess: onClose,
      onError: setServerError,
    },
  );

  const submit = (event: SyntheticEvent) => {
    event.preventDefault();
    if (save.isPending) return;
    const body = {
      full_name: form.full_name.trim(),
      email: form.email.trim(),
      phone: form.phone.trim(),
    };
    const errors: Record<string, string> = {};
    if (body.full_name.length < 2) errors.full_name = "Enter their name.";
    if (!EMAIL.test(body.email)) errors.email = "Enter a valid email address.";
    if (!person) {
      if (password.length < 8) errors.password = "Use at least 8 characters.";
      if (access.length === 0) errors.access = "Choose at least one role.";
    }
    setClientErrors(errors);
    setServerError(null);
    if (Object.keys(errors).length === 0) save.mutate(body);
  };
  const errors = mergeErrors(clientErrors, serverError);
  const set = (key: keyof StaffInput) => (e: { target: { value: string } }) => {
    setForm((f) => ({ ...f, [key]: e.target.value }));
  };

  return (
    <Overlay
      open
      onClose={onClose}
      size="lg"
      title={person ? `Edit ${person.full_name}` : "Add staff member"}
      description={person ? undefined : "One person uses one account, at every branch they work."}
      footer={
        <Actions
          form="person-form"
          label={person ? "Save changes" : "Add staff member"}
          saving={save.isPending}
          onClose={onClose}
        />
      }
    >
      <form id="person-form" noValidate onSubmit={submit} className="space-y-4">
        <FormAlert
          error={serverError}
          fields={["full_name", "email", "phone", "password", "access"]}
        />
        <div className="grid gap-4 sm:grid-cols-2">
          <InputField
            label="Full name"
            maxLength={150}
            value={form.full_name}
            error={errors.full_name}
            onChange={set("full_name")}
            data-autofocus
          />
          <InputField
            label="Phone"
            type="tel"
            maxLength={20}
            hint="Optional."
            value={form.phone}
            error={errors.phone}
            onChange={set("phone")}
          />
          <InputField
            label="Email"
            type="email"
            maxLength={254}
            autoComplete="off"
            hint="They sign in with this."
            value={form.email}
            error={errors.email}
            onChange={set("email")}
          />
          {!person && (
            <PasswordField
              label="Temporary password"
              autoComplete="new-password"
              value={password}
              error={errors.password}
              onChange={(e) => {
                setPassword(e.target.value);
              }}
            />
          )}
        </div>
        {!person && (
          <>
            <p className="text-muted text-xs">{PASSWORD_HINT}</p>
            <h3 className="text-ink text-sm font-bold">Branches and roles</h3>
            <AccessEditor value={access} onChange={setAccess} error={errors.access} />
          </>
        )}
      </form>
    </Overlay>
  );
}

/** A person's current roles as grants. */
function grantsOf(person: StaffMember): Grant[] {
  return person.access.map((a) => ({ role: a.role.id, branch: a.branch?.id ?? null }));
}

export function AccessDialog({ person, onClose }: { person: StaffMember; onClose: () => void }) {
  const [access, setAccess] = useState<Grant[]>(() => grantsOf(person));
  const [serverError, setServerError] = useState<ApiError | null>(null);
  const save = useStaffMutation((grants: Grant[]) => setStaffAccess(person.id, grants), {
    success: "Access updated",
    onSuccess: onClose,
    onError: setServerError,
  });
  return (
    <Overlay
      open
      onClose={onClose}
      size="lg"
      title={`Access for ${person.full_name}`}
      description="Several roles add up. Changes apply to their next click."
      footer={
        <Actions form="access-form" label="Save access" saving={save.isPending} onClose={onClose} />
      }
    >
      <form
        id="access-form"
        onSubmit={(event) => {
          event.preventDefault();
          setServerError(null);
          if (!save.isPending) save.mutate(access);
        }}
        className="space-y-4"
      >
        <FormAlert error={serverError} />
        <AccessEditor person={person} value={access} onChange={setAccess} />
        {access.length === 0 && (
          <p className="text-warning-700 text-sm">
            Without a role they can&apos;t open anything{" "}
            {person.has_other_access ? "at these branches" : "in the portal"}.
          </p>
        )}
      </form>
    </Overlay>
  );
}

export function ResetPasswordDialog({
  person,
  onClose,
}: {
  person: StaffMember;
  onClose: () => void;
}) {
  const [password, setPassword] = useState("");
  const [serverError, setServerError] = useState<ApiError | null>(null);
  const save = useStaffMutation((value: string) => resetStaffPassword(person.id, value), {
    success: "Temporary password set",
    onSuccess: onClose,
    onError: setServerError,
  });
  return (
    <Overlay
      open
      onClose={onClose}
      title={`New password for ${person.full_name}`}
      description="Signs them out everywhere."
      footer={
        <Actions form="reset-form" label="Set password" saving={save.isPending} onClose={onClose} />
      }
    >
      <form
        id="reset-form"
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          setServerError(null);
          if (password && !save.isPending) save.mutate(password);
        }}
        className="space-y-4"
      >
        <FormAlert error={serverError} fields={["password"]} />
        <PasswordField
          label="Temporary password"
          autoComplete="new-password"
          value={password}
          error={serverError?.fieldErrors.password}
          onChange={(e) => {
            setPassword(e.target.value);
          }}
        />
        <p className="text-muted text-xs">{PASSWORD_HINT}</p>
      </form>
    </Overlay>
  );
}
