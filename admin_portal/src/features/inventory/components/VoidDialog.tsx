import { useState, type ReactNode } from "react";

import { Button } from "@/components/ui/Button";
import { TextAreaField } from "@/components/ui/Fields";
import { Overlay } from "@/components/ui/Overlay";
import { FormAlert } from "@/features/dining/components/config/FormAlert";
import type { ApiError } from "@/services/api-error";

/** Asks for a required reason before voiding a receipt or a stock entry. */
export function VoidDialog({
  title,
  body,
  pending,
  error,
  onConfirm,
  onClose,
}: {
  title: string;
  body: ReactNode;
  pending: boolean;
  error: ApiError | null;
  onConfirm: (reason: string) => void;
  onClose: () => void;
}) {
  const [reason, setReason] = useState("");
  const [missing, setMissing] = useState(false);
  return (
    <Overlay
      open
      onClose={onClose}
      title={title}
      size="md"
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Keep it
          </Button>
          <Button
            loading={pending}
            className="bg-danger-600 hover:bg-danger-700"
            onClick={() => {
              if (!reason.trim()) {
                setMissing(true);
                return;
              }
              onConfirm(reason.trim());
            }}
          >
            Void
          </Button>
        </>
      }
    >
      <div className="text-ink-soft space-y-4 text-sm">
        <div>{body}</div>
        <FormAlert error={error} fields={["reason"]} />
        <TextAreaField
          label="Reason"
          required
          maxLength={255}
          value={reason}
          data-autofocus
          error={missing ? "Enter a reason." : error?.fieldErrors.reason}
          onChange={(e) => {
            setReason(e.target.value);
            setMissing(false);
          }}
        />
      </div>
    </Overlay>
  );
}
