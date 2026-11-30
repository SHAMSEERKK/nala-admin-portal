import { useState } from "react";

import { Button } from "@/components/ui/Button";
import { InputField, SelectField, SwitchField, TextAreaField } from "@/components/ui/Fields";
import { ErrorState } from "@/components/ui/Misc";
import { Overlay } from "@/components/ui/Overlay";
import { createBlock } from "@/features/dining/api/diningApi";
import { ConflictList } from "@/features/dining/components/ConflictList";
import { BLOCK_REASON_LABEL } from "@/features/dining/statusStyles";
import { useDiningMutation } from "@/features/dining/hooks/useDining";
import { useReservationLinks } from "@/features/dining/hooks/useReservationLinks";
import type { BlockReason } from "@/features/dining/types";
import { useBranch } from "@/providers/branch-context";
import type { ApiError } from "@/services/api-error";
import { addDays, localTime, todayIn, zonedToIso } from "@/utils/datetime";

/** Quick block from the table drawer. Conflicts are shown, never auto-resolved. */
export function BlockTableModal({
  tableId,
  tableCode,
  onClose,
}: {
  tableId: string;
  tableCode: string;
  onClose: () => void;
}) {
  const { activeBranch } = useBranch();
  const tz = activeBranch.timezone;
  const { openReservation } = useReservationLinks();
  const today = todayIn(tz);
  const nowTime = localTime(new Date(), tz);
  const [startDate, setStartDate] = useState(today);
  const [startTime, setStartTime] = useState(nowTime);
  const [endDate, setEndDate] = useState(today);
  const [endTime, setEndTime] = useState("23:59");
  const [reason, setReason] = useState<BlockReason>("maintenance");
  const [notes, setNotes] = useState("");
  const [fullDay, setFullDay] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);

  const mutation = useDiningMutation(
    () =>
      createBlock({
        table: tableId,
        starts_at: zonedToIso(startDate, fullDay ? "00:00" : startTime, tz),
        ends_at: fullDay
          ? zonedToIso(addDays(endDate, 1), "00:00", tz)
          : zonedToIso(endDate, endTime, tz),
        reason,
        notes,
      }),
    {
      toastError: false,
      success: `Table ${tableCode} blocked.`,
      onSuccess: onClose,
      onError: setError,
    },
  );

  return (
    <Overlay
      open
      onClose={onClose}
      title={`Block table ${tableCode}`}
      description="The table is excluded from availability during this period."
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button
            loading={mutation.isPending}
            onClick={() => {
              setError(null);
              mutation.mutate(undefined);
            }}
          >
            Block table
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        {error && error.conflicts.length > 0 ? (
          <ConflictList
            message={error.detail}
            conflicts={error.conflicts}
            onOpen={openReservation}
          />
        ) : (
          error && <ErrorState message={error.detail} />
        )}
        <SwitchField
          label="Full day(s)"
          description="Midnight to midnight (branch time) for every date in the range."
          checked={fullDay}
          onChange={setFullDay}
        />
        <div className="grid grid-cols-2 gap-4">
          <InputField
            label="From date"
            type="date"
            value={startDate}
            onChange={(e) => {
              setStartDate(e.target.value);
              if (endDate < e.target.value) setEndDate(e.target.value);
            }}
          />
          {!fullDay && (
            <InputField
              label="From time"
              type="time"
              value={startTime}
              onChange={(e) => {
                setStartTime(e.target.value);
              }}
            />
          )}
          <InputField
            label="Until date"
            type="date"
            value={endDate}
            min={startDate}
            max={addDays(startDate, 365)}
            onChange={(e) => {
              setEndDate(e.target.value);
            }}
          />
          {!fullDay && (
            <InputField
              label="Until time"
              type="time"
              value={endTime}
              error={error?.fieldErrors.ends_at}
              onChange={(e) => {
                setEndTime(e.target.value);
              }}
            />
          )}
        </div>
        <SelectField
          label="Reason"
          value={reason}
          onChange={(e) => {
            setReason(e.target.value as BlockReason);
          }}
        >
          {Object.entries(BLOCK_REASON_LABEL).map(([value, label]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </SelectField>
        <TextAreaField
          label="Internal notes"
          value={notes}
          onChange={(e) => {
            setNotes(e.target.value);
          }}
        />
      </div>
    </Overlay>
  );
}
