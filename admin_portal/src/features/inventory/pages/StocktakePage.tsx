import { ArrowLeft, ClipboardList, Plus, Save } from "lucide-react";
import { useState, type ReactNode, type SyntheticEvent } from "react";
import { useSearchParams } from "react-router";

import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { EmptyState } from "@/components/ui/EmptyState";
import { SelectField, TextAreaField } from "@/components/ui/Fields";
import { ErrorState, Pagination } from "@/components/ui/Misc";
import { Overlay } from "@/components/ui/Overlay";
import { PageHeader } from "@/components/ui/PageHeader";
import { ConfirmAction } from "@/features/dining/components/ConfirmAction";
import { FormAlert } from "@/features/dining/components/config/FormAlert";
import { ListSkeleton } from "@/features/dining/components/config/ListSkeleton";
import {
  cancelStocktake,
  completeStocktake,
  fetchCategories,
  fetchStocktake,
  fetchStocktakes,
  saveStocktake,
  startStocktake,
  type StocktakeLineInput,
} from "@/features/inventory/api/inventoryApi";
import {
  formatDate,
  formatMoney,
  formatQty,
  isDecimal,
  SHIFT_LABEL,
  toNumber,
  unitShort,
  WASTE_REASONS,
} from "@/features/inventory/format";
import { useInventoryMutation, useInventoryQuery } from "@/features/inventory/hooks/useInventory";
import type {
  StocktakeDetail,
  StocktakeShift,
  StocktakeStatus,
  WasteReason,
} from "@/features/inventory/types";
import { useBranch } from "@/providers/branch-context";
import type { ApiError } from "@/services/api-error";
import { cn } from "@/utils/cn";
import { addDays, formatDateTime, todayIn } from "@/utils/datetime";

const PAGE_SIZE = 25;
const th = "px-3 py-2.5 font-semibold";
const td = "px-3 py-2";
const input =
  "rounded-control bg-surface text-ink h-9 w-full border px-2.5 text-sm outline-none focus:border-brand-700 focus:ring-4 focus:ring-brand-700/15";

const STATUS: Record<StocktakeStatus, { label: string; tone: "warning" | "success" | "neutral" }> =
  {
    draft: { label: "In progress", tone: "warning" },
    completed: { label: "Completed", tone: "success" },
    cancelled: { label: "Cancelled", tone: "neutral" },
  };

/** End-of-shift stock counts and wastage logging (list, or one count sheet). */
export function StocktakePage() {
  const [params, setParams] = useSearchParams();
  const id = params.get("stocktake");
  const openSheet = (next: string | null) => {
    setParams((prev) => {
      const p = new URLSearchParams(prev);
      if (next) p.set("stocktake", next);
      else p.delete("stocktake");
      return p;
    });
  };
  return id ? (
    <StocktakeSheet
      key={id}
      id={id}
      onBack={() => {
        openSheet(null);
      }}
    />
  ) : (
    <StocktakeList onOpen={openSheet} />
  );
}

// --- list ------------------------------------------------------------------------------

function StocktakeList({ onOpen }: { onOpen: (id: string) => void }) {
  const { activeBranch } = useBranch();
  const [page, setPage] = useState(1);
  const [starting, setStarting] = useState(false);
  const list = useInventoryQuery(["stocktakes", page], () => fetchStocktakes({ page }));
  const rows = list.data?.results ?? [];

  const startButton = (
    <Button
      allow="inventory.manage_stocktakes"
      icon={<Plus className="size-4" aria-hidden="true" />}
      onClick={() => {
        setStarting(true);
      }}
    >
      Start stocktake
    </Button>
  );

  return (
    <>
      <PageHeader
        eyebrow="Expiry & Wastage"
        title="Stocktake"
        description={`Count usable stock at ${activeBranch.name} at the end of a shift and log what was thrown away. Differences are posted when the count is completed.`}
        actions={startButton}
      />
      <Card className="overflow-hidden">
        {list.isPending ? (
          <ListSkeleton label="Loading stocktakes" />
        ) : list.isError ? (
          <div className="p-5">
            <ErrorState
              message="We couldn't load the stocktakes."
              onRetry={() => void list.refetch()}
            />
          </div>
        ) : rows.length === 0 ? (
          <EmptyState
            icon={ClipboardList}
            title="No stocktakes yet"
            description="Start one at the end of a shift to count stock and log waste."
            action={startButton}
            className="py-14"
          />
        ) : (
          <>
            <div className="relative overflow-x-auto">
              <table className="w-full min-w-[780px] text-left text-sm">
                <caption className="sr-only">Stocktakes</caption>
                <thead className="bg-surface-muted text-muted border-line border-b text-xs">
                  <tr>
                    <th scope="col" className={th}>
                      Reference
                    </th>
                    <th scope="col" className={th}>
                      Count date
                    </th>
                    <th scope="col" className={th}>
                      Shift
                    </th>
                    <th scope="col" className={th}>
                      Category
                    </th>
                    <th scope="col" className={th}>
                      Status
                    </th>
                    <th scope="col" className={`${th} text-right`}>
                      Counted
                    </th>
                    <th scope="col" className={th}>
                      Started by
                    </th>
                    <th scope="col" className={th}>
                      Completed
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-line divide-y">
                  {rows.map((st) => (
                    <tr key={st.id} className="hover:bg-surface-muted">
                      <th scope="row" className={td}>
                        <button
                          type="button"
                          className="text-brand-700 font-semibold hover:underline"
                          onClick={() => {
                            onOpen(st.id);
                          }}
                        >
                          {st.reference}
                        </button>
                      </th>
                      <td className={td}>{formatDate(st.count_date)}</td>
                      <td className={td}>{SHIFT_LABEL[st.shift]}</td>
                      <td className={td}>{st.category?.name ?? "All items"}</td>
                      <td className={td}>
                        <Badge tone={STATUS[st.status].tone}>{STATUS[st.status].label}</Badge>
                      </td>
                      <td className={`${td} text-right tabular-nums`}>
                        {st.counted_count ?? 0} / {st.line_count ?? 0}
                      </td>
                      <td className={td}>{st.started_by ?? "—"}</td>
                      <td className={td}>
                        {st.completed_at
                          ? formatDateTime(st.completed_at, activeBranch.timezone)
                          : "—"}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <Pagination page={page} count={list.data.count} pageSize={PAGE_SIZE} onPage={setPage} />
          </>
        )}
      </Card>
      {starting && (
        <StartDialog
          key="start"
          onClose={() => {
            setStarting(false);
          }}
          onStarted={onOpen}
        />
      )}
    </>
  );
}

function StartDialog({
  onClose,
  onStarted,
}: {
  onClose: () => void;
  onStarted: (id: string) => void;
}) {
  const { activeBranch } = useBranch();
  const today = todayIn(activeBranch.timezone);
  const categories = useInventoryQuery(["categories"], fetchCategories);
  const [shift, setShift] = useState<StocktakeShift>("closing");
  const [countDate, setCountDate] = useState(today);
  const [category, setCategory] = useState("");
  const [notes, setNotes] = useState("");
  const [serverError, setServerError] = useState<ApiError | null>(null);

  const start = useInventoryMutation(
    () =>
      startStocktake({
        shift,
        count_date: countDate,
        category: category || null,
        notes: notes.trim(),
      }),
    {
      success: (st) => `Stocktake ${st.reference} started`,
      toastError: false,
      onSuccess: (st) => {
        onClose();
        onStarted(st.id);
      },
      onError: setServerError,
    },
  );

  const submit = (event: SyntheticEvent) => {
    event.preventDefault();
    if (start.isPending) return;
    setServerError(null);
    start.mutate(undefined);
  };

  return (
    <Overlay
      open
      onClose={onClose}
      title="Start stocktake"
      description="The count sheet lists every item this branch stocks (or one category)."
      size="md"
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" form="start-stocktake-form" loading={start.isPending}>
            Start counting
          </Button>
        </>
      }
    >
      <form id="start-stocktake-form" noValidate onSubmit={submit} className="space-y-4">
        <FormAlert error={serverError} fields={["shift", "count_date", "category", "notes"]} />
        <div className="grid gap-4 sm:grid-cols-2">
          <SelectField
            label="Shift"
            value={shift}
            data-autofocus
            error={serverError?.fieldErrors.shift}
            onChange={(e) => {
              setShift(e.target.value as StocktakeShift);
            }}
          >
            {(Object.keys(SHIFT_LABEL) as StocktakeShift[]).map((s) => (
              <option key={s} value={s}>
                {SHIFT_LABEL[s]}
              </option>
            ))}
          </SelectField>
          <SelectField
            label="Count date"
            value={countDate}
            error={serverError?.fieldErrors.count_date}
            onChange={(e) => {
              setCountDate(e.target.value);
            }}
          >
            <option value={today}>Today ({formatDate(today)})</option>
            <option value={addDays(today, -1)}>Yesterday ({formatDate(addDays(today, -1))})</option>
          </SelectField>
          <SelectField
            label="Category"
            value={category}
            error={serverError?.fieldErrors.category}
            wrapperClassName="sm:col-span-2"
            onChange={(e) => {
              setCategory(e.target.value);
            }}
          >
            <option value="">All items</option>
            {categories.data?.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </SelectField>
        </div>
        <TextAreaField
          label="Notes"
          maxLength={500}
          value={notes}
          onChange={(e) => {
            setNotes(e.target.value);
          }}
        />
      </form>
    </Overlay>
  );
}

// --- sheet -----------------------------------------------------------------------------

function StocktakeSheet({ id, onBack }: { id: string; onBack: () => void }) {
  const query = useInventoryQuery(["stocktake", id], () => fetchStocktake(id));
  const st = query.data;
  const back = (
    <Button
      variant="secondary"
      icon={<ArrowLeft className="size-4" aria-hidden="true" />}
      onClick={onBack}
    >
      All stocktakes
    </Button>
  );
  if (query.isPending) {
    return (
      <>
        <PageHeader eyebrow="Expiry & Wastage" title="Stocktake" actions={back} />
        <Card>
          <ListSkeleton label="Loading stocktake" />
        </Card>
      </>
    );
  }
  if (query.isError || !st) {
    return (
      <>
        <PageHeader eyebrow="Expiry & Wastage" title="Stocktake" actions={back} />
        <ErrorState
          message="We couldn't load this stocktake."
          onRetry={() => void query.refetch()}
        />
      </>
    );
  }
  const header = (
    <PageHeader
      eyebrow="Expiry & Wastage"
      title={`Stocktake ${st.reference}`}
      description={`${SHIFT_LABEL[st.shift]} count · ${formatDate(st.count_date)} · ${st.category?.name ?? "All items"}`}
      actions={back}
    />
  );
  return st.status === "draft" ? (
    <DraftSheet key={st.id} stocktake={st} header={header} onDone={onBack} />
  ) : (
    <>
      {header}
      <ClosedSheet stocktake={st} />
    </>
  );
}

interface LineState {
  counted: string;
  waste: string;
  reason: WasteReason | "";
  note: string;
}

function initialLines(st: StocktakeDetail): Record<string, LineState> {
  return Object.fromEntries(
    st.lines.map((l) => [
      l.item.id,
      {
        counted: l.counted_qty === null ? "" : String(toNumber(l.counted_qty)),
        waste: toNumber(l.waste_qty) > 0 ? String(toNumber(l.waste_qty)) : "",
        reason: l.waste_reason,
        note: l.note,
      },
    ]),
  );
}

function DraftSheet({
  stocktake: st,
  header,
  onDone,
}: {
  stocktake: StocktakeDetail;
  header: ReactNode;
  onDone: () => void;
}) {
  const [lines, setLines] = useState<Record<string, LineState>>(() => initialLines(st));
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [serverError, setServerError] = useState<ApiError | null>(null);
  const [confirm, setConfirm] = useState<"complete" | "cancel" | null>(null);

  const update = (itemId: string, patch: Partial<LineState>) => {
    setLines((prev) => ({ ...prev, [itemId]: { ...(prev[itemId] as LineState), ...patch } }));
  };

  const validate = (): StocktakeLineInput[] | null => {
    const next: Record<string, string> = {};
    const body: StocktakeLineInput[] = [];
    for (const l of st.lines) {
      const s = lines[l.item.id];
      if (!s) continue;
      const counted = s.counted.trim();
      const waste = s.waste.trim();
      if (counted && !isDecimal(counted))
        next[`${l.item.id}:counted`] = "Enter a number (0 or more).";
      if (waste && !isDecimal(waste)) next[`${l.item.id}:waste`] = "Enter a number (0 or more).";
      else if (waste && toNumber(waste) > 0 && !s.reason)
        next[`${l.item.id}:reason`] = "Choose a waste reason.";
      const hasWaste = Boolean(waste) && toNumber(waste) > 0;
      body.push({
        item: l.item.id,
        counted_qty: counted || null,
        waste_qty: hasWaste ? waste : "0",
        waste_reason: hasWaste ? s.reason : "",
        note: s.note.trim(),
      });
    }
    setErrors(next);
    setServerError(null);
    return Object.keys(next).length > 0 ? null : body;
  };

  const save = useInventoryMutation(
    (body: StocktakeLineInput[]) => saveStocktake(st.id, { lines: body }),
    {
      success: "Draft saved",
      toastError: false,
      onError: setServerError,
    },
  );
  const complete = useInventoryMutation(
    async (body: StocktakeLineInput[]) => {
      await saveStocktake(st.id, { lines: body });
      return completeStocktake(st.id);
    },
    {
      success: (done) => `Stocktake ${done.reference} completed`,
      toastError: false,
      onSuccess: () => {
        setConfirm(null);
      },
      onError: (error) => {
        setConfirm(null);
        setServerError(error);
      },
    },
  );
  const cancel = useInventoryMutation(() => cancelStocktake(st.id), {
    success: "Stocktake cancelled",
    onSuccess: () => {
      setConfirm(null);
      onDone();
    },
  });

  const counted = st.lines.filter((l) => lines[l.item.id]?.counted.trim()).length;

  return (
    <>
      {header}
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <p className="text-muted mr-auto text-sm">
          {counted} of {st.lines.length} items counted. Count usable stock only; expired stock
          awaiting review is not part of the system quantity. Leave a line empty to skip it.
        </p>
        <Button
          allow="inventory.manage_stocktakes"
          variant="ghost"
          className="text-danger-700"
          onClick={() => {
            setConfirm("cancel");
          }}
        >
          Cancel stocktake
        </Button>
        <Button
          allow="inventory.manage_stocktakes"
          variant="secondary"
          loading={save.isPending}
          icon={<Save className="size-4" aria-hidden="true" />}
          onClick={() => {
            const body = validate();
            if (body) save.mutate(body);
          }}
        >
          Save draft
        </Button>
        <Button
          allow="inventory.manage_stocktakes"
          onClick={() => {
            if (validate()) setConfirm("complete");
          }}
        >
          Complete stocktake
        </Button>
      </div>
      <FormAlert error={serverError} className="mb-4" />
      {Object.keys(errors).length > 0 && (
        <p role="alert" className="text-danger-700 mb-4 text-sm font-medium">
          Please fix the highlighted lines.
        </p>
      )}

      <Card className="overflow-hidden">
        {st.lines.length === 0 ? (
          <EmptyState
            icon={ClipboardList}
            title="No items to count"
            description="This branch hasn't received any items in this scope yet."
          />
        ) : (
          <div className="relative overflow-x-auto">
            <table className="w-full min-w-[980px] text-left text-sm">
              <caption className="sr-only">Count sheet</caption>
              <thead className="bg-surface-muted text-muted border-line border-b text-xs">
                <tr>
                  <th scope="col" className={th}>
                    Item
                  </th>
                  <th scope="col" className={`${th} text-right`}>
                    System qty
                  </th>
                  <th scope="col" className={`${th} w-32`}>
                    Counted
                  </th>
                  <th scope="col" className={`${th} w-28`}>
                    Waste
                  </th>
                  <th scope="col" className={`${th} w-40`}>
                    Waste reason
                  </th>
                  <th scope="col" className={th}>
                    Note
                  </th>
                  <th scope="col" className={`${th} text-right`}>
                    Variance
                  </th>
                </tr>
              </thead>
              <tbody className="divide-line divide-y">
                {st.lines.map((l) => {
                  const s = lines[l.item.id] ?? { counted: "", waste: "", reason: "", note: "" };
                  const unit = unitShort(l.item.unit);
                  const system = toNumber(l.system_qty);
                  const wasteN = isDecimal(s.waste) ? toNumber(s.waste) : 0;
                  const variance = isDecimal(s.counted)
                    ? toNumber(s.counted) - (system - wasteN)
                    : null;
                  const err = (k: string) => errors[`${l.item.id}:${k}`];
                  return (
                    <tr key={l.item.id}>
                      <th scope="row" className={`${td} text-ink font-semibold`}>
                        {l.item.name}
                        {l.item.category && (
                          <span className="text-muted block text-xs font-normal">
                            {l.item.category}
                          </span>
                        )}
                      </th>
                      <td className={`${td} text-right tabular-nums`}>
                        {formatQty(system, l.item.unit)}
                      </td>
                      <td className={td}>
                        <CellInput
                          label={`Counted quantity for ${l.item.name} (${unit})`}
                          value={s.counted}
                          error={err("counted")}
                          onChange={(v) => {
                            update(l.item.id, { counted: v });
                          }}
                        />
                      </td>
                      <td className={td}>
                        <CellInput
                          label={`Waste quantity for ${l.item.name} (${unit})`}
                          value={s.waste}
                          error={err("waste")}
                          onChange={(v) => {
                            update(l.item.id, { waste: v });
                          }}
                        />
                      </td>
                      <td className={td}>
                        <select
                          aria-label={`Waste reason for ${l.item.name}`}
                          aria-invalid={err("reason") ? true : undefined}
                          className={cn(
                            input,
                            err("reason") ? "border-danger-600" : "border-line-strong",
                          )}
                          value={s.reason}
                          onChange={(e) => {
                            update(l.item.id, { reason: e.target.value as WasteReason | "" });
                          }}
                        >
                          <option value="">—</option>
                          {WASTE_REASONS.map((r) => (
                            <option key={r.value} value={r.value}>
                              {r.label}
                            </option>
                          ))}
                        </select>
                        {err("reason") && (
                          <p className="text-danger-700 mt-1 text-xs font-medium">
                            {err("reason")}
                          </p>
                        )}
                      </td>
                      <td className={td}>
                        <input
                          aria-label={`Note for ${l.item.name}`}
                          maxLength={255}
                          className={cn(input, "border-line-strong")}
                          value={s.note}
                          onChange={(e) => {
                            update(l.item.id, { note: e.target.value });
                          }}
                        />
                      </td>
                      <td
                        className={cn(
                          td,
                          "text-right font-semibold whitespace-nowrap tabular-nums",
                          variance === null
                            ? "text-muted"
                            : variance < 0
                              ? "text-danger-700"
                              : variance > 0
                                ? "text-success-700"
                                : "text-ink",
                        )}
                        aria-label={`Variance for ${l.item.name}`}
                      >
                        {variance === null
                          ? "—"
                          : `${variance > 0 ? "+" : ""}${formatQty(variance, l.item.unit)}`}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <ConfirmAction
        open={confirm === "complete"}
        title={`Complete stocktake ${st.reference}?`}
        confirmLabel="Complete stocktake"
        pending={complete.isPending}
        body={
          <ul className="list-disc space-y-1 pl-5">
            <li>Waste on each line is logged with its reason and costed at the batch price.</li>
            <li>
              A shortfall (counted less than expected) is recorded as usage that wasn&apos;t logged.
            </li>
            <li>A surplus is added to stock as a stocktake gain.</li>
            <li>Lines left empty are skipped. A completed stocktake can&apos;t be edited.</li>
          </ul>
        }
        onConfirm={() => {
          const body = validate();
          if (body && !complete.isPending) complete.mutate(body);
        }}
        onClose={() => {
          setConfirm(null);
        }}
      />
      <ConfirmAction
        open={confirm === "cancel"}
        title={`Cancel stocktake ${st.reference}?`}
        confirmLabel="Cancel stocktake"
        danger
        pending={cancel.isPending}
        body={<p>Nothing is posted to stock. The counts entered so far are discarded.</p>}
        onConfirm={() => {
          if (!cancel.isPending) cancel.mutate(undefined);
        }}
        onClose={() => {
          setConfirm(null);
        }}
      />
    </>
  );
}

function CellInput({
  label,
  value,
  error,
  onChange,
}: {
  label: string;
  value: string;
  error: string | undefined;
  onChange: (value: string) => void;
}) {
  return (
    <>
      <input
        aria-label={label}
        inputMode="decimal"
        aria-invalid={error ? true : undefined}
        className={cn(input, "text-right", error ? "border-danger-600" : "border-line-strong")}
        value={value}
        onChange={(e) => {
          onChange(e.target.value);
        }}
      />
      {error && <p className="text-danger-700 mt-1 text-xs font-medium">{error}</p>}
    </>
  );
}

function ClosedSheet({ stocktake: st }: { stocktake: StocktakeDetail }) {
  const { activeBranch } = useBranch();
  const currency = activeBranch.currency;
  const wasteTotal = st.lines.reduce((sum, l) => sum + toNumber(l.waste_value), 0);
  const varianceTotal = st.lines.reduce((sum, l) => sum + toNumber(l.variance_value), 0);
  return (
    <>
      <div className="mb-4 flex flex-wrap items-center gap-3 text-sm">
        <Badge tone={STATUS[st.status].tone}>{STATUS[st.status].label}</Badge>
        {st.completed_at && (
          <span className="text-muted">
            Completed {formatDateTime(st.completed_at, activeBranch.timezone)}
            {st.completed_by ? ` by ${st.completed_by}` : ""}
          </span>
        )}
        {st.notes && <span className="text-ink-soft">{st.notes}</span>}
      </div>
      <Card className="overflow-hidden">
        <div className="relative overflow-x-auto">
          <table className="w-full min-w-[860px] text-left text-sm">
            <caption className="sr-only">Stocktake results</caption>
            <thead className="bg-surface-muted text-muted border-line border-b text-xs">
              <tr>
                <th scope="col" className={th}>
                  Item
                </th>
                <th scope="col" className={`${th} text-right`}>
                  Expected
                </th>
                <th scope="col" className={`${th} text-right`}>
                  Counted
                </th>
                <th scope="col" className={`${th} text-right`}>
                  Waste
                </th>
                <th scope="col" className={`${th} text-right`}>
                  Waste value
                </th>
                <th scope="col" className={`${th} text-right`}>
                  Variance
                </th>
                <th scope="col" className={`${th} text-right`}>
                  Variance value
                </th>
                <th scope="col" className={th}>
                  Note
                </th>
              </tr>
            </thead>
            <tbody className="divide-line divide-y">
              {st.lines.map((l) => {
                const variance = l.variance_qty === null ? null : toNumber(l.variance_qty);
                return (
                  <tr key={l.item.id}>
                    <th scope="row" className={`${td} text-ink font-semibold`}>
                      {l.item.name}
                    </th>
                    <td className={`${td} text-right tabular-nums`}>
                      {l.expected_qty === null ? "—" : formatQty(l.expected_qty, l.item.unit)}
                    </td>
                    <td className={`${td} text-right tabular-nums`}>
                      {l.counted_qty === null ? "—" : formatQty(l.counted_qty, l.item.unit)}
                    </td>
                    <td className={`${td} text-right tabular-nums`}>
                      {toNumber(l.waste_qty) > 0 ? formatQty(l.waste_qty, l.item.unit) : "—"}
                    </td>
                    <td className={`${td} text-right tabular-nums`}>
                      {l.waste_value === null ? "—" : formatMoney(l.waste_value, currency)}
                    </td>
                    <td
                      className={cn(
                        td,
                        "text-right tabular-nums",
                        variance !== null && variance < 0 && "text-danger-700",
                        variance !== null && variance > 0 && "text-success-700",
                      )}
                    >
                      {variance === null
                        ? "—"
                        : `${variance > 0 ? "+" : ""}${formatQty(variance, l.item.unit)}`}
                    </td>
                    <td className={`${td} text-right tabular-nums`}>
                      {l.variance_value === null ? "—" : formatMoney(l.variance_value, currency)}
                    </td>
                    <td className={td}>{l.note || <span className="text-muted">—</span>}</td>
                  </tr>
                );
              })}
            </tbody>
            <tfoot className="border-line bg-surface-muted border-t font-semibold">
              <tr>
                <th scope="row" className={td} colSpan={4}>
                  Totals
                </th>
                <td className={`${td} text-right tabular-nums`}>
                  {formatMoney(wasteTotal, currency)}
                </td>
                <td className={td} />
                <td className={`${td} text-right tabular-nums`}>
                  {formatMoney(varianceTotal, currency)}
                </td>
                <td className={td} />
              </tr>
            </tfoot>
          </table>
        </div>
      </Card>
    </>
  );
}
