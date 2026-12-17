import { screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { navSections } from "@/config/navigation";
import * as authApi from "@/features/auth/api/authApi";
import { renderApp, testAdmin } from "@/test/renderApp";

vi.mock("@/features/auth/api/authApi", async (importOriginal) => {
  const actual = await importOriginal<typeof authApi>();
  return { ...actual, restoreSession: vi.fn(), logout: vi.fn(), login: vi.fn() };
});
// The Suppliers sub-page is a real screen; keep it off the network.
vi.mock("@/features/inventory/api/inventoryApi", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/features/inventory/api/inventoryApi")>()),
  fetchSuppliers: vi.fn().mockResolvedValue([]),
}));

const allItems = navSections.flatMap((s) => s.items);
const allChildPages = allItems.flatMap((item) =>
  (item.children ?? []).map((child) => ({ item, child })),
);
/** Sub-pages that are real screens now (Tables, Reservations, Inventory, Wastage, Reports). */
const BUILT = new Set([
  "/users/admins",
  "/users/roles",
  "/users/permissions",
  "/settings/general",
  "/orders/all",
  "/orders/online",
  "/orders/cancelled",
  "/orders/offers",
  "/events/all",
  "/events/bookings",
  "/menu/categories",
  "/menu/products",
  "/menu/availability",
  "/tables/all",
  "/tables/floor-plan",
  "/tables/seating-areas",
  "/tables/combinations",
  "/tables/blocks",
  "/tables/time-slots",
  "/tables/booking-settings",
  "/tables/weekly-schedule",
  "/tables/calendar",
  "/tables/booking-rules",
  "/reservations/all",
  "/reservations/today",
  "/reservations/timeline",
  "/reservations/pending",
  "/reservations/walk-in",
  "/inventory/items",
  "/inventory/stock-in",
  "/inventory/stock-out",
  "/inventory/batches",
  "/inventory/movements",
  "/inventory/categories",
  "/inventory/suppliers",
  "/wastage/expiry-alerts",
  "/wastage/stocktake",
  "/wastage/logs",
  "/reports/inventory",
  "/reports/wastage",
]);
const placeholderPages = allChildPages.filter(({ child }) => !BUILT.has(child.path));

describe("admin navigation", () => {
  beforeEach(() => {
    vi.mocked(authApi.restoreSession).mockResolvedValue(testAdmin);
    window.localStorage.clear();
  });
  afterEach(() => {
    vi.clearAllMocks();
  });

  it("shows every configured module to the Super Admin", async () => {
    renderApp("/");
    const nav = await screen.findByRole("navigation", { name: "Admin navigation" });

    for (const item of allItems) {
      expect(within(nav).getByText(item.label)).toBeInTheDocument();
    }
  });

  it("expands a module group and navigates to a sub-page with active state", async () => {
    const { user, router } = renderApp("/");
    const nav = await screen.findByRole("navigation", { name: "Admin navigation" });

    const group = within(nav).getByRole("button", { name: "Inventory & Stock" });
    expect(group).toHaveAttribute("aria-expanded", "false");
    await user.click(group);
    expect(group).toHaveAttribute("aria-expanded", "true");

    await user.click(within(nav).getByRole("link", { name: "Suppliers" }));

    await waitFor(() => {
      expect(router.state.location.pathname).toBe("/inventory/suppliers");
    });
    expect(await screen.findByRole("heading", { level: 1, name: "Suppliers" })).toBeInTheDocument();
    expect(within(nav).getByRole("link", { name: "Suppliers" })).toHaveAttribute(
      "aria-current",
      "page",
    );
    const breadcrumb = screen.getByRole("navigation", { name: "Breadcrumb" });
    expect(within(breadcrumb).getByText("Restaurant Management")).toBeInTheDocument();
    expect(within(breadcrumb).getByRole("link", { name: "Inventory & Stock" })).toBeInTheDocument();
  });

  it("hides menu entries kept for later but still serves their routes", async () => {
    const { user } = renderApp("/");
    const nav = await screen.findByRole("navigation", { name: "Admin navigation" });
    await user.click(within(nav).getByRole("button", { name: "Inventory & Stock" }));

    expect(within(nav).getByRole("link", { name: "Suppliers" })).toBeInTheDocument();
    for (const label of [
      "Batch Management",
      "Stock Movements",
      "Purchase Orders",
      "Stock Transfers",
    ]) {
      expect(within(nav).queryByRole("link", { name: label })).not.toBeInTheDocument();
    }
  });

  it("opens the group of the current page automatically", async () => {
    renderApp("/inventory/suppliers");
    const nav = await screen.findByRole("navigation", { name: "Admin navigation" });

    expect(within(nav).getByRole("button", { name: "Inventory & Stock" })).toHaveAttribute(
      "aria-expanded",
      "true",
    );
  });

  it("collapses the desktop sidebar to an icon rail and back", async () => {
    const { user } = renderApp("/");
    const nav = await screen.findByRole("navigation", { name: "Admin navigation" });

    await user.click(screen.getByRole("button", { name: "Collapse sidebar" }));

    expect(within(nav).queryByText("Restaurant Operations")).not.toBeInTheDocument();
    expect(within(nav).getByRole("link", { name: "Order Management" })).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Expand sidebar" }));
    expect(within(nav).getByText("Restaurant Operations")).toBeInTheDocument();
  });

  it("redirects a module root to its first page", async () => {
    const { router } = renderApp("/reservations");

    expect(
      await screen.findByRole("heading", { level: 1, name: "All reservations" }),
    ).toBeVisible();
    expect(router.state.location.pathname).toBe("/reservations/all");
  });

  it.each([...BUILT])("renders the built page at %s (not a placeholder)", async (path) => {
    renderApp(path);

    expect(await screen.findByRole("heading", { level: 1 })).toBeInTheDocument();
    expect(screen.queryByText("Planned for a future phase")).not.toBeInTheDocument();
  });

  it.each(placeholderPages.map(({ item, child }) => [child.path, item.label, child.label]))(
    "renders a placeholder page at %s",
    async (path, moduleLabel, pageLabel) => {
      renderApp(path);

      expect(await screen.findByRole("heading", { level: 1, name: pageLabel })).toBeInTheDocument();
      expect(screen.getByText("Planned for a future phase")).toBeInTheDocument();
      expect(screen.getByText(`Pages in ${moduleLabel}`)).toBeInTheDocument();
    },
  );

  it("renders the module without sub-pages (Audit Logs)", async () => {
    renderApp("/audit-logs");

    expect(
      await screen.findByRole("heading", { level: 1, name: "Audit Logs" }),
    ).toBeInTheDocument();
  });

  it("shows a not-found page for unknown addresses inside the portal", async () => {
    renderApp("/no-such-page");

    expect(await screen.findByText("Page not found", { selector: "p" })).toBeInTheDocument();
  });
});
