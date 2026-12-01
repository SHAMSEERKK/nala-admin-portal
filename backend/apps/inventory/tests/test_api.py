"""HTTP-level tests: permissions, branch isolation, validation shapes and the main flows
through the admin inventory API (PostgreSQL)."""

from datetime import timedelta

import pytest
from django.contrib.auth.models import Permission
from rest_framework_simplejwt.tokens import RefreshToken

from apps.inventory.models import BranchItemSetting, StockBatch
from apps.inventory.tests.conftest import BASE, NOW, TODAY, client_for, days, receive

pytestmark = pytest.mark.django_db


def staff_client(api_client, django_user_model, branch, *codenames):
    user = django_user_model.objects.create_user(
        email="chef@nala.test", password="x-pass-123", is_staff=True
    )
    for code in codenames:
        user.user_permissions.add(Permission.objects.get(codename=code))
    token = RefreshToken.for_user(user).access_token
    api_client.credentials(
        HTTP_AUTHORIZATION=f"Bearer {token}", HTTP_X_BRANCH_ID=str(branch.public_id)
    )
    return api_client


# --- access ----------------------------------------------------------------------------


def test_requires_branch_header(api_client, admin_user, branch):
    token = RefreshToken.for_user(admin_user).access_token
    api_client.credentials(HTTP_AUTHORIZATION=f"Bearer {token}")
    response = api_client.get(f"{BASE}/items/")
    assert response.status_code == 400


def test_staff_without_permission_is_refused(api_client, django_user_model, branch, monkeypatch):
    # Branch access for non-superusers arrives with Roles & Permissions; grant it here so
    # the permission layer is what refuses.
    from apps.branches.models import BranchQuerySet

    monkeypatch.setattr(BranchQuerySet, "accessible_to", lambda self, user: self.active())
    client = staff_client(api_client, django_user_model, branch, "view_inventory")
    assert client.get(f"{BASE}/items/").status_code == 200
    response = client.post(f"{BASE}/items/", {"name": "Milk", "unit": "l"}, format="json")
    assert response.status_code == 403
    assert client.get(f"{BASE}/reports/summary/").status_code == 403


def test_batches_are_branch_isolated(frozen, admin, branch, other_branch, tomato):
    theirs = receive(other_branch, tomato, "5")
    assert admin.get(f"{BASE}/batches/{theirs.public_id}/").status_code == 404
    response = admin.post(
        f"{BASE}/usage/",
        {
            "item": str(tomato.public_id),
            "quantity": "1",
            "reason": "kitchen",
            "batch": str(theirs.public_id),
        },
        format="json",
    )
    assert response.status_code == 400
    assert response.json()["batch"] == ["Not found in this branch."]
    assert admin.get(f"{BASE}/batches/").json()["count"] == 0


# --- catalogue -------------------------------------------------------------------------


def test_create_item_with_levels_and_list_stock_status(frozen, admin, branch, vegetables):
    response = admin.post(
        f"{BASE}/items/",
        {
            "name": "  Fresh Cream ",
            "unit": "l",
            "category": str(vegetables.public_id),
            "default_validity_days": 5,
            "default_unit_cost": "3.20",
            "reorder_level": "2",
            "par_level": "8",
        },
        format="json",
    )
    assert response.status_code == 201, response.json()
    body = response.json()
    assert body["name"] == "Fresh Cream"
    assert body["stock_status"] == "out_of_stock"
    assert body["suggested_order"] == "8.000"

    from apps.inventory.models import InventoryItem

    receive(branch, InventoryItem.objects.get(name="Fresh Cream"), "1.5", "3.20")
    rows = admin.get(f"{BASE}/items/", {"status": "low_stock"}).json()["results"]
    assert [(r["name"], r["on_hand"], r["stock_value"]) for r in rows] == [
        ("Fresh Cream", "1.500", "4.80")
    ]
    assert rows[0]["suggested_order"] == "6.500"
    # Above the reorder level: no suggestion, even though it is below par.
    receive(branch, InventoryItem.objects.get(name="Fresh Cream"), "2", "3.20")
    row = admin.get(f"{BASE}/items/").json()["results"][0]
    assert (row["stock_status"], row["suggested_order"]) == ("in_stock", None)


def test_duplicate_item_name_is_inline_field_error(admin, tomato):
    response = admin.post(f"{BASE}/items/", {"name": "TOMATO", "unit": "kg"}, format="json")
    assert response.status_code == 422
    assert response.json() == {
        "detail": "An item with this name already exists.",
        "code": "duplicate_item_name",
        "field": "name",
    }


def test_item_not_stocked_here_is_reported_as_such(admin, other_branch, tomato):
    BranchItemSetting.objects.create(branch=other_branch, item=tomato, reorder_level=1)
    row = admin.get(f"{BASE}/items/").json()["results"][0]
    assert row["stock_status"] == "not_stocked"


# --- stock in / out --------------------------------------------------------------------


def test_receive_via_api_applies_item_default_or_explicit_no_expiry(frozen, admin, tomato):
    payload = {"item": str(tomato.public_id), "quantity": "10", "unit_cost": "1.25"}
    first = admin.post(f"{BASE}/batches/", payload, format="json").json()
    assert (first["expires_on"], first["validity_days"], first["total_cost"]) == (
        str(days(3)),
        3,
        "12.50",
    )
    assert first["status"] == "active" and first["remaining_value"] == "12.50"
    none = admin.post(f"{BASE}/batches/", {**payload, "validity_days": None}, format="json").json()
    assert none["expires_on"] is None


def test_receive_validation_errors_are_field_level(frozen, admin, tomato):
    response = admin.post(
        f"{BASE}/batches/",
        {"item": str(tomato.public_id), "quantity": "0", "unit_cost": "-1"},
        format="json",
    )
    assert response.status_code == 400
    assert set(response.json()) == {"quantity", "unit_cost"}
    response = admin.post(
        f"{BASE}/batches/",
        {
            "item": str(tomato.public_id),
            "quantity": "1",
            "unit_cost": "1",
            "received_on": str(TODAY - timedelta(days=5)),
        },
        format="json",
    )
    assert response.status_code == 422
    assert response.json()["code"] == "already_expired"


def test_usage_waste_and_void_flow(frozen, admin, branch, tomato):
    receive(branch, tomato, "10")
    usage = admin.post(
        f"{BASE}/usage/",
        {"item": str(tomato.public_id), "quantity": "3", "reason": "kitchen"},
        format="json",
    )
    assert usage.status_code == 201, usage.json()
    assert usage.json()["quantity"] == "-3.000"
    assert usage.json()["batches"][0]["quantity"] == "-3.000"
    # "Used, not logged" is reserved for stocktakes and expiry reviews.
    bad = admin.post(
        f"{BASE}/usage/",
        {"item": str(tomato.public_id), "quantity": "1", "reason": "unrecorded"},
        format="json",
    )
    assert bad.status_code == 400
    waste = admin.post(
        f"{BASE}/waste/",
        {"item": str(tomato.public_id), "quantity": "2", "reason": "spoiled", "remarks": "Mould"},
        format="json",
    )
    assert waste.status_code == 201
    logs = admin.get(f"{BASE}/transactions/", {"kind": "waste"}).json()
    assert logs["count"] == 1 and logs["summary"] == {"count": 1, "value": "3.00"}
    void = admin.post(
        f"{BASE}/transactions/{waste.json()['id']}/void/", {"reason": "Wrong item"}, format="json"
    )
    assert void.status_code == 200 and void.json()["voided_at"]
    assert (
        admin.get(f"{BASE}/transactions/", {"kind": "waste"}).json()["summary"]["value"] == "0.00"
    )


def test_insufficient_stock_is_422_with_available(frozen, admin, branch, tomato):
    receive(branch, tomato, "1")
    response = admin.post(
        f"{BASE}/usage/",
        {"item": str(tomato.public_id), "quantity": "2", "reason": "kitchen"},
        format="json",
    )
    assert response.status_code == 422
    assert response.json()["code"] == "insufficient_stock"
    assert response.json()["available"] == "1.000"
    assert response.json()["field"] == "quantity"


# --- expiry ----------------------------------------------------------------------------


def test_alerts_auto_write_off_and_update_usage(frozen, admin, admin_user, branch, tomato):
    soon = receive(branch, tomato, "4", validity_days=2)
    expired = receive(branch, tomato, "10", "100", validity_days=1)
    frozen.move_to(NOW + timedelta(days=1))  # the 1-day batch expires; the other is due
    admin = client_for(admin, admin_user, branch)  # fresh token after the clock jump
    alerts = admin.get(f"{BASE}/alerts/").json()
    assert [b["id"] for b in alerts["expiring_soon"]] == [str(soon.public_id)]
    # The request itself wrote off the expired batch: 10 kg x 100 = 1,000.
    detail = admin.get(f"{BASE}/batches/{expired.public_id}/").json()
    assert (detail["status"], detail["quantity_remaining"]) == ("wasted", "0.000")
    assert (detail["wasted_qty"], detail["waste_cost"]) == ("10.000", "1000.00")

    response = admin.post(
        f"{BASE}/batches/{expired.public_id}/update-usage/", {"used_quantity": "7"}, format="json"
    )
    assert response.status_code == 200, response.json()
    body = response.json()
    assert (body["used_qty"], body["wasted_qty"], body["waste_cost"]) == (
        "7.000",
        "3.000",
        "300.00",
    )
    too_much = admin.post(
        f"{BASE}/batches/{expired.public_id}/update-usage/", {"used_quantity": "11"}, format="json"
    )
    assert too_much.status_code == 422 and too_much.json()["field"] == "used_quantity"


def test_batch_report_and_csv_export(frozen, admin, admin_user, branch, tomato, salt):
    tom = receive(branch, tomato, "10", "100", validity_days=2)
    receive(branch, salt, "2", "0.50", validity_days=None)
    stock_out = admin.post(
        f"{BASE}/batches/{tom.public_id}/update-usage/", {"used_quantity": "7"}, format="json"
    )
    assert stock_out.status_code == 200
    frozen.move_to(NOW + timedelta(days=2))
    admin = client_for(admin, admin_user, branch)
    data = admin.get(f"{BASE}/reports/batches/", {"from": str(TODAY), "to": str(TODAY)}).json()
    rows = {r["item"]["name"]: r for r in data["rows"]}
    t = rows["Tomato"]
    assert (t["purchased_qty"], t["unit_price"], t["purchase_cost"]) == (
        "10.000",
        "100.0000",
        "1000.00",
    )
    assert (t["used_qty"], t["remaining_qty"], t["waste_qty"], t["waste_cost"]) == (
        "7.000",
        "0.000",
        "3.000",
        "300.00",
    )
    assert (t["validity_days"], t["expires_on"], t["status"]) == (2, str(days(2)), "wasted")
    assert rows["Sea salt"]["status"] == "active" and rows["Sea salt"]["expires_on"] is None
    assert data["totals"] == {
        "purchases": 2,
        "purchase_cost": "1001.00",
        "used_cost": "700.00",
        "waste_cost": "300.00",
        "remaining_value": "1.00",
        "waste_pct": "30.0",
    }
    only_waste = admin.get(f"{BASE}/reports/batches/", {"status": "wasted", "from": str(TODAY)})
    assert [r["item"]["name"] for r in only_waste.json()["rows"]] == ["Tomato"]

    csv_response = admin.get(
        f"{BASE}/reports/batches/", {"from": str(TODAY), "to": str(TODAY), "export": "csv"}
    )
    assert csv_response.status_code == 200
    assert csv_response["Content-Type"].startswith("text/csv")
    assert (
        "inventory-report-RED-2026-12-01-to-2026-12-01.csv" in csv_response["Content-Disposition"]
    )
    text = csv_response.content.decode("utf-8-sig")
    assert "Received on,Item,Batch,Supplier,Unit,Purchased qty,Unit price,Purchase cost" in text
    assert ",Tomato," in text and ",100.00,1000.00,7.000,0.000,3.000,300.00,2," in text
    assert "Totals,,,,,,,1001.00,,,,300.00" in text


def test_batch_detail_and_edit(frozen, admin, branch, tomato, supplier):
    batch = receive(branch, tomato, "10")
    detail = admin.get(f"{BASE}/batches/{batch.public_id}/").json()
    assert detail["editable_quantity"] is True and len(detail["movements"]) == 1
    response = admin.patch(
        f"{BASE}/batches/{batch.public_id}/",
        {"quantity_received": "8", "invoice_number": "INV-22"},
        format="json",
    )
    assert response.status_code == 200, response.json()
    assert response.json()["total_cost"] == "12.00"
    assert StockBatch.objects.get(pk=batch.pk).invoice_number == "INV-22"


# --- stocktakes, settings, reports -----------------------------------------------------


def test_stocktake_via_api(frozen, admin, branch, tomato):
    receive(branch, tomato, "5")
    created = admin.post(f"{BASE}/stocktakes/", {"shift": "closing"}, format="json")
    assert created.status_code == 201
    st = created.json()
    assert st["lines"][0]["system_qty"] == "5.000"
    saved = admin.patch(
        f"{BASE}/stocktakes/{st['id']}/",
        {"lines": [{"item": str(tomato.public_id), "counted_qty": "4.5"}]},
        format="json",
    )
    assert saved.json()["lines"][0]["counted_qty"] == "4.500"
    done = admin.post(f"{BASE}/stocktakes/{st['id']}/complete/").json()
    assert done["status"] == "completed"
    assert done["lines"][0]["variance_qty"] == "-0.500"
    listed = admin.get(f"{BASE}/stocktakes/").json()["results"][0]
    assert (listed["line_count"], listed["counted_count"]) == (1, 1)


def test_settings_and_overview(frozen, admin, branch, tomato):
    receive(branch, tomato, "4", "2.00", validity_days=3)
    assert admin.get(f"{BASE}/overview/").json()["expiring_soon"] == 0  # default 2 days
    admin.patch(f"{BASE}/settings/", {"expiry_alert_days": 3}, format="json")
    overview = admin.get(f"{BASE}/overview/").json()
    assert overview["expiring_soon"] == 1 and overview["stock_value"] == "8.00"
    assert overview["purchases_this_month"] == "8.00"


def test_report_endpoint_defaults_to_month_to_date(frozen, admin, branch, tomato):
    receive(branch, tomato, "2", "1.00")
    data = admin.get(f"{BASE}/reports/summary/").json()
    assert data["period"] == {"from": str(TODAY.replace(day=1)), "to": str(TODAY)}
    assert data["totals"]["purchases_value"] == "2.00"
    assert data["currency"] == "GBP"
    bad = admin.get(f"{BASE}/reports/summary/", {"from": "2026-12-05", "to": "2026-12-01"})
    assert bad.status_code == 422


def test_other_branch_client_sees_its_own_stock(
    frozen, api_client, admin_user, other_branch, tomato
):
    receive(other_branch, tomato, "3")
    client = client_for(api_client, admin_user, other_branch)
    row = client.get(f"{BASE}/items/").json()["results"][0]
    assert row["on_hand"] == "3.000"
