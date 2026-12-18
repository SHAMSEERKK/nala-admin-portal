/** Typed client for /api/v1/admin/orders/*. X-Branch-ID is added by the API client. */
import { apiClient } from "@/services/api-client";

export type OrderStatus =
  | "new"
  | "accepted"
  | "preparing"
  | "ready"
  | "out_for_delivery"
  | "completed"
  | "rejected"
  | "cancelled"
  // online payment not finished: never listed for staff
  | "awaiting_payment"
  | "payment_abandoned";

/** Contact fields are "" and amounts null for people who may not see them. */
export interface OrderListItem {
  id: string;
  reference: string;
  status: OrderStatus;
  status_label: string;
  fulfilment: "delivery";
  created_at: string;
  customer_name: string;
  customer_phone: string;
  delivery_address: string;
  item_count: number;
  total: string | null;
  currency: string;
  payment_status: "unpaid" | "paid" | "refunded";
}

export interface OrderLine {
  name: string;
  variant_name: string;
  quantity: number;
  unit_price: string | null;
  line_total: string | null;
  notes: string;
}

export interface OrderEvent {
  from_status: string;
  to_status: OrderStatus;
  at: string;
  by: string | null;
  reason: string;
}

export interface OrderNotification {
  kind: "confirmation" | "status_update";
  order_status: string;
  recipient: string;
  status: "pending" | "sent" | "failed";
  attempts: number;
  last_error: string;
  created_at: string;
  sent_at: string | null;
}

export interface OrderDetail extends OrderListItem {
  customer_email: string;
  customer_notes: string;
  internal_notes: string;
  items: OrderLine[];
  subtotal: string | null;
  delivery_fee: string | null;
  /** taken off by an offer (null for people who may not see amounts) */
  discount: string | null;
  offer_name: string;
  payment_method: "pay_on_delivery" | "card_online";
  paid_at: string | null;
  refunded_at: string | null;
  accepted_at: string | null;
  preparing_at: string | null;
  ready_at: string | null;
  dispatched_at: string | null;
  completed_at: string | null;
  cancelled_at: string | null;
  cancellation_reason: string;
  events: OrderEvent[];
  allowed_next: OrderStatus[];
  notifications: OrderNotification[];
  tracking: { state: "active" | "revoked" | "expired" | "none"; expires_at: string | null };
  updated_at: string;
}

export interface OrderPage {
  count: number;
  results: OrderListItem[];
  counts: Record<OrderStatus, number>;
}

/** Monday first; null: no online orders that day. Empty: orders at any time. */
export type OrderHours = ({ opens: string; closes: string } | null)[];

export interface OrderSettings {
  accepting_orders: boolean;
  delivery_fee: string;
  minimum_order: string;
  max_quantity_per_item: number;
  payment_note: string;
  order_hours: OrderHours;
  /** null: deliver anywhere */
  delivery_radius_miles: string | null;
  /** read only: the branch postcode the radius is measured from */
  origin_postcode: string;
  /** online card payment (Stripe) and pay on delivery; at least one stays on */
  pay_online: boolean;
  pay_on_delivery: boolean;
  /** read only: the server has its Stripe keys, so online payment can be switched on */
  stripe_ready: boolean;
  /** read only: whether the order hours allow orders right now, and when they next open */
  open_now: boolean;
  next_open: string | null;
}

const O = "/admin/orders";

export async function fetchOrders(params: {
  status?: string;
  group?: string;
  date?: string;
  search?: string;
  page?: number;
}): Promise<OrderPage> {
  const clean = Object.fromEntries(Object.entries(params).filter(([, v]) => v !== ""));
  return (await apiClient.get<OrderPage>(`${O}/`, { params: clean })).data;
}
export async function fetchOrder(id: string): Promise<OrderDetail> {
  return (await apiClient.get<OrderDetail>(`${O}/${id}/`)).data;
}
export async function changeOrderStatus(
  id: string,
  body: { status: OrderStatus; reason?: string },
): Promise<OrderDetail> {
  return (await apiClient.post<OrderDetail>(`${O}/${id}/status/`, body)).data;
}
export async function saveOrderNotes(id: string, internal_notes: string): Promise<OrderDetail> {
  return (await apiClient.patch<OrderDetail>(`${O}/${id}/`, { internal_notes })).data;
}
export async function fetchOrderSettings(): Promise<OrderSettings> {
  return (await apiClient.get<OrderSettings>(`${O}/settings/`)).data;
}
export async function updateOrderSettings(body: Partial<OrderSettings>): Promise<OrderSettings> {
  return (await apiClient.patch<OrderSettings>(`${O}/settings/`, body)).data;
}

/** Email the confirmation again with a new tracking link (the old link stops working). */
export async function resendConfirmation(id: string): Promise<OrderDetail> {
  return (await apiClient.post<OrderDetail>(`${O}/${id}/resend-confirmation/`)).data;
}
/** Switch the order's tracking link off. */
export async function revokeTracking(id: string): Promise<OrderDetail> {
  return (await apiClient.post<OrderDetail>(`${O}/${id}/revoke-tracking/`)).data;
}

/** A whole-order deal, applied automatically at checkout (the best one for the order). */
export type OfferKind = "percent_off" | "amount_off" | "free_delivery";
export interface Offer {
  id: string;
  name: string;
  kind: OfferKind;
  kind_label: string;
  /** percent, or amount off; "0.00" for free delivery */
  value: string;
  /** on the food (subtotal), before delivery */
  min_subtotal: string;
  starts_on: string | null;
  ends_on: string | null;
  active: boolean;
  updated_at: string;
}
export type OfferInput = Omit<Offer, "id" | "kind_label" | "updated_at">;

export async function fetchOffers(): Promise<Offer[]> {
  return (await apiClient.get<Offer[]>(`${O}/offers/`)).data;
}
export async function createOffer(body: OfferInput): Promise<Offer> {
  return (await apiClient.post<Offer>(`${O}/offers/`, body)).data;
}
export async function updateOffer(id: string, body: Partial<OfferInput>): Promise<Offer> {
  return (await apiClient.patch<Offer>(`${O}/offers/${id}/`, body)).data;
}
export async function deleteOffer(id: string): Promise<void> {
  await apiClient.delete(`${O}/offers/${id}/`);
}
