import uuid
from io import StringIO

import pytest
from django.core.management import call_command
from django.urls import reverse
from django.utils import timezone
from rest_framework_simplejwt.tokens import RefreshToken

from apps.branches.models import Branch
from apps.inventory.models import BranchItemSetting, InventoryItem, Unit

pytestmark = pytest.mark.django_db

SUMMARY = reverse("admin-dashboard:summary")


@pytest.fixture
def branches():
    call_command("seed_branches", stdout=StringIO())
    return {b.code: b for b in Branch.objects.all()}


@pytest.fixture
def admin_client(api_client, admin_user):
    token = RefreshToken.for_user(admin_user).access_token
    api_client.credentials(HTTP_AUTHORIZATION=f"Bearer {token}")
    return api_client


def test_summary_returns_data_for_the_selected_branch(admin_client, branches):
    red = admin_client.get(SUMMARY, HTTP_X_BRANCH_ID=str(branches["RED"].public_id))
    glo = admin_client.get(SUMMARY, HTTP_X_BRANCH_ID=str(branches["GLO"].public_id))

    assert red.status_code == 200
    assert red.json()["branch"]["name"] == "Redhill"
    assert glo.json()["branch"]["name"] == "Gloucestershire"
    assert red.json()["metrics"] == {
        # online orders are live now: no orders yet today
        "revenue_today": "0.00",
        "orders_today": 0,
        "active_reservations": 0,
        "inventory_alerts": 0,
    }
    # Local time is expressed in the branch's own time zone (Europe/London).
    assert red.json()["local_time"].endswith(("+00:00", "+01:00"))


def test_inventory_alerts_count_low_stock_for_the_selected_branch_only(admin_client, branches):
    item = InventoryItem.objects.create(name="Cream", unit=Unit.L)
    BranchItemSetting.objects.create(branch=branches["RED"], item=item, reorder_level=2)

    red = admin_client.get(SUMMARY, HTTP_X_BRANCH_ID=str(branches["RED"].public_id))
    glo = admin_client.get(SUMMARY, HTTP_X_BRANCH_ID=str(branches["GLO"].public_id))

    assert red.json()["metrics"]["inventory_alerts"] == 1  # out of stock at Redhill
    assert glo.json()["metrics"]["inventory_alerts"] == 0  # not stocked at Gloucestershire


def test_summary_requires_branch_header(admin_client, branches):
    response = admin_client.get(SUMMARY)

    assert response.status_code == 400
    assert "X-Branch-ID" in response.json()["detail"]


def test_summary_rejects_malformed_branch_id(admin_client, branches):
    assert admin_client.get(SUMMARY, HTTP_X_BRANCH_ID="42").status_code == 400


def test_summary_returns_404_for_unknown_branch(admin_client, branches):
    response = admin_client.get(SUMMARY, HTTP_X_BRANCH_ID=str(uuid.uuid4()))

    assert response.status_code == 404


def test_summary_returns_404_for_archived_branch(admin_client, branches):
    branch = branches["RED"]
    branch.archived_at = timezone.now()
    branch.save()

    response = admin_client.get(SUMMARY, HTTP_X_BRANCH_ID=str(branch.public_id))

    assert response.status_code == 404


def test_summary_hides_branches_the_user_cannot_access(api_client, django_user_model, branches):
    staff = django_user_model.objects.create_user(
        email="staff@nala.test", password="x-pass-123", is_staff=True
    )
    token = RefreshToken.for_user(staff).access_token

    response = api_client.get(
        SUMMARY,
        HTTP_AUTHORIZATION=f"Bearer {token}",
        HTTP_X_BRANCH_ID=str(branches["RED"].public_id),
    )

    assert response.status_code == 404


def test_summary_checks_authentication_before_branch(api_client, branches):
    response = api_client.get(SUMMARY, HTTP_X_BRANCH_ID=str(branches["RED"].public_id))

    assert response.status_code == 401
