/**
 * Central navigation configuration: the single source for the sidebar, routes,
 * breadcrumbs, placeholder pages and dashboard quick links.
 *
 * Reconciled from the admin prototype (my docs/rms_admin_panel.html), the V2 functional
 * spec and the Phase 2 brief. Differences from the brief are listed in
 * docs/architecture/admin-auth.md ("Navigation decisions").
 *
 * `permission` is reserved for the roles & permissions phase; it is not evaluated yet,
 * so every item is visible to every Admin Portal user.
 */
import {
  Armchair,
  Boxes,
  CalendarHeart,
  CalendarDays,
  ChartColumn,
  // ChefHat, // icon of a hidden menu (2026-12-02)
  // Contact, // icon of a hidden menu (2026-12-02)
  LayoutDashboard,
  // Megaphone, // icon of a hidden menu (2026-12-02)
  Recycle,
  ScrollText,
  Settings,
  ShieldCheck,
  ShoppingBag,
  // Store, // icon of a hidden menu (2026-12-02)
  // Truck, // icon of a hidden menu (2026-12-02)
  // UserRound, // icon of a hidden menu (2026-12-02)
  UtensilsCrossed,
  // Wallet, // icon of a hidden menu (2026-12-02)
  type LucideIcon,
} from "lucide-react";

export interface NavChild {
  id: string;
  label: string;
  path: string;
  /**
   * Kept for later use: left out of the sidebar and module page lists, but the route
   * still exists (bookmarks and tests keep working). Remove the flag to show it again.
   */
  hidden?: boolean;
}

export interface NavItem {
  id: string;
  label: string;
  icon: LucideIcon;
  path: string;
  description: string;
  children?: NavChild[];
  /** Future RBAC hook; not evaluated in this phase. */
  permission?: string;
}

export interface NavSection {
  id: string;
  label: string;
  order: number;
  items: NavItem[];
}

function children(
  base: string,
  entries: [id: string, label: string, options?: { hidden: boolean }][],
): NavChild[] {
  return entries.map(([id, label, options]) => ({
    id,
    label,
    path: `${base}/${id}`,
    ...(options?.hidden ? { hidden: true } : {}),
  }));
}

/** Children shown in menus (hidden ones are reachable by URL only). */
export function visibleChildren(item: NavItem): NavChild[] {
  return (item.children ?? []).filter((c) => !c.hidden);
}

const HIDDEN = { hidden: true };

const sections: NavSection[] = [
  {
    id: "overview",
    label: "Overview",
    order: 1,
    items: [
      {
        id: "dashboard",
        label: "Dashboard",
        icon: LayoutDashboard,
        path: "/",
        description: "What is happening across your restaurant business today.",
      },
    ],
  },
  {
    id: "operations",
    label: "Restaurant Operations",
    order: 2,
    items: [
      {
        id: "orders",
        label: "Order Management",
        icon: ShoppingBag,
        path: "/orders",
        description: "Monitor incoming orders, fulfilment progress and customer requests.",
        children: children("/orders", [
          ["all", "All Orders"],
          ["online", "Online Orders"],
          // HIDDEN (2026-12-02): Dine-in Orders. Uncomment to restore.
          // ["dine-in", "Dine-in Orders"],
          ["cancelled", "Cancelled Orders"],
        ]),
      },
      // HIDDEN (2026-12-02): Kitchen Display. Uncomment to restore.
      // {
      //   id: "kds",
      //   label: "Kitchen Display",
      //   icon: ChefHat,
      //   path: "/kds",
      //   description: "Live kitchen queue for accepted orders and preparation status.",
      //   children: children("/kds", [
      //     ["queue", "Kitchen Queue"],
      //     ["preparing", "Preparing Orders"],
      //     ["ready", "Ready Orders"],
      //   ]),
      // },
      {
        id: "reservations",
        label: "Dining & Reservations",
        icon: CalendarDays,
        path: "/reservations",
        description: "Table reservations, guest requests, walk-ins and phone-booked groups.",
        children: children("/reservations", [
          ["all", "All Reservations"],
          ["today", "Today's Bookings"],
          ["timeline", "Reservation Timeline"],
          ["pending", "Pending Approval"],
          ["walk-in", "Walk-in & Phone"],
        ]),
      },
      {
        id: "events",
        label: "Events",
        icon: CalendarHeart,
        path: "/events",
        description: "Live music, party nights and special days: tickets, tables and bookings.",
        children: children("/events", [
          ["all", "All Events"],
          ["bookings", "Event Bookings"],
        ]),
      },
      {
        id: "tables",
        label: "Table Management",
        icon: Armchair,
        path: "/tables",
        description:
          "Tables, seating areas, combinations, blocks, weekly schedule, calendar overrides and booking rules.",
        children: children("/tables", [
          ["all", "Tables"],
          ["floor-plan", "Floor Plan"],
          ["seating-areas", "Seating Areas"],
          ["combinations", "Combinations"],
          ["blocks", "Blocks & Maintenance"],
          ["weekly-schedule", "Weekly Schedule"],
          ["calendar", "Calendar & Overrides"],
          ["booking-rules", "Booking Rules"],
          ["booking-settings", "Booking Settings"],
          ["time-slots", "Slot Occupancy"],
          ["qr-codes", "QR Code Management"],
        ]),
      },
      // HIDDEN (2026-12-02): Delivery Management. Uncomment to restore.
      // {
      //   id: "delivery",
      //   label: "Delivery Management",
      //   icon: Truck,
      //   path: "/delivery",
      //   description: "Assign drivers and monitor active delivery jobs.",
      //   children: children("/delivery", [
      //     ["orders", "Delivery Orders"],
      //     ["drivers", "Driver Management"],
      //     ["assignments", "Driver Assignments"],
      //   ]),
      // },
    ],
  },
  {
    id: "management",
    label: "Restaurant Management",
    order: 3,
    items: [
      // HIDDEN (2026-12-02): Branch Management. Uncomment to restore.
      // {
      //   id: "branches",
      //   label: "Branch Management",
      //   icon: Store,
      //   path: "/branches",
      //   description: "Restaurant locations, branch configuration and operating hours.",
      //   children: children("/branches", [
      //     ["all", "All Branches"],
      //     ["settings", "Branch Settings"],
      //   ]),
      // },
      {
        id: "menu",
        label: "Menu Management",
        icon: UtensilsCrossed,
        path: "/menu",
        description: "Food categories, products, modifiers and branch-wise pricing.",
        children: children("/menu", [
          ["categories", "Categories"],
          ["products", "Products"],
          ["modifiers", "Add-ons & Modifiers"],
          ["branch-pricing", "Branch Pricing"],
          ["availability", "Product Availability"],
        ]),
      },
      {
        id: "inventory",
        label: "Inventory & Stock",
        icon: Boxes,
        path: "/inventory",
        description: "Stock levels, purchasing, suppliers and stock movements.",
        children: children("/inventory", [
          ["items", "Inventory Items"],
          ["stock-in", "Stock In"],
          ["stock-out", "Stock Out"],
          ["categories", "Categories"],
          ["suppliers", "Suppliers"],
          // Built or planned, hidden from the menu for now (owner, 2026-12-02).
          ["batches", "Batch Management", HIDDEN],
          ["movements", "Stock Movements", HIDDEN],
          ["purchase-orders", "Purchase Orders", HIDDEN],
          ["transfers", "Stock Transfers", HIDDEN],
        ]),
      },
      {
        id: "wastage",
        label: "Expiry & Wastage",
        icon: Recycle,
        path: "/wastage",
        description: "Expiry alerts, stocktakes and wastage logging.",
        children: children("/wastage", [
          ["expiry-alerts", "Expiry Alerts"],
          ["stocktake", "Stocktake", HIDDEN],
          ["logs", "Wastage Logs"],
        ]),
      },
      // HIDDEN (2026-12-02): Employee Management. Uncomment to restore.
      // {
      //   id: "employees",
      //   label: "Employee Management",
      //   icon: UserRound,
      //   path: "/employees",
      //   description: "Staff profiles, shifts and attendance.",
      //   children: children("/employees", [
      //     ["all", "Employees"],
      //     ["shifts", "Shift Scheduling"],
      //     ["attendance", "Attendance"],
      //   ]),
      // },
      // HIDDEN (2026-12-02): Customers & Feedback. Uncomment to restore.
      // {
      //   id: "customers",
      //   label: "Customers & Feedback",
      //   icon: Contact,
      //   path: "/customers",
      //   description: "Customer profiles, visit history, ratings and feedback.",
      //   children: children("/customers", [
      //     ["all", "Customers"],
      //     ["guest-history", "Guest History"],
      //     ["feedback", "Reviews & Feedback"],
      //   ]),
      // },
    ],
  },
  {
    id: "business",
    label: "Business Management",
    order: 4,
    items: [
      // HIDDEN (2026-12-02): Financial Management. Uncomment to restore.
      // {
      //   id: "finance",
      //   label: "Financial Management",
      //   icon: Wallet,
      //   path: "/finance",
      //   description: "Transactions, refunds, expenses and financial ledger entries.",
      //   children: children("/finance", [
      //     ["transactions", "Transactions"],
      //     ["refunds", "Refunds"],
      //     ["expenses", "Expenses"],
      //     ["ledger", "Financial Ledger"],
      //   ]),
      // },
      {
        id: "reports",
        label: "Reports & Analytics",
        icon: ChartColumn,
        path: "/reports",
        description: "Business performance across sales, operations and inventory.",
        // Only the built inventory reports are shown; the rest stay hidden until built.
        children: children("/reports", [
          ["inventory", "Inventory Report"],
          ["wastage", "Wastage Report"],
          ["sales", "Sales Reports", HIDDEN],
          ["orders", "Order Reports", HIDDEN],
          ["reservations", "Reservation Reports", HIDDEN],
          ["branches", "Branch Performance", HIDDEN],
          ["financial", "Financial Reports", HIDDEN],
        ]),
      },
      // HIDDEN (2026-12-02): Marketing & Promotions. Uncomment to restore.
      // {
      //   id: "marketing",
      //   label: "Marketing & Promotions",
      //   icon: Megaphone,
      //   path: "/marketing",
      //   description: "Campaigns, discount codes, banners and customer offers.",
      //   children: children("/marketing", [
      //     ["offers", "Offers"],
      //     ["coupons", "Coupons"],
      //     ["banners", "Promotional Banners"],
      //   ]),
      // },
    ],
  },
  {
    id: "administration",
    label: "Administration",
    order: 5,
    items: [
      {
        id: "users",
        label: "Users & Permissions",
        icon: ShieldCheck,
        path: "/users",
        description: "Portal access with role-based permissions and branch assignments.",
        children: children("/users", [
          ["admins", "Admin Users"],
          ["roles", "Roles"],
          ["permissions", "Permissions"],
        ]),
      },
      {
        id: "settings",
        label: "Settings",
        icon: Settings,
        path: "/settings",
        description: "Business rules, integrations, notifications and branch defaults.",
        children: children("/settings", [
          ["general", "General Settings"],
          ["business", "Business Configuration"],
          ["notifications", "Notification Settings"],
          ["integrations", "Integrations"],
        ]),
      },
      {
        id: "audit-logs",
        label: "Audit Logs",
        icon: ScrollText,
        path: "/audit-logs",
        description: "Administrative actions and security-related activity.",
      },
    ],
  },
];

export const navSections: readonly NavSection[] = [...sections].sort((a, b) => a.order - b.order);

export interface NavTrail {
  section: NavSection;
  item: NavItem;
  child?: NavChild;
}

/** Resolves the section / module / page for a pathname (used by breadcrumbs). */
export function findNavTrail(pathname: string): NavTrail | undefined {
  const normalised = pathname.length > 1 ? pathname.replace(/\/+$/, "") : pathname;
  for (const section of navSections) {
    for (const item of section.items) {
      const child = item.children?.find((c) => c.path === normalised);
      if (child) return { section, item, child };
      if (item.path === normalised) return { section, item };
    }
  }
  return undefined;
}

export function isPathInItem(pathname: string, item: NavItem): boolean {
  if (item.path === "/") return pathname === "/";
  return pathname === item.path || pathname.startsWith(`${item.path}/`);
}
