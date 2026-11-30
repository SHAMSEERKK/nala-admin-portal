import { useState, type ReactNode } from "react";

import { Button } from "@/components/ui/Button";
import { TextAreaField } from "@/components/ui/Fields";
import { Overlay } from "@/components/ui/Overlay";
import { ConflictList } from "@/features/dining/components/ConflictList";
import type { ApiError } from "@/services/api-error";

/**
 * Confirmation dialog for destructive or state-changing actions. Optionally asks for a
 * reason; shows server conflicts (409) inline instead of closing.
 */
export function ConfirmAction({
  open,
  title,
  body,
  confirmLabel,
  danger = false,
  askReason = false,
  pending,
  error,
  onConfirm,
  onClose,
  onOpenReservation,
}: {
  open: boolean;
  title: string;
  body: ReactNode;
  confirmLabel: string;
  danger?: boolean;
  askReason?: boolean;
  pending: boolean;
  error?: ApiError | null;
  onConfirm: (reason: string) => void;
  onClose: () => void;
  onOpenReservation?: (id: string) => void;
}) {
  const [reason, setReason] = useState("");
  return (
    <Overlay
      open={open}
      onClose={onClose}
      title={title}
      size="md"
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Keep as is
          </Button>
          <Button
            loading={pending}
            onClick={() => {
              onConfirm(reason);
            }}
            className={danger ? "bg-danger-600 hover:bg-danger-700" : undefined}
          >
            {confirmLabel}
          </Button>
        </>
      }
    >
      <div className="text-ink-soft space-y-4 text-sm">
        <div>{body}</div>
        {askReason && (
          <TextAreaField
            label="Reason (optional)"
            value={reason}
            maxLength={255}
            onChange={(e) => {
              setReason(e.target.value);
            }}
          />
        )}
        {error && error.conflicts.length > 0 && (
          <ConflictList
            message={error.detail}
            conflicts={error.conflicts}
            {...(onOpenReservation ? { onOpen: onOpenReservation } : {})}
          />
        )}
      </div>
    </Overlay>
  );
}
