import { useState, type SyntheticEvent } from "react";

import { Button } from "@/components/ui/Button";
import { PasswordField } from "@/components/ui/PasswordField";
import { changePassword } from "@/features/auth/api/authApi";
import { FormAlert } from "@/features/dining/components/config/FormAlert";
import { mergeErrors } from "@/features/dining/components/config/form-utils";
import { useAuth } from "@/providers/auth-context";
import { toApiError, type ApiError } from "@/services/api-error";

/** Choose a new password. The server signs out the person's other sessions. */
export function ChangePasswordForm({ onDone }: { onDone?: () => void }) {
  const { refreshUser } = useAuth();
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [repeat, setRepeat] = useState("");
  const [saving, setSaving] = useState(false);
  const [clientErrors, setClientErrors] = useState<Record<string, string>>({});
  const [serverError, setServerError] = useState<ApiError | null>(null);

  const save = async () => {
    setSaving(true);
    try {
      await changePassword({ current_password: current, new_password: next });
      await refreshUser();
      onDone?.();
    } catch (error) {
      setServerError(toApiError(error));
    } finally {
      setSaving(false);
    }
  };
  const submit = (event: SyntheticEvent) => {
    event.preventDefault();
    if (saving) return;
    const errors: Record<string, string> = {};
    if (!current) errors.current_password = "Enter your current password.";
    if (next.length < 8) errors.new_password = "Use at least 8 characters.";
    else if (next !== repeat) errors.repeat = "The passwords don't match.";
    setClientErrors(errors);
    setServerError(null);
    if (Object.keys(errors).length === 0) void save();
  };
  const errors = mergeErrors(clientErrors, serverError);

  return (
    <form noValidate onSubmit={submit} className="space-y-4">
      <FormAlert error={serverError} fields={["current_password", "new_password"]} />
      <PasswordField
        label="Current password"
        autoComplete="current-password"
        value={current}
        error={errors.current_password}
        onChange={(e) => {
          setCurrent(e.target.value);
        }}
      />
      <PasswordField
        label="New password"
        autoComplete="new-password"
        value={next}
        error={errors.new_password}
        onChange={(e) => {
          setNext(e.target.value);
        }}
      />
      <PasswordField
        label="Repeat new password"
        autoComplete="new-password"
        value={repeat}
        error={errors.repeat}
        onChange={(e) => {
          setRepeat(e.target.value);
        }}
      />
      <Button type="submit" loading={saving} className="w-full">
        Save new password
      </Button>
    </form>
  );
}
