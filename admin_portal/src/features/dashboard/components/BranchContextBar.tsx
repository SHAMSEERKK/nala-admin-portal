import { Clock, MapPin, Wallet } from "lucide-react";

import { branchLocation } from "@/features/branches/api/branchesApi";
import type { Branch } from "@/features/branches/types";

function formatLocalTime(iso: string, timeZone: string): string {
  return new Intl.DateTimeFormat("en-GB", {
    timeZone,
    weekday: "short",
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  }).format(new Date(iso));
}

/** Small facts about the selected branch, shown under the dashboard title. */
export function BranchContextBar({ branch, localTime }: { branch: Branch; localTime?: string }) {
  return (
    <ul className="text-ink-soft mb-6 flex flex-wrap gap-x-5 gap-y-2 text-[0.8rem]">
      <li className="flex items-center gap-1.5">
        <MapPin className="text-brand-700 size-4" aria-hidden="true" />
        {branchLocation(branch)}
      </li>
      {localTime && (
        <li className="flex items-center gap-1.5">
          <Clock className="text-brand-700 size-4" aria-hidden="true" />
          <span>
            Local time {formatLocalTime(localTime, branch.timezone)}
            <span className="text-muted"> ({branch.timezone})</span>
          </span>
        </li>
      )}
      <li className="flex items-center gap-1.5">
        <Wallet className="text-brand-700 size-4" aria-hidden="true" />
        {branch.currency}
      </li>
    </ul>
  );
}
