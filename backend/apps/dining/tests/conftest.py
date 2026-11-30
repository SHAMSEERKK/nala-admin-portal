from datetime import date, datetime, time, timedelta
from io import StringIO
from zoneinfo import ZoneInfo

import pytest
import rest_framework.throttling  # noqa: F401  (import before freezegun patches time)
from django.core.management import call_command
from freezegun import freeze_time

from apps.branches.models import Branch
from apps.dining.models import (
    OperatingPeriod,
    RestaurantTable,
    TableCombination,
    TableCombinationItem,
    TableSection,
)
from apps.dining.services.schedule import get_settings

LONDON = ZoneInfo("Europe/London")
#: Tests run "now" = Tuesday 1 Dec 2026, 08:00 London (UTC+0 in winter).
NOW = datetime(2026, 12, 1, 8, 0, tzinfo=LONDON)
TODAY = date(2026, 12, 1)


def at(hhmm: str, day: date = TODAY) -> datetime:
    h, m = (int(x) for x in hhmm.split(":"))
    return datetime.combine(day, time(h, m), tzinfo=LONDON)


@pytest.fixture
def frozen():
    with freeze_time(NOW) as f:
        yield f


@pytest.fixture
def branches(db):
    call_command("seed_branches", stdout=StringIO())
    return {b.code: b for b in Branch.objects.all()}


@pytest.fixture
def branch(branches):
    return branches["RED"]


@pytest.fixture
def setup_branch(branch):
    """Open 09:00-23:00 daily; buffer 0 unless a test changes it; T1=8, T2=4, T3=2 and
    the allowed combination T2+T3 = 6 seats."""
    settings = get_settings(branch)
    settings.cleaning_buffer_minutes = 0
    settings.min_advance_minutes = 0
    settings.slot_interval_minutes = 30
    settings.allowed_durations = [30, 45, 60, 90, 120, 150]
    settings.max_duration_minutes = 240
    settings.save()
    for wd in range(7):
        OperatingPeriod.objects.create(
            branch=branch, weekday=wd, opens_at=time(9), closes_at=time(23)
        )
    section = TableSection.objects.create(branch=branch, name="Indoor")
    tables = {
        code: RestaurantTable.objects.create(
            branch=branch, section=section, code=code, max_capacity=cap, display_order=i
        )
        for i, (code, cap) in enumerate([("T1", 8), ("T2", 4), ("T3", 2)])
    }
    combo = make_combination(branch, "T2+T3", [tables["T2"], tables["T3"]], capacity=6)
    return {
        "branch": branch,
        "settings": settings,
        "section": section,
        "tables": tables,
        "combo": combo,
    }


def make_combination(branch, name, tables, *, capacity, priority=100):
    combo = TableCombination.objects.create(
        branch=branch,
        name=name,
        capacity=capacity,
        priority=priority,
        table_set_key="-".join(str(i) for i in sorted(t.id for t in tables)),
    )
    TableCombinationItem.objects.bulk_create(
        TableCombinationItem(combination=combo, table=t) for t in tables
    )
    return combo


def table_codes(reservation) -> list[str]:
    return sorted(
        a.table.code
        for a in reservation.table_assignments.filter(is_active=True).select_related("table")
    )


__all__ = ["NOW", "TODAY", "at", "make_combination", "table_codes", "timedelta"]
