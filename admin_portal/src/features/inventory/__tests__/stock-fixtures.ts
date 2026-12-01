import type {
  Batch,
  ItemOption,
  Movement,
  StockTransaction,
  Supplier,
} from "@/features/inventory/types";
import { addDays, todayIn } from "@/utils/datetime";

/** Today in the test branches' time zone (Europe/London), as the dialogs compute it. */
export const today = todayIn("Europe/London");

export const freshFarms: Supplier = {
  id: "sup-1",
  name: "Fresh Farms",
  contact_name: "",
  phone: "",
  email: "",
  address: "",
  tax_number: "",
  notes: "",
  item_count: 1,
};

export const tomatoOption: ItemOption = {
  id: "item-tomato",
  name: "Tomato",
  sku: "",
  unit: "kg",
  category: { id: "cat-veg", name: "Vegetables" },
  default_supplier: { id: freshFarms.id, name: freshFarms.name },
  default_unit_cost: "1.5000",
  default_validity_days: 3,
  on_hand: "5.000",
  last_unit_cost: "1.2500",
};

export function batch(overrides: Partial<Batch> = {}): Batch {
  return {
    id: "batch-1",
    batch_code: "261201-AAAA",
    item: { id: tomatoOption.id, name: "Tomato", unit: "kg" },
    supplier: { id: freshFarms.id, name: freshFarms.name },
    invoice_number: "INV-1",
    source: "purchase",
    received_on: today,
    expires_on: addDays(today, 3),
    validity_days: 3,
    days_to_expiry: 3,
    quantity_received: "10.000",
    quantity_remaining: "10.000",
    unit_cost: "1.5000",
    total_cost: "15.00",
    remaining_value: "15.00",
    status: "active",
    used_qty: "0.000",
    wasted_qty: "0.000",
    waste_cost: "0.00",
    expiring_soon: false,
    expired_at: null,
    notes: "",
    received_by: "Nala Admin",
    created_at: `${today}T08:00:00Z`,
    voided_at: null,
    void_reason: "",
    ...overrides,
  };
}

/** Owner's example: 10 kg at 100/kg expired unused, so all 10 kg was written off (1,000). */
export const expiredBatch = batch({
  received_on: addDays(today, -3),
  expires_on: addDays(today, -1),
  validity_days: 2,
  days_to_expiry: -1,
  unit_cost: "100.0000",
  total_cost: "1000.00",
  quantity_remaining: "0.000",
  remaining_value: "0.00",
  wasted_qty: "10.000",
  waste_cost: "1000.00",
  status: "wasted",
  expired_at: `${today}T00:05:00Z`,
});

export const usageTxn: StockTransaction = {
  id: "txn-1",
  kind: "usage",
  reason: "kitchen",
  reason_label: "Kitchen production",
  source: "manual",
  item: { id: tomatoOption.id, name: "Tomato", unit: "kg" },
  batches: [{ id: "batch-1", batch_code: "261201-AAAA", quantity: "-3.000", value: "-4.50" }],
  stocktake: null,
  quantity: "-3.000",
  value: "-4.50",
  business_date: today,
  remarks: "",
  actor: "Nala Admin",
  created_at: `${today}T09:00:00Z`,
  voided_at: null,
  voided_by: null,
  void_reason: "",
};

export const purchaseMovement: Movement = {
  id: 1,
  kind: "purchase",
  quantity: "10.000",
  unit_cost: "1.5000",
  value: "15.00",
  is_reversal: false,
  business_date: today,
  occurred_at: `${today}T08:00:00Z`,
  item: { id: tomatoOption.id, name: "Tomato", unit: "kg" },
  batch: { id: "batch-1", batch_code: "261201-AAAA" },
  transaction: null,
  actor: "Nala Admin",
  note: "",
};

export function page<T>(results: T[], summary: Record<string, unknown> = {}) {
  return {
    count: results.length,
    next: null,
    previous: null,
    results,
    summary: { count: results.length, ...summary },
  };
}
