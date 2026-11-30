import type { Branch } from "@/features/branches/types";
import { apiClient } from "@/services/api-client";

export type DashboardMetricKey =
  "revenue_today" | "orders_today" | "active_reservations" | "inventory_alerts";

/** Mirrors DashboardSummaryView (backend/apps/dashboard/views.py). Branch-scoped. */
export interface DashboardSummary {
  branch: Branch;
  local_time: string;
  /** null until the module that owns the metric exists. */
  metrics: Record<DashboardMetricKey, string | null>;
}

export async function fetchDashboardSummary(): Promise<DashboardSummary> {
  const { data } = await apiClient.get<DashboardSummary>("/admin/dashboard/summary/");
  return data;
}
