import { useState } from "react";

import { Button } from "@/components/ui/Button";
import { InputField, SelectField } from "@/components/ui/Fields";
import { Overlay } from "@/components/ui/Overlay";
import { applyOverride, type OverrideInput } from "@/features/dining/api/diningApi";
import { ImpactPanel } from "@/features/dining/components/calendar/ImpactPanel";
import { PeriodsEditor, ScopeFields } from "@/features/dining/components/calendar/ScopeFields";
import {
  initialScope,
  scopePayload,
  type ScopeValue,
} from "@/features/dining/components/calendar/scope";
import { FormAlert } from "@/features/dining/components/config/FormAlert";
import {
  newKey,
  periodsError,
  scheduleConflicts,
  type DraftPeriod,
} from "@/features/dining/components/config/schedule-utils";
import { useDiningMutation } from "@/features/dining/hooks/useDining";
import type { OverrideAction, ScheduleImpact } from "@/features/dining/types";
import type { ApiError } from "@/services/api-error";
import { formatDay } from "@/utils/datetime";

const ACTIONS: Record<OverrideAction, { label: string; title: string; button: string }> = {
  special_hours: {
    label: "Special operating hours",
    title: "Edit operating hours",
    button: "Apply hours",
  },
  close: {
    label: "Close the restaurant",
    title: "Close the restaurant",
    button: "Close restaurant",
  },
  holiday: { label: "Holiday (closed)", title: "Mark as holiday", button: "Mark holiday" },
  restore: {
    label: "Restore regular weekly hours",
    title: "Restore regular schedule",
    button: "Restore",
  },
};

export interface OverrideRequest {
  action: OverrideAction;
  periods: { opens: string; closes: string }[];
}

/**
 * Calendar override with a mandatory impact preview: "Check impact" runs the change as a
 * dry run on the server (same rules as applying), "Apply" only becomes available once
 * the preview shows no conflicting reservations.
 */
export function OverrideDialog({
  request,
  date,
  weekday,
  minDate,
  onClose,
}: {
  request: OverrideRequest | null;
  date: string;
  weekday: number;
  minDate: string;
  onClose: () => void;
}) {
  return (
    <Overlay
      open={request !== null}
      onClose={onClose}
      size="lg"
      title={request ? ACTIONS[request.action].title : ""}
      description={formatDay(date)}
    >
      {request && (
        <OverrideForm
          key={`${date}-${request.action}`}
          request={request}
          date={date}
          weekday={weekday}
          minDate={minDate}
          onDone={onClose}
        />
      )}
    </Overlay>
  );
}

function OverrideForm({
  request,
  date,
  weekday,
  minDate,
  onDone,
}: {
  request: OverrideRequest;
  date: string;
  weekday: number;
  minDate: string;
  onDone: () => void;
}) {
  const [action, setAction] = useState<OverrideAction>(request.action);
  const [periods, setPeriods] = useState<DraftPeriod[]>(() =>
    (request.periods.length > 0 ? request.periods : [{ opens: "09:00", closes: "22:00" }]).map(
      (p) => ({ ...p, key: newKey() }),
    ),
  );
  const [note, setNote] = useState("");
  const [scope, setScope] = useState<ScopeValue>(() => initialScope(date));
  const [clientError, setClientError] = useState<string | null>(null);
  const [serverError, setServerError] = useState<ApiError | null>(null);
  const [impact, setImpact] = useState<ScheduleImpact | null>(null);

  const allowWeekday = action === "special_hours" || action === "close";
  const effectiveScope: ScopeValue =
    !allowWeekday && scope.scope === "weekday" ? { ...scope, scope: "date" } : scope;

  const build = (dryRun: boolean): OverrideInput | null => {
    const { body, error } = scopePayload(effectiveScope, date);
    const periodError = action === "special_hours" ? periodsError(periods) : null;
    const message = error ?? periodError;
    setClientError(message);
    if (message) return null;
    return {
      ...(body as Pick<OverrideInput, "scope" | "dates" | "start_date" | "end_date">),
      action,
      ...(effectiveScope.scope === "weekday" ? { weekday } : {}),
      ...(action === "special_hours"
        ? { periods: periods.map((p) => ({ opens_at: p.opens, closes_at: p.closes })) }
        : {}),
      note,
      dry_run: dryRun,
    };
  };

  const check = useDiningMutation((body: OverrideInput) => applyOverride(body), {
    toastError: false,
    onSuccess: setImpact,
    onError: setServerError,
  });
  const apply = useDiningMutation((body: OverrideInput) => applyOverride(body), {
    success: "Schedule updated",
    toastError: false,
    onSuccess: onDone,
    onError: (error) => {
      const conflicts = scheduleConflicts(error);
      if (conflicts.length > 0) {
        setImpact({
          applied: false,
          conflicts,
          conflict_count: conflicts.length,
          affected_dates: [],
          summary: error.detail,
        });
      } else setServerError(error);
    },
  });

  const changed = () => {
    setImpact(null);
    setServerError(null);
  };

  return (
    <div className="space-y-5">
      <FormAlert error={serverError} />
      <SelectField
        label="Action"
        value={action}
        onChange={(e) => {
          setAction(e.target.value as OverrideAction);
          changed();
        }}
      >
        {(Object.keys(ACTIONS) as OverrideAction[]).map((a) => (
          <option key={a} value={a}>
            {ACTIONS[a].label}
          </option>
        ))}
      </SelectField>

      {action === "special_hours" && (
        <PeriodsEditor
          periods={periods}
          onChange={(p) => {
            setPeriods(p);
            changed();
          }}
        />
      )}

      <ScopeFields
        value={effectiveScope}
        onChange={(v) => {
          setScope(v);
          changed();
        }}
        date={date}
        weekday={weekday}
        allowWeekday={allowWeekday}
        minDate={minDate}
      />

      {action !== "restore" && effectiveScope.scope !== "weekday" && (
        <InputField
          label="Note (optional)"
          placeholder="e.g. Christmas Day, private event"
          maxLength={200}
          value={note}
          onChange={(e) => {
            setNote(e.target.value);
            changed();
          }}
        />
      )}

      {clientError && (
        <p role="alert" className="text-danger-700 text-sm font-medium">
          {clientError}
        </p>
      )}

      {impact && <ImpactPanel impact={impact} onOpen={onDone} />}

      <div className="border-line flex flex-wrap justify-end gap-2 border-t pt-4">
        <Button variant="secondary" onClick={onDone}>
          Cancel
        </Button>
        <Button
          variant="secondary"
          loading={check.isPending}
          onClick={() => {
            const body = build(true);
            if (body) check.mutate(body);
          }}
        >
          Check impact
        </Button>
        <Button
          loading={apply.isPending}
          disabled={!impact || impact.conflict_count > 0}
          onClick={() => {
            const body = build(false);
            if (body) apply.mutate(body);
          }}
        >
          {ACTIONS[action].button}
        </Button>
      </div>
    </div>
  );
}
