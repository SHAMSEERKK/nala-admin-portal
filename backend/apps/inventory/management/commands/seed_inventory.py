"""Development data for the inventory module (never runs in production).

    python manage.py seed_inventory          # catalogue + stock for every seeded branch
    python manage.py seed_inventory --reset  # wipe the branches' stock first (dev only)

Everything goes through the real services, so the ledger, valuations and reports are
consistent. Each branch gets a mix worth looking at: batches expiring soon, an expired
batch written off automatically as waste, low and out-of-stock items, past usage and waste.
Idempotent: the catalogue is matched by name and branches that already hold stock are
skipped unless --reset is given.
"""

from datetime import timedelta
from decimal import Decimal

from django.conf import settings
from django.core.management.base import BaseCommand, CommandError
from django.db import transaction

from apps.branches.models import Branch
from apps.inventory.models import (
    BranchItemSetting,
    InventoryCategory,
    InventoryItem,
    StockBatch,
    StockMovement,
    Stocktake,
    StockTransaction,
    Supplier,
    TransactionKind,
)
from apps.inventory.services import stock
from apps.inventory.services.common import branch_today

CATEGORIES = [
    "Vegetables",
    "Dairy",
    "Meat & Poultry",
    "Seafood",
    "Grains & Pulses",
    "Spices & Herbs",
    "Oils & Essentials",
    "Bakery",
    "Beverages",
]

# Fictional suppliers (name, contact, phone, email).
SUPPLIERS = [
    ("Cotswold Fresh Produce", "Hannah Price", "01452 000 101", "orders@cotswold-produce.test"),
    ("Surrey Hills Dairy", "Tom Ellis", "01737 000 202", "sales@surreyhillsdairy.test"),
    ("Severn Butchers", "Raj Patel", "01452 000 303", "trade@severnbutchers.test"),
    ("Harbour Fish Market", "Mia Collins", "01737 000 404", "fish@harbourmarket.test"),
    ("Spice Route Wholesale", "Imran Shah", "020 0000 0505", "accounts@spiceroute.test"),
]

# name, category, unit, unit cost, validity days, reorder, par, supplier index
ITEMS = [
    ("Tomato", 0, "kg", "1.80", 5, "5", "15", 0),
    ("Red onion", 0, "kg", "0.95", 14, "5", "20", 0),
    ("Spinach", 0, "kg", "3.20", 3, "2", "6", 0),
    ("Fresh coriander", 5, "bunch", "0.60", 3, "4", "12", 0),
    ("Whole milk", 1, "l", "1.05", 5, "8", "24", 1),
    ("Double cream", 1, "l", "3.40", 7, "2", "8", 1),
    ("Paneer", 1, "kg", "9.50", 6, "2", "6", 1),
    ("Butter", 1, "kg", "7.20", 30, "2", "6", 1),
    ("Chicken thigh", 2, "kg", "6.80", 3, "5", "15", 2),
    ("Lamb shoulder", 2, "kg", "12.50", 4, "3", "8", 2),
    ("King prawns", 3, "kg", "16.00", 2, "1", "4", 3),
    ("Basmati rice", 4, "kg", "2.10", 365, "20", "60", 4),
    ("Chickpeas (dried)", 4, "kg", "1.60", 365, "5", "15", 4),
    ("Garam masala", 5, "kg", "14.00", 180, "0.5", "2", 4),
    ("Rapeseed oil", 6, "l", "2.30", 365, "10", "30", 4),
    ("Sea salt", 6, "kg", "0.90", None, "2", "6", 4),
    ("Plain flour", 7, "kg", "0.85", 180, "10", "30", 4),
    ("Mango pulp", 8, "can", "2.75", 365, "6", "24", 4),
]

# Branch scale factor (Redhill is a little busier).
SCALE = {"RED": Decimal("1.0"), "GLO": Decimal("0.8")}


def D(value) -> Decimal:
    return Decimal(str(value))


class Command(BaseCommand):
    help = "Seed development inventory data (catalogue, suppliers, stock, usage and waste)."

    def add_arguments(self, parser):
        parser.add_argument("--reset", action="store_true", help="Wipe branch stock first.")

    def handle(self, *args, **options):
        if settings.ENVIRONMENT == "production":
            raise CommandError("seed_inventory is a development tool and cannot run in production.")
        branches = list(Branch.objects.active().filter(code__in=SCALE))
        if not branches:
            raise CommandError("Run seed_branches first.")
        items = self.catalogue()
        for branch in branches:
            with transaction.atomic():
                if options["reset"]:
                    self.reset(branch)
                if StockBatch.objects.filter(branch=branch).exists():
                    self.stdout.write(f"{branch.code}: already has stock, skipped.")
                    continue
                self.stock(branch, items)
                self.stdout.write(self.style.SUCCESS(f"{branch.code}: inventory seeded."))

    def catalogue(self) -> dict[str, InventoryItem]:
        cats = []
        for order, name in enumerate(CATEGORIES):
            cat, _ = InventoryCategory.objects.get_or_create(
                name=name, archived_at__isnull=True, defaults={"display_order": order}
            )
            cats.append(cat)
        sups = []
        for name, contact, phone, email in SUPPLIERS:
            sup, _ = Supplier.objects.get_or_create(
                name=name,
                archived_at__isnull=True,
                defaults={"contact_name": contact, "phone": phone, "email": email},
            )
            sups.append(sup)
        items = {}
        for name, cat, unit, cost, validity, _reorder, _par, sup in ITEMS:
            item, _ = InventoryItem.objects.get_or_create(
                name=name,
                archived_at__isnull=True,
                defaults={
                    "category": cats[cat],
                    "unit": unit,
                    "default_unit_cost": D(cost),
                    "default_validity_days": validity,
                    "default_supplier": sups[sup],
                },
            )
            items[name] = item
        return items

    def reset(self, branch: Branch) -> None:
        StockMovement.objects.filter(branch=branch).delete()
        StockTransaction.objects.filter(branch=branch).delete()
        Stocktake.objects.filter(branch=branch).delete()
        StockBatch.objects.filter(branch=branch).delete()
        BranchItemSetting.objects.filter(branch=branch).delete()

    def stock(self, branch: Branch, items: dict[str, InventoryItem]) -> None:
        today = branch_today(branch)
        scale = SCALE[branch.code]

        def receive(name, quantity, *, ago=0, validity=stock.UNSET, cost=None):
            item = items[name]
            return stock.receive_stock(
                branch,
                None,
                item=item,
                quantity=(D(quantity) * scale).quantize(D("0.001")),
                unit_cost=D(cost) if cost else item.default_unit_cost,
                received_on=today - timedelta(days=ago),
                validity_days=validity,
                supplier=item.default_supplier,
                invoice_number=f"INV-{today:%y%m}{len(name):02d}",
            )

        def out(kind, name, quantity, *, ago=0, reason="kitchen", remarks=""):
            stock.record_stock_out(
                branch,
                None,
                kind=kind,
                item=items[name],
                quantity=(D(quantity) * scale).quantize(D("0.001")),
                reason=reason,
                business_date=today - timedelta(days=ago),
                remarks=remarks,
            )

        for name, _cat, _unit, _cost, _validity, reorder, par, _sup in ITEMS:
            BranchItemSetting.objects.create(
                branch=branch, item=items[name], reorder_level=D(reorder), par_level=D(par)
            )

        # Healthy long-life stock.
        receive("Basmati rice", 50, ago=10)
        receive("Chickpeas (dried)", 12, ago=10)
        receive("Garam masala", "1.5", ago=20)
        receive("Rapeseed oil", 25, ago=8)
        receive("Sea salt", 5, ago=30, validity=None)
        receive("Plain flour", 25, ago=6)
        receive("Mango pulp", 20, ago=12)
        receive("Butter", 5, ago=6)
        receive("Red onion", 18, ago=3)
        receive("Whole milk", 20, ago=1)
        receive("Paneer", 5, ago=2)
        receive("Lamb shoulder", 6, ago=1)

        # Tomatoes: an older batch expiring tomorrow plus a fresh one.
        receive("Tomato", 8, ago=4)
        receive("Tomato", 10, ago=0)
        # Chicken: expires tomorrow. Coriander: fresh today.
        receive("Chicken thigh", 12, ago=2)
        receive("Fresh coriander", 10, ago=0)
        # Double cream ends up low; king prawns run out.
        receive("Double cream", 6, ago=3)
        receive("King prawns", 3, ago=1)
        # Spinach expired yesterday: what was left is written off automatically as waste.
        spinach = receive("Spinach", 4, ago=1)
        stock.update_batch(branch, None, spinach, received_on=today - timedelta(days=4))

        # Usage over the past days.
        for ago, qty in ((9, 6), (6, 5), (3, 6)):
            out(TransactionKind.USAGE, "Basmati rice", qty, ago=ago)
        out(TransactionKind.USAGE, "Rapeseed oil", 6, ago=4)
        out(TransactionKind.USAGE, "Plain flour", 7, ago=2)
        out(TransactionKind.USAGE, "Red onion", 6, ago=1)
        out(TransactionKind.USAGE, "Tomato", 3, ago=1)
        out(TransactionKind.USAGE, "Chicken thigh", 4, ago=1)
        out(TransactionKind.USAGE, "Double cream", "4.5", ago=1)
        out(TransactionKind.USAGE, "King prawns", 3, ago=0)
        out(TransactionKind.USAGE, "Whole milk", 6, ago=0)
        out(TransactionKind.USAGE, "Butter", 1, ago=1, reason="staff_meal")

        # Waste history.
        out(TransactionKind.WASTE, "Tomato", "1.2", ago=1, reason="spoiled", remarks="Soft, split")
        out(TransactionKind.WASTE, "Paneer", "0.5", ago=1, reason="dropped", remarks="Tray dropped")
        out(TransactionKind.WASTE, "Chicken thigh", 1, ago=0, reason="overcooked")
        out(TransactionKind.WASTE, "Whole milk", 2, ago=0, reason="damaged", remarks="Split carton")

        stock.expire_due_batches(branch)
