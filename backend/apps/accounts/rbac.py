"""The permission catalogue: the only list of what staff can be allowed to do.

Codes are ``<module>.<action>`` and are what views name in ``required_permissions``. Only
functionality that exists is listed. See docs/architecture/rbac.md.
"""

from dataclasses import dataclass


@dataclass(frozen=True)
class Permission:
    code: str
    label: str
    description: str = ""
    #: Codes this one is useless without; added automatically when a role is saved.
    requires: tuple[str, ...] = ()
    #: Affects every branch, so only all-branch roles may hold it.
    central: bool = False


@dataclass(frozen=True)
class Module:
    key: str
    label: str
    permissions: tuple[Permission, ...]


P = Permission
ORDERS = ("orders.view_orders",)
TABLES = ("dining.view_tables",)
BOOKINGS = ("dining.view_reservations",)
MENU = ("menu.view_menu",)
STOCK = ("inventory.view_inventory",)
EVENTS = ("events.view_events",)

CATALOGUE: tuple[Module, ...] = (
    Module(
        "dashboard",
        "Dashboard",
        (
            P("dashboard.view_dashboard", "View dashboard"),
            P(
                "dashboard.view_sales",
                "View sales figures",
                "Today's revenue and order value.",
                ("dashboard.view_dashboard",),
            ),
        ),
    ),
    Module(
        "orders",
        "Online orders",
        (
            P("orders.view_orders", "View orders", "Items, notes and progress."),
            P(
                "orders.view_order_customers",
                "View customer details",
                "Phone, email and delivery address.",
                ORDERS,
            ),
            P("orders.view_order_amounts", "View amounts", "Prices, fees and totals.", ORDERS),
            P("orders.accept_orders", "Accept or reject", "New orders.", ORDERS),
            P("orders.update_preparation", "Kitchen steps", "Mark preparing and ready.", ORDERS),
            P("orders.dispatch_orders", "Dispatch and deliver", "", ORDERS),
            P("orders.cancel_orders", "Cancel orders", "After they were accepted.", ORDERS),
            P(
                "orders.edit_orders",
                "Staff notes and guest emails",
                "Edit notes, resend the confirmation, switch off a tracking link.",
                ORDERS,
            ),
            P(
                "orders.manage_order_settings",
                "Delivery settings",
                "Pause ordering, delivery fee, minimum order.",
                ORDERS,
            ),
        ),
    ),
    Module(
        "reservations",
        "Reservations",
        (
            P("dining.view_reservations", "View reservations", "", TABLES),
            P("dining.create_reservations", "Create and edit", "Bookings and walk-ins.", BOOKINGS),
            P(
                "dining.confirm_reservations",
                "Run the booking",
                "Approve, reject, check in, complete, overbook.",
                BOOKINGS,
            ),
            P("dining.cancel_reservations", "Cancel and no-show", "", BOOKINGS),
            P("dining.reassign_reservations", "Change tables", "", BOOKINGS),
            P("dining.reschedule_reservations", "Reschedule and extend", "", BOOKINGS),
        ),
    ),
    Module(
        "tables",
        "Tables & schedule",
        (
            P("dining.view_tables", "View tables and schedule"),
            P("dining.manage_tables", "Create and edit", "Tables, areas, floor plan.", TABLES),
            P("dining.archive_tables", "Deactivate and archive", "", TABLES),
            P("dining.manage_combinations", "Manage combinations", "", TABLES),
            P("dining.manage_blocks", "Block tables", "Maintenance and holds.", TABLES),
            P(
                "dining.manage_booking_settings",
                "Hours and booking rules",
                "Weekly schedule, closures, rules, settings.",
                TABLES,
            ),
        ),
    ),
    Module(
        "events",
        "Events",
        (
            P("events.view_events", "View events and bookings"),
            P(
                "events.manage_events",
                "Create and edit events",
                "Details, photos, tickets and publishing.",
                EVENTS,
            ),
            P(
                "events.manage_event_bookings",
                "Manage event bookings",
                "Add, confirm, change and cancel bookings.",
                EVENTS,
            ),
        ),
    ),
    Module(
        "menu",
        "Menu",
        (
            P("menu.view_menu", "View menu"),
            P("menu.update_availability", "Mark sold out / available", "", MENU),
            P(
                "menu.manage_menu",
                "Create and edit",
                "Categories, products, prices, photos.",
                (*MENU, "menu.update_availability"),
            ),
            P("menu.delete_menu", "Delete", "Categories and products.", MENU),
        ),
    ),
    Module(
        "inventory",
        "Inventory & wastage",
        (
            P("inventory.view_inventory", "View stock"),
            P("inventory.receive_stock", "Receive stock", "Add, edit and void batches.", STOCK),
            P("inventory.record_usage", "Record usage", "", STOCK),
            P("inventory.record_waste", "Record waste", "", STOCK),
            P("inventory.adjust_stock", "Adjust and void", "Corrections.", STOCK),
            P("inventory.manage_stocktakes", "Run stocktakes", "", STOCK),
            P(
                "inventory.manage_catalogue",
                "Manage items and suppliers",
                "This list is shared: changes show at every branch.",
                STOCK,
            ),
            P("inventory.view_inventory_reports", "View and export reports", "", STOCK),
            P("inventory.manage_inventory_settings", "Inventory settings", "", STOCK),
        ),
    ),
    Module(
        "settings",
        "Branch settings",
        (
            P("branches.view_profile", "View contact details"),
            P(
                "branches.manage_profile",
                "Edit contact details",
                "Phone, email and address on the website.",
                ("branches.view_profile",),
            ),
        ),
    ),
    Module(
        "staff",
        "Staff",
        (
            P("staff.view_staff", "View staff"),
            P(
                "staff.manage_staff",
                "Create, edit and assign roles",
                "Only roles no stronger than their own.",
                ("staff.view_staff",),
            ),
            P("staff.deactivate_staff", "Activate and deactivate", "", ("staff.manage_staff",)),
        ),
    ),
    Module(
        "roles",
        "Roles",
        (
            P("roles.view_roles", "View roles"),
            P(
                "roles.manage_roles",
                "Create, edit and delete",
                "Roles are shared by all branches.",
                ("roles.view_roles",),
                central=True,
            ),
        ),
    ),
    Module("audit", "Audit log", (P("audit.view_audit_log", "View audit log"),)),
)

PERMISSIONS: dict[str, Permission] = {p.code: p for m in CATALOGUE for p in m.permissions}
ALL_CODES: frozenset[str] = frozenset(PERMISSIONS)

#: Roles holding any of these can act on other staff, so only someone who manages staff for
#: every branch may grant or revoke them.
MANAGES_PEOPLE = frozenset({"staff.manage_staff", "staff.deactivate_staff", "roles.manage_roles"})


def with_requirements(codes) -> set[str]:
    """``codes`` plus everything they require, recursively."""
    result: set[str] = set()
    pending = list(codes)
    while pending:
        code = pending.pop()
        if code not in result:
            result.add(code)
            pending.extend(PERMISSIONS[code].requires)
    return result


@dataclass(frozen=True)
class DefaultRole:
    code: str
    name: str
    description: str
    permissions: tuple[str, ...] = ()
    scope: str = "branch"
    grants_all: bool = False


_STOCK_ALL = tuple(sorted(c for c in ALL_CODES if c.startswith("inventory.")))
_BOOKINGS_ALL = tuple(
    sorted(c for c in ALL_CODES if c.startswith("dining.") and c.endswith("_reservations"))
)

#: Created once (migration 0004 / ``seed_roles``); owners can then edit all but Owner.
DEFAULT_ROLES: tuple[DefaultRole, ...] = (
    DefaultRole(
        "owner",
        "Owner",
        "Full access to every branch, staff and roles.",
        scope="all",
        grants_all=True,
    ),
    DefaultRole(
        "branch-manager",
        "Branch Manager",
        "Runs one branch: orders, bookings, menu, stock, settings and its staff.",
        tuple(sorted(ALL_CODES - {"roles.manage_roles"})),
    ),
    DefaultRole(
        "order-desk",
        "Order Desk / Cashier",
        "Accepts, dispatches and cancels online orders and talks to customers.",
        (
            "dashboard.view_dashboard",
            "orders.view_order_customers",
            "orders.view_order_amounts",
            "orders.accept_orders",
            "orders.dispatch_orders",
            "orders.cancel_orders",
            "orders.edit_orders",
            "menu.view_menu",
        ),
    ),
    DefaultRole(
        "kitchen",
        "Kitchen",
        "Prepares orders, marks dishes sold out and records stock used or wasted.",
        (
            "orders.update_preparation",
            "menu.update_availability",
            "inventory.record_usage",
            "inventory.record_waste",
        ),
    ),
    DefaultRole(
        "reservations-host",
        "Reservations Host",
        "Handles bookings, event bookings, walk-ins and table blocks.",
        (
            "dashboard.view_dashboard",
            "dining.manage_blocks",
            *_BOOKINGS_ALL,
            "events.manage_event_bookings",
        ),
    ),
    DefaultRole(
        "waiter",
        "Waiter",
        "Sees tables, bookings and orders, seats walk-ins and checks guests in and out.",
        (
            "dashboard.view_dashboard",
            "dining.create_reservations",
            "dining.confirm_reservations",
            "orders.view_orders",
            "menu.view_menu",
        ),
    ),
    DefaultRole(
        "menu-manager",
        "Menu Manager",
        "Maintains categories, products, photos and prices.",
        ("menu.manage_menu", "menu.delete_menu"),
    ),
    DefaultRole(
        "inventory-manager",
        "Inventory Manager",
        "Stock, suppliers, stocktakes, wastage and reports.",
        _STOCK_ALL,
    ),
)


def create_default_roles(role_model, permission_model) -> list[str]:
    """Create any default role that doesn't exist yet (never changes existing ones).
    Takes the models so the migration can pass its historical versions."""
    created = []
    for default in DEFAULT_ROLES:
        role, new = role_model.objects.get_or_create(
            code=default.code,
            defaults={
                "name": default.name,
                "description": default.description,
                "scope": default.scope,
                "grants_all": default.grants_all,
                "is_system": True,
            },
        )
        if new:
            permission_model.objects.bulk_create(
                permission_model(role=role, code=c)
                for c in sorted(with_requirements(default.permissions))
            )
            created.append(default.name)
    return created
