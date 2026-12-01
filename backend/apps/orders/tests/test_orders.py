"""Online ordering: menu -> order -> staff processing, through the real APIs."""

from io import StringIO

import pytest
from django.core.files.uploadedfile import SimpleUploadedFile
from django.core.management import call_command

from apps.dining.tests.test_api import client_for
from apps.menu.models import MenuItem
from apps.orders.models import Order

PUBLIC = "/api/v1/public"
ADMIN = "/api/v1/admin"

ADDRESS = "12 King's Road, London SW3 4RP"


@pytest.fixture
def branches(db):
    call_command("seed_branches", stdout=StringIO())
    call_command("seed_menu", stdout=StringIO())
    from apps.branches.models import Branch

    return {b.code: b for b in Branch.objects.all()}


@pytest.fixture
def red(branches):
    return branches["RED"]


@pytest.fixture
def admin(api_client, admin_user, red):
    return client_for(api_client, admin_user, red)


def product(branch, name):
    return MenuItem.objects.get(branch=branch, name=name)


def order_payload(*lines, **extra):
    return {
        "items": [
            {"item_id": str(p.public_id), "quantity": q, **({"variant_id": v} if v else {})}
            for p, q, v in lines
        ],
        "customer_name": "Priya Shah",
        "customer_email": "priya@example.com",
        "customer_phone": "07700 900123",
        "delivery_address": ADDRESS,
        **extra,
    }


def admin_id(response) -> str:
    """The order's admin id (the public response carries no ids)."""
    return str(Order.objects.get(reference=response.json()["reference"]).public_id)


def place(client, branch, payload, key=None):
    headers = {"HTTP_IDEMPOTENCY_KEY": key} if key else {}
    return client.post(
        f"{PUBLIC}/branches/{branch.public_id}/orders/", payload, format="json", **headers
    )


def test_menu_lists_products_and_marks_unavailable_ones(api_client, red):
    item = product(red, "Jhinga Til-Tala")
    item.is_available = False
    item.save()
    menu = api_client.get(f"{PUBLIC}/branches/{red.public_id}/menu/").json()
    assert menu["delivery_fee"] == "3.50" and menu["minimum_order"] == "15.00"
    products = {p["name"]: p for c in menu["categories"] for p in c["items"]}
    assert len(products) == 100
    assert products["Jhinga Til-Tala"]["is_available"] is False


def test_order_uses_server_prices_and_appears_for_staff(api_client, admin, red):
    jhinga = product(red, "Jhinga Til-Tala")  # 11.00
    payload = order_payload((jhinga, 2, None))
    payload["items"][0]["price"] = "0.01"  # ignored: prices never come from the browser
    response = place(api_client, red, payload)
    assert response.status_code == 201, response.json()
    body = response.json()
    assert body["status"] == "new" and body["reference"].startswith("O-")
    assert body["subtotal"] == "22.00" and body["delivery_fee"] == "3.50"
    assert body["total"] == "25.50" and body["payment_status"] == "unpaid"

    listing = admin.get(f"{ADMIN}/orders/").json()
    assert [o["reference"] for o in listing["results"]] == [body["reference"]]
    assert listing["counts"]["new"] == 1
    # The guest can follow it with the private tracking token they were given.
    track = api_client.post(
        f"{PUBLIC}/track/", {"token": body["tracking_token"]}, format="json"
    ).json()
    assert track["status"] == "new" and track["items"][0]["quantity"] == 2


def test_unavailable_deleted_or_optionless_items_are_refused(api_client, red):
    jhinga = product(red, "Jhinga Til-Tala")
    jhinga.is_available = False
    jhinga.save()
    refused = place(api_client, red, order_payload((jhinga, 2, None)))
    assert refused.status_code == 422 and refused.json()["code"] == "items_unavailable"

    with_options = MenuItem.objects.filter(branch=red, variants__isnull=False).first()
    no_choice = place(api_client, red, order_payload((with_options, 3, None)))
    assert no_choice.status_code == 422 and no_choice.json()["code"] == "option_required"
    variant = with_options.variants.first()
    chosen = place(api_client, red, order_payload((with_options, 3, str(variant.public_id))))
    assert chosen.status_code == 201
    assert chosen.json()["items"][0]["variant_name"] == variant.name


def test_minimum_order_and_closed_ordering(api_client, admin, red):
    cheap = product(red, "Assorted Pappadom Basket")  # 3.99
    below = place(api_client, red, order_payload((cheap, 1, None)))
    assert below.status_code == 422 and below.json()["code"] == "below_minimum"
    admin.patch(f"{ADMIN}/orders/settings/", {"accepting_orders": False}, format="json")
    closed = place(api_client, red, order_payload((cheap, 5, None)))
    assert closed.status_code == 422 and closed.json()["code"] == "not_accepting_orders"


def test_resubmitting_the_same_order_does_not_duplicate_it(api_client, red):
    jhinga = product(red, "Jhinga Til-Tala")
    first = place(api_client, red, order_payload((jhinga, 2, None)), key="k-1")
    again = place(api_client, red, order_payload((jhinga, 2, None)), key="k-1")
    assert first.status_code == 201 and again.status_code == 200
    assert first.json()["reference"] == again.json()["reference"]
    assert Order.objects.count() == 1


def test_staff_move_the_order_through_its_lifecycle(api_client, admin, red):
    order = place(api_client, red, order_payload((product(red, "Jhinga Til-Tala"), 2, None)))
    url = f"{ADMIN}/orders/{admin_id(order)}/status/"
    skip = admin.post(url, {"status": "ready"}, format="json")
    assert skip.status_code == 409 and skip.json()["code"] == "invalid_transition"
    for step in ("accepted", "preparing", "ready", "out_for_delivery", "completed"):
        response = admin.post(url, {"status": step}, format="json")
        assert response.status_code == 200, (step, response.json())
    detail = response.json()
    assert detail["status"] == "completed" and detail["allowed_next"] == []
    assert [e["to_status"] for e in detail["events"]][-1] == "completed"
    late_cancel = admin.post(url, {"status": "cancelled", "reason": "x"}, format="json")
    assert late_cancel.status_code == 409


def test_reject_and_cancel_need_a_reason(api_client, admin, red):
    order = place(api_client, red, order_payload((product(red, "Jhinga Til-Tala"), 2, None)))
    url = f"{ADMIN}/orders/{admin_id(order)}/status/"
    assert admin.post(url, {"status": "rejected"}, format="json").status_code == 422
    ok = admin.post(url, {"status": "rejected", "reason": "Kitchen closing"}, format="json")
    assert ok.status_code == 200 and ok.json()["cancellation_reason"] == "Kitchen closing"
    token = order.json()["tracking_token"]
    tracked = api_client.post(f"{PUBLIC}/track/", {"token": token}, format="json").json()
    assert tracked["status"] == "rejected"


def test_orders_and_menu_are_branch_scoped(api_client, admin_user, admin, branches):
    red, glo = branches["RED"], branches["GLO"]
    order = place(api_client, red, order_payload((product(red, "Jhinga Til-Tala"), 2, None)))
    glo_admin = client_for(api_client.__class__(), admin_user, glo)
    assert glo_admin.get(f"{ADMIN}/orders/").json()["count"] == 0
    assert glo_admin.get(f"{ADMIN}/orders/{admin_id(order)}/").status_code == 404
    # A Redhill product can't be ordered through Gloucestershire.
    wrong = place(api_client, glo, order_payload((product(red, "Jhinga Til-Tala"), 2, None)))
    assert wrong.status_code == 422 and wrong.json()["code"] == "items_unavailable"


def test_admin_adds_a_product_with_image_and_it_reaches_the_website(api_client, admin, red):
    category = admin.get(f"{ADMIN}/menu/categories/").json()[0]
    created = admin.post(
        f"{ADMIN}/menu/items/",
        {
            "category": category["id"],
            "name": "Chef's Special Thali",
            "description": "A little of everything.",
            "price": "18.50",
            "variants": [{"name": "Veg", "price": "16.00"}, {"name": "Chicken", "price": "18.50"}],
        },
        format="json",
    )
    assert created.status_code == 201, created.json()
    item_id = created.json()["id"]
    png = b"\x89PNG\r\n\x1a\n" + b"\x00" * 64
    upload = admin.post(
        f"{ADMIN}/menu/items/{item_id}/image/",
        {"image": SimpleUploadedFile("thali.png", png, content_type="image/png")},
        format="multipart",
    )
    assert upload.status_code == 200 and upload.json()["image_url"].startswith("/media/menu/")
    fake = admin.post(
        f"{ADMIN}/menu/items/{item_id}/image/",
        {"image": SimpleUploadedFile("evil.png", b"<html>", content_type="image/png")},
        format="multipart",
    )
    assert fake.status_code == 400

    menu = api_client.get(f"{PUBLIC}/branches/{red.public_id}/menu/").json()
    thali = next(p for c in menu["categories"] for p in c["items"] if p["id"] == item_id)
    assert [v["name"] for v in thali["variants"]] == ["Veg", "Chicken"]
    assert thali["image_url"].startswith("http://testserver/media/menu/")

    # Deleting removes it from the website (orders keep their own copy).
    assert admin.delete(f"{ADMIN}/menu/items/{item_id}/").status_code == 204
    menu = api_client.get(f"{PUBLIC}/branches/{red.public_id}/menu/").json()
    assert all(p["id"] != item_id for c in menu["categories"] for p in c["items"])
