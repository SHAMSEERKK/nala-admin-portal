"""Small shared helpers: branch-local dates, decimal rounding, settings."""

from datetime import date, datetime
from decimal import ROUND_HALF_UP, Decimal
from zoneinfo import ZoneInfo

from django.utils import timezone

from apps.branches.models import Branch
from apps.inventory.models import InventorySettings

PENNY = Decimal("0.01")
MILLI = Decimal("0.001")
ZERO = Decimal("0")


def now() -> datetime:
    return timezone.now()


def branch_today(branch: Branch) -> date:
    """Expiry and business dates are always the branch's local calendar day."""
    return now().astimezone(ZoneInfo(branch.timezone)).date()


def money(value) -> Decimal:
    return Decimal(value).quantize(PENNY, rounding=ROUND_HALF_UP)


def qty(value) -> Decimal:
    return Decimal(value).quantize(MILLI, rounding=ROUND_HALF_UP)


def get_settings(branch: Branch) -> InventorySettings:
    settings, _ = InventorySettings.objects.get_or_create(branch=branch)
    return settings
