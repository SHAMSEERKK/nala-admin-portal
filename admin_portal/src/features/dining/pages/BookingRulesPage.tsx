import { Info, ListChecks, Pencil, Plus, Trash2 } from "lucide-react";
import { useState } from "react";

import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { EmptyState } from "@/components/ui/EmptyState";
import { ErrorState, Skeleton } from "@/components/ui/Misc";
import { PageHeader } from "@/components/ui/PageHeader";
import {
  deleteBookingRule,
  fetchBookingRules,
  updateBookingRule,
} from "@/features/dining/api/diningApi";
import { ConfirmAction } from "@/features/dining/components/ConfirmAction";
import { ActiveToggle } from "@/features/dining/components/config/ActiveToggle";
import { BookingRuleDialog } from "@/features/dining/components/config/BookingRuleDialog";
import { WEEKDAYS } from "@/features/dining/components/config/booking-config";
import { FormAlert } from "@/features/dining/components/config/FormAlert";
import { IconButton } from "@/features/dining/components/config/IconButton";
import { hhmm } from "@/features/dining/components/config/form-utils";
import { useDiningMutation, useDiningQuery } from "@/features/dining/hooks/useDining";
import type { BookingRule } from "@/features/dining/types";
import { useBranch } from "@/providers/branch-context";
import type { ApiError } from "@/services/api-error";
import { cn } from "@/utils/cn";
import { formatDay } from "@/utils/datetime";

type Dialog = { mode: "create" } | { mode: "edit"; rule: BookingRule };

function Override({ label, value }: { label: string; value: string | null }) {
  return (
    <div className="min-w-0">
      <dt className="text-muted text-[0.68rem] font-semibold tracking-wide uppercase">{label}</dt>
      <dd
        className={cn("text-xs font-semibold", value === null ? "text-muted italic" : "text-ink")}
      >
        {value ?? "inherits"}
      </dd>
    </div>
  );
}

const mins = (v: number | null) => (v === null ? null : `${String(v)} min`);

function RuleCard({
  rule,
  toggling,
  onToggle,
  onEdit,
  onDelete,
}: {
  rule: BookingRule;
  toggling: boolean;
  onToggle: (value: boolean) => void;
  onEdit: () => void;
  onDelete: () => void;
}) {
  return (
    <Card className={cn("flex h-full flex-col p-4", !rule.is_active && "opacity-70")}>
      <div className="flex items-start gap-3">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="text-ink truncate text-sm font-bold">{rule.name}</h3>
            {!rule.is_active && <Badge>Inactive</Badge>}
            {rule.restrict_to_period && <Badge tone="gold">Stays within period</Badge>}
          </div>
          <p className="text-ink-soft mt-1 text-xs font-semibold tabular-nums">
            {hhmm(rule.start_time)}–{hhmm(rule.end_time)}
          </p>
          <div className="mt-2 flex flex-wrap gap-1" aria-label="Applies on">
            {rule.specific_date ? (
              <Badge tone="info">{formatDay(rule.specific_date)}</Badge>
            ) : rule.weekdays.length === 0 ? (
              <Badge tone="info">Every day</Badge>
            ) : (
              WEEKDAYS.map((d, i) => (
                <span
                  key={d}
                  className={cn(
                    "rounded-md px-1.5 py-0.5 text-[0.65rem] font-bold",
                    rule.weekdays.includes(i)
                      ? "bg-brand-700 text-white"
                      : "bg-canvas text-muted line-through",
                  )}
                >
                  {d}
                </span>
              ))
            )}
          </div>
        </div>
        <ActiveToggle
          checked={rule.is_active}
          disabled={toggling}
          label={`${rule.name} active`}
          onChange={onToggle}
        />
      </div>
      <dl className="border-line mt-3 grid grid-cols-2 gap-x-4 gap-y-2 border-t pt-3 sm:grid-cols-3">
        <Override
          label="Interval"
          value={
            rule.slot_interval_minutes === null
              ? null
              : `every ${String(rule.slot_interval_minutes)} min`
          }
        />
        <Override label="Default duration" value={mins(rule.dining_duration_minutes)} />
        <Override label="Cleaning buffer" value={mins(rule.cleaning_buffer_minutes)} />
        <Override
          label="Flexible"
          value={
            rule.flexible_duration_enabled === null
              ? null
              : rule.flexible_duration_enabled
                ? "On"
                : "Off"
          }
        />
        <Override
          label="Allowed"
          value={rule.allowed_durations ? rule.allowed_durations.join(", ") + " min" : null}
        />
        <Override
          label="Min / max"
          value={
            rule.min_duration_minutes === null && rule.max_duration_minutes === null
              ? null
              : `${rule.min_duration_minutes === null ? "–" : String(rule.min_duration_minutes)} / ${rule.max_duration_minutes === null ? "–" : String(rule.max_duration_minutes)} min`
          }
        />
      </dl>
      <div className="mt-auto flex justify-end gap-1 pt-3">
        <IconButton label={`Edit ${rule.name}`} onClick={onEdit}>
          <Pencil className="size-4" aria-hidden="true" />
        </IconButton>
        <IconButton label={`Delete ${rule.name}`} tone="danger" onClick={onDelete}>
          <Trash2 className="size-4" aria-hidden="true" />
        </IconButton>
      </div>
    </Card>
  );
}

/** Service-period booking rules (breakfast / lunch / dinner intervals and durations). */
export function BookingRulesPage() {
  const { activeBranch } = useBranch();
  const rules = useDiningQuery(["booking-rules"], fetchBookingRules);
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const [deleting, setDeleting] = useState<BookingRule | null>(null);
  const [deleteError, setDeleteError] = useState<ApiError | null>(null);
  const [togglingId, setTogglingId] = useState<number | null>(null);
  const [toggleError, setToggleError] = useState<ApiError | null>(null);

  const toggle = useDiningMutation(
    ({ id, is_active }: { id: number; is_active: boolean }) => updateBookingRule(id, { is_active }),
    {
      success: (r) => (r.is_active ? `${r.name} enabled` : `${r.name} disabled`),
      toastError: false,
      onSuccess: () => {
        setTogglingId(null);
        setToggleError(null);
      },
      onError: (error) => {
        setTogglingId(null);
        setToggleError(error);
      },
    },
  );
  const remove = useDiningMutation((id: number) => deleteBookingRule(id), {
    success: "Booking rule deleted",
    toastError: false,
    onSuccess: () => {
      setDeleting(null);
    },
    onError: setDeleteError,
  });

  const all = rules.data ?? [];
  const byTime = (a: BookingRule, b: BookingRule) =>
    a.start_time.localeCompare(b.start_time) || a.id - b.id;
  const dated = all
    .filter((r) => r.specific_date)
    .sort((a, b) => (a.specific_date ?? "").localeCompare(b.specific_date ?? "") || byTime(a, b));
  const weekly = all.filter((r) => !r.specific_date).sort(byTime);
  const openCreate = () => {
    setDialog({ mode: "create" });
  };

  const group = (title: string, items: BookingRule[]) =>
    items.length > 0 && (
      <section aria-labelledby={`rules-${title}`} className="space-y-3">
        <h2 id={`rules-${title}`} className="text-ink text-sm font-bold">
          {title} <span className="text-muted font-semibold">({items.length})</span>
        </h2>
        <ul className="grid gap-4 md:grid-cols-2 xl:grid-cols-3" aria-label={title}>
          {items.map((rule) => (
            <li key={rule.id}>
              <RuleCard
                rule={rule}
                toggling={togglingId === rule.id}
                onToggle={(value) => {
                  setTogglingId(rule.id);
                  toggle.mutate({ id: rule.id, is_active: value });
                }}
                onEdit={() => {
                  setDialog({ mode: "edit", rule });
                }}
                onDelete={() => {
                  setDeleteError(null);
                  setDeleting(rule);
                }}
              />
            </li>
          ))}
        </ul>
      </section>
    );

  return (
    <>
      <PageHeader
        eyebrow="Table Management"
        title="Booking Rules"
        description={`Different intervals, durations and cleaning buffers per service period at ${activeBranch.name}. Times are in ${activeBranch.timezone}.`}
        actions={
          <Button icon={<Plus className="size-4" aria-hidden="true" />} onClick={openCreate}>
            Add rule
          </Button>
        }
      />

      <Card className="mb-6 flex items-start gap-3 p-4">
        <span className="bg-info-50 text-info-700 grid size-9 shrink-0 place-items-center rounded-lg">
          <Info className="size-4" aria-hidden="true" />
        </span>
        <div className="text-ink-soft space-y-1 text-xs">
          <p className="text-ink text-sm font-bold">How rules are applied</p>
          <p>
            A rule applies to bookings that <strong>start</strong> inside its time range.
            Precedence: <strong>specific date rule</strong> → <strong>weekday rule</strong> →{" "}
            <strong>every-day rule</strong> → <strong>branch defaults</strong>. Rules of the same
            kind can't overlap, so it is always clear which one applies.
          </p>
          <p>Changes apply to new bookings only; existing reservations keep their agreed times.</p>
        </div>
      </Card>

      {toggleError && <FormAlert error={toggleError} className="mb-4" />}

      {rules.isPending ? (
        <div role="status" aria-label="Loading booking rules" className="grid gap-4 md:grid-cols-2">
          {[0, 1, 2, 3].map((i) => (
            <Skeleton key={i} className="h-44 w-full rounded-xl" />
          ))}
        </div>
      ) : rules.isError ? (
        <ErrorState
          message="We couldn't load the booking rules."
          onRetry={() => void rules.refetch()}
        />
      ) : all.length === 0 ? (
        <Card>
          <EmptyState
            icon={ListChecks}
            title="No booking rules yet"
            description="All bookings use the branch defaults. Add a rule such as Dinner 16:00–22:00 with 30-minute intervals and 120-minute dining."
            action={
              <Button icon={<Plus className="size-4" aria-hidden="true" />} onClick={openCreate}>
                Add rule
              </Button>
            }
            className="py-14"
          />
        </Card>
      ) : (
        <div className="space-y-8">
          {group("Specific dates", dated)}
          {group("Weekly / every day", weekly)}
        </div>
      )}

      {dialog && (
        <BookingRuleDialog
          key={dialog.mode === "edit" ? dialog.rule.id : "new"}
          rule={dialog.mode === "edit" ? dialog.rule : null}
          onClose={() => {
            setDialog(null);
          }}
        />
      )}
      <ConfirmAction
        open={deleting !== null}
        title={deleting ? `Delete ${deleting.name}?` : "Delete rule"}
        body="Bookings in this period will use the branch defaults (or another matching rule). Existing reservations are not changed."
        confirmLabel="Delete rule"
        danger
        pending={remove.isPending}
        error={deleteError}
        onConfirm={() => {
          if (deleting) remove.mutate(deleting.id);
        }}
        onClose={() => {
          setDeleting(null);
        }}
      />
      {deleteError && deleting && <FormAlert error={deleteError} className="mt-4" />}
    </>
  );
}
