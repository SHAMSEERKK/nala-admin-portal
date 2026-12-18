import type { OrderStatus } from "@/features/orders/api/ordersApi";

export type Tone = "neutral" | "success" | "warning" | "info" | "gold";

export const ORDER_STATUS: Record<OrderStatus, { label: string; tone: Tone }> = {
  new: { label: "New", tone: "gold" },
  accepted: { label: "Accepted", tone: "info" },
  preparing: { label: "Preparing", tone: "warning" },
  ready: { label: "Ready", tone: "success" },
  out_for_delivery: { label: "Out for delivery", tone: "info" },
  completed: { label: "Completed", tone: "neutral" },
  rejected: { label: "Rejected", tone: "neutral" },
  cancelled: { label: "Cancelled", tone: "neutral" },
  awaiting_payment: { label: "Awaiting payment", tone: "neutral" },
  payment_abandoned: { label: "Payment not completed", tone: "neutral" },
};

/** How an order is paid, as a badge: the method and where the money stands. */
export function paymentBadge(order: {
  payment_method: "pay_on_delivery" | "card_online";
  payment_status: "unpaid" | "paid" | "refunded";
}): { label: string; tone: Tone } {
  if (order.payment_method === "card_online") {
    if (order.payment_status === "refunded")
      return { label: "Paid online · refunded", tone: "neutral" };
    return { label: "Paid online", tone: "success" };
  }
  return {
    label: order.payment_status === "paid" ? "Pay on delivery · paid" : "Pay on delivery",
    tone: "warning",
  };
}
