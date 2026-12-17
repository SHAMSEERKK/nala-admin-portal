"""Emails to guests about their orders (an outbox, sent by Celery).

``queue_*`` write an OrderNotification row inside the caller's transaction and hand it to
the worker only after that transaction commits: no email for a rolled-back order, and an
email that fails (mail server down, broker down) never affects the order itself. The
worker retries with back-off; each row records attempts, errors and when it was sent, and
a row that was already sent is never sent again (so retries can't duplicate emails).

Status-update emails are built in but switched off by default (ORDER_STATUS_EMAILS).
"""

import logging

from django.conf import settings
from django.core.mail import EmailMultiAlternatives
from django.db import transaction
from django.template.loader import render_to_string
from django.utils import timezone

from apps.orders.models import (
    NotificationKind,
    NotificationStatus,
    Order,
    OrderNotification,
    OrderStatus,
)
from apps.orders.tracking import tracking_url

logger = logging.getLogger(__name__)

#: Statuses that would trigger a status-update email (when ORDER_STATUS_EMAILS is on).
STATUS_EMAILS = {
    OrderStatus.ACCEPTED: "Your order has been accepted",
    OrderStatus.PREPARING: "Your order is being prepared",
    OrderStatus.READY: "Your order is ready",
    OrderStatus.OUT_FOR_DELIVERY: "Your order is on its way",
    OrderStatus.COMPLETED: "Your order has been delivered",
    OrderStatus.REJECTED: "We couldn't accept your order",
    OrderStatus.CANCELLED: "Your order has been cancelled",
}


def _dispatch(notification: OrderNotification, token: str | None) -> None:
    from apps.orders.tasks import send_order_notification

    def send():
        try:
            send_order_notification.delay(notification.pk, token)
        except Exception:
            # Broker unavailable (or an eager run failed): the order stands; the row stays
            # pending/failed for staff to see and resend.
            logger.exception("Could not dispatch notification %s", notification.pk)

    transaction.on_commit(send)


def queue_confirmation(order: Order, token: str | None) -> OrderNotification:
    notification = OrderNotification.objects.create(
        order=order, kind=NotificationKind.CONFIRMATION, recipient=order.customer_email
    )
    _dispatch(notification, token)
    return notification


def queue_status_update(order: Order) -> OrderNotification | None:
    if not settings.ORDER_STATUS_EMAILS or order.status not in STATUS_EMAILS:
        return None
    notification = OrderNotification.objects.create(
        order=order,
        kind=NotificationKind.STATUS_UPDATE,
        order_status=order.status,
        recipient=order.customer_email,
    )
    _dispatch(notification, None)
    return notification


def _render(notification: OrderNotification, token: str | None) -> tuple[str, str, str]:
    order = notification.order
    context = {
        "order": order,
        "items": list(order.items.all()),
        "branch": order.branch,
        "first_name": order.customer_name.split()[0] if order.customer_name.strip() else "",
        "track_url": tracking_url(order, token) if token else None,
        "symbol": {"GBP": "£", "EUR": "€", "USD": "$"}.get(order.currency, ""),
        "tracking_days": settings.ORDER_TRACKING_DAYS,
    }
    if notification.kind == NotificationKind.CONFIRMATION:
        subject = f"Order {order.reference} confirmed — {order.branch.name}"
        name = "confirmation"
    else:
        subject = f"{STATUS_EMAILS[notification.order_status]} ({order.reference})"
        context["headline"] = STATUS_EMAILS[notification.order_status]
        context["status"] = notification.order_status
        name = "status_update"
    text = render_to_string(f"orders/email/{name}.txt", context)
    html = render_to_string(f"orders/email/{name}.html", context)
    return subject, text, html


def deliver(notification_id: int, token: str | None) -> None:
    """Send one notification (called by the Celery task). Raises on failure so the task
    can retry; the row records each attempt."""
    with transaction.atomic():
        notification = (
            OrderNotification.objects.select_for_update()
            .select_related("order__branch")
            .get(pk=notification_id)
        )
        if notification.status == NotificationStatus.SENT:
            return  # already delivered: a retry or duplicate task does nothing
        notification.attempts += 1
        notification.save(update_fields=["attempts"])
    subject, text, html = _render(notification, token)
    message = EmailMultiAlternatives(
        subject=subject,
        body=text,
        from_email=settings.DEFAULT_FROM_EMAIL,
        to=[notification.recipient],
        reply_to=[notification.order.branch.email] if notification.order.branch.email else None,
    )
    message.attach_alternative(html, "text/html")
    try:
        message.send()
    except Exception as exc:
        OrderNotification.objects.filter(pk=notification_id).update(
            status=NotificationStatus.FAILED, last_error=str(exc)[:500]
        )
        raise
    OrderNotification.objects.filter(pk=notification_id).update(
        status=NotificationStatus.SENT, sent_at=timezone.now(), last_error=""
    )
