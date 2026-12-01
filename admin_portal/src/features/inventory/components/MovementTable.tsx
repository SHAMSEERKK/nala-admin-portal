import { formatDate, formatMoney, formatQty, toNumber } from "@/features/inventory/format";
import type { Movement, MovementKind } from "@/features/inventory/types";
import { cn } from "@/utils/cn";

const KIND_LABEL: Record<MovementKind, string> = {
  purchase: "Purchase",
  usage: "Usage",
  waste: "Waste",
  adjustment: "Adjustment",
};

function movementLabel(m: Movement): string {
  const base = m.transaction?.reason_label
    ? `${KIND_LABEL[m.kind]} · ${m.transaction.reason_label}`
    : KIND_LABEL[m.kind];
  return m.is_reversal ? `${base} (reversal)` : base;
}

/** Ledger rows: date, what happened, signed quantity and value, who. */
export function MovementTable({
  movements,
  currency,
  caption,
  showItem = false,
  showBatch = true,
  onOpenBatch,
}: {
  movements: Movement[];
  currency: string;
  caption: string;
  showItem?: boolean;
  showBatch?: boolean;
  onOpenBatch?: (id: string) => void;
}) {
  if (movements.length === 0) {
    return <p className="text-muted px-1 py-4 text-sm">No stock movements yet.</p>;
  }
  return (
    <div className="relative overflow-x-auto">
      <table className="w-full min-w-[560px] text-left text-sm">
        <caption className="sr-only">{caption}</caption>
        <thead className="bg-surface-muted text-muted border-line border-b text-xs">
          <tr>
            <th scope="col" className="px-3 py-2 font-semibold">
              Date
            </th>
            {showItem && (
              <th scope="col" className="px-3 py-2 font-semibold">
                Item
              </th>
            )}
            <th scope="col" className="px-3 py-2 font-semibold">
              Movement
            </th>
            {showBatch && (
              <th scope="col" className="px-3 py-2 font-semibold">
                Batch
              </th>
            )}
            <th scope="col" className="px-3 py-2 text-right font-semibold">
              Quantity
            </th>
            <th scope="col" className="px-3 py-2 text-right font-semibold">
              Value
            </th>
            <th scope="col" className="px-3 py-2 font-semibold">
              By
            </th>
          </tr>
        </thead>
        <tbody className="divide-line divide-y">
          {movements.map((m) => {
            const qty = toNumber(m.quantity);
            return (
              <tr key={m.id} className={cn(m.is_reversal && "text-muted")}>
                <td className="px-3 py-2 whitespace-nowrap">{formatDate(m.business_date)}</td>
                {showItem && <td className="text-ink px-3 py-2 font-medium">{m.item.name}</td>}
                <td className="px-3 py-2">
                  {movementLabel(m)}
                  {m.note && <span className="text-muted block text-xs">{m.note}</span>}
                </td>
                {showBatch && (
                  <td className="px-3 py-2">
                    {onOpenBatch ? (
                      <button
                        type="button"
                        className="text-brand-700 font-semibold hover:underline"
                        onClick={() => {
                          onOpenBatch(m.batch.id);
                        }}
                      >
                        {m.batch.batch_code}
                      </button>
                    ) : (
                      m.batch.batch_code
                    )}
                  </td>
                )}
                <td
                  className={cn(
                    "px-3 py-2 text-right whitespace-nowrap tabular-nums",
                    qty < 0 ? "text-danger-700" : "text-success-700",
                  )}
                >
                  {qty > 0 ? "+" : ""}
                  {formatQty(m.quantity, m.item.unit)}
                </td>
                <td className="px-3 py-2 text-right whitespace-nowrap tabular-nums">
                  {formatMoney(m.value, currency)}
                </td>
                <td className="text-muted px-3 py-2">{m.actor ?? "System"}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
