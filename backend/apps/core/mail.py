"""Emails to guests (booking confirmations), rendered now and sent by Celery.

``queue_guest_email`` renders the message inside the request (so the worker needs no
database reads) and hands it to the worker only after the caller's transaction commits:
no email for a rolled-back booking, and a mail server or broker that is down never
affects the booking itself. The worker retries with back-off.
"""

import logging

from django.conf import settings
from django.db import transaction
from django.template.loader import render_to_string

logger = logging.getLogger(__name__)

CURRENCY_SYMBOLS = {"GBP": "£", "EUR": "€", "USD": "$"}


def branch_context(branch) -> dict:
    """What every guest email shows about the restaurant."""
    address = ", ".join(
        part
        for part in (
            getattr(branch, "address_line1", ""),
            getattr(branch, "address_line2", ""),
            getattr(branch, "city", ""),
            getattr(branch, "postal_code", ""),
        )
        if part
    )
    return {"branch": branch, "branch_address": address}


def queue_guest_email(
    *, to: str | None, subject: str, template: str, context: dict, branch
) -> bool:
    """Render ``core/email/<template>.(txt|html)`` and send it after commit.

    Returns False (and sends nothing) when there is no recipient.
    """
    if not to:
        return False
    context = {**branch_context(branch), **context}
    text = render_to_string(f"core/email/{template}.txt", context)
    html = render_to_string(f"core/email/{template}.html", context)
    reply_to = [branch.email] if branch.email else []

    def send():
        from apps.core.tasks import send_guest_email

        try:
            send_guest_email.delay(to=to, subject=subject, text=text, html=html, reply_to=reply_to)
        except Exception:
            # Broker unavailable: the booking stands; the failure is logged.
            logger.exception("Could not queue guest email %r to %s", subject, to)

    transaction.on_commit(send)
    return True


def staff_recipients(branch) -> list[str]:
    """The restaurant's own inbox for booking alerts: the branch email, else the fallback."""
    if branch.email:
        return [branch.email]
    return list(settings.BOOKING_ALERT_EMAILS)


def queue_staff_alert(*, subject: str, template: str, context: dict, branch, reply_to=None) -> bool:
    """Tell the restaurant about a new booking (a no-op when no inbox is configured).

    The guest's email is the reply-to, so staff can answer the guest straight from it.
    """
    recipients = staff_recipients(branch)
    if not recipients:
        return False
    admin_url = settings.ADMIN_PORTAL_URL.rstrip("/")
    context = {**branch_context(branch), "admin_url": admin_url, **context}
    text = render_to_string(f"core/email/{template}.txt", context)
    html = render_to_string(f"core/email/{template}.html", context)

    def send():
        from apps.core.tasks import send_guest_email

        try:
            send_guest_email.delay(
                to=recipients,
                subject=subject,
                text=text,
                html=html,
                reply_to=[reply_to] if reply_to else [],
            )
        except Exception:
            logger.exception("Could not queue staff alert %r", subject)

    transaction.on_commit(send)
    return True


def from_address() -> str:
    return settings.DEFAULT_FROM_EMAIL
