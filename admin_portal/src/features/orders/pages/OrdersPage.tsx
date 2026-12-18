import { Mail, Phone, Search, Settings2, ShoppingBag } from "lucide-react";
import { useState, type SyntheticEvent } from "react";

import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { EmptyState } from "@/components/ui/EmptyState";
import { InputField, SwitchField, TextAreaField } from "@/components/ui/Fields";
import { ErrorState, Pagination } from "@/components/ui/Misc";
import { Overlay } from "@/components/ui/Overlay";
import { PageHeader } from "@/components/ui/PageHeader";
import { ConfirmAction } from "@/features/dining/components/ConfirmAction";
import { FormAlert } from "@/features/dining/components/config/FormAlert";
import { ListSkeleton } from "@/features/dining/components/config/ListSkeleton";
import { mergeErrors, parseWhole } from "@/features/dining/components/config/form-utils";
import {
  changeOrderStatus,
  fetchOrder,
  fetchOrders,
  fetchOrderSettings,
  resendConfirmation,
  revokeTracking,
  saveOrderNotes,
  updateOrderSettings,
  type OrderDetail,
  type OrderSettings,
  type OrderStatus,
} from "@/features/orders/api/ordersApi";
import { useBranchMutation } from "@/hooks/useBranchMutation";
import { useBranchQuery } from "@/hooks/useBranchQuery";
import { useAccess } from "@/providers/access-context";
import { useBranch } from "@/providers/branch-context";
import type { ApiError } from "@/services/api-error";
import { formatDateTime, formatTime } from "@/utils/datetime";
import { formatMoney, parseMoney } from "@/utils/money";
import { ORDER_STATUS, paymentBadge } from "@/features/orders/status";
import { OrderHoursField } from "@/features/orders/components/OrderHoursField";
import { draftError, fromDraft, toDraft } from "@/features/orders/order-hours";

/** The button that moves an order to each next step. */
const NEXT_ACTION: Partial<Record<OrderStatus, string>> = {
  accepted: "Accept order",
  preparing: "Start preparing",
  ready: "Mark ready",
  out_for_delivery: "Out for delivery",
  completed: "Mark delivered",
};

type Tab =
  "active" | "new" | "preparing" | "ready" | "out_for_delivery" | "completed" | "cancelled";

const TABS: { value: Tab; label: string; filter: { status?: string; group?: string } }[] = [
  { value: "active", label: "Active", filter: { group: "active" } },
  { value: "new", label: "New", filter: { status: "new" } },
  { value: "preparing", label: "Preparing", filter: { status: "accepted,preparing" } },
  { value: "ready", label: "Ready", filter: { status: "ready" } },
  { value: "out_for_delivery", label: "Out for delivery", filter: { status: "out_for_delivery" } },
  { value: "completed", label: "Completed", filter: { status: "completed" } },
  { value: "cancelled", label: "Cancelled", filter: { status: "cancelled,rejected" } },
];

function tabCount(tab: Tab, counts: Record<OrderStatus, number> | undefined): number | null {
  if (!counts) return null;
  const sum = (...s: OrderStatus[]) => s.reduce((n, x) => n + counts[x], 0);
  switch (tab) {
    case "active":
      return sum("new", "accepted", "preparing", "ready", "out_for_delivery");
    case "new":
      return sum("new");
    case "preparing":
      return sum("accepted", "preparing");
    case "ready":
      return sum("ready");
    case "out_for_delivery":
      return sum("out_for_delivery");
    case "completed":
      return sum("completed");
    case "cancelled":
      return sum("cancelled", "rejected");
  }
}

function OrderStatusBadge({ status }: { status: OrderStatus }) {
  return <Badge tone={ORDER_STATUS[status].tone}>{ORDER_STATUS[status].label}</Badge>;
}

/** Online (delivery) orders of the active branch. `initialTab` for the Cancelled menu entry. */
export function OrdersPage({ initialTab = "active" }: { initialTab?: Tab }) {
  const { can } = useAccess();
  const showAmounts = can("orders.view_order_amounts");
  const { activeBranch } = useBranch();
  const tz = activeBranch.timezone;
  const [tab, setTab] = useState<Tab>(initialTab);
  const [search, setSearch] = useState("");
  const [date, setDate] = useState("");
  const [page, setPage] = useState(1);
  const [openId, setOpenId] = useState<string | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const filter = TABS.find((t) => t.value === tab)?.filter ?? {};

  const orders = useBranchQuery(
    ["orders", "list", tab, search, date, page],
    () => fetchOrders({ ...filter, search, date, page }),
    // new orders arrive without anyone refreshing
    { refetchInterval: 15_000 },
  );
  const data = orders.data;
  const rows = data?.results ?? [];

  return (
    <>
      <PageHeader
        eyebrow="Order Management"
        title="Online Orders"
        description={`Delivery orders placed on ${activeBranch.name}'s website. New orders appear automatically.`}
        actions={
          <Button
            allow="orders.manage_order_settings"
            variant="secondary"
            icon={<Settings2 className="size-4" aria-hidden="true" />}
            onClick={() => {
              setSettingsOpen(true);
            }}
          >
            Delivery settings
          </Button>
        }
      />

      <div className="mb-4 flex flex-wrap gap-1.5" role="tablist" aria-label="Order status">
        {TABS.map((t) => {
          const count = tabCount(t.value, data?.counts);
          const selected = tab === t.value;
          return (
            <button
              key={t.value}
              type="button"
              role="tab"
              aria-selected={selected}
              onClick={() => {
                setTab(t.value);
                setPage(1);
              }}
              className={`flex h-9 items-center gap-2 rounded-full border px-3.5 text-sm font-semibold transition-colors ${
                selected
                  ? "border-brand-900 bg-brand-900 text-white"
                  : "border-line bg-surface text-ink-soft hover:border-line-strong"
              }`}
            >
              {t.label}
              {count !== null && (
                <span
                  className={`rounded-full px-1.5 text-[0.7rem] tabular-nums ${
                    selected ? "bg-white/20" : "bg-canvas"
                  }`}
                >
                  {count}
                </span>
              )}
            </button>
          );
        })}
      </div>

      <Card className="mb-4 grid grid-cols-1 gap-3 p-4 sm:grid-cols-[1fr_12rem]">
        <div className="relative">
          <Search
            className="text-muted pointer-events-none absolute bottom-3 left-3 size-4"
            aria-hidden="true"
          />
          <InputField
            label="Search"
            placeholder={
              can("orders.view_order_customers")
                ? "Order number, name, phone or email"
                : "Order number or name"
            }
            value={search}
            className="pl-9"
            onChange={(e) => {
              setSearch(e.target.value);
              setPage(1);
            }}
          />
        </div>
        <InputField
          label="Date"
          type="date"
          value={date}
          hint="Leave empty for all dates."
          onChange={(e) => {
            setDate(e.target.value);
            setPage(1);
          }}
        />
      </Card>

      <Card className="overflow-hidden">
        {orders.isPending ? (
          <ListSkeleton label="Loading orders" rows={6} />
        ) : orders.isError ? (
          <div className="p-5">
            <ErrorState
              message="We couldn't load the orders."
              onRetry={() => void orders.refetch()}
            />
          </div>
        ) : rows.length === 0 ? (
          <EmptyState
            icon={ShoppingBag}
            title="No orders here"
            description={
              search || date
                ? "Try clearing the search or date."
                : "Orders placed on the website appear here automatically."
            }
            className="py-14"
          />
        ) : (
          <>
            <div className="relative overflow-x-auto">
              <table className="w-full min-w-[760px] text-left text-sm">
                <caption className="sr-only">Online orders</caption>
                <thead className="bg-surface-muted text-muted border-line border-b text-xs">
                  <tr>
                    <th scope="col" className="px-5 py-3 font-semibold">
                      Order
                    </th>
                    <th scope="col" className="px-3 py-3 font-semibold">
                      Placed
                    </th>
                    <th scope="col" className="px-3 py-3 font-semibold">
                      Customer
                    </th>
                    <th scope="col" className="px-3 py-3 text-right font-semibold">
                      Items
                    </th>
                    {showAmounts && (
                      <th scope="col" className="px-3 py-3 text-right font-semibold">
                        Total
                      </th>
                    )}
                    <th scope="col" className="px-3 py-3 font-semibold">
                      Status
                    </th>
                    <th scope="col" className="px-5 py-3 text-right font-semibold">
                      <span className="sr-only">Actions</span>
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-line divide-y">
                  {rows.map((o) => (
                    <tr key={o.id} className="hover:bg-surface-muted">
                      <th scope="row" className="text-ink px-5 py-3 font-semibold tabular-nums">
                        {o.reference}
                      </th>
                      <td className="text-ink-soft px-3 py-3 whitespace-nowrap">
                        {formatDateTime(o.created_at, tz)}
                      </td>
                      <td className="px-3 py-3">
                        <span className="text-ink block font-medium">{o.customer_name}</span>
                        <span className="text-muted block max-w-56 truncate text-xs">
                          {o.delivery_address}
                        </span>
                      </td>
                      <td className="text-ink-soft px-3 py-3 text-right tabular-nums">
                        {o.item_count}
                      </td>
                      {showAmounts && (
                        <td className="text-ink px-3 py-3 text-right font-semibold tabular-nums">
                          {formatMoney(o.total, o.currency)}
                        </td>
                      )}
                      <td className="px-3 py-3">
                        <OrderStatusBadge status={o.status} />
                      </td>
                      <td className="px-5 py-2 text-right">
                        <Button
                          variant="secondary"
                          onClick={() => {
                            setOpenId(o.id);
                          }}
                        >
                          View
                        </Button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {data && data.count > 25 && (
              <div className="border-line border-t p-3">
                <Pagination page={page} count={data.count} pageSize={25} onPage={setPage} />
              </div>
            )}
          </>
        )}
      </Card>

      {openId && (
        <OrderDrawer
          key={openId}
          id={openId}
          onClose={() => {
            setOpenId(null);
          }}
        />
      )}
      {settingsOpen && (
        <SettingsDialog
          onClose={() => {
            setSettingsOpen(false);
          }}
        />
      )}
    </>
  );
}

function OrderDrawer({ id, onClose }: { id: string; onClose: () => void }) {
  const { can } = useAccess();
  const showAmounts = can("orders.view_order_amounts");
  const { activeBranch } = useBranch();
  const tz = activeBranch.timezone;
  const order = useBranchQuery(["orders", "detail", id], () => fetchOrder(id), {
    refetchInterval: 15_000,
  });
  const [ending, setEnding] = useState<"rejected" | "cancelled" | null>(null);
  const [endError, setEndError] = useState<ApiError | null>(null);

  const move = useBranchMutation(
    (vars: { status: OrderStatus; reason?: string }) => changeOrderStatus(id, vars),
    {
      success: (o) => `${o.reference}: ${ORDER_STATUS[o.status].label}`,
      toastError: false,
      onSuccess: () => {
        setEnding(null);
      },
      onError: setEndError,
    },
  );

  const o = order.data;
  return (
    <Overlay
      open
      variant="drawer"
      size="md"
      onClose={onClose}
      title={o ? `Order ${o.reference}` : "Order"}
      description={o ? `Placed ${formatDateTime(o.created_at, tz)}` : undefined}
    >
      {order.isPending ? (
        <ListSkeleton label="Loading order" />
      ) : order.isError || !o ? (
        <ErrorState message="We couldn't load this order." onRetry={() => void order.refetch()} />
      ) : (
        <div className="space-y-5">
          <div className="flex flex-wrap items-center gap-2">
            <OrderStatusBadge status={o.status} />
            <Badge>Delivery</Badge>
            <Badge tone={paymentBadge(o).tone}>{paymentBadge(o).label}</Badge>
          </div>

          {endError && !ending && <FormAlert error={endError} />}
          {o.allowed_next.length > 0 && (
            <div className="flex flex-wrap gap-2">
              {o.allowed_next
                .filter((s) => NEXT_ACTION[s])
                .map((s) => (
                  <Button
                    key={s}
                    loading={move.isPending && move.variables.status === s}
                    onClick={() => {
                      setEndError(null);
                      move.mutate({ status: s });
                    }}
                  >
                    {NEXT_ACTION[s]}
                  </Button>
                ))}
              {o.allowed_next.includes("rejected") && (
                <Button
                  variant="secondary"
                  onClick={() => {
                    setEndError(null);
                    setEnding("rejected");
                  }}
                >
                  Reject
                </Button>
              )}
              {o.allowed_next.includes("cancelled") && (
                <Button
                  variant="ghost"
                  className="text-danger-700"
                  onClick={() => {
                    setEndError(null);
                    setEnding("cancelled");
                  }}
                >
                  Cancel order
                </Button>
              )}
            </div>
          )}
          {o.cancellation_reason && (
            <p className="bg-canvas text-ink-soft rounded-xl p-3 text-sm">
              <strong className="text-ink">{ORDER_STATUS[o.status].label}:</strong>{" "}
              {o.cancellation_reason}
            </p>
          )}

          <section aria-label="Customer" className="border-line space-y-1 rounded-xl border p-4">
            <p className="text-ink font-semibold">{o.customer_name}</p>
            <p className="text-ink-soft text-sm whitespace-pre-line">{o.delivery_address}</p>
            {can("orders.view_order_customers") && (
              <p className="flex flex-wrap gap-x-4 gap-y-1 pt-1 text-sm">
                <a
                  className="text-brand-700 inline-flex items-center gap-1.5"
                  href={`tel:${o.customer_phone.replace(/\s/g, "")}`}
                >
                  <Phone className="size-3.5" aria-hidden="true" />
                  {o.customer_phone}
                </a>
                <a
                  className="text-brand-700 inline-flex items-center gap-1.5"
                  href={`mailto:${o.customer_email}`}
                >
                  <Mail className="size-3.5" aria-hidden="true" />
                  {o.customer_email}
                </a>
              </p>
            )}
            {o.customer_notes && (
              <p className="text-ink-soft pt-2 text-sm">
                <strong className="text-ink">Note from guest:</strong> {o.customer_notes}
              </p>
            )}
          </section>

          <section aria-label="Items">
            <table className="w-full text-sm">
              <tbody className="divide-line divide-y">
                {o.items.map((line, i) => (
                  <tr key={i}>
                    <td className="text-brand-700 py-2 pr-2 align-top font-bold tabular-nums">
                      {line.quantity}×
                    </td>
                    <td className="text-ink py-2">
                      {line.name}
                      {line.variant_name && (
                        <span className="text-muted"> ({line.variant_name})</span>
                      )}
                      {showAmounts && line.quantity > 1 && (
                        <span className="text-muted block text-xs">
                          {formatMoney(line.unit_price, o.currency)} each
                        </span>
                      )}
                    </td>
                    {showAmounts && (
                      <td className="text-ink py-2 text-right align-top tabular-nums">
                        {formatMoney(line.line_total, o.currency)}
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
            {showAmounts && (
              <dl className="border-line mt-2 space-y-1 border-t pt-3 text-sm">
                <div className="text-ink-soft flex justify-between">
                  <dt>Subtotal</dt>
                  <dd className="tabular-nums">{formatMoney(o.subtotal, o.currency)}</dd>
                </div>
                <div className="text-ink-soft flex justify-between">
                  <dt>Delivery</dt>
                  <dd className="tabular-nums">{formatMoney(o.delivery_fee, o.currency)}</dd>
                </div>
                {o.discount !== null && Number(o.discount) > 0 && (
                  <div className="text-success-700 flex justify-between">
                    <dt>{o.offer_name || "Offer"}</dt>
                    <dd className="tabular-nums">-{formatMoney(o.discount, o.currency)}</dd>
                  </div>
                )}
                <div className="text-ink flex justify-between text-base font-bold">
                  <dt>Total</dt>
                  <dd className="tabular-nums">{formatMoney(o.total, o.currency)}</dd>
                </div>
              </dl>
            )}
          </section>

          <GuestMessages order={o} />

          <StaffNotes order={o} />

          <section aria-label="History">
            <h3 className="text-ink mb-2 text-sm font-bold">History</h3>
            <ol className="space-y-2 text-sm">
              {o.events.map((e, i) => (
                <li key={i} className="flex gap-3">
                  <span className="text-muted w-12 shrink-0 tabular-nums">
                    {formatTime(e.at, tz)}
                  </span>
                  <span className="text-ink-soft">
                    {ORDER_STATUS[e.to_status].label}
                    {e.by && <span className="text-muted"> · {e.by}</span>}
                    {e.reason && <span className="text-muted"> · {e.reason}</span>}
                  </span>
                </li>
              ))}
            </ol>
          </section>
        </div>
      )}

      <ConfirmAction
        open={ending !== null}
        title={ending === "rejected" ? "Reject this order?" : "Cancel this order?"}
        confirmLabel={ending === "rejected" ? "Reject order" : "Cancel order"}
        danger
        askReason
        pending={move.isPending}
        error={endError}
        body={
          <div className="space-y-3">
            <p>
              The guest sees the order as {ending === "rejected" ? "rejected" : "cancelled"} with
              your reason.{o?.customer_phone && ` Contact them on ${o.customer_phone} if needed.`}
            </p>
            <FormAlert error={endError} />
          </div>
        }
        onConfirm={(reason) => {
          if (ending && !move.isPending) move.mutate({ status: ending, reason });
        }}
        onClose={() => {
          setEnding(null);
        }}
      />
    </Overlay>
  );
}

const EMAIL_TONE: Record<string, "success" | "warning" | "neutral"> = {
  sent: "success",
  pending: "warning",
  failed: "neutral",
};

/** The guest's emails about this order and their private tracking link. */
function GuestMessages({ order }: { order: OrderDetail }) {
  const { activeBranch } = useBranch();
  const tz = activeBranch.timezone;
  const resend = useBranchMutation(() => resendConfirmation(order.id), {
    success: "Confirmation sent again with a new tracking link",
  });
  const revoke = useBranchMutation(() => revokeTracking(order.id), {
    success: "Tracking link switched off",
  });
  const { state, expires_at } = order.tracking;
  return (
    <section
      aria-label="Emails and tracking link"
      className="border-line space-y-3 rounded-xl border p-4"
    >
      <h3 className="text-ink text-sm font-bold">Emails &amp; tracking link</h3>
      {order.notifications.length === 0 ? (
        <p className="text-muted text-sm">No emails yet.</p>
      ) : (
        <ul className="space-y-1.5 text-sm">
          {order.notifications.map((n, i) => (
            <li key={i} className="flex flex-wrap items-center gap-2">
              <Badge tone={EMAIL_TONE[n.status] ?? "neutral"}>
                {n.status === "failed" ? "Failed" : n.status === "sent" ? "Sent" : "Sending"}
              </Badge>
              <span className="text-ink-soft">
                {n.kind === "confirmation" ? "Order confirmation" : `Status: ${n.order_status}`}
                {n.recipient && ` to ${n.recipient}`}
              </span>
              <span className="text-muted text-xs">
                {formatDateTime(n.sent_at ?? n.created_at, tz)}
              </span>
              {n.status === "failed" && n.last_error && (
                <span className="text-danger-700 block w-full text-xs">{n.last_error}</span>
              )}
            </li>
          ))}
        </ul>
      )}
      <p className="text-ink-soft text-sm">
        Tracking link:{" "}
        <strong className="text-ink">
          {state === "active"
            ? "active"
            : state === "revoked"
              ? "switched off"
              : state === "expired"
                ? "expired"
                : "none"}
        </strong>
        {state === "active" && expires_at && (
          <span className="text-muted"> · until {formatDateTime(expires_at, tz)}</span>
        )}
      </p>
      <div className="flex flex-wrap gap-2">
        <Button
          allow="orders.edit_orders"
          variant="secondary"
          loading={resend.isPending}
          onClick={() => {
            resend.mutate(undefined);
          }}
        >
          Resend confirmation (new link)
        </Button>
        {state === "active" && (
          <Button
            allow="orders.edit_orders"
            variant="ghost"
            className="text-danger-700"
            loading={revoke.isPending}
            onClick={() => {
              revoke.mutate(undefined);
            }}
          >
            Switch off link
          </Button>
        )}
      </div>
      <p className="text-muted text-xs">
        A new link replaces the old one, which stops working. Switch a link off if it was shared by
        mistake.
      </p>
    </section>
  );
}

function StaffNotes({ order }: { order: OrderDetail }) {
  const { can } = useAccess();
  const [notes, setNotes] = useState(order.internal_notes);
  const save = useBranchMutation((value: string) => saveOrderNotes(order.id, value), {
    success: "Notes saved",
  });
  return (
    <section aria-label="Staff notes" className="space-y-2">
      <TextAreaField
        label="Staff notes"
        hint="Only staff see these."
        maxLength={2000}
        disabled={!can("orders.edit_orders")}
        value={notes}
        onChange={(e) => {
          setNotes(e.target.value);
        }}
      />
      {notes !== order.internal_notes && (
        <Button
          variant="secondary"
          loading={save.isPending}
          onClick={() => {
            save.mutate(notes);
          }}
        >
          Save notes
        </Button>
      )}
    </section>
  );
}

const SETTINGS_FIELDS = [
  "accepting_orders",
  "delivery_fee",
  "minimum_order",
  "max_quantity_per_item",
  "payment_note",
  "order_hours",
  "delivery_radius_miles",
  "pay_online",
  "pay_on_delivery",
] as const;

function SettingsDialog({ onClose }: { onClose: () => void }) {
  const { activeBranch } = useBranch();
  const settings = useBranchQuery(["orders", "settings"], fetchOrderSettings);
  return (
    <Overlay
      open
      onClose={onClose}
      title={`${activeBranch.name} delivery settings`}
      description={`Hours, delivery and payment for ${activeBranch.name} only. Other branches keep their own.`}
      size="lg"
    >
      {settings.isPending ? (
        <ListSkeleton label="Loading settings" />
      ) : settings.isError ? (
        <ErrorState
          message="We couldn't load the settings."
          onRetry={() => void settings.refetch()}
        />
      ) : (
        <SettingsForm initial={settings.data} onClose={onClose} />
      )}
    </Overlay>
  );
}

function SettingsForm({ initial, onClose }: { initial: OrderSettings; onClose: () => void }) {
  const [accepting, setAccepting] = useState(initial.accepting_orders);
  const [fee, setFee] = useState(initial.delivery_fee);
  const [minimum, setMinimum] = useState(initial.minimum_order);
  const [maxQty, setMaxQty] = useState(String(initial.max_quantity_per_item));
  const [note, setNote] = useState(initial.payment_note);
  const [limited, setLimited] = useState(initial.order_hours.length === 7);
  const [days, setDays] = useState(() => toDraft(initial.order_hours));
  const [radius, setRadius] = useState(initial.delivery_radius_miles ?? "");
  const [payOnline, setPayOnline] = useState(initial.pay_online);
  const [payOnDelivery, setPayOnDelivery] = useState(initial.pay_on_delivery);
  const [clientErrors, setClientErrors] = useState<Record<string, string>>({});
  const [serverError, setServerError] = useState<ApiError | null>(null);
  const save = useBranchMutation(updateOrderSettings, {
    success: "Delivery settings saved",
    toastError: false,
    onSuccess: onClose,
    onError: setServerError,
  });

  const submit = (event: SyntheticEvent) => {
    event.preventDefault();
    const errors: Record<string, string> = {};
    const parsedFee = parseMoney(fee);
    const parsedMin = parseMoney(minimum);
    const parsedQty = parseWhole(maxQty);
    if (parsedFee === null) errors.delivery_fee = "Enter an amount, e.g. 3.50.";
    if (parsedMin === null) errors.minimum_order = "Enter an amount, e.g. 15.00.";
    if (parsedQty === null || parsedQty < 1) errors.max_quantity_per_item = "Enter 1 or more.";
    if (!payOnline && !payOnDelivery)
      errors.pay_on_delivery = "Keep at least one way to pay switched on.";
    const hoursError = limited ? draftError(days) : null;
    if (hoursError) errors.order_hours = hoursError;
    const radiusText = radius.trim();
    const parsedRadius = radiusText === "" ? null : Number(radiusText);
    if (
      parsedRadius !== null &&
      (!Number.isFinite(parsedRadius) || parsedRadius < 0.5 || parsedRadius > 100)
    )
      errors.delivery_radius_miles = "Enter miles between 0.5 and 100, or leave it empty.";
    setClientErrors(errors);
    setServerError(null);
    if (Object.keys(errors).length > 0 || !parsedFee || !parsedMin || !parsedQty) return;
    save.mutate({
      accepting_orders: accepting,
      delivery_fee: parsedFee,
      minimum_order: parsedMin,
      max_quantity_per_item: parsedQty,
      payment_note: note.trim(),
      order_hours: limited ? fromDraft(days) : [],
      delivery_radius_miles: parsedRadius === null ? null : parsedRadius.toFixed(1),
      pay_online: payOnline,
      pay_on_delivery: payOnDelivery,
    });
  };
  const errors = mergeErrors(clientErrors, serverError);

  return (
    <form noValidate onSubmit={submit} className="space-y-4">
      <FormAlert error={serverError} fields={SETTINGS_FIELDS} />
      <SwitchField
        label="Accepting online orders"
        description="Switch off to pause ordering on the website (e.g. when the kitchen is busy or closed)."
        checked={accepting}
        onChange={setAccepting}
      />
      <div className="grid gap-4 sm:grid-cols-3">
        <InputField
          label="Delivery fee"
          inputMode="decimal"
          value={fee}
          error={errors.delivery_fee}
          onChange={(e) => {
            setFee(e.target.value);
          }}
        />
        <InputField
          label="Minimum order"
          inputMode="decimal"
          value={minimum}
          error={errors.minimum_order}
          hint="Subtotal, before delivery."
          onChange={(e) => {
            setMinimum(e.target.value);
          }}
        />
        <InputField
          label="Max per item"
          type="number"
          min={1}
          value={maxQty}
          error={errors.max_quantity_per_item}
          onChange={(e) => {
            setMaxQty(e.target.value);
          }}
        />
      </div>
      <OrderHoursField
        limited={limited}
        onLimitedChange={setLimited}
        days={days}
        onChange={setDays}
        error={errors.order_hours}
      />
      <InputField
        label="Delivery radius (miles)"
        inputMode="decimal"
        value={radius}
        placeholder="No limit"
        error={errors.delivery_radius_miles}
        hint={
          initial.origin_postcode
            ? `Measured in a straight line from ${initial.origin_postcode}. Leave empty to deliver anywhere.`
            : "Measured in a straight line from the branch postcode (Settings → General). Leave empty to deliver anywhere."
        }
        onChange={(e) => {
          setRadius(e.target.value);
        }}
      />
      <fieldset className="border-line rounded-control space-y-3 border p-3">
        <legend className="text-ink px-1 text-sm font-semibold">How guests pay</legend>
        <SwitchField
          label="Pay online by card (Stripe)"
          description={
            initial.stripe_ready
              ? "Paid into this branch's own Stripe account; the order reaches you once paid. Rejected or cancelled orders are refunded automatically."
              : "This branch's own Stripe account isn't connected yet."
          }
          checked={payOnline}
          disabled={!initial.stripe_ready && !payOnline}
          onChange={setPayOnline}
        />
        <SwitchField
          label="Pay on delivery (card or cash)"
          checked={payOnDelivery}
          onChange={setPayOnDelivery}
        />
        {(errors.pay_on_delivery ?? errors.pay_online) && (
          <p role="alert" className="text-danger-700 text-sm">
            {errors.pay_on_delivery ?? errors.pay_online}
          </p>
        )}
      </fieldset>
      <InputField
        label="Payment note"
        maxLength={200}
        value={note}
        hint="Shown to guests at checkout."
        onChange={(e) => {
          setNote(e.target.value);
        }}
      />
      <div className="flex justify-end gap-2">
        <Button variant="secondary" onClick={onClose}>
          Cancel
        </Button>
        <Button type="submit" loading={save.isPending}>
          Save settings
        </Button>
      </div>
    </form>
  );
}

/** Order Management → Cancelled Orders. */
export function CancelledOrdersPage() {
  return <OrdersPage initialTab="cancelled" />;
}
