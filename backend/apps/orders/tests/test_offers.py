"""Whole-order offers: staff set them up, the best one is applied when the order is placed."""

from datetime import timedelta

import pytest
from django.core import mail
from django.utils import timezone

from apps.orders import payments
from apps.orders.models import OrderOffer
from apps.orders.tests.test_orders import ADMIN, PUBLIC, order_payload, place, product
from apps.orders.tests.test_stripe_payments import FakeStripe

OFFERS = f"{ADMIN}/orders/offers/"


@pytest.fixture
def curry(red):
    return product(red, "Jhinga Til-Tala")  # 11.00; delivery is 3.50


def offer(admin, **body):
    response = admin.post(OFFERS, body, format="json")
    assert response.status_code == 201, response.json()
    return response.json()


def test_staff_add_change_and_remove_offers(admin):
    made = offer(admin, name="10% off over £40", kind="percent_off", value="10", min_subtotal="40")
    assert made["kind_label"] == "% off the order" and made["active"] is True
    listed = admin.get(OFFERS).json()
    assert [o["name"] for o in listed] == ["10% off over £40"]
    off = admin.patch(f"{OFFERS}{made['id']}/", {"active": False}, format="json")
    assert off.status_code == 200 and off.json()["active"] is False
    assert admin.delete(f"{OFFERS}{made['id']}/").status_code == 204
    assert admin.get(OFFERS).json() == []


@pytest.mark.parametrize(
    ("body", "field"),
    [
        ({"name": "Big", "kind": "percent_off", "value": "150"}, "value"),
        ({"name": "Nothing", "kind": "amount_off", "value": "0"}, "value"),
        ({"name": " ", "kind": "free_delivery"}, "name"),
        (
            {
                "name": "Backwards",
                "kind": "free_delivery",
                "starts_on": "2026-12-20",
                "ends_on": "2026-12-10",
            },
            "ends_on",
        ),
    ],
)
def test_bad_offers_are_refused(admin, body, field):
    response = admin.post(OFFERS, body, format="json")
    assert response.status_code == 400 and field in response.json()


def test_offers_are_per_branch(admin, red, branches):
    glo = branches["GLO"]
    offer(admin, name="Free delivery", kind="free_delivery")
    red_menu = admin.get(f"{PUBLIC}/branches/{red.public_id}/menu/").json()
    assert [o["name"] for o in red_menu["offers"]] == ["Free delivery"]
    glo_menu = admin.get(f"{PUBLIC}/branches/{glo.public_id}/menu/").json()
    assert glo_menu["offers"] == []


def test_the_best_offer_is_applied_and_emailed(
    api_client, admin, red, curry, django_capture_on_commit_callbacks
):
    offer(admin, name="Free delivery over £20", kind="free_delivery", min_subtotal="20")
    offer(admin, name="£5 off over £30", kind="amount_off", value="5", min_subtotal="30")
    offer(admin, name="10% off", kind="percent_off", value="10")
    menu = api_client.get(f"{PUBLIC}/branches/{red.public_id}/menu/").json()
    assert {o["name"] for o in menu["offers"]} == {
        "Free delivery over £20",
        "£5 off over £30",
        "10% off",
    }

    # £22: 10% is £2.20, free delivery saves £3.50, £5 off needs £30 -> free delivery
    with django_capture_on_commit_callbacks(execute=True):
        body = place(api_client, red, order_payload((curry, 2, None))).json()
    assert body["subtotal"] == "22.00" and body["delivery_fee"] == "3.50"
    assert body["discount"] == "3.50" and body["offer_name"] == "Free delivery over £20"
    assert body["total"] == "22.00"
    assert "Free delivery over £20  -£3.50" in mail.outbox[0].body

    # £33: 10% is £3.30, free delivery £3.50, £5 off -> £5 off
    big = place(api_client, red, order_payload((curry, 3, None))).json()
    assert big["discount"] == "5.00" and big["total"] == "31.50"


def test_offers_outside_their_dates_or_switched_off_do_nothing(api_client, admin, red, curry):
    today = timezone.localdate()
    offer(
        admin,
        name="Next week",
        kind="percent_off",
        value="50",
        starts_on=str(today + timedelta(days=7)),
    )
    offer(admin, name="Off", kind="percent_off", value="50", active=False)
    body = place(api_client, red, order_payload((curry, 2, None))).json()
    assert body["discount"] == "0.00" and body["offer_name"] == "" and body["total"] == "25.50"
    menu = api_client.get(f"{PUBLIC}/branches/{red.public_id}/menu/").json()
    assert menu["offers"] == []


def test_paying_online_charges_the_discounted_total(
    api_client, admin, red, curry, settings, monkeypatch
):
    settings.STRIPE_ACCOUNTS = {"RED": {"secret_key": "sk_test_x", "webhook_secret": "whsec_x"}}
    fake = FakeStripe()
    monkeypatch.setattr(payments, "_client", lambda branch: fake)
    admin.patch(f"{ADMIN}/orders/settings/", {"pay_online": True}, format="json")

    OrderOffer.objects.create(branch=red, name="Free delivery", kind="free_delivery")
    place(api_client, red, order_payload((curry, 2, None), payment_method="card_online"))
    params, _ = fake.sessions[-1]
    # free delivery: still itemised, just without a delivery line
    assert [i["price_data"]["unit_amount"] for i in params["line_items"]] == [1100]

    OrderOffer.objects.create(branch=red, name="20% off", kind="percent_off", value=20)
    place(api_client, red, order_payload((curry, 2, None), payment_method="card_online"))
    params, _ = fake.sessions[-1]
    # 22.00 + 3.50 - 4.40 = 21.10, as one line (Stripe has no minus lines)
    assert [(i["quantity"], i["price_data"]["unit_amount"]) for i in params["line_items"]] == [
        (1, 2110)
    ]
