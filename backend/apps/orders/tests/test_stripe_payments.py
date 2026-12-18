"""Paying online with Stripe Checkout (Stripe itself is faked: nothing leaves the test)."""

import hashlib
import hmac
import json
import time
from types import SimpleNamespace
from unittest import mock

import pytest
import stripe
from django.core import mail

from apps.orders import payments
from apps.orders.api.serializers import OrderSettingsSerializer
from apps.orders.models import Order, OrderStatus, PaymentStatus
from apps.orders.services import get_settings
from apps.orders.tests.test_orders import ADMIN, PUBLIC, admin_id, order_payload, place, product

WEBHOOK_SECRET = "whsec_test_secret"
WEBHOOK = f"{PUBLIC}/payments/stripe/webhook/"


class FakeStripe:
    """Records what would have been sent to Stripe."""

    def __init__(self):
        self.sessions, self.refunds = [], []
        self.fail_refund = False
        self.v1 = SimpleNamespace(
            checkout=SimpleNamespace(sessions=SimpleNamespace(create=self.create_session)),
            refunds=SimpleNamespace(create=self.create_refund),
        )

    def create_session(self, params, options=None):
        self.sessions.append((params, options))
        total = sum(i["quantity"] * i["price_data"]["unit_amount"] for i in params["line_items"])
        n = len(self.sessions)
        return SimpleNamespace(
            id=f"cs_test_{n}", url=f"https://checkout.stripe.test/{n}", amount_total=total
        )

    def create_refund(self, params, options=None):
        if self.fail_refund:
            raise stripe.InvalidRequestError("Charge already refunded", param=None)
        self.refunds.append(params)
        return SimpleNamespace(id=f"re_test_{len(self.refunds)}")


@pytest.fixture
def fake_stripe(settings, monkeypatch):
    settings.STRIPE_ACCOUNTS = {
        "RED": {"secret_key": "sk_test_red", "webhook_secret": WEBHOOK_SECRET}
    }
    settings.CELERY_TASK_ALWAYS_EAGER = True
    fake = FakeStripe()
    monkeypatch.setattr(payments, "_client", lambda branch: fake)
    return fake


@pytest.fixture
def online(admin, red, fake_stripe):
    red.email = "kitchen@example.com"
    red.website_url = "https://nalabyjoshuatree.co.uk"
    red.save()
    response = admin.patch(f"{ADMIN}/orders/settings/", {"pay_online": True}, format="json")
    assert response.status_code == 200, response.json()
    assert response.json()["stripe_ready"] is True
    return fake_stripe


@pytest.fixture
def curry(red):
    return product(red, "Jhinga Til-Tala")  # 11.00


def signed(client, event: dict, secret: str = WEBHOOK_SECRET):
    payload = json.dumps(event)
    stamp = int(time.time())
    signature = hmac.new(secret.encode(), f"{stamp}.{payload}".encode(), hashlib.sha256)
    return client.post(
        WEBHOOK,
        payload,
        content_type="application/json",
        HTTP_STRIPE_SIGNATURE=f"t={stamp},v1={signature.hexdigest()}",
    )


def session_event(kind: str, session_id: str, **extra) -> dict:
    return {
        "id": "evt_test",
        "object": "event",
        "type": f"checkout.session.{kind}",
        "data": {"object": {"id": session_id, "object": "checkout.session", **extra}},
    }


def pay_online(client, red, curry, captured):
    with captured(execute=True):
        response = place(client, red, order_payload((curry, 2, None), payment_method="card_online"))
    assert response.status_code == 201, response.json()
    return response.json()


def test_online_payment_is_off_until_the_keys_exist(api_client, admin, red, curry):
    response = admin.patch(f"{ADMIN}/orders/settings/", {"pay_online": True}, format="json")
    assert response.status_code == 400 and "pay_online" in response.json()
    menu = api_client.get(f"{PUBLIC}/branches/{red.public_id}/menu/").json()
    assert menu["payment_options"] == ["pay_on_delivery"]
    refused = place(api_client, red, order_payload((curry, 2, None), payment_method="card_online"))
    assert refused.status_code == 422 and refused.json()["code"] == "payment_method_unavailable"


def test_at_least_one_way_to_pay(admin, online):
    response = admin.patch(
        f"{ADMIN}/orders/settings/",
        {"pay_online": False, "pay_on_delivery": False},
        format="json",
    )
    assert response.status_code == 400 and "pay_on_delivery" in response.json()


def test_paying_online_opens_stripe_for_the_server_total(
    api_client, admin, red, curry, online, django_capture_on_commit_callbacks
):
    menu = api_client.get(f"{PUBLIC}/branches/{red.public_id}/menu/").json()
    assert menu["payment_options"] == ["card_online", "pay_on_delivery"]

    body = pay_online(api_client, red, curry, django_capture_on_commit_callbacks)
    assert body["status"] == "awaiting_payment" and body["payment_status"] == "unpaid"
    assert body["payment_url"] == "https://checkout.stripe.test/1"
    params, options = online.sessions[0]
    # 2 x £11.00 + £3.50 delivery, in pence, priced by the server
    assert [(i["quantity"], i["price_data"]["unit_amount"]) for i in params["line_items"]] == [
        (2, 1100),
        (1, 350),
    ]
    assert params["success_url"] == "https://nalabyjoshuatree.co.uk/order/confirmed?payment=success"
    assert params["cancel_url"] == "https://nalabyjoshuatree.co.uk/checkout?payment=cancelled"
    assert params["customer_email"] == "priya@example.com"
    assert params["allowed_payment_method_types"] == ["card"]
    assert "payment_method_types" not in params  # refused by Stripe since 2026-09-30
    assert options == {"idempotency_key": f"checkout-{params['client_reference_id']}"}
    # Not paid yet: staff don't see it and nobody is emailed.
    assert admin.get(f"{ADMIN}/orders/").json()["count"] == 0
    assert mail.outbox == []


def test_a_repeated_request_reuses_the_payment_page(api_client, red, curry, online):
    payload = order_payload((curry, 2, None), payment_method="card_online")
    first = place(api_client, red, payload, key="same-key").json()
    again = place(api_client, red, payload, key="same-key").json()
    assert first["payment_url"] == again["payment_url"] and len(online.sessions) == 1


def test_paid_webhook_sends_the_order_to_the_restaurant(
    api_client, admin, red, curry, online, django_capture_on_commit_callbacks
):
    body = pay_online(api_client, red, curry, django_capture_on_commit_callbacks)
    event = session_event("completed", "cs_test_1", payment_status="paid", payment_intent="pi_1")
    with django_capture_on_commit_callbacks(execute=True):
        assert signed(api_client, event).status_code == 200
    order = Order.objects.get(reference=body["reference"])
    assert order.status == OrderStatus.NEW and order.payment_status == PaymentStatus.PAID
    assert order.stripe_payment_intent == "pi_1" and order.paid_at is not None

    listing = admin.get(f"{ADMIN}/orders/").json()
    assert [o["reference"] for o in listing["results"]] == [body["reference"]]
    to = {m.to[0]: m for m in mail.outbox}
    assert set(to) == {"priya@example.com", "kitchen@example.com"}
    assert "paid online by card" in to["priya@example.com"].body
    assert "Track your order:" in to["priya@example.com"].body  # the held token is used
    assert "(paid online)" in to["kitchen@example.com"].body

    # Stripe retries webhooks: a repeat changes nothing and sends nothing.
    with django_capture_on_commit_callbacks(execute=True):
        assert signed(api_client, event).status_code == 200
    assert len(mail.outbox) == 2


def test_unsigned_or_forged_webhooks_are_refused(
    api_client, red, curry, online, django_capture_on_commit_callbacks
):
    body = pay_online(api_client, red, curry, django_capture_on_commit_callbacks)
    event = session_event("completed", "cs_test_1", payment_status="paid", payment_intent="pi_1")
    assert api_client.post(WEBHOOK, event, format="json").status_code == 400
    assert signed(api_client, event, secret="whsec_wrong").status_code == 400
    assert Order.objects.get(reference=body["reference"]).payment_status == PaymentStatus.UNPAID


def test_expired_payment_page_abandons_the_order(
    api_client, admin, red, curry, online, django_capture_on_commit_callbacks
):
    body = pay_online(api_client, red, curry, django_capture_on_commit_callbacks)
    assert signed(api_client, session_event("expired", "cs_test_1")).status_code == 200
    order = Order.objects.get(reference=body["reference"])
    assert order.status == OrderStatus.PAYMENT_ABANDONED
    assert admin.get(f"{ADMIN}/orders/").json()["count"] == 0
    assert mail.outbox == []


def test_cancelling_a_paid_order_refunds_it(
    api_client, admin, red, curry, online, django_capture_on_commit_callbacks
):
    body = pay_online(api_client, red, curry, django_capture_on_commit_callbacks)
    paid = session_event("completed", "cs_test_1", payment_status="paid", payment_intent="pi_9")
    with django_capture_on_commit_callbacks(execute=True):
        signed(api_client, paid)
    order_id = admin_id(api_client.post(f"{PUBLIC}/track/", {"token": body["tracking_token"]}))
    response = admin.post(
        f"{ADMIN}/orders/{order_id}/status/",
        {"status": "rejected", "reason": "Kitchen closed early"},
        format="json",
    )
    assert response.status_code == 200, response.json()
    assert online.refunds == [{"payment_intent": "pi_9", "metadata": online.refunds[0]["metadata"]}]
    order = Order.objects.get(reference=body["reference"])
    assert order.payment_status == PaymentStatus.REFUNDED and order.refunded_at is not None


def test_a_failed_refund_is_recorded_for_staff(
    api_client, admin, red, curry, online, django_capture_on_commit_callbacks
):
    body = pay_online(api_client, red, curry, django_capture_on_commit_callbacks)
    paid = session_event("completed", "cs_test_1", payment_status="paid", payment_intent="pi_9")
    with django_capture_on_commit_callbacks(execute=True):
        signed(api_client, paid)
    online.fail_refund = True
    order = Order.objects.get(reference=body["reference"])
    admin.post(
        f"{ADMIN}/orders/{order.public_id}/status/",
        {"status": "rejected", "reason": "Out of stock"},
        format="json",
    )
    order.refresh_from_db()
    assert order.status == OrderStatus.REJECTED and order.payment_status == PaymentStatus.PAID
    assert order.events.filter(reason__startswith="Refund failed").exists()


def test_stripe_down_means_no_order(api_client, red, curry, online, monkeypatch):
    def broken(params, options=None):
        raise stripe.APIConnectionError("no network")

    online.v1.checkout.sessions.create = broken
    response = place(api_client, red, order_payload((curry, 2, None), payment_method="card_online"))
    assert response.status_code == 422 and response.json()["code"] == "payment_unavailable"
    assert Order.objects.get().status == OrderStatus.PAYMENT_ABANDONED


def test_pay_on_delivery_still_works_alongside(
    api_client, admin, red, curry, online, django_capture_on_commit_callbacks
):
    with django_capture_on_commit_callbacks(execute=True):
        response = place(api_client, red, order_payload((curry, 2, None)))
    body = response.json()
    assert response.status_code == 201 and body["status"] == "new"
    assert body["payment_method"] == "pay_on_delivery" and body["payment_url"] is None
    assert len(mail.outbox) == 2 and online.sessions == []


def test_each_branch_uses_its_own_stripe_account(branches, settings):
    settings.STRIPE_ACCOUNTS = {
        "RED": {"secret_key": "sk_test_red", "webhook_secret": "whsec_red"},
        "GLO": {"secret_key": "sk_test_glo", "webhook_secret": "whsec_glo"},
    }
    with mock.patch.object(payments.stripe, "StripeClient") as client:
        payments._client(branches["RED"])
        payments._client(branches["GLO"])
    assert [c.args[0] for c in client.call_args_list] == ["sk_test_red", "sk_test_glo"]


def test_one_branchs_keys_never_serve_another(branches, online):
    # RED is set up; GLO must not borrow its account.
    assert payments.stripe_ready(branches["RED"])
    assert not payments.stripe_ready(branches["GLO"])
    ser = OrderSettingsSerializer(
        get_settings(branches["GLO"]), data={"pay_online": True}, partial=True
    )
    assert not ser.is_valid() and "pay_online" in ser.errors


def test_another_branchs_webhook_cannot_mark_an_order_paid(
    api_client, red, curry, online, settings, django_capture_on_commit_callbacks
):
    settings.STRIPE_ACCOUNTS = {
        **settings.STRIPE_ACCOUNTS,
        "GLO": {"secret_key": "sk_test_glo", "webhook_secret": "whsec_glo"},
    }
    body = pay_online(api_client, red, curry, django_capture_on_commit_callbacks)
    event = session_event("completed", "cs_test_1", payment_status="paid", payment_intent="pi_1")
    assert signed(api_client, event, secret="whsec_glo").status_code == 200  # ignored
    order = Order.objects.get(reference=body["reference"])
    assert order.payment_status == PaymentStatus.UNPAID
    assert signed(api_client, event).status_code == 200  # its own account
    order.refresh_from_db()
    assert order.payment_status == PaymentStatus.PAID


def test_hours_payment_and_offers_are_kept_per_branch(admin, red, branches, online):
    hours = [{"opens": "17:00", "closes": "21:00"}] * 7
    admin.patch(
        f"{ADMIN}/orders/settings/",
        {"order_hours": hours, "delivery_fee": "9.99", "pay_on_delivery": False},
        format="json",
    )
    mine, other = get_settings(red), get_settings(branches["GLO"])
    assert mine.order_hours == hours and mine.pay_online and not mine.pay_on_delivery
    assert other.order_hours != hours and str(other.delivery_fee) != "9.99"
    assert not other.pay_online and other.pay_on_delivery
