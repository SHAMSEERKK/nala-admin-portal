import { Ban, Globe } from "lucide-react";
import { useState } from "react";

import { Button } from "@/components/ui/Button";
import { InputField } from "@/components/ui/Fields";
import { Overlay } from "@/components/ui/Overlay";
import { addClosures, type ClosureInput } from "@/features/dining/api/diningApi";
import { ImpactPanel } from "@/features/dining/components/calendar/ImpactPanel";
import { ScopeFields } from "@/features/dining/components/calendar/ScopeFields";
import {
  initialScope,
  scopePayload,
  type ScopeValue,
} from "@/features/dining/components/calendar/scope";
import { FormAlert } from "@/features/dining/components/config/FormAlert";
import {
  scheduleConflicts,
  timeInputClass,
} from "@/features/dining/components/config/schedule-utils";
import { useDiningMutation } from "@/features/dining/hooks/useDining";
import type { ClosureKind, ScheduleImpact } from "@/features/dining/types";
import type { ApiError } from "@/services/api-error";
import { cn } from "@/utils/cn";
import { formatDay } from "@/utils/datetime";

const KINDS: Record<ClosureKind, { label: string; description: string; icon: typeof Ban }> = {
  partial_closure: {
    label: "Partial-day closure",
    description: "The restaurant is closed for this time. No bookings or walk-ins from any source.",
    icon: Ban,
  },
  booking_block: {
    label: "Online booking block",
    description:
      "Stops new bookings from the website only. Staff can still book and seat guests; existing reservations are kept.",
    icon: Globe,
  },
};

export function ClosureDialog({
  kind,
  date,
  weekday,
  minDate,
  onClose,
}: {
  kind: ClosureKind | null;
  date: string;
  weekday: number;
  minDate: string;
  onClose: () => void;
}) {
  return (
    <Overlay
      open={kind !== null}
      onClose={onClose}
      size="lg"
      title={kind ? `Add ${KINDS[kind].label.toLowerCase()}` : ""}
      description={formatDay(date)}
    >
      {kind && (
        <ClosureForm
          key={`${date}-${kind}`}
          initialKind={kind}
          date={date}
          weekday={weekday}
          minDate={minDate}
          onDone={onClose}
        />
      )}
    </Overlay>
  );
}

function ClosureForm({
  initialKind,
  date,
  weekday,
  minDate,
  onDone,
}: {
  initialKind: ClosureKind;
  date: string;
  weekday: number;
  minDate: string;
  onDone: () => void;
}) {
  const [kind, setKind] = useState<ClosureKind>(initialKind);
  const [start, setStart] = useState("13:00");
  const [end, setEnd] = useState("14:00");
  const [reason, setReason] = useState("");
  const [scope, setScope] = useState<ScopeValue>(() => initialScope(date));
  const [clientError, setClientError] = useState<string | null>(null);
  const [serverError, setServerError] = useState<ApiError | null>(null);
  const [impact, setImpact] = useState<ScheduleImpact | null>(null);

  const build = (dryRun: boolean): ClosureInput | null => {
    const { body, error } = scopePayload(scope, date);
    const message =
      error ??
      (!start || !end
        ? "Enter a start and an end time."
        : start === end
          ? "The closure must end after it starts."
          : null);
    setClientError(message);
    if (message) return null;
    return {
      ...(body as Pick<ClosureInput, "scope" | "dates" | "start_date" | "end_date">),
      kind,
      start_time: start,
      end_time: end,
      reason,
      dry_run: dryRun,
    };
  };

  const check = useDiningMutation((body: ClosureInput) => addClosures(body), {
    toastError: false,
    onSuccess: setImpact,
    onError: setServerError,
  });
  const apply = useDiningMutation((body: ClosureInput) => addClosures(body), {
    success: (r) => `${KINDS[kind].label} added to ${String(r.affected_dates.length)} date(s)`,
    toastError: false,
    onSuccess: onDone,
    onError: (error) => {
      const conflicts = scheduleConflicts(error);
      if (conflicts.length > 0)
        setImpact({
          applied: false,
          conflicts,
          conflict_count: conflicts.length,
          affected_dates: [],
          summary: error.detail,
        });
      else setServerError(error);
    },
  });

  const changed = () => {
    setImpact(null);
    setServerError(null);
  };

  return (
    <div className="space-y-5">
      <FormAlert error={serverError} />
      <fieldset>
        <legend className="text-ink mb-1.5 text-[0.78rem] font-semibold">Type</legend>
        <div className="grid gap-2 sm:grid-cols-2">
          {(Object.keys(KINDS) as ClosureKind[]).map((k) => {
            const Icon = KINDS[k].icon;
            return (
              <label
                key={k}
                className={cn(
                  "flex cursor-pointer gap-2.5 rounded-xl border p-3",
                  kind === k
                    ? "border-brand-700 bg-brand-50"
                    : "border-line hover:border-line-strong",
                )}
              >
                <input
                  type="radio"
                  name="closure-kind"
                  className="accent-brand-700 mt-1"
                  checked={kind === k}
                  onChange={() => {
                    setKind(k);
                    changed();
                  }}
                />
                <span>
                  <span className="text-ink flex items-center gap-1.5 text-sm font-semibold">
                    <Icon className="size-4" aria-hidden="true" />
                    {KINDS[k].label}
                  </span>
                  <span className="text-muted mt-0.5 block text-xs">{KINDS[k].description}</span>
                </span>
              </label>
            );
          })}
        </div>
      </fieldset>

      <div className="flex flex-wrap items-end gap-3">
        <label className="text-ink text-[0.78rem] font-semibold">
          From
          <input
            type="time"
            aria-label="Closure starts"
            value={start}
            className={cn(timeInputClass, "mt-1.5 block w-36")}
            onChange={(e) => {
              setStart(e.target.value);
              changed();
            }}
          />
        </label>
        <label className="text-ink text-[0.78rem] font-semibold">
          Until
          <input
            type="time"
            aria-label="Closure ends"
            value={end}
            className={cn(timeInputClass, "mt-1.5 block w-36")}
            onChange={(e) => {
              setEnd(e.target.value);
              changed();
            }}
          />
        </label>
        {start && end && end <= start && (
          <p className="text-info-700 pb-2 text-xs font-medium">Ends the next day</p>
        )}
      </div>

      <InputField
        label="Reason (optional)"
        placeholder="e.g. Private event"
        maxLength={200}
        value={reason}
        onChange={(e) => {
          setReason(e.target.value);
          changed();
        }}
      />

      <ScopeFields
        value={scope}
        onChange={(v) => {
          setScope(v);
          changed();
        }}
        date={date}
        weekday={weekday}
        allowWeekday={false}
        minDate={minDate}
      />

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
          Add {kind === "partial_closure" ? "closure" : "block"}
        </Button>
      </div>
    </div>
  );
}
