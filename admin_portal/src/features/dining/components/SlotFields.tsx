import { Info } from "lucide-react";

import { SelectField } from "@/components/ui/Fields";
import type { SlotsResponse } from "@/features/dining/types";

/** Allowed dining durations for the date; hidden when only one duration is possible. */
export function DurationSelect({
  data,
  value,
  onChange,
}: {
  data: SlotsResponse | undefined;
  value: number | null;
  onChange: (value: number | null) => void;
}) {
  const options = data?.allowed_durations ?? [];
  if (!data || options.length <= 1) {
    return (
      <div>
        <p className="text-ink mb-1.5 text-[0.78rem] font-semibold">Dining duration</p>
        <p className="border-line bg-canvas rounded-control flex h-10 items-center border px-3 text-sm">
          {data ? `${String(data.default_duration_minutes)} minutes` : "—"}
        </p>
      </div>
    );
  }
  return (
    <SelectField
      label="Dining duration"
      value={value ?? ""}
      hint="Only durations the branch allows are listed."
      onChange={(e) => {
        onChange(e.target.value ? Number(e.target.value) : null);
      }}
    >
      <option value="">Default ({data.default_duration_minutes} min)</option>
      {options.map((m) => (
        <option key={m} value={m}>
          {m} minutes
        </option>
      ))}
    </SelectField>
  );
}

/** Opening periods and closures of the date, in branch time. */
export function ScheduleLine({ data }: { data: SlotsResponse }) {
  if (data.periods.length === 0) return null;
  return (
    <p className="text-muted flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
      <Info className="size-3.5" aria-hidden="true" />
      <span>
        Open{" "}
        {data.periods.map((p) => `${p.label}${p.ends_next_day ? " (next day)" : ""}`).join(", ")}
        {data.schedule_source === "special_hours" ? " · special hours" : ""}
      </span>
      {data.closures.map((c) => (
        <span key={c.id} className="font-semibold text-red-800">
          {c.online_only ? "Online bookings paused" : "Closed"} {c.label}
          {c.reason ? ` (${c.reason})` : ""}
        </span>
      ))}
    </p>
  );
}
