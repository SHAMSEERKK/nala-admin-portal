import type { Branch } from "@/features/branches/types";
import type { DashboardSummary } from "@/features/dashboard/api/dashboardApi";

function branch(overrides: Partial<Branch> & Pick<Branch, "id" | "code" | "name">): Branch {
  return {
    slug: overrides.name.toLowerCase(),
    address_line1: "",
    address_line2: "",
    city: "",
    region: "",
    postal_code: "",
    country: "GB",
    phone: "",
    email: "",
    timezone: "Europe/London",
    currency: "GBP",
    ...overrides,
  };
}

export const gloucestershire = branch({
  id: "0683493a-3c66-4089-8e17-60b9891536d3",
  code: "GLO",
  name: "Gloucestershire",
  region: "Gloucestershire",
});

export const redhill = branch({
  id: "82cfd0d5-2065-4463-a6cd-a7a7373e5ba8",
  code: "RED",
  name: "Redhill",
  city: "Redhill",
  region: "Surrey",
});

export const testBranches: Branch[] = [gloucestershire, redhill];

/** Dashboard summary as the backend would return it for the branch in X-Branch-ID. */
export function testSummaryFor(branchId: string | null): DashboardSummary {
  const selected = testBranches.find((b) => b.id === branchId) ?? gloucestershire;
  return {
    branch: selected,
    local_time: "2026-11-28T10:30:00+00:00",
    metrics: {
      revenue_today: null,
      orders_today: null,
      active_reservations: null,
      inventory_alerts: null,
    },
  };
}
