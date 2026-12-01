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
};
