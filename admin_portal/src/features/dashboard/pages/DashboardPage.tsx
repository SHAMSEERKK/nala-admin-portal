import {
  CircleAlert,
  CalendarCheck,
  ChartColumn,
  ChartNoAxesColumn,
  Info,
  PackageSearch,
  ShoppingBag,
  Store,
  Truck,
  Wallet,
} from "lucide-react";

import { Button } from "@/components/ui/Button";
import { Card, CardHeader } from "@/components/ui/Card";
import { EmptyState } from "@/components/ui/EmptyState";
import { PageHeader } from "@/components/ui/PageHeader";
import { fetchDashboardSummary } from "@/features/dashboard/api/dashboardApi";
import { BranchContextBar } from "@/features/dashboard/components/BranchContextBar";
import {
  DiningOverview,
  UpcomingReservations,
} from "@/features/dashboard/components/DiningOverview";
import { KpiCard } from "@/features/dashboard/components/KpiCard";
import { QuickAccess } from "@/features/dashboard/components/QuickAccess";
import { useBranchQuery } from "@/hooks/useBranchQuery";
import { useAccess } from "@/providers/access-context";
import { useAuth } from "@/providers/auth-context";
import { useBranch } from "@/providers/branch-context";
import { firstNameOf, greetingFor } from "@/utils/user";
import { formatMoney } from "@/utils/money";

/**
 * Branch dashboard. Everything comes from the branch-scoped summary endpoint for the
 * branch chosen in the selector. Metrics stay empty (no sample figures) until the module
 * that owns each one ships.
 */
export function DashboardPage() {
  const { user } = useAuth();
  const { activeBranch } = useBranch();
  const { can } = useAccess();
  const sales = can("dashboard.view_sales");
  const orders = can("orders.view_orders");
  const bookings = can("dining.view_reservations");
  const stock = can("inventory.view_inventory");
  const summary = useBranchQuery(["dashboard", "summary"], fetchDashboardSummary);
  const name = user ? firstNameOf(user.name) : "";
  const metrics = summary.data?.metrics;
  const loading = summary.isPending;

  return (
    <>
      <PageHeader
        eyebrow="Overview"
        title={`${greetingFor(new Date())}${name ? `, ${name}` : ""}`}
        description={`Here's what's happening at ${activeBranch.name} today.`}
      />
      <BranchContextBar
        branch={summary.data?.branch ?? activeBranch}
        {...(summary.data ? { localTime: summary.data.local_time } : {})}
      />

      {summary.isError && (
        <div
          role="alert"
          className="border-danger-600/25 bg-danger-50 text-danger-700 mb-6 flex items-center gap-3 rounded-xl border px-4 py-3 text-[0.82rem]"
        >
          <CircleAlert className="size-4 shrink-0" aria-hidden="true" />
          <p className="flex-1">We couldn&apos;t load the dashboard for {activeBranch.name}.</p>
          <Button variant="secondary" onClick={() => void summary.refetch()}>
            Retry
          </Button>
        </div>
      )}

      <div className="border-info-700/15 bg-info-50 text-info-700 mb-6 flex items-start gap-3 rounded-xl border px-4 py-3 text-[0.82rem]">
        <Info className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
        <p>
          Dining &amp; Reservations figures are live for {activeBranch.name}. Orders, revenue and
          inventory widgets will fill in as those modules are built.
        </p>
      </div>

      {(sales || orders || bookings || stock) && (
        <section
          aria-label="Key metrics"
          className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4"
        >
          {sales && (
            <KpiCard
              label="Orders value today"
              icon={Wallet}
              value={
                metrics?.revenue_today == null
                  ? null
                  : formatMoney(metrics.revenue_today, activeBranch.currency)
              }
              source="Order Management"
              loading={loading}
            />
          )}
          {orders && (
            <KpiCard
              label="Orders today"
              icon={ShoppingBag}
              value={metrics?.orders_today ?? null}
              source="Order Management"
              loading={loading}
            />
          )}
          {bookings && (
            <KpiCard
              label="Active Reservations"
              icon={CalendarCheck}
              value={metrics?.active_reservations ?? null}
              source="Dining & Reservations"
              loading={loading}
            />
          )}
          {stock && (
            <KpiCard
              label="Inventory Alerts"
              icon={PackageSearch}
              value={metrics?.inventory_alerts ?? null}
              source="Inventory & Stock"
              loading={loading}
            />
          )}
        </section>
      )}

      {can("dining.view_tables") && (
        <div className="mt-4">
          <DiningOverview />
        </div>
      )}

      {sales && (
        <div className="mt-4 grid grid-cols-1 gap-4 xl:grid-cols-3">
          <Card className="xl:col-span-2">
            <CardHeader title="Revenue Overview" description="Sales performance over time" />
            <div className="relative m-5 h-56 overflow-hidden rounded-lg bg-[repeating-linear-gradient(to_bottom,transparent_0,transparent_43px,var(--color-line)_44px)]">
              <EmptyState
                icon={ChartColumn}
                title="No sales data yet"
                description="Revenue trends appear here once orders are being recorded."
                className="bg-surface/80 absolute inset-0 justify-center"
              />
            </div>
          </Card>
          <Card>
            <CardHeader title="Order Distribution" description="By fulfilment type" />
            <EmptyState
              icon={ChartNoAxesColumn}
              title="No orders yet"
              description="Delivery, collection and dine-in split will show here."
              className="py-14"
            />
          </Card>
        </div>
      )}

      <div className="mt-4 grid grid-cols-1 gap-4 lg:grid-cols-2 xl:grid-cols-3">
        {orders && (
          <Card>
            <CardHeader
              title="Recent Orders"
              description={`Latest orders at ${activeBranch.name}`}
            />
            <EmptyState
              icon={Truck}
              title="No recent orders"
              description="New orders appear here in real time once ordering goes live."
            />
          </Card>
        )}
        {bookings && <UpcomingReservations />}
        {sales && (
          <Card className="lg:col-span-2 xl:col-span-1">
            <CardHeader title="Branch Performance" description="Compare locations" />
            <EmptyState
              icon={Store}
              title="No performance data yet"
              description="Cross-branch comparisons appear once orders are recorded."
            />
          </Card>
        )}
      </div>

      <div className="mt-4">
        <QuickAccess />
      </div>
    </>
  );
}
