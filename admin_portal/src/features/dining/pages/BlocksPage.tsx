import { Plus, Unlock, Wrench } from "lucide-react";
import { useState } from "react";
import { useNavigate } from "react-router";

import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { EmptyState } from "@/components/ui/EmptyState";
import { ErrorState, Pagination, SegmentedTabs } from "@/components/ui/Misc";
import { PageHeader } from "@/components/ui/PageHeader";
import { cancelBlock, fetchBlocks } from "@/features/dining/api/diningApi";
import { ConfirmAction } from "@/features/dining/components/ConfirmAction";
import { BLOCK_REASON_LABEL } from "@/features/dining/statusStyles";
import { BlockFormDialog } from "@/features/dining/components/config/BlockFormDialog";
import { FormAlert } from "@/features/dining/components/config/FormAlert";
import { IconButton } from "@/features/dining/components/config/IconButton";
import { ListSkeleton } from "@/features/dining/components/config/ListSkeleton";
import { reservationLink } from "@/features/dining/components/config/form-utils";
import { useDiningMutation, useDiningQuery } from "@/features/dining/hooks/useDining";
import type { Block } from "@/features/dining/types";
import { useBranch } from "@/providers/branch-context";
import type { ApiError } from "@/services/api-error";
import { formatDateTime } from "@/utils/datetime";

type Filter = "active" | "all";
const PAGE_SIZE = 25;

function blockStatus(block: Block, now: number): "active" | "scheduled" | "cancelled" | "ended" {
  if (block.cancelled_at) return "cancelled";
  if (new Date(block.ends_at).getTime() <= now) return "ended";
  if (new Date(block.starts_at).getTime() > now) return "scheduled";
  return "active";
}

function StatusBadge({ status }: { status: ReturnType<typeof blockStatus> }) {
  switch (status) {
    case "active":
      return <Badge tone="warning">Active</Badge>;
    case "scheduled":
      return <Badge tone="info">Scheduled</Badge>;
    case "cancelled":
      return <Badge>Cancelled</Badge>;
    case "ended":
      return <Badge>Ended</Badge>;
  }
}

/** Temporary table blocks (maintenance, events). */
export function BlocksPage() {
  const { activeBranch } = useBranch();
  const tz = activeBranch.timezone;
  const navigate = useNavigate();
  const [filter, setFilter] = useState<Filter>("active");
  const [page, setPage] = useState(1);
  const [creating, setCreating] = useState(false);
  const [cancelling, setCancelling] = useState<Block | null>(null);
  const [cancelError, setCancelError] = useState<ApiError | null>(null);

  const blocks = useDiningQuery(["blocks", filter, page], () =>
    fetchBlocks({ page, ...(filter === "active" ? { active: true } : {}) }),
  );
  const unblock = useDiningMutation((id: string) => cancelBlock(id), {
    success: (b) => `${b.table.code} unblocked`,
    toastError: false,
    onSuccess: () => {
      setCancelling(null);
    },
    onError: setCancelError,
  });

  const openReservation = (id: string) => {
    void navigate(reservationLink(id));
  };
  const now = blocks.dataUpdatedAt;
  const rows = blocks.data?.results ?? [];

  return (
    <>
      <PageHeader
        eyebrow="Table Management"
        title="Blocks & Maintenance"
        description={`Temporarily take tables out of service at ${activeBranch.name}. Times are shown in ${tz}.`}
        actions={
          <Button
            allow="dining.manage_blocks"
            icon={<Plus className="size-4" aria-hidden="true" />}
            onClick={() => {
              setCreating(true);
            }}
          >
            Block a table
          </Button>
        }
      />

      <div className="mb-4">
        <SegmentedTabs<Filter>
          label="Show blocks"
          value={filter}
          onChange={(value) => {
            setFilter(value);
            setPage(1);
          }}
          options={[
            { value: "active", label: "Active & upcoming" },
            { value: "all", label: "All" },
          ]}
        />
      </div>

      <Card className="overflow-hidden">
        {blocks.isPending ? (
          <ListSkeleton label="Loading blocks" />
        ) : blocks.isError ? (
          <div className="p-5">
            <ErrorState
              message="We couldn't load the blocks."
              onRetry={() => void blocks.refetch()}
            />
          </div>
        ) : rows.length === 0 ? (
          <EmptyState
            icon={Wrench}
            title={filter === "active" ? "No active blocks" : "No blocks yet"}
            description="Block a table when it needs maintenance or is reserved for an event. Bookings won't be offered for it during the block."
            className="py-14"
          />
        ) : (
          <>
            <div className="relative overflow-x-auto">
              <table className="w-full min-w-[820px] text-left text-sm">
                <caption className="sr-only">Table blocks</caption>
                <thead className="bg-surface-muted text-muted border-line border-b text-xs">
                  <tr>
                    <th scope="col" className="px-5 py-3 font-semibold">
                      Table
                    </th>
                    <th scope="col" className="px-3 py-3 font-semibold">
                      From
                    </th>
                    <th scope="col" className="px-3 py-3 font-semibold">
                      To
                    </th>
                    <th scope="col" className="px-3 py-3 font-semibold">
                      Reason
                    </th>
                    <th scope="col" className="px-3 py-3 font-semibold">
                      Notes
                    </th>
                    <th scope="col" className="px-3 py-3 font-semibold">
                      Created by
                    </th>
                    <th scope="col" className="px-3 py-3 font-semibold">
                      Status
                    </th>
                    <th scope="col" className="px-5 py-3">
                      <span className="sr-only">Actions</span>
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-line divide-y">
                  {rows.map((block) => {
                    const status = blockStatus(block, now);
                    return (
                      <tr key={block.id} className="hover:bg-surface-muted">
                        <th scope="row" className="text-ink px-5 py-3 font-mono font-bold">
                          {block.table.code}
                        </th>
                        <td className="text-ink-soft px-3 py-3 whitespace-nowrap">
                          {formatDateTime(block.starts_at, tz)}
                        </td>
                        <td className="text-ink-soft px-3 py-3 whitespace-nowrap">
                          {formatDateTime(block.ends_at, tz)}
                        </td>
                        <td className="text-ink-soft px-3 py-3">
                          {BLOCK_REASON_LABEL[block.reason]}
                        </td>
                        <td className="text-ink-soft max-w-[14rem] truncate px-3 py-3">
                          {block.notes || <span className="text-muted">—</span>}
                        </td>
                        <td className="text-ink-soft px-3 py-3">{block.created_by ?? "—"}</td>
                        <td className="px-3 py-3">
                          <StatusBadge status={status} />
                        </td>
                        <td className="px-5 py-2 text-right">
                          {(status === "active" || status === "scheduled") && (
                            <IconButton
                              allow="dining.manage_blocks"
                              label={`Unblock ${block.table.code}`}
                              className="ml-auto"
                              onClick={() => {
                                setCancelError(null);
                                setCancelling(block);
                              }}
                            >
                              <Unlock className="size-4" aria-hidden="true" />
                            </IconButton>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            {blocks.data.count > PAGE_SIZE && (
              <div className="border-line border-t">
                <Pagination
                  page={page}
                  count={blocks.data.count}
                  pageSize={PAGE_SIZE}
                  onPage={setPage}
                />
              </div>
            )}
          </>
        )}
      </Card>

      {creating && (
        <BlockFormDialog
          onOpenReservation={openReservation}
          onClose={() => {
            setCreating(false);
          }}
        />
      )}

      <ConfirmAction
        open={cancelling !== null}
        title={cancelling ? `Unblock ${cancelling.table.code}?` : "Unblock table"}
        confirmLabel="Unblock"
        pending={unblock.isPending}
        error={cancelError}
        body={
          <div className="space-y-3">
            <p>
              The table becomes bookable again for the blocked period
              {cancelling
                ? ` (${formatDateTime(cancelling.starts_at, tz)} – ${formatDateTime(cancelling.ends_at, tz)})`
                : ""}
              .
            </p>
            <FormAlert error={cancelError} />
          </div>
        }
        onConfirm={() => {
          if (cancelling && !unblock.isPending) unblock.mutate(cancelling.id);
        }}
        onClose={() => {
          setCancelling(null);
        }}
      />
    </>
  );
}
