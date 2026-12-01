"""Order tracking links: a private, passwordless credential per order.

Each order gets a random 256-bit token (``secrets.token_urlsafe(32)``). Only its SHA-256
hash is stored, so a database leak doesn't leak working links. The raw token lives only in
the guest's confirmation email and in the browser that placed the order. A link:

- belongs to exactly one order (a hash lookup; nothing can be guessed from an order id);
- expires ``ORDER_TRACKING_DAYS`` after it was issued;
- can be revoked, or regenerated (which revokes the old link) by staff.

Invalid, expired and revoked tokens all look the same to callers (not found), so the API
never confirms that a token existed. Links are built as ``<branch site>/track-order#<token>``:
the token is in the URL fragment, which browsers never send to servers, logs or referrers.
"""

import hashlib
import secrets
from datetime import timedelta

from django.conf import settings
from django.utils import timezone

from apps.orders.models import Order

MAX_TOKEN_LENGTH = 100


def hash_token(token: str) -> str:
    return hashlib.sha256(token.encode()).hexdigest()


def issue_tracking_token(order: Order) -> str:
    """Create (or replace) the order's tracking token and return the raw token once."""
    token = secrets.token_urlsafe(32)
    order.tracking_token_hash = hash_token(token)
    order.tracking_expires_at = timezone.now() + timedelta(days=settings.ORDER_TRACKING_DAYS)
    order.tracking_revoked_at = None
    order.save(
        update_fields=[
            "tracking_token_hash",
            "tracking_expires_at",
            "tracking_revoked_at",
            "updated_at",
        ]
    )
    return token


def revoke_tracking(order: Order) -> None:
    order.tracking_revoked_at = timezone.now()
    order.save(update_fields=["tracking_revoked_at", "updated_at"])


def tracking_state(order: Order) -> str:
    """ "active", "revoked", "expired" or "none" (for staff)."""
    if not order.tracking_token_hash:
        return "none"
    if order.tracking_revoked_at:
        return "revoked"
    if order.tracking_expires_at and order.tracking_expires_at <= timezone.now():
        return "expired"
    return "active"


def order_for_token(token: str) -> Order | None:
    """The order a valid, current token opens; None for anything else."""
    if not token or len(token) > MAX_TOKEN_LENGTH:
        return None
    order = (
        Order.objects.select_related("branch")
        .prefetch_related("items")
        .filter(tracking_token_hash=hash_token(token))
        .first()
    )
    if order is None or tracking_state(order) != "active":
        return None
    return order


def tracking_url(order: Order, token: str) -> str:
    base = (order.branch.website_url or settings.CUSTOMER_SITE_URL).rstrip("/")
    return f"{base}/track-order#{token}"
