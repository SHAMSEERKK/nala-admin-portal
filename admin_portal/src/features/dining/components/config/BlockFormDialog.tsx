import { Info } from "lucide-react";
import { useState, type SyntheticEvent } from "react";

import { Button } from "@/components/ui/Button";
import { InputField, SelectField, SwitchField, TextAreaField } from "@/components/ui/Fields";
import { Overlay } from "@/components/ui/Overlay";
import { createBlock, fetchTables, type BlockInput } from "@/features/dining/api/diningApi";
import { ConflictList } from "@/features/dining/components/ConflictList";
import { BLOCK_REASON_LABEL } from "@/features/dining/statusStyles";
import { FormAlert } from "@/features/dining/components/config/FormAlert";
import { mergeErrors } from "@/features/dining/components/config/form-utils";
import { useDiningMutation, useDiningQuery } from "@/features/dining/hooks/useDining";
import type { BlockReason } from "@/features/dining/types";
import { useBranch } from "@/providers/branch-context";
import type { ApiError } from "@/services/api-error";
import { addDays, localDate, localTime, todayIn, zonedToIso } from "@/utils/datetime";

const FIELDS = ["table", "starts_at", "ends_at", "reason", "notes"] as const;
const REASONS = Object.keys(BLOCK_REASON_LABEL) as BlockReason[];

/** Start of the next hour in the branch time zone, as date + time strings. */
function nextHour(timeZone: string): { date: string; time: string } {
  const next = new Date(Math.ceil(Date.now() / 3_600_000) * 3_600_000);
  return { date: localDate(next, timeZone), time: localTime(next, timeZone) };
}

function plusHours(date: string, time: string, hours: number): { date: string; time: string } {
  const [hh = 0, mm = 0] = time.split(":").map(Number);
  const total = hh * 60 + mm + hours * 60;
  const dayShift = Math.floor(total / 1440);
  const minutes = total - dayShift * 1440;
  return {
    date: addDays(date, dayShift),
    time: `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`,
  };
}

/** "Block a table" dialog. Times are entered in the branch time zone. */
export function BlockFormDialog({
  onClose,
  onOpenReservation,
}: {
  onClose: () => void;
  onOpenReservation: (id: string) => void;
}) {
  const { activeBranch } = useBranch();
  const tz = activeBranch.timezone;
  const tables = useDiningQuery(["tables", "block-picker"], () =>
    fetchTables({ page_size: 100, active: true }),
  );
  const [start] = useState(() => nextHour(tz));
  const [end] = useState(() => plusHours(start.date, start.time, 2));
  const [table, setTable] = useState("");
  const [startDate, setStartDate] = useState(start.date);
  const [startTime, setStartTime] = useState(start.time);
  const [endDate, setEndDate] = useState(end.date);
  const [endTime, setEndTime] = useState(end.time);
  const [reason, setReason] = useState<BlockReason>("maintenance");
  const [notes, setNotes] = useState("");
  const [fullDay, setFullDay] = useState(false);
  const [clientErrors, setClientErrors] = useState<Record<string, string>>({});
  const [serverError, setServerError] = useState<ApiError | null>(null);

  const save = useDiningMutation((body: BlockInput) => createBlock(body), {
    success: (b) => `${b.table.code} blocked`,
    toastError: false,
    onSuccess: onClose,
    onError: setServerError,
  });

  const submit = (event: SyntheticEvent) => {
    event.preventDefault();
    if (save.isPending) return;
    const errors: Record<string, string> = {};
    if (!table) errors.table = "Choose a table.";
    if (!startDate || (!fullDay && !startTime)) errors.starts_at = "Enter when the block starts.";
    if (!endDate || (!fullDay && !endTime)) errors.ends_at = "Enter when the block ends.";
    let startsAt = "";
    let endsAt = "";
    if (!errors.starts_at && !errors.ends_at) {
      // Full day(s): local midnight to the midnight after the last day (branch time).
      startsAt = zonedToIso(startDate, fullDay ? "00:00" : startTime, tz);
      endsAt = fullDay
        ? zonedToIso(addDays(endDate, 1), "00:00", tz)
        : zonedToIso(endDate, endTime, tz);
      if (new Date(endsAt) <= new Date(startsAt))
        errors.ends_at = "The end must be after the start.";
    }
    setClientErrors(errors);
    setServerError(null);
    if (Object.keys(errors).length > 0) return;
    save.mutate({
      table,
      starts_at: startsAt,
      ends_at: endsAt,
      reason,
      ...(notes.trim() ? { notes: notes.trim() } : {}),
    });
  };

  const errors = mergeErrors(clientErrors, serverError);
  const formId = "block-form";
  const conflicts = serverError?.conflicts ?? [];

  return (
    <Overlay
      open
      onClose={onClose}
      size="lg"
      title="Block a table"
      description={`Take a table out of service for maintenance or an event. Times are in ${tz}.`}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" form={formId} loading={save.isPending}>
            Block table
          </Button>
        </>
      }
    >
      <form id={formId} noValidate onSubmit={submit} className="space-y-4">
        <div className="border-info-700/15 bg-info-50 text-info-700 flex items-start gap-2 rounded-xl border px-3 py-2.5 text-xs">
          <Info className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
          <p>
            Customer reservations are never cancelled automatically. If the table is booked during
            this period, you&apos;ll be asked to reassign or cancel those reservations first.
          </p>
        </div>
        <FormAlert error={serverError} fields={FIELDS} />
        {conflicts.length > 0 && serverError && (
          <ConflictList
            message={serverError.detail}
            conflicts={conflicts}
            onOpen={onOpenReservation}
          />
        )}
        <SelectField
          label="Table"
          required
          value={table}
          error={errors.table}
          disabled={tables.isPending}
          hint={tables.isError ? "We couldn't load the tables. Close and try again." : undefined}
          data-autofocus
          onChange={(e) => {
            setTable(e.target.value);
          }}
        >
          <option value="">{tables.isPending ? "Loading tables…" : "Choose a table"}</option>
          {(tables.data?.results ?? []).map((t) => (
            <option key={t.id} value={t.id}>
              {t.code} · {t.max_capacity} seats · {t.section.name}
            </option>
          ))}
        </SelectField>
        <SwitchField
          label="Full day(s)"
          description="Block the whole day from midnight to midnight (branch time), for every date in the range."
          checked={fullDay}
          onChange={setFullDay}
        />
        <div className="grid gap-4 sm:grid-cols-2">
          <InputField
            label="Start date"
            type="date"
            required
            min={todayIn(tz)}
            value={startDate}
            error={errors.starts_at}
            onChange={(e) => {
              setStartDate(e.target.value);
              if (endDate < e.target.value) setEndDate(e.target.value);
            }}
          />
          {!fullDay && (
            <InputField
              label="Start time"
              type="time"
              required
              value={startTime}
              onChange={(e) => {
                setStartTime(e.target.value);
              }}
            />
          )}
          <InputField
            label="End date"
            type="date"
            required
            min={startDate}
            value={endDate}
            error={errors.ends_at}
            onChange={(e) => {
              setEndDate(e.target.value);
            }}
          />
          {!fullDay && (
            <InputField
              label="End time"
              type="time"
              required
              value={endTime}
              onChange={(e) => {
                setEndTime(e.target.value);
              }}
            />
          )}
        </div>
        <SelectField
          label="Reason"
          value={reason}
          error={errors.reason}
          onChange={(e) => {
            setReason(e.target.value as BlockReason);
          }}
        >
          {REASONS.map((r) => (
            <option key={r} value={r}>
              {BLOCK_REASON_LABEL[r]}
            </option>
          ))}
        </SelectField>
        <TextAreaField
          label="Notes"
          maxLength={255}
          value={notes}
          error={errors.notes}
          hint="Optional, e.g. Chair repair or Birthday party setup."
          onChange={(e) => {
            setNotes(e.target.value);
          }}
        />
      </form>
    </Overlay>
  );
}
