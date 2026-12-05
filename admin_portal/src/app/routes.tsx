import { Navigate, type RouteObject } from "react-router";

import { ModulePlaceholderPage } from "@/components/common/ModulePlaceholderPage";
import { NotFoundPage } from "@/components/feedback/NotFoundPage";
import { RouteErrorPage } from "@/components/feedback/RouteErrorPage";
import { navSections } from "@/config/navigation";
import { DashboardPage } from "@/features/dashboard/pages/DashboardPage";
import { AdminLayout } from "@/layouts/AdminLayout";
import { AuthLayout } from "@/layouts/AuthLayout";
import { BranchProvider } from "@/providers/BranchProvider";
import { GuestRoute } from "@/routes/GuestRoute";
import { ProtectedRoute } from "@/routes/ProtectedRoute";

/**
 * Built pages, by path. Every other menu entry falls back to the shared placeholder.
 * Pages are lazy-loaded so the main bundle stays small.
 */
const pages: Record<string, RouteObject["lazy"]> = {
  "/settings/general": () =>
    import("@/features/settings/pages/GeneralSettingsPage").then((m) => ({
      Component: m.GeneralSettingsPage,
    })),
  "/orders/all": () =>
    import("@/features/orders/pages/OrdersPage").then((m) => ({ Component: m.OrdersPage })),
  "/orders/online": () =>
    import("@/features/orders/pages/OrdersPage").then((m) => ({ Component: m.OrdersPage })),
  "/orders/cancelled": () =>
    import("@/features/orders/pages/OrdersPage").then((m) => ({
      Component: m.CancelledOrdersPage,
    })),
  "/menu/categories": () =>
    import("@/features/menu/pages/CategoriesPage").then((m) => ({ Component: m.CategoriesPage })),
  "/menu/products": () =>
    import("@/features/menu/pages/ProductsPage").then((m) => ({ Component: m.ProductsPage })),
  "/menu/availability": () =>
    import("@/features/menu/pages/ProductsPage").then((m) => ({
      Component: m.ProductAvailabilityPage,
    })),
  "/tables/all": () =>
    import("@/features/dining/pages/TablesPage").then((m) => ({ Component: m.TablesPage })),
  "/tables/floor-plan": () =>
    import("@/features/dining/pages/FloorPlanPage").then((m) => ({ Component: m.FloorPlanPage })),
  "/tables/seating-areas": () =>
    import("@/features/dining/pages/SectionsPage").then((m) => ({ Component: m.SectionsPage })),
  "/tables/combinations": () =>
    import("@/features/dining/pages/CombinationsPage").then((m) => ({
      Component: m.CombinationsPage,
    })),
  "/tables/blocks": () =>
    import("@/features/dining/pages/BlocksPage").then((m) => ({ Component: m.BlocksPage })),
  "/tables/time-slots": () =>
    import("@/features/dining/pages/TimeSlotsPage").then((m) => ({ Component: m.TimeSlotsPage })),
  "/tables/weekly-schedule": () =>
    import("@/features/dining/pages/WeeklySchedulePage").then((m) => ({
      Component: m.WeeklySchedulePage,
    })),
  "/tables/calendar": () =>
    import("@/features/dining/pages/CalendarPage").then((m) => ({ Component: m.CalendarPage })),
  "/tables/booking-rules": () =>
    import("@/features/dining/pages/BookingRulesPage").then((m) => ({
      Component: m.BookingRulesPage,
    })),
  "/tables/booking-settings": () =>
    import("@/features/dining/pages/BookingSettingsPage").then((m) => ({
      Component: m.BookingSettingsPage,
    })),
  "/reservations/all": () =>
    import("@/features/dining/pages/ReservationsPage").then((m) => ({
      Component: m.AllReservationsPage,
    })),
  "/reservations/today": () =>
    import("@/features/dining/pages/ReservationsPage").then((m) => ({
      Component: m.TodayReservationsPage,
    })),
  "/reservations/pending": () =>
    import("@/features/dining/pages/ReservationsPage").then((m) => ({
      Component: m.PendingReservationsPage,
    })),
  "/reservations/walk-in": () =>
    import("@/features/dining/pages/ReservationsPage").then((m) => ({
      Component: m.WalkInReservationsPage,
    })),
  "/reservations/timeline": () =>
    import("@/features/dining/pages/TimelinePage").then((m) => ({ Component: m.TimelinePage })),
};

function pageRoute(path: string, fallback: RouteObject["element"]): RouteObject {
  const lazy = pages[path];
  return lazy ? { path, lazy } : { path, element: fallback };
}

/** Module routes are generated from the navigation config, so no menu link can 404. */
const moduleRoutes: RouteObject[] = navSections
  .flatMap((section) => section.items)
  .filter((item) => item.path !== "/")
  .flatMap((item): RouteObject[] => {
    const firstChild = item.children?.[0];
    if (!item.children || !firstChild) {
      return [pageRoute(item.path, <ModulePlaceholderPage item={item} />)];
    }
    return [
      { path: item.path, element: <Navigate to={firstChild.path} replace /> },
      ...item.children.map((child) =>
        pageRoute(child.path, <ModulePlaceholderPage key={child.path} item={item} child={child} />),
      ),
    ];
  });

export const routes: RouteObject[] = [
  {
    errorElement: <RouteErrorPage />,
    children: [
      {
        element: <GuestRoute />,
        children: [
          {
            element: <AuthLayout />,
            children: [
              {
                path: "/login",
                // Lazy: keeps the form libraries (zod, react-hook-form) out of the main bundle.
                lazy: async () => {
                  const { LoginPage } = await import("@/features/auth/pages/LoginPage");
                  return { Component: LoginPage };
                },
              },
            ],
          },
        ],
      },
      {
        element: <ProtectedRoute />,
        children: [
          {
            // Loads the admin's branches and selects one before any page renders.
            element: <BranchProvider />,
            children: [
              {
                element: <AdminLayout />,
                children: [
                  { index: true, element: <DashboardPage /> },
                  ...moduleRoutes,
                  { path: "*", element: <NotFoundPage /> },
                ],
              },
            ],
          },
        ],
      },
    ],
  },
];
