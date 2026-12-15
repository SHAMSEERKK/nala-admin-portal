import { Combine, Pencil, Plus, Trash2 } from "lucide-react";
import { useState } from "react";
import { useNavigate } from "react-router";

import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { EmptyState } from "@/components/ui/EmptyState";
import { ErrorState, Skeleton } from "@/components/ui/Misc";
import { PageHeader } from "@/components/ui/PageHeader";
import {
  deleteCombination,
  fetchCombinations,
  fetchTableAvailability,
  updateCombination,
} from "@/features/dining/api/diningApi";
import { ConfirmAction } from "@/features/dining/components/ConfirmAction";
import { ActiveToggle } from "@/features/dining/components/config/ActiveToggle";
import { CombinationFormDialog } from "@/features/dining/components/config/CombinationFormDialog";
import { FormAlert } from "@/features/dining/components/config/FormAlert";
import { IconButton } from "@/features/dining/components/config/IconButton";
import { reservationLink } from "@/features/dining/components/config/form-utils";
import { useDiningMutation, useDiningQuery } from "@/features/dining/hooks/useDining";
import type { Combination } from "@/features/dining/types";
import { useBranch } from "@/providers/branch-context";
import type { ApiError } from "@/services/api-error";

type Dialog = { mode: "create" } | { mode: "edit"; combination: Combination };

function NowIndicator({ free }: { free: boolean | undefined }) {
  if (free === undefined) return <span className="text-muted text-xs">Availability unknown</span>;
  return free ? (
    <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-800">
      <span aria-hidden="true" className="size-2 rounded-full bg-emerald-500" />
      Free now
    </span>
  ) : (
    <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-violet-800">
      <span aria-hidden="true" className="size-2 rounded-full bg-violet-500" />
      In use
    </span>
  );
}

/** Table combinations (joined tables for larger parties). */
export function CombinationsPage() {
  const { activeBranch } = useBranch();
  const navigate = useNavigate();
  const combinations = useDiningQuery(["combinations"], fetchCombinations);
  const availability = useDiningQuery(
    ["availability", "now"],
    () => fetchTableAvailability({ start_at: new Date().toISOString(), guests: 1 }),
    { refetchInterval: 60_000 },
  );
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const [deleting, setDeleting] = useState<Combination | null>(null);
  const [deleteError, setDeleteError] = useState<ApiError | null>(null);
  const [togglingId, setTogglingId] = useState<string | null>(null);

  const toggleActive = useDiningMutation(
    ({ id, is_active }: { id: string; is_active: boolean }) => updateCombination(id, { is_active }),
    {
      success: (c) => (c.is_active ? `${c.name} activated` : `${c.name} deactivated`),
      onSuccess: () => {
        setTogglingId(null);
      },
      onError: () => {
        setTogglingId(null);
      },
    },
  );
  const remove = useDiningMutation((id: string) => deleteCombination(id), {
    success: "Combination deleted",
    toastError: false,
    onSuccess: () => {
      setDeleting(null);
    },
    onError: setDeleteError,
  });

  const openReservation = (id: string) => {
    void navigate(reservationLink(id));
  };
  const freeById = new Map((availability.data?.combinations ?? []).map((c) => [c.id, c.free]));
  const rows = [...(combinations.data ?? [])].sort(
    (a, b) => a.priority - b.priority || a.name.localeCompare(b.name),
  );
  const openCreate = () => {
    setDialog({ mode: "create" });
  };

  return (
    <>
      <PageHeader
        eyebrow="Table Management"
        title="Combinations"
        description={`Tables that can be joined for larger parties at ${activeBranch.name}. Lower priority numbers are offered first.`}
        actions={
          <Button
            allow="dining.manage_combinations"
            icon={<Plus className="size-4" aria-hidden="true" />}
            onClick={openCreate}
          >
            Add combination
          </Button>
        }
      />

      {combinations.isPending ? (
        <div role="status" aria-label="Loading combinations" className="grid gap-4 md:grid-cols-2">
          {[0, 1, 2, 3].map((i) => (
            <Skeleton key={i} className="h-40 w-full rounded-xl" />
          ))}
        </div>
      ) : combinations.isError ? (
        <ErrorState
          message="We couldn't load the combinations."
          onRetry={() => void combinations.refetch()}
        />
      ) : rows.length === 0 ? (
        <Card>
          <EmptyState
            icon={Combine}
            title="No combinations yet"
            description="Combine two or more combinable tables, for example T1 + T2, to seat bigger groups."
            action={
              <Button
                allow="dining.manage_combinations"
                icon={<Plus className="size-4" aria-hidden="true" />}
                onClick={openCreate}
              >
                Add combination
              </Button>
            }
            className="py-14"
          />
        </Card>
      ) : (
        <ul className="grid gap-4 md:grid-cols-2" aria-label="Combinations">
          {rows.map((combo) => (
            <li key={combo.id}>
              <Card className="flex h-full flex-col p-4">
                <div className="flex items-start gap-3">
                  <div className="min-w-0 flex-1">
                    <h2 className="text-ink truncate text-sm font-bold">{combo.name}</h2>
                    <div className="mt-1.5 flex flex-wrap gap-1.5" aria-label="Member tables">
                      {combo.tables.map((t) => (
                        <span
                          key={t.id}
                          className="bg-canvas text-ink-soft rounded-md px-1.5 py-0.5 font-mono text-[0.72rem] font-bold"
                        >
                          {t.code}
                        </span>
                      ))}
                    </div>
                  </div>
                  <ActiveToggle
                    allow="dining.manage_combinations"
                    checked={combo.is_active}
                    label={`Active: ${combo.name}`}
                    disabled={togglingId === combo.id}
                    onChange={(value) => {
                      setTogglingId(combo.id);
                      toggleActive.mutate({ id: combo.id, is_active: value });
                    }}
                  />
                </div>

                <dl className="mt-4 grid grid-cols-3 gap-3 text-xs">
                  <div>
                    <dt className="text-muted">Seats</dt>
                    <dd className="text-ink text-base font-bold tabular-nums">{combo.capacity}</dd>
                  </div>
                  <div>
                    <dt className="text-muted">Min guests</dt>
                    <dd className="text-ink text-base font-bold tabular-nums">
                      {combo.min_capacity}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-muted">Priority</dt>
                    <dd className="text-ink text-base font-bold tabular-nums">{combo.priority}</dd>
                  </div>
                </dl>
                {combo.capacity !== combo.seats_sum && (
                  <p className="text-info-700 bg-info-50 mt-3 rounded-lg px-2.5 py-1.5 text-xs">
                    Effective seating differs from the sum of tables ({combo.seats_sum}).
                  </p>
                )}

                <div className="border-line mt-auto flex items-center gap-2 border-t pt-3">
                  <div className="flex-1">
                    {combo.is_active ? (
                      <NowIndicator free={freeById.get(combo.id)} />
                    ) : (
                      <Badge>Inactive</Badge>
                    )}
                  </div>
                  <IconButton
                    allow="dining.manage_combinations"
                    label={`Edit ${combo.name}`}
                    onClick={() => {
                      setDialog({ mode: "edit", combination: combo });
                    }}
                  >
                    <Pencil className="size-4" aria-hidden="true" />
                  </IconButton>
                  <IconButton
                    allow="dining.manage_combinations"
                    label={`Delete ${combo.name}`}
                    tone="danger"
                    onClick={() => {
                      setDeleteError(null);
                      setDeleting(combo);
                    }}
                  >
                    <Trash2 className="size-4" aria-hidden="true" />
                  </IconButton>
                </div>
              </Card>
            </li>
          ))}
        </ul>
      )}

      {dialog && (
        <CombinationFormDialog
          key={dialog.mode === "edit" ? dialog.combination.id : "new"}
          combination={dialog.mode === "edit" ? dialog.combination : null}
          onOpenReservation={openReservation}
          onClose={() => {
            setDialog(null);
          }}
        />
      )}

      <ConfirmAction
        open={deleting !== null}
        title={deleting ? `Delete ${deleting.name}?` : "Delete combination"}
        confirmLabel="Delete"
        danger
        pending={remove.isPending}
        error={deleteError}
        onOpenReservation={openReservation}
        body={
          <div className="space-y-3">
            <p>
              The combination will no longer be offered. Combinations with upcoming reservations
              can&apos;t be deleted; deactivate them instead.
            </p>
            <FormAlert error={deleteError} />
          </div>
        }
        onConfirm={() => {
          if (deleting && !remove.isPending) remove.mutate(deleting.id);
        }}
        onClose={() => {
          setDeleting(null);
        }}
      />
    </>
  );
}
