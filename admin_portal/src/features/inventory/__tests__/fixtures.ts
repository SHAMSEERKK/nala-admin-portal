import type {
  Batch,
  Category,
  InventoryItem,
  ItemDetail,
  Overview,
  Supplier,
} from "@/features/inventory/types";

export const vegetables: Category = {
  id: "cat-veg",
  name: "Vegetables",
  description: "Fresh produce",
  display_order: 0,
  item_count: 3,
};

export const dairy: Category = {
  id: "cat-dairy",
  name: "Dairy",
  description: "",
  display_order: 1,
  item_count: 0,
};

export const freshFarms: Supplier = {
  id: "sup-fresh",
  name: "Fresh Farms Ltd",
  contact_name: "Hannah Price",
  phone: "01452 000 101",
  email: "orders@freshfarms.test",
  address: "",
  tax_number: "GB123456789",
  notes: "",
  item_count: 2,
};

export function item(overrides: Partial<InventoryItem> = {}): InventoryItem {
  return {
    id: "item-tomato",
    name: "Tomato",
    sku: "",
    category: { id: vegetables.id, name: vegetables.name },
    unit: "kg",
    unit_label: "Kilograms (kg)",
    default_supplier: { id: freshFarms.id, name: freshFarms.name },
    default_unit_cost: "1.5000",
    default_validity_days: 3,
    description: "",
    on_hand: "10.000",
    stock_value: "15.00",
    next_expiry: "2026-12-04",
    usable_batch_count: 1,
    last_unit_cost: "1.5000",
    reorder_level: "5.000",
    par_level: "15.000",
    stock_status: "in_stock",
    suggested_order: null,
    expiring_soon: false,
    ...overrides,
  };
}

export function batch(overrides: Partial<Batch> = {}): Batch {
  return {
    id: "batch-1",
    batch_code: "261201-K3QX",
    item: { id: "item-tomato", name: "Tomato", unit: "kg" },
    supplier: { id: freshFarms.id, name: freshFarms.name },
    invoice_number: "INV-1",
    source: "purchase",
    received_on: "2026-12-01",
    expires_on: "2026-12-04",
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
    created_at: "2026-12-01T08:00:00Z",
    voided_at: null,
    void_reason: "",
    ...overrides,
  };
}

export function itemDetail(overrides: Partial<ItemDetail> = {}): ItemDetail {
  return { ...item(), batches: [batch()], movements: [], ...overrides };
}

export const overview: Overview = {
  today: "2026-12-01",
  expiry_alert_days: 2,
  items_tracked: 18,
  in_stock: 15,
  low_stock: 1,
  out_of_stock: 2,
  stock_value: "482.09",
  expiring_soon: 2,
  expiring_soon_value: "54.44",
  waste_today: "8.90",
  waste_this_month: "8.90",
  purchases_this_month: "24.00",
};
