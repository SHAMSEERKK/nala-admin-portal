"""Development data for the dining module (never runs in production).

    python manage.py seed_dining                      # sections, tables, combos, hours
    python manage.py seed_dining --with-reservations  # plus sample bookings for today/tomorrow

Idempotent: branches that already have tables are skipped (use --reset to wipe dining
data for the seeded branches first; development only).
"""

from datetime import time, timedelta

from django.conf import settings
from django.core.management.base import BaseCommand, CommandError
from django.db import transaction

from apps.branches.models import Branch
from apps.core.exceptions import DomainError
from apps.dining.models import (
    OperatingPeriod,
    Reservation,
    RestaurantTable,
    SpecialOperatingDay,
    TableBlock,
    TableCombination,
    TableSection,
)
from apps.dining.services import reservations as res_svc
from apps.dining.services.management import save_combination
from apps.dining.services.schedule import branch_tz, get_settings, local_datetime, now

# Lunch + dinner Mon-Thu, late dinner (past midnight) Fri-Sat, all-day Sunday.
HOURS = [
    *[(d, time(12), time(15)) for d in range(0, 4)],
    *[(d, time(18), time(22, 30)) for d in range(0, 4)],
    *[(d, time(12), time(15)) for d in (4, 5)],
    *[(d, time(18), time(1)) for d in (4, 5)],
    (6, time(12), time(21)),
]

LAYOUTS = {
    "RED": {
        "sections": ["Indoor", "Outdoor terrace", "Family area", "Private dining"],
        "tables": [
            # code, section, min, max, shape, x, y
            ("T1", 0, 1, 2, "round", 120, 140),
            ("T2", 0, 1, 2, "round", 260, 140),
            ("T3", 0, 2, 4, "square", 400, 140),
            ("T4", 0, 2, 4, "square", 540, 140),
            ("T5", 0, 4, 6, "rectangle", 160, 320),
            ("T6", 0, 4, 6, "rectangle", 380, 320),
            ("O1", 1, 1, 4, "round", 120, 520),
            ("O2", 1, 1, 4, "round", 280, 520),
            ("F1", 2, 4, 8, "rectangle", 720, 160),
            ("F2", 2, 2, 4, "booth", 720, 340),
            ("P1", 3, 6, 12, "oval", 760, 560),
        ],
        "combinations": [
            ("T1 + T2", ["T1", "T2"], 4, 3),
            ("T3 + T4", ["T3", "T4"], 8, 5),
            ("T5 + T6", ["T5", "T6"], 12, 8),
        ],
    },
    "GLO": {
        "sections": ["Indoor", "Rooftop", "VIP area"],
        "tables": [
            ("A1", 0, 1, 2, "round", 140, 160),
            ("A2", 0, 1, 2, "round", 280, 160),
            ("A3", 0, 2, 4, "square", 420, 160),
            ("A4", 0, 2, 4, "square", 560, 160),
            ("A5", 0, 4, 8, "rectangle", 300, 360),
            ("R1", 1, 2, 4, "round", 160, 560),
            ("R2", 1, 2, 4, "round", 320, 560),
            ("R3", 1, 4, 6, "rectangle", 500, 560),
            ("V1", 2, 2, 6, "booth", 760, 200),
            ("V2", 2, 6, 10, "oval", 760, 440),
        ],
        "combinations": [
            ("A1 + A2", ["A1", "A2"], 4, 3),
            ("A3 + A4", ["A3", "A4"], 8, 5),
            ("R1 + R2", ["R1", "R2"], 8, 5),
        ],
    },
}

GUESTS = [
    "Olivia Martin",
    "James Patel",
    "Amelia Hughes",
    "Noah Williams",
    "Isla Thompson",
    "Arjun Mehta",
    "Sophie Clarke",
    "Harry Evans",
]


class Command(BaseCommand):
    help = "Seed development dining data (sections, tables, combinations, hours)."

    def add_arguments(self, parser):
        parser.add_argument("--with-reservations", action="store_true")
        parser.add_argument(
            "--reset", action="store_true", help="Delete dining data for seeded branches first."
        )

    def handle(self, *args, **options):
        if settings.ENVIRONMENT == "production":
            raise CommandError("seed_dining is a development tool and cannot run in production.")
        for code, layout in LAYOUTS.items():
            branch = Branch.objects.filter(code=code).first()
            if branch is None:
                self.stdout.write(f"Branch {code} not found; run seed_branches first. Skipped.")
                continue
            with transaction.atomic():
                if options["reset"]:
                    self._reset(branch)
                if RestaurantTable.objects.filter(branch=branch).exists():
                    self.stdout.write(
                        f"{branch.name}: tables already exist; skipped (use --reset)."
                    )
                else:
                    self._seed_branch(branch, layout)
                    self.stdout.write(
                        self.style.SUCCESS(f"{branch.name}: seeded tables, combinations and hours.")
                    )
            if options["with_reservations"]:
                made = self._seed_reservations(branch)
                self.stdout.write(f"{branch.name}: {made} sample reservations.")

    def _reset(self, branch):
        Reservation.objects.filter(branch=branch).delete()
        TableBlock.objects.filter(branch=branch).delete()
        TableCombination.objects.filter(branch=branch).delete()
        RestaurantTable.objects.filter(branch=branch).delete()
        TableSection.objects.filter(branch=branch).delete()
        OperatingPeriod.objects.filter(branch=branch).delete()
        SpecialOperatingDay.objects.filter(branch=branch).delete()

    def _seed_branch(self, branch, layout):
        get_settings(branch)
        sections = [
            TableSection.objects.create(branch=branch, name=name, display_order=i)
            for i, name in enumerate(layout["sections"])
        ]
        tables = {}
        for i, (code, sec, lo, hi, shape, x, y) in enumerate(layout["tables"]):
            tables[code] = RestaurantTable.objects.create(
                branch=branch,
                section=sections[sec],
                code=code,
                min_capacity=lo,
                max_capacity=hi,
                shape=shape,
                display_order=i,
                pos_x=x,
                pos_y=y,
                online_booking_enabled=not code.startswith("P"),  # private dining: staff only
            )
        for i, (name, codes, capacity, _min) in enumerate(layout["combinations"]):
            priority = i * 10
            save_combination(
                branch,
                None,
                None,
                tables=[tables[c] for c in codes],
                name=name,
                capacity=capacity,
                priority=priority,
            )
        OperatingPeriod.objects.bulk_create(
            OperatingPeriod(branch=branch, weekday=d, opens_at=o, closes_at=c) for d, o, c in HOURS
        )
        xmas = now().astimezone(branch_tz(branch)).date().replace(month=12, day=25)
        SpecialOperatingDay.objects.get_or_create(
            branch=branch, date=xmas, defaults={"is_closed": True, "note": "Christmas Day"}
        )

    def _seed_reservations(self, branch) -> int:
        today = now().astimezone(branch_tz(branch)).date()
        made = 0
        for offset in (0, 1):
            day = today + timedelta(days=offset)
            for i, (hh, mm, guests) in enumerate(
                [
                    (12, 30, 2),
                    (13, 0, 4),
                    (13, 30, 6),
                    (18, 30, 2),
                    (19, 0, 4),
                    (19, 0, 8),
                    (19, 30, 3),
                    (20, 0, 5),
                ]
            ):
                start = local_datetime(branch, day, time(hh, mm))
                if start < now():
                    continue
                try:
                    res_svc.create_reservation(
                        branch,
                        guests=guests,
                        start=start,
                        source="phone" if i % 2 else "admin",
                        customer_name=GUESTS[i % len(GUESTS)],
                        customer_phone=f"07700 900{100 + i}",
                        idempotency_key=f"seed-{branch.code}-{day}-{i}",
                    )
                    made += 1
                except DomainError:
                    continue
        return made
