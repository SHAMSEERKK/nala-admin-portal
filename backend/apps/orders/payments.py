"""Online card payments with Stripe Checkout (Stripe's own hosted payment page).

Flow: the guest chooses to pay online -> the order is saved as AWAITING_PAYMENT (hidden from
staff, no emails) -> the guest is sent to a Stripe Checkout page for exactly the server-priced
total -> Stripe tells us the result by a signed webhook:

- ``checkout.session.completed`` (paid): the order becomes NEW and PAID, the guest gets their
  confirmation and the restaurant its new-order email (``services.mark_paid``);
- ``checkout.session.expired`` (the guest left without paying): PAYMENT_ABANDONED.

The guest's return to the website proves nothing; only the signed webhook marks an order paid.
Card details never reach this server. A paid order that staff reject or cancel is refunded in
full (``refund``). Keys come from the server's environment (STRIPE_SECRET_KEY,
STRIPE_WEBHOOK_SECRET); without them online payment can't be switched on.
"""

import logging
from datetime import timedelta
from decimal import Decimal

import stripe
from django.conf import settings
from django.utils import timezone

from apps.core.exceptions import BusinessRuleViolation

logger = logging.getLogger(__name__)

#: Paths on the customer website Stripe sends the guest back to.
SUCCESS_PATH = "/order/confirmed?payment=success"
CANCEL_PATH = "/checkout?payment=cancelled"


def stripe_ready() -> bool:
    return bool(settings.STRIPE_SECRET_KEY and settings.STRIPE_WEBHOOK_SECRET)


def _client() -> stripe.StripeClient:
    return stripe.StripeClient(settings.STRIPE_SECRET_KEY)


def _pence(amount: Decimal) -> int:
    return int((amount * 100).quantize(Decimal("1")))


def _site(order) -> str:
    return (order.branch.website_url or settings.CUSTOMER_SITE_URL).rstrip("/")


def create_checkout(order) -> str:
    """Open a Stripe Checkout page for the order and return its URL (saved on the order)."""
    currency = order.currency.lower()
    delivery = order.delivery_fee - order.discount
    if delivery >= 0:
        # Itemised; free (or cheaper) delivery simply lowers the delivery line.
        line_items = [
            {
                "quantity": item.quantity,
                "price_data": {
                    "currency": currency,
                    "unit_amount": _pence(item.unit_price),
                    "product_data": {
                        "name": f"{item.name} ({item.variant_name})"
                        if item.variant_name
                        else item.name
                    },
                },
            }
            for item in order.items.all()
        ]
        if delivery > 0:
            line_items.append(
                {
                    "quantity": 1,
                    "price_data": {
                        "currency": currency,
                        "unit_amount": _pence(delivery),
                        "product_data": {"name": "Delivery"},
                    },
                }
            )
    else:
        # Stripe has no minus lines: an offer off the food makes it one line for the total.
        count = sum(item.quantity for item in order.items.all())
        line_items = [
            {
                "quantity": 1,
                "price_data": {
                    "currency": currency,
                    "unit_amount": _pence(order.total),
                    "product_data": {
                        "name": f"NALA {order.branch.name} order {order.reference}",
                        "description": f"{count} item{'s' if count != 1 else ''} and delivery, "
                        f"with {order.offer_name} (-{order.discount} {order.currency})",
                    },
                },
            }
        ]
    expires = timezone.now() + timedelta(minutes=max(30, settings.STRIPE_CHECKOUT_MINUTES))
    metadata = {"order": str(order.public_id), "reference": order.reference}
    try:
        session = _client().v1.checkout.sessions.create(
            {
                "mode": "payment",
                # cards, Apple Pay and Google Pay (Stripe replaced payment_method_types with this)
                "allowed_payment_method_types": ["card"],
                "line_items": line_items,
                "customer_email": order.customer_email,
                "client_reference_id": str(order.public_id),
                "metadata": metadata,
                "payment_intent_data": {
                    "metadata": metadata,
                    "description": f"NALA {order.branch.name} order {order.reference}",
                },
                "success_url": _site(order) + SUCCESS_PATH,
                "cancel_url": _site(order) + CANCEL_PATH,
                "expires_at": int(expires.timestamp()),
            },
            {"idempotency_key": f"checkout-{order.public_id}"},
        )
    except stripe.StripeError as exc:
        logger.exception("Stripe Checkout could not be opened for %s", order.reference)
        raise BusinessRuleViolation(
            "Online payment isn't working right now. Please try again, or choose to pay on "
            "delivery.",
            code="payment_unavailable",
        ) from exc
    # The amount Stripe will take must be the order's total, to the penny.
    if session.amount_total is not None and session.amount_total != _pence(order.total):
        logger.error(
            "Stripe total %s differs from order %s total %s",
            session.amount_total,
            order.reference,
            order.total,
        )
        raise BusinessRuleViolation(
            "Online payment isn't working right now. Please choose to pay on delivery.",
            code="payment_unavailable",
        )
    order.stripe_session_id = session.id
    order.stripe_checkout_url = session.url
    order.save(update_fields=["stripe_session_id", "stripe_checkout_url", "updated_at"])
    return session.url


def verify_event(payload: bytes, signature: str | None) -> dict | None:
    """The webhook's event as a plain dict, if Stripe signed it with our endpoint secret;
    else None."""
    if not settings.STRIPE_WEBHOOK_SECRET:
        return None
    try:
        event = stripe.Webhook.construct_event(payload, signature, settings.STRIPE_WEBHOOK_SECRET)
    except (ValueError, stripe.SignatureVerificationError):
        return None
    return event.to_dict()


def refund(order) -> str:
    """Refund an online payment in full. Returns the refund id; raises stripe.StripeError."""
    result = _client().v1.refunds.create(
        {
            "payment_intent": order.stripe_payment_intent,
            "metadata": {"order": str(order.public_id), "reference": order.reference},
        },
        {"idempotency_key": f"refund-{order.public_id}"},
    )
    return result.id
