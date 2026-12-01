from datetime import date, datetime, timedelta
from decimal import Decimal
from io import StringIO
from zoneinfo import ZoneInfo

import pytest
import rest_framework.throttling  # noqa: F401  (import before freezegun patches time)
from django.core.management import call_command
from freezegun import freeze_time
from rest_framework_simplejwt.tokens import RefreshToken

from apps.branches.models import Branch
from apps.inventory.models import InventoryCategory, InventoryItem, Supplier, Unit
from apps.inventory.services import stock

LONDON = ZoneInfo("Europe/London")
#: Tests run "now" = Tuesday 1 Dec 2026, 08:00 London (UTC+0 in winter).
NOW = datetime(2026, 12, 1, 8, 0, tzinfo=LONDON)
TODAY = date(2026, 12, 1)
BASE = "/api/v1/admin/inventory"


def D(value) -> Decimal:
    return Decimal(str(value))


def days(n: int) -> date:
    return TODAY + timedelta(days=n)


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
def other_branch(branches):
    return branches["GLO"]


@pytest.fixture
def vegetables(db):
    return InventoryCategory.objects.create(name="Vegetables")


@pytest.fixture
def supplier(db):
    return Supplier.objects.create(name="Fresh Farms Ltd")


@pytest.fixture
def tomato(vegetables, supplier):
    return InventoryItem.objects.create(
        name="Tomato",
        category=vegetables,
        unit=Unit.KG,
        default_supplier=supplier,
        default_unit_cost=D("1.50"),
        default_validity_days=3,
    )


@pytest.fixture
def salt(db):
    return InventoryItem.objects.create(name="Sea salt", unit=Unit.KG)


def receive(branch, item, quantity, unit_cost="1.50", **kwargs):
    """Service shortcut used by most tests."""
    return stock.receive_stock(
        branch, None, item=item, quantity=D(quantity), unit_cost=D(unit_cost), **kwargs
    )


def client_for(api_client, user, branch):
    token = RefreshToken.for_user(user).access_token
    api_client.credentials(
        HTTP_AUTHORIZATION=f"Bearer {token}", HTTP_X_BRANCH_ID=str(branch.public_id)
    )
    return api_client


@pytest.fixture
def admin(api_client, admin_user, branch):
    return client_for(api_client, admin_user, branch)
