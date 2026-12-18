/**
 * Central navigation configuration: the single source for the sidebar, routes,
 * breadcrumbs, placeholder pages and dashboard quick links.
 *
 * Reconciled from the admin prototype (my docs/rms_admin_panel.html), the V2 functional
 * spec and the Phase 2 brief. Differences from the brief are listed in
 * docs/architecture/admin-auth.md ("Navigation decisions").
 *
 * `permission` is what a page needs (at the active branch). It drives the sidebar, the quick
 * links and the route guard, so the three can't disagree. A child without its own uses the
 * module's.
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

import type { Permission } from "@/config/permissions";

export interface NavChild {
  id: string;
  label: string;
  path: string;
  /**
   * Kept for later use: left out of the sidebar and module page lists, but the route
   * still exists (bookmarks and tests keep working). Remove the flag to show it again.
   */
  hidden?: boolean;
  /** Overrides the module's permission for this page. */
  permission?: Permission;
}

export interface NavItem {
  id: string;
  label: string;
  icon: LucideIcon;
  path: string;
  description: string;
  children?: NavChild[];
  permission: Permission;
}

export interface NavSection {
  id: string;
  label: string;
  order: number;
  items: NavItem[];
}

function children(
  base: string,
  entries: [id: string, label: string, options?: { hidden?: boolean; permission?: Permission }][],
): NavChild[] {
  return entries.map(([id, label, options]) => ({
    id,
    label,
    path: `${base}/${id}`,
    ...options,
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
        permission: "dashboard.view_dashboard",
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
        permission: "orders.view_orders",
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
          ["offers", "Offers", { permission: "orders.manage_order_settings" }],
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
        permission: "dining.view_reservations",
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
        permission: "events.view_events",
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
        permission: "dining.view_tables",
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
          ["weekly-schedule", "Weekly Schedule", { permission: "dining.manage_booking_settings" }],
          ["calendar", "Calendar & Overrides"],
          ["booking-rules", "Booking Rules", { permission: "dining.manage_booking_settings" }],
          [
            "booking-settings",
            "Booking Settings",
            { permission: "dining.manage_booking_settings" },
          ],
          ["time-slots", "Slot Occupancy", { permission: "dining.view_reservations" }],
          ["qr-codes", "QR Code Management", { permission: "dining.manage_tables" }],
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
        permission: "menu.view_menu",
        label: "Menu Management",
        icon: UtensilsCrossed,
        path: "/menu",
        description: "Food categories, products, modifiers and branch-wise pricing.",
        children: children("/menu", [
          ["categories", "Categories"],
          ["products", "Products"],
          ["modifiers", "Add-ons & Modifiers", { permission: "menu.manage_menu" }],
          ["branch-pricing", "Branch Pricing", { permission: "menu.manage_menu" }],
          ["availability", "Product Availability"],
        ]),
      },
      {
        id: "inventory",
        permission: "inventory.view_inventory",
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
        permission: "inventory.view_inventory",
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
        permission: "inventory.view_inventory_reports",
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
        permission: "staff.view_staff",
        label: "Users & Permissions",
        icon: ShieldCheck,
        path: "/users",
        description: "Portal access with role-based permissions and branch assignments.",
        children: children("/users", [
          ["admins", "Staff"],
          ["roles", "Roles", { permission: "roles.view_roles" }],
          ["permissions", "Permissions", { permission: "roles.view_roles" }],
        ]),
      },
      {
        id: "settings",
        permission: "branches.view_profile",
        label: "Settings",
        icon: Settings,
        path: "/settings",
        description: "Business rules, integrations, notifications and branch defaults.",
        children: children("/settings", [
          ["general", "General Settings"],
          ["business", "Business Configuration", { permission: "branches.manage_profile" }],
          ["notifications", "Notification Settings", { permission: "branches.manage_profile" }],
          ["integrations", "Integrations", { permission: "branches.manage_profile" }],
        ]),
      },
      {
        id: "audit-logs",
        permission: "audit.view_audit_log",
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

/** The permission a page needs; undefined for unknown addresses and module addresses. */
export function pagePermission(pathname: string): Permission | undefined {
  const trail = findNavTrail(pathname);
  if (!trail) return undefined;
  if (trail.child) return trail.child.permission ?? trail.item.permission;
  // "/orders" only forwards to its first allowed page, which is checked itself.
  return trail.item.children ? undefined : trail.item.permission;
}

/** The menu for someone's permissions: only pages they may open, no empty groups. */
export function allowedSections(can: (permission: Permission) => boolean): NavSection[] {
  return navSections
    .map((section) => ({
      ...section,
      items: section.items.flatMap((item): NavItem[] => {
        if (!item.children) return can(item.permission) ? [item] : [];
        const allowed = visibleChildren(item).filter((c) => can(c.permission ?? item.permission));
        return allowed.length > 0 ? [{ ...item, children: allowed }] : [];
      }),
    }))
    .filter((section) => section.items.length > 0);
}

/** Where to send someone who can't open the dashboard; null when they have no pages. */
export function firstAllowedPath(can: (permission: Permission) => boolean): string | null {
  const item = allowedSections(can)[0]?.items[0];
  return item ? (item.children?.[0]?.path ?? item.path) : null;
}
