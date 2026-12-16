import { ScrollText } from "lucide-react";
import { useDeferredValue, useState } from "react";

import { Card } from "@/components/ui/Card";
import { EmptyState } from "@/components/ui/EmptyState";
import { InputField } from "@/components/ui/Fields";
import { ErrorState, Pagination } from "@/components/ui/Misc";
import { PageHeader } from "@/components/ui/PageHeader";
import { ListSkeleton } from "@/features/dining/components/config/ListSkeleton";
import { useBranchQuery } from "@/hooks/useBranchQuery";
import { useBranch } from "@/providers/branch-context";
import { apiClient } from "@/services/api-client";
import { formatDateTime } from "@/utils/datetime";

interface AuditEntry {
  id: number;
  action: string;
  object_type: string;
  changes: Record<string, unknown>;
  actor: string | null;
  branch: string | null;
  created_at: string;
}

async function fetchAuditLog(params: { search: string; date: string; page: number }) {
  const clean = Object.fromEntries(Object.entries(params).filter(([, v]) => v !== ""));
  return (
    await apiClient.get<{ count: number; results: AuditEntry[] }>("/admin/audit-logs/", {
      params: clean,
    })
  ).data;
}

/** "staff.role_granted" → "Staff: role granted". */
function actionLabel(action: string): string {
  const [area = "", what = ""] = action.split(".");
  const text = `${area}: ${what}`.replaceAll("_", " ");
  return text.charAt(0).toUpperCase() + text.slice(1);
}

function valueText(value: unknown): string {
  if (value === null || value === undefined || value === "") return "empty";
  if (Array.isArray(value)) return value.map(valueText).join(", ") || "none";
  return typeof value === "string" ? value : JSON.stringify(value);
}

/** Administration → Audit Logs: who changed what at the selected branch. */
export function AuditLogPage() {
  const { activeBranch } = useBranch();
  const [search, setSearch] = useState("");
  const [date, setDate] = useState("");
  const [page, setPage] = useState(1);
  const deferred = useDeferredValue(search.trim());
  const logs = useBranchQuery(["audit", deferred, date, page], () =>
    fetchAuditLog({ search: deferred, date, page }),
  );

  return (
    <>
      <PageHeader
        eyebrow="Administration"
        title="Audit Logs"
        description={`Who changed what at ${activeBranch.name}. People with access to every branch also see role and account changes.`}
      />
      <Card className="mb-4 grid gap-3 p-4 sm:grid-cols-[1fr_12rem]">
        <InputField
          label="Search"
          type="search"
          placeholder="Person or action, e.g. staff or menu"
          value={search}
          onChange={(e) => {
            setSearch(e.target.value);
            setPage(1);
          }}
        />
        <InputField
          label="Date"
          type="date"
          value={date}
          onChange={(e) => {
            setDate(e.target.value);
            setPage(1);
          }}
        />
      </Card>
      <Card className="overflow-hidden">
        {logs.isPending ? (
          <ListSkeleton label="Loading audit log" rows={8} />
        ) : logs.isError ? (
          <div className="p-5">
            <ErrorState
              message="We couldn't load the audit log."
              onRetry={() => void logs.refetch()}
            />
          </div>
        ) : logs.data.results.length === 0 ? (
          <EmptyState
            icon={ScrollText}
            title="Nothing found"
            description="Changes to the menu, tables, stock, settings and staff appear here."
            className="py-14"
          />
        ) : (
          <>
            <div className="relative overflow-x-auto">
              <table className="w-full min-w-[760px] text-left text-sm">
                <caption className="sr-only">Audit log</caption>
                <thead className="bg-surface-muted text-muted border-line border-b text-xs">
                  <tr>
                    <th scope="col" className="px-5 py-3 font-semibold">
                      When
                    </th>
                    <th scope="col" className="px-3 py-3 font-semibold">
                      Who
                    </th>
                    <th scope="col" className="px-3 py-3 font-semibold">
                      Action
                    </th>
                    <th scope="col" className="px-5 py-3 font-semibold">
                      Details
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-line divide-y">
                  {logs.data.results.map((entry) => (
                    <tr key={entry.id}>
                      <td className="text-ink-soft px-5 py-3 align-top whitespace-nowrap">
                        {formatDateTime(entry.created_at, activeBranch.timezone)}
                      </td>
                      <td className="text-ink px-3 py-3 align-top font-medium">
                        {entry.actor ?? "System"}
                      </td>
                      <td className="text-ink px-3 py-3 align-top">{actionLabel(entry.action)}</td>
                      <td className="text-muted max-w-xl px-5 py-3 align-top text-xs break-words">
                        {Object.entries(entry.changes)
                          .map(([k, v]) => `${k.replaceAll("_", " ")}: ${valueText(v)}`)
                          .join(" · ") || "—"}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {logs.data.count > 25 && (
              <div className="border-line border-t p-3">
                <Pagination page={page} count={logs.data.count} pageSize={25} onPage={setPage} />
              </div>
            )}
          </>
        )}
      </Card>
    </>
  );
}
