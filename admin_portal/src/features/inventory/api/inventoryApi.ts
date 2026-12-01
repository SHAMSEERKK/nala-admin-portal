/** Typed client for /api/v1/admin/inventory/*. X-Branch-ID is added by the API client. */
import type {
  AdjustmentReason,
  Alerts,
  Batch,
  BatchDetail,
  BatchReport,
  BatchStatusFilter,
  Category,
  InventoryItem,
  ItemDetail,
  ItemOption,
  Movement,
  MovementKind,
  Overview,
  PageSummary,
  Paginated,
  ReportSummary,
  StockStatus,
  StockTransaction,
  Stocktake,
  StocktakeDetail,
  StocktakeShift,
  StocktakeStatus,
  Supplier,
  TransactionKind,
  TransactionSource,
  Unit,
  UsageReason,
  WasteReason,
} from "@/features/inventory/types";
import { apiClient } from "@/services/api-client";

const I = "/admin/inventory";

type Params = Record<string, string | number | boolean | undefined | null>;

function clean(params: Params): Record<string, string | number | boolean> {
  return Object.fromEntries(
    Object.entries(params).filter(([, v]) => v !== undefined && v !== null && v !== ""),
  ) as Record<string, string | number | boolean>;
}

async function get<T>(url: string, params: Params = {}): Promise<T> {
  const { data } = await apiClient.get<T>(url, { params: clean(params) });
  return data;
}

async function send<T>(method: "post" | "patch" | "delete", url: string, body?: unknown) {
  const { data } = await apiClient.request<T>({ method, url, data: body });
  return data;
}

// --- overview & settings ---------------------------------------------------------------
export const fetchOverview = () => get<Overview>(`${I}/overview/`);
export const fetchAlerts = () => get<Alerts>(`${I}/alerts/`);
export const fetchInventorySettings = () => get<{ expiry_alert_days: number }>(`${I}/settings/`);
export const updateInventorySettings = (body: { expiry_alert_days: number }) =>
  send<{ expiry_alert_days: number }>("patch", `${I}/settings/`, body);

// --- categories & suppliers ------------------------------------------------------------
export interface CategoryInput {
  name: string;
  description: string;
  display_order: number;
}
export const fetchCategories = () => get<Category[]>(`${I}/categories/`);
export const createCategory = (body: CategoryInput) =>
  send<Category>("post", `${I}/categories/`, body);
export const updateCategory = (id: string, body: Partial<CategoryInput>) =>
  send<Category>("patch", `${I}/categories/${id}/`, body);
export const archiveCategory = (id: string) => send<null>("delete", `${I}/categories/${id}/`);

export type SupplierInput = Omit<Supplier, "id" | "item_count">;
export const fetchSuppliers = (search?: string) => get<Supplier[]>(`${I}/suppliers/`, { search });
export const createSupplier = (body: SupplierInput) =>
  send<Supplier>("post", `${I}/suppliers/`, body);
export const updateSupplier = (id: string, body: Partial<SupplierInput>) =>
  send<Supplier>("patch", `${I}/suppliers/${id}/`, body);
export const archiveSupplier = (id: string) => send<null>("delete", `${I}/suppliers/${id}/`);

// --- items -----------------------------------------------------------------------------
export interface ItemFilters {
  search?: string | undefined;
  category?: string | undefined;
  supplier?: string | undefined;
  status?: StockStatus | "attention" | "stocked" | undefined;
  ordering?: string | undefined;
  page?: number;
  page_size?: number;
}
export interface ItemInput {
  name: string;
  category: string | null;
  unit: Unit;
  default_supplier: string | null;
  default_unit_cost: string | null;
  default_validity_days: number | null;
  /** This branch only; sent from Edit item. */
  reorder_level?: string | null;
}
export const fetchItems = (filters: ItemFilters = {}) =>
  get<Paginated<InventoryItem>>(`${I}/items/`, { ...filters });
export const fetchItemOptions = () => get<ItemOption[]>(`${I}/items/options/`);
export const fetchItem = (id: string) => get<ItemDetail>(`${I}/items/${id}/`);
export const createItem = (body: ItemInput) => send<InventoryItem>("post", `${I}/items/`, body);
export const updateItem = (id: string, body: Partial<ItemInput>) =>
  send<InventoryItem>("patch", `${I}/items/${id}/`, body);
export const archiveItem = (id: string) => send<null>("delete", `${I}/items/${id}/`);

// --- batches ---------------------------------------------------------------------------
export interface BatchFilters {
  item?: string | undefined;
  supplier?: string | undefined;
  status?: BatchStatusFilter | undefined;
  search?: string | undefined;
  received_from?: string | undefined;
  received_to?: string | undefined;
  ordering?: string | undefined;
  page?: number;
  page_size?: number;
}
export interface ReceiveInput {
  item: string;
  quantity: string;
  unit_cost: string;
  received_on: string;
  /** null = the stock doesn't expire. */
  validity_days: number | null;
  supplier: string | null;
  invoice_number: string;
  idempotency_key: string;
}
export interface BatchUpdateInput {
  supplier?: string | null;
  invoice_number?: string;
  batch_code?: string;
  notes?: string;
  received_on?: string;
  validity_days?: number | null;
  expires_on?: string | null;
  quantity_received?: string;
  unit_cost?: string;
}
export const fetchBatches = (filters: BatchFilters = {}) =>
  get<Paginated<Batch> & PageSummary>(`${I}/batches/`, { ...filters });
export const fetchBatch = (id: string) => get<BatchDetail>(`${I}/batches/${id}/`);
export const receiveStock = (body: ReceiveInput) => send<Batch>("post", `${I}/batches/`, body);
export const updateBatch = (id: string, body: BatchUpdateInput) =>
  send<Batch>("patch", `${I}/batches/${id}/`, body);
export const voidBatch = (id: string, reason: string) =>
  send<Batch>("post", `${I}/batches/${id}/void/`, { reason });
/** Total quantity of the batch used so far; after expiry it reduces the write-off. */
export const updateUsedQuantity = (id: string, body: { used_quantity: string; remarks: string }) =>
  send<Batch>("post", `${I}/batches/${id}/update-usage/`, body);
export interface AdjustInput {
  quantity_change: string;
  reason: Exclude<AdjustmentReason, "stocktake_gain">;
  business_date: string;
  remarks: string;
  idempotency_key: string;
}
export const adjustBatch = (id: string, body: AdjustInput) =>
  send<StockTransaction>("post", `${I}/batches/${id}/adjust/`, body);

// --- usage & waste ---------------------------------------------------------------------
export interface StockOutInput {
  item: string;
  quantity: string;
  reason: UsageReason | WasteReason;
  business_date: string;
  batch: string | null;
  remarks: string;
  idempotency_key: string;
}
export const recordUsage = (body: StockOutInput) =>
  send<StockTransaction>("post", `${I}/usage/`, body);
export const recordWaste = (body: StockOutInput) =>
  send<StockTransaction>("post", `${I}/waste/`, body);

export interface TransactionFilters {
  kind?: TransactionKind | undefined;
  item?: string | undefined;
  reason?: string | undefined;
  source?: TransactionSource | undefined;
  search?: string | undefined;
  date_from?: string | undefined;
  date_to?: string | undefined;
  voided?: "true" | "false" | undefined;
  page?: number;
  page_size?: number;
}
export const fetchTransactions = (filters: TransactionFilters = {}) =>
  get<Paginated<StockTransaction> & PageSummary>(`${I}/transactions/`, { ...filters });
export const voidTransaction = (id: string, reason: string) =>
  send<StockTransaction>("post", `${I}/transactions/${id}/void/`, { reason });

export interface MovementFilters {
  item?: string | undefined;
  batch?: string | undefined;
  kind?: MovementKind | undefined;
  date_from?: string | undefined;
  date_to?: string | undefined;
  page?: number;
  page_size?: number;
}
export const fetchMovements = (filters: MovementFilters = {}) =>
  get<Paginated<Movement>>(`${I}/movements/`, { ...filters });

// --- stocktakes ------------------------------------------------------------------------
export const fetchStocktakes = (filters: { status?: StocktakeStatus; page?: number } = {}) =>
  get<Paginated<Stocktake>>(`${I}/stocktakes/`, { ...filters });
export const fetchStocktake = (id: string) => get<StocktakeDetail>(`${I}/stocktakes/${id}/`);
export const startStocktake = (body: {
  shift: StocktakeShift;
  count_date: string;
  category: string | null;
  notes: string;
}) => send<StocktakeDetail>("post", `${I}/stocktakes/`, body);
export interface StocktakeLineInput {
  item: string;
  counted_qty: string | null;
  waste_qty: string;
  waste_reason: WasteReason | "";
  note: string;
}
export const saveStocktake = (id: string, body: { notes?: string; lines?: StocktakeLineInput[] }) =>
  send<StocktakeDetail>("patch", `${I}/stocktakes/${id}/`, body);
export const completeStocktake = (id: string) =>
  send<StocktakeDetail>("post", `${I}/stocktakes/${id}/complete/`);
export const cancelStocktake = (id: string) =>
  send<StocktakeDetail>("post", `${I}/stocktakes/${id}/cancel/`);

// --- reports ---------------------------------------------------------------------------
export const fetchReport = (params: { from: string; to: string }) =>
  get<ReportSummary>(`${I}/reports/summary/`, params);

export interface BatchReportParams {
  from: string;
  to: string;
  item?: string | undefined;
  status?: "active" | "depleted" | "wasted" | undefined;
}
export const fetchBatchReport = (params: BatchReportParams) =>
  get<BatchReport>(`${I}/reports/batches/`, { ...params });

/** Downloads the full report as CSV (opens in Excel). */
export async function downloadBatchReport(params: BatchReportParams): Promise<void> {
  const response = await apiClient.get<Blob>(`${I}/reports/batches/`, {
    params: clean({ ...params, export: "csv" }),
    responseType: "blob",
  });
  const disposition = String(response.headers["content-disposition"] ?? "");
  const filename = /filename="([^"]+)"/.exec(disposition)?.[1] ?? "inventory-report.csv";
  const url = URL.createObjectURL(response.data);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}
