"""Passwordless order tracking and confirmation emails.

Covers the brief's scenarios: separate emails and links per customer, each link opening
only its own order, modified / random / expired / revoked links refused, the tracking page
following admin status changes, and email failures never losing or duplicating an order.
"""

import smtplib
from datetime import timedelta
from unittest import mock

import pytest
from django.core import mail
from django.utils import timezone

from apps.orders.models import NotificationStatus, Order, OrderNotification
from apps.orders.tests.test_orders import (
    ADMIN,
    PUBLIC,
    admin_id,
    order_payload,
    place,
    product,
)
from apps.orders.tracking import hash_token


@pytest.fixture
def placed(api_client, red, django_capture_on_commit_callbacks):
    """Place an order for a customer and run the after-commit email, returning the response."""

    def _place(name="Asha Patel", email="asha@example.com", key=None):
        payload = order_payload((product(red, "Jhinga Til-Tala"), 2, None))
        payload.update(customer_name=name, customer_email=email)
        with django_capture_on_commit_callbacks(execute=True):
            return place(api_client, red, payload, key=key)

    return _place


def track(client, token):
    return client.post(f"{PUBLIC}/track/", {"token": token}, format="json")


def test_order_gets_a_private_link_and_a_confirmation_email(api_client, red, placed):
    response = placed()
    assert response.status_code == 201
    token = response.json()["tracking_token"]
    order = Order.objects.get(reference=response.json()["reference"])
    # Only the hash is stored; the token is long and random.
    assert len(token) >= 40 and order.tracking_token_hash == hash_token(token)
    assert token not in order.tracking_token_hash
    assert order.tracking_expires_at > timezone.now() + timedelta(days=29)

    assert len(mail.outbox) == 1
    email = mail.outbox[0]
    assert email.to == ["asha@example.com"]
    assert order.reference in email.subject
    html = email.alternatives[0][0]
    assert f"http://localhost:3000/track-order#{token}" in html and "Track Your Order" in html
    assert "Jhinga Til-Tala" in email.body and "25.50" in email.body
    assert OrderNotification.objects.get(order=order).status == NotificationStatus.SENT


def test_each_customer_sees_only_their_own_order(api_client, placed):
    a = placed("Asha Patel", "asha@example.com")
    b = placed("Ben Clarke", "ben@example.com")
    token_a, token_b = a.json()["tracking_token"], b.json()["tracking_token"]
    assert token_a != token_b and len(mail.outbox) == 2
    assert mail.outbox[0].to == ["asha@example.com"] and mail.outbox[1].to == ["ben@example.com"]
    assert token_a in mail.outbox[0].body and token_b not in mail.outbox[0].body

    seen_a = track(api_client, token_a).json()
    seen_b = track(api_client, token_b).json()
    assert seen_a["reference"] == a.json()["reference"] and seen_a["customer_name"] == "Asha Patel"
    assert seen_b["reference"] == b.json()["reference"] and seen_b["customer_name"] == "Ben Clarke"
    # Contact details are masked and no internal ids are exposed.
    assert seen_a["customer_email"] == "a***@example.com" and "id" not in seen_a
    assert seen_a["customer_phone"].endswith("123") and "07700" not in seen_a["customer_phone"]


def test_modified_random_or_missing_tokens_are_refused(api_client, placed):
    token = placed().json()["tracking_token"]
    tampered = token[:-1] + ("A" if token[-1] != "A" else "B")
    for bad in (tampered, "x" * 43, "", "../orders", "a" * 500):
        response = track(api_client, bad)
        assert response.status_code == 404, bad
        assert response.json()["code"] == "invalid_tracking_link"
    assert track(api_client, None).status_code == 404
    # The old track-by-order-id endpoint is gone.
    order = Order.objects.get()
    assert api_client.get(f"{PUBLIC}/orders/{order.public_id}/").status_code == 404


def test_expired_and_revoked_links_stop_working(api_client, admin, placed):
    token = placed().json()["tracking_token"]
    order = Order.objects.get()
    order.tracking_expires_at = timezone.now() - timedelta(minutes=1)
    order.save()
    assert track(api_client, token).status_code == 404

    order.tracking_expires_at = timezone.now() + timedelta(days=1)
    order.save()
    assert track(api_client, token).status_code == 200
    revoked = admin.post(f"{ADMIN}/orders/{order.public_id}/revoke-tracking/")
    assert revoked.status_code == 200 and revoked.json()["tracking"]["state"] == "revoked"
    assert track(api_client, token).status_code == 404


def test_resending_issues_a_new_link_and_kills_the_old_one(
    api_client,
    admin,
    placed,
    django_capture_on_commit_callbacks,
):
    old = placed().json()["tracking_token"]
    order = Order.objects.get()
    with django_capture_on_commit_callbacks(execute=True):
        resent = admin.post(f"{ADMIN}/orders/{order.public_id}/resend-confirmation/")
    assert resent.status_code == 200 and resent.json()["tracking"]["state"] == "active"
    assert len(mail.outbox) == 2
    new = mail.outbox[1].body.split("track-order#")[1].split()[0]
    assert new != old
    assert track(api_client, old).status_code == 404
    assert track(api_client, new).json()["reference"] == order.reference
    assert [n["status"] for n in resent.json()["notifications"]] == ["sent", "pending"] or [
        n["status"] for n in admin.get(f"{ADMIN}/orders/{order.public_id}/").json()["notifications"]
    ] == ["sent", "sent"]


def test_tracking_follows_admin_status_changes(api_client, admin, placed):
    response = placed()
    token = response.json()["tracking_token"]
    url = f"{ADMIN}/orders/{admin_id(response)}/status/"
    for step in ("accepted", "preparing", "ready", "out_for_delivery"):
        admin.post(url, {"status": step}, format="json")
        assert track(api_client, token).json()["status"] == step
    # Status emails are built in but off by default: only the confirmation was sent.
    assert len(mail.outbox) == 1


def test_status_emails_when_switched_on(
    api_client, admin, placed, settings, django_capture_on_commit_callbacks
):
    settings.ORDER_STATUS_EMAILS = True
    response = placed()
    url = f"{ADMIN}/orders/{admin_id(response)}/status/"
    with django_capture_on_commit_callbacks(execute=True):
        for step in ("accepted", "preparing", "ready", "out_for_delivery", "completed"):
            admin.post(url, {"status": step}, format="json")
    # Only the confirmation and "on its way": the other steps show on the tracking page.
    assert len(mail.outbox) == 2 and "on its way" in mail.outbox[1].subject


def test_no_email_for_rejected_orders(
    api_client, admin, placed, settings, django_capture_on_commit_callbacks
):
    settings.ORDER_STATUS_EMAILS = True
    response = placed()
    url = f"{ADMIN}/orders/{admin_id(response)}/status/"
    with django_capture_on_commit_callbacks(execute=True):
        admin.post(url, {"status": "rejected", "reason": "Kitchen closed"}, format="json")
    assert len(mail.outbox) == 1  # the confirmation only


def test_email_failure_keeps_the_order_and_never_duplicates_it(api_client, placed):
    with mock.patch(
        "django.core.mail.EmailMultiAlternatives.send",
        side_effect=smtplib.SMTPServerDisconnected("mail server down"),
    ):
        first = placed(key="retry-1")
        again = placed(key="retry-1")  # the guest retries after a slow response
    assert first.status_code == 201 and again.status_code == 200
    assert first.json()["reference"] == again.json()["reference"]
    assert Order.objects.count() == 1
    notification = OrderNotification.objects.get()
    assert notification.status == NotificationStatus.FAILED
    assert "mail server down" in notification.last_error
    # The guest can still follow the order with the token from the first response.
    assert track(api_client, first.json()["tracking_token"]).status_code == 200
    assert again.json()["tracking_token"] is None  # never re-issued on a replay
