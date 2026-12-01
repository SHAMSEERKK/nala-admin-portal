"""Load the NALA menu into each branch (idempotent).

The data is the restaurant's printed menu, exported from the website (seed_menu.json):
15 courses, 100 dishes, prices, Veg/Vegan marks, chillies and options (Chicken / Mutton).
A branch that already has a menu is left alone unless --reset is given (development only).
"""

import json
from decimal import Decimal
from pathlib import Path

from django.conf import settings
from django.core.management.base import BaseCommand, CommandError
from django.db import transaction

from apps.branches.models import Branch
from apps.menu.models import MenuCategory, MenuItem, MenuItemVariant

DATA = Path(__file__).resolve().parents[2] / "seed_menu.json"


class Command(BaseCommand):
    help = "Load the NALA menu into each branch (or --branch CODE). Idempotent."

    def add_arguments(self, parser):
        parser.add_argument("--branch", help="Branch code, e.g. RED (default: every branch).")
        parser.add_argument(
            "--reset",
            action="store_true",
            help="Delete the branch's menu first (development only; orders keep snapshots).",
        )

    def handle(self, *args, branch=None, reset=False, **options):
        if reset and settings.ENVIRONMENT == "production":
            raise CommandError("--reset is not allowed in production.")
        courses = json.loads(DATA.read_text(encoding="utf-8"))
        branches = Branch.objects.active()
        if branch:
            branches = branches.filter(code__iexact=branch)
            if not branches.exists():
                raise CommandError(f"No active branch with code {branch!r}.")
        for b in branches:
            with transaction.atomic():
                if reset:
                    MenuItem.objects.filter(branch=b).delete()
                    MenuCategory.objects.filter(branch=b).delete()
                if MenuCategory.objects.filter(branch=b).exists():
                    self.stdout.write(f"{b.name}: already has a menu, skipped (use --reset).")
                    continue
                count = self._load(b, courses)
            self.stdout.write(self.style.SUCCESS(f"{b.name}: {count} products loaded."))

    def _load(self, branch: Branch, courses: list[dict]) -> int:
        count = 0
        for c_index, course in enumerate(courses):
            category = MenuCategory.objects.create(
                branch=branch, name=course["name"], display_order=c_index
            )
            for d_index, dish in enumerate(course["dishes"]):
                choices = dish["choices"]
                price = (
                    Decimal(str(dish["price"]))
                    if dish["price"] is not None
                    else min(Decimal(str(c["price"])) for c in choices)
                )
                item = MenuItem.objects.create(
                    branch=branch,
                    category=category,
                    name=dish["name"],
                    description=dish["description"],
                    price=price,
                    diet=dish["diet"],
                    spice=dish["spice"],
                    display_order=d_index,
                )
                for v_index, choice in enumerate(choices):
                    MenuItemVariant.objects.create(
                        item=item,
                        name=choice["choice"],
                        price=Decimal(str(choice["price"])),
                        display_order=v_index,
                    )
                count += 1
        return count
