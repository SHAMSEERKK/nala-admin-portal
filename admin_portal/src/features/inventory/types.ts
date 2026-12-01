/**
 * Types for /api/v1/admin/inventory/* (mirrors backend/apps/inventory/api). Decimal
 * values arrive as strings ("10.000", "12.50") and are parsed only for display.
 */
export type { Paginated } from "@/features/dining/types";

export type Unit =
  "kg" | "g" | "l" | "ml" | "pcs" | "dozen" | "pack" | "box" | "bottle" | "can" | "bag" | "bunch";

export type StockStatus = "in_stock" | "low_stock" | "out_of_stock" | "not_stocked";
/** Effective status: an Active batch past its expiry is reported as "wasted". */
export type BatchStatus = "active" | "depleted" | "wasted" | "voided";
export type BatchStatusFilter = "active" | "expiring" | "depleted" | "wasted" | "voided" | "open";
export type TransactionKind = "usage" | "waste" | "adjustment";
export type MovementKind = "purchase" | "usage" | "waste" | "adjustment";
export type TransactionSource = "manual" | "expired" | "expiry_review" | "stocktake";
export type WasteReason = "expired" | "spoiled" | "overcooked" | "dropped" | "damaged" | "other";
export type UsageReason = "kitchen" | "staff_meal" | "complimentary" | "unrecorded" | "other";
export type AdjustmentReason =
  "count_correction" | "data_entry_error" | "found" | "missing" | "stocktake_gain" | "other";
export type StocktakeShift = "morning" | "afternoon" | "evening" | "closing";
export type StocktakeStatus = "draft" | "completed" | "cancelled";

export interface Ref {
  id: string;
  name: string;
}

export interface ItemRef {
  id: string;
  name: string;
  unit: Unit;
}

export interface Category {
  id: string;
  name: string;
  description: string;
  display_order: number;
  item_count: number;
}

export interface Supplier {
  id: string;
  name: string;
  contact_name: string;
  phone: string;
  email: string;
  address: string;
  tax_number: string;
  notes: string;
  item_count: number;
}

export interface InventoryItem {
  id: string;
  name: string;
  sku: string;
  category: Ref | null;
  unit: Unit;
  unit_label: string;
  default_supplier: Ref | null;
  default_unit_cost: string | null;
  default_validity_days: number | null;
  description: string;
  on_hand: string;
  stock_value: string;
  next_expiry: string | null;
  usable_batch_count: number;
  last_unit_cost: string | null;
  reorder_level: string | null;
  par_level: string | null;
  stock_status: StockStatus;
  suggested_order: string | null;
  expiring_soon: boolean;
}

export interface ItemOption {
  id: string;
  name: string;
  sku: string;
  unit: Unit;
  category: Ref | null;
  default_supplier: Ref | null;
  default_unit_cost: string | null;
  default_validity_days: number | null;
  on_hand: string;
  last_unit_cost: string | null;
}

export interface Batch {
  id: string;
  batch_code: string;
  item: ItemRef;
  supplier: Ref | null;
  invoice_number: string;
  source: "purchase" | "stocktake";
  received_on: string;
  expires_on: string | null;
  validity_days: number | null;
  days_to_expiry: number | null;
  quantity_received: string;
  quantity_remaining: string;
  unit_cost: string;
  total_cost: string;
  remaining_value: string | null;
  status: BatchStatus;
  /** Used = received - remaining - waste. Null when the figures weren't loaded. */
  used_qty: string | null;
  wasted_qty: string | null;
  waste_cost: string | null;
  expiring_soon: boolean;
  expired_at: string | null;
  notes: string;
  received_by: string | null;
  created_at: string;
  voided_at: string | null;
  void_reason: string;
}

export interface Movement {
  id: number;
  kind: MovementKind;
  quantity: string;
  unit_cost: string;
  value: string;
  is_reversal: boolean;
  business_date: string;
  occurred_at: string;
  item: ItemRef;
  batch: { id: string; batch_code: string };
  transaction: { id: string; kind: TransactionKind; reason: string; reason_label: string } | null;
  actor: string | null;
  note: string;
}

export interface BatchDetail extends Batch {
  adjusted_qty: string;
  editable_quantity: boolean;
  movements: Movement[];
}

export interface ItemDetail extends InventoryItem {
  batches: Batch[];
  movements: Movement[];
}

export interface StockTransaction {
  id: string;
  kind: TransactionKind;
  reason: string;
  reason_label: string;
  source: TransactionSource;
  item: ItemRef;
  batches: { id: string; batch_code: string; quantity: string; value: string }[];
  stocktake: { id: string; reference: string } | null;
  /** Signed: negative for usage and waste. */
  quantity: string;
  value: string;
  business_date: string;
  remarks: string;
  actor: string | null;
  created_at: string;
  voided_at: string | null;
  voided_by: string | null;
  void_reason: string;
}

export interface Overview {
  today: string;
  expiry_alert_days: number;
  items_tracked: number;
  in_stock: number;
  low_stock: number;
  out_of_stock: number;
  stock_value: string;
  expiring_soon: number;
  expiring_soon_value: string;
  waste_today: string;
  waste_this_month: string;
  purchases_this_month: string;
}

export interface Alerts {
  today: string;
  expiry_alert_days: number;
  expiring_soon: Batch[];
  low_stock: InventoryItem[];
}

export interface StocktakeLine {
  item: { id: string; name: string; unit: Unit; category: string | null };
  /** Live usable stock (draft) or the stock when it was completed. */
  system_qty: string | null;
  counted_qty: string | null;
  waste_qty: string | null;
  waste_reason: WasteReason | "";
  note: string;
  expected_qty: string | null;
  variance_qty: string | null;
  variance_value: string | null;
  waste_value: string | null;
}

export interface Stocktake {
  id: string;
  reference: string;
  count_date: string;
  shift: StocktakeShift;
  category: Ref | null;
  status: StocktakeStatus;
  notes: string;
  started_by: string | null;
  completed_by: string | null;
  completed_at: string | null;
  cancelled_at: string | null;
  created_at: string;
  line_count: number | null;
  counted_count: number | null;
}

export interface StocktakeDetail extends Stocktake {
  lines: StocktakeLine[];
}

export interface ReportItemRow {
  id: string;
  name: string;
  unit: Unit;
  category: string | null;
  opening_qty: string;
  opening_value: string;
  purchased_qty: string;
  purchased_value: string;
  used_qty: string;
  used_value: string;
  wasted_qty: string;
  wasted_value: string;
  adjusted_qty: string;
  adjusted_value: string;
  closing_qty: string;
  closing_value: string;
}

export interface ReportSummary {
  period: { from: string; to: string };
  currency: string;
  totals: {
    opening_value: string;
    purchases_value: string;
    usage_value: string;
    waste_value: string;
    adjustment_value: string;
    closing_value: string;
    waste_pct_of_purchases: string | null;
  };
  waste_by_reason: { reason: WasteReason; label: string; value: string; count: number }[];
  waste_by_item: { id: string; name: string; unit: Unit; quantity: string; value: string }[];
  waste_by_day: { date: string; value: string }[];
  purchases_by_supplier: { supplier: string; value: string; batches: number }[];
  items: ReportItemRow[];
  consumption_vs_sales: { available: boolean; detail: string };
}

export interface PageSummary {
  summary: { count: number; value?: string; total_cost?: string };
}

/** One purchase (batch) in the inventory report. */
export interface BatchReportRow {
  id: string;
  batch_code: string;
  item: ItemRef;
  supplier: string | null;
  received_on: string;
  purchased_qty: string;
  unit_price: string;
  purchase_cost: string;
  used_qty: string;
  used_cost: string;
  remaining_qty: string;
  remaining_value: string;
  waste_qty: string;
  waste_cost: string;
  validity_days: number | null;
  expires_on: string | null;
  status: Exclude<BatchStatus, "voided">;
}

export interface BatchReport {
  period: { from: string; to: string };
  currency: string;
  branch: string;
  totals: {
    purchases: number;
    purchase_cost: string;
    used_cost: string;
    waste_cost: string;
    remaining_value: string;
    waste_pct: string | null;
  };
  rows: BatchReportRow[];
}
