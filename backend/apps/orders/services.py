"""Order placement and the order lifecycle.

Placing an order: ordering must be switched on and within the branch's order hours; the
address must be inside the delivery radius (when one is set); prices always come from the
current menu, never from the browser; every product must belong to the branch, be on the
menu and available; an option must be chosen where the product has options; the minimum
order applies. The guest gets a confirmation email and the restaurant a new-order alert:
at once for pay-on-delivery orders, and once Stripe confirms payment for online ones
(apps.orders.payments).
An Idempotency-Key makes a repeated submission (double click, refresh, retry) return the
first order instead of creating a second one.

Status changes go through ``set_status`` only, under a row lock, following TRANSITIONS.
"""

import logging
from dataclasses import dataclass
from decimal import ROUND_HALF_UP, Decimal
from uuid import UUID

import stripe
from django.core.cache import cache
from django.db import IntegrityError, transaction
from django.utils import timezone
from psycopg import errors as pg_errors

from apps.branches.models import Branch
from apps.core.exceptions import BusinessRuleViolation, ConflictError
from apps.core.mail import queue_staff_alert
from apps.menu.models import MenuItem
from apps.orders import payments
from apps.orders.availability import closed_message, ordering_status
from apps.orders.delivery import check_delivery_area
from apps.orders.models import (
    BranchOrderSettings,
    Order,
    OrderEvent,
    OrderItem,
    OrderStatus,
    PaymentMethod,
    PaymentStatus,
)
from apps.orders.notifications import queue_confirmation, queue_status_update
from apps.orders.offers import best_saving
from apps.orders.tracking import issue_tracking_token

S = OrderStatus
logger = logging.getLogger(__name__)
CENT = Decimal("0.01")

#: Allowed next statuses. Delivery flow: New -> Accepted -> Preparing -> Ready ->
#: Out for delivery -> Completed. A new order can be rejected; an order can be cancelled
#: until it leaves the kitchen (Ready and later can't be cancelled).
TRANSITIONS: dict[str, set[str]] = {
    S.NEW: {S.ACCEPTED, S.REJECTED, S.CANCELLED},
    S.ACCEPTED: {S.PREPARING, S.CANCELLED},
    S.PREPARING: {S.READY, S.CANCELLED},
    S.READY: {S.OUT_FOR_DELIVERY},
    S.OUT_FOR_DELIVERY: {S.COMPLETED},
}
#: Which timestamp each status sets.
STAMP = {
    S.ACCEPTED: "accepted_at",
    S.PREPARING: "preparing_at",
    S.READY: "ready_at",
    S.OUT_FOR_DELIVERY: "dispatched_at",
    S.COMPLETED: "completed_at",
    S.REJECTED: "cancelled_at",
    S.CANCELLED: "cancelled_at",
}
NEEDS_REASON = {S.REJECTED, S.CANCELLED}


def get_settings(branch: Branch) -> BranchOrderSettings:
    settings, _ = BranchOrderSettings.objects.get_or_create(branch=branch)
    return settings


def money(amount: Decimal, currency: str) -> str:
    symbol = {"GBP": "£", "EUR": "€", "USD": "$"}.get(currency, "")
    return f"{symbol}{amount:.2f}" if symbol else f"{amount:.2f} {currency}"


def allowed_next(order: Order) -> list[str]:
    return [s for s in S.values if s in TRANSITIONS.get(order.status, set())]


@dataclass(frozen=True)
class LineRequest:
    item_id: UUID
    quantity: int
    variant_id: UUID | None = None
    notes: str = ""


def _replay(branch: Branch, key: str | None) -> Order | None:
    return Order.objects.filter(branch=branch, idempotency_key=key).first() if key else None


def place_order(
    branch: Branch,
    *,
    lines: list[LineRequest],
    customer_name: str,
    customer_email: str,
    customer_phone: str,
    delivery_address: str,
    customer_notes: str = "",
    idempotency_key: str | None = None,
    payment_method: str | None = None,
) -> tuple[Order, bool, str | None]:
    """Create an online delivery order. Returns (order, created, tracking token).

    The tracking token is issued only once the order is saved, and returned only when the
    order is created (a replay of the same Idempotency-Key gets None: the token was already
    handed to that browser and emailed). The confirmation email is queued to go out after
    the transaction commits; if it fails, the order stands.
    """
    existing = _replay(branch, idempotency_key)
    if existing:
        return existing, False, None

    settings = get_settings(branch)
    if not settings.accepting_orders:
        raise BusinessRuleViolation(
            "We're not taking online orders right now. Please call us to order.",
            code="not_accepting_orders",
        )
    hours = ordering_status(settings, branch)
    if not hours["open"]:
        raise BusinessRuleViolation(
            closed_message(hours["next_open"], branch),
            code="ordering_closed",
            next_open=hours["next_open"].isoformat() if hours["next_open"] else None,
        )
    if not lines:
        raise BusinessRuleViolation("Your order is empty.", code="empty_order")
    method = payment_method or (
        PaymentMethod.PAY_ON_DELIVERY if settings.pay_on_delivery else PaymentMethod.CARD_ONLINE
    )
    online_ok = settings.pay_online and payments.stripe_ready(branch)
    if (method == PaymentMethod.CARD_ONLINE and not online_ok) or (
        method == PaymentMethod.PAY_ON_DELIVERY and not settings.pay_on_delivery
    ):
        raise BusinessRuleViolation(
            "That way of paying isn't available. Please choose another.",
            code="payment_method_unavailable",
        )
    online = method == PaymentMethod.CARD_ONLINE

    products = {
        p.public_id: p
        for p in MenuItem.objects.filter(
            branch=branch, public_id__in={line.item_id for line in lines}
        )
        .select_related("category")
        .prefetch_related("variants")
    }

    unavailable: list[str] = []
    rows: list[dict] = []
    for line in lines:
        product = products.get(line.item_id)
        orderable = (
            product is not None
            and product.archived_at is None
            and product.is_available
            and product.category.archived_at is None
            and product.category.is_active
        )
        if not orderable:
            unavailable.append(product.name if product else "An item")
            continue
        options = [v for v in product.variants.all() if v.is_active]
        variant = None
        if options:
            variant = next((v for v in options if v.public_id == line.variant_id), None)
            if variant is None:
                if line.variant_id:
                    unavailable.append(product.name)
                    continue
                raise BusinessRuleViolation(
                    f"Choose an option for {product.name}.", code="option_required"
                )
        elif line.variant_id:
            unavailable.append(product.name)
            continue
        if not 1 <= line.quantity <= settings.max_quantity_per_item:
            raise BusinessRuleViolation(
                f"You can order up to {settings.max_quantity_per_item} of each item.",
                code="invalid_quantity",
            )
        unit = variant.price if variant else product.price
        rows.append(
            {
                "menu_item": product,
                "variant": variant,
                "name": product.name,
                "variant_name": variant.name if variant else "",
                "unit_price": unit,
                "quantity": line.quantity,
                "line_total": (unit * line.quantity).quantize(CENT, ROUND_HALF_UP),
                "notes": line.notes.strip()[:200],
            }
        )

    if unavailable:
        raise BusinessRuleViolation(
            "Sorry, some items are no longer available: " + ", ".join(unavailable) + ".",
            code="items_unavailable",
            items=unavailable,
        )

    subtotal = sum((r["line_total"] for r in rows), Decimal("0")).quantize(CENT)
    if subtotal < settings.minimum_order:
        raise BusinessRuleViolation(
            f"The minimum order for delivery is {money(settings.minimum_order, branch.currency)}.",
            code="below_minimum",
            minimum=str(settings.minimum_order),
        )
    check_delivery_area(settings, branch, delivery_address)
    fee = settings.delivery_fee
    deal = best_saving(branch, subtotal, fee)
    discount = deal.amount if deal else Decimal("0.00")

    try:
        with transaction.atomic():
            order = Order.objects.create(
                branch=branch,
                customer_name=customer_name.strip(),
                customer_email=customer_email.strip(),
                customer_phone=customer_phone.strip(),
                delivery_address=delivery_address.strip(),
                customer_notes=customer_notes.strip(),
                currency=branch.currency,
                subtotal=subtotal,
                delivery_fee=fee,
                discount=discount,
                offer_name=deal.offer.name if deal else "",
                total=subtotal + fee - discount,
                idempotency_key=idempotency_key,
                payment_method=method,
                status=S.AWAITING_PAYMENT if online else S.NEW,
            )
            OrderItem.objects.bulk_create(OrderItem(order=order, **r) for r in rows)
            OrderEvent.objects.create(
                order=order,
                to_status=order.status,
                reason="Placed online, paying by card" if online else "Placed online",
            )
            token = issue_tracking_token(order)
            if online:
                # Emails wait for the payment; the token waits with them (for the email's
                # tracking link) and is never stored in the database.
                cache.set(_token_key(order), token, PENDING_TOKEN_SECONDS)
            else:
                queue_confirmation(order, token)
                queue_new_order_alert(order)
    except IntegrityError as exc:
        # Same key submitted twice at once: return the order that won.
        if isinstance(exc.__cause__, pg_errors.UniqueViolation) and idempotency_key:
            existing = _replay(branch, idempotency_key)
            if existing:
                return existing, False, None
        raise
    return order, True, token


#: How long a paying guest's tracking token waits for the payment (beyond Stripe's 24h max).
PENDING_TOKEN_SECONDS = 60 * 60 * 25


def _token_key(order: Order) -> str:
    return f"order-pending-token:{order.public_id}"


def mark_paid(order: Order, *, payment_intent: str) -> bool:
    """Stripe confirmed the payment: the order goes to the restaurant as NEW and PAID, and
    the emails go out. Repeats (Stripe retries webhooks) change nothing. Returns whether it
    changed the order."""
    with transaction.atomic():
        order = Order.objects.select_for_update().get(pk=order.pk)
        if order.payment_status != PaymentStatus.UNPAID:
            return False
        frm = order.status
        order.payment_status = PaymentStatus.PAID
        order.paid_at = timezone.now()
        order.stripe_payment_intent = payment_intent or ""
        if frm in (S.AWAITING_PAYMENT, S.PAYMENT_ABANDONED):
            order.status = S.NEW
        order.save()
        OrderEvent.objects.create(
            order=order, from_status=frm, to_status=order.status, reason="Paid online by card"
        )
        token = cache.get(_token_key(order))
        queue_confirmation(order, token)
        queue_new_order_alert(order)
    cache.delete(_token_key(order))
    return True


def mark_abandoned(order: Order) -> bool:
    """The guest left Stripe's page without paying and it expired."""
    with transaction.atomic():
        order = Order.objects.select_for_update().get(pk=order.pk)
        if order.status != S.AWAITING_PAYMENT:
            return False
        order.status = S.PAYMENT_ABANDONED
        order.save(update_fields=["status", "updated_at"])
        OrderEvent.objects.create(
            order=order,
            from_status=S.AWAITING_PAYMENT,
            to_status=S.PAYMENT_ABANDONED,
            reason="Payment page expired unpaid",
        )
    cache.delete(_token_key(order))
    return True


def queue_new_order_alert(order: Order) -> bool:
    """Email the restaurant (the branch email) about a new online order."""
    total = money(order.total, order.currency)
    items = "; ".join(
        f"{i.quantity} x {i.name}" + (f" ({i.variant_name})" if i.variant_name else "")
        for i in order.items.all()
    )
    paid = order.payment_status == PaymentStatus.PAID
    return queue_staff_alert(
        subject=f"New online order {order.reference}: {total}, {order.customer_name}",
        template="staff_alert",
        context={
            "eyebrow": "New online order",
            "headline": f"{order.customer_name} ordered for delivery ({total})",
            "intro": "A new delivery order came in from the website"
            + (", paid online by card" if paid else "")
            + ". Accept it in the admin portal so the guest knows it's on its way.",
            "rows": [
                ("Order", order.reference),
                ("Items", items),
                ("Subtotal", money(order.subtotal, order.currency)),
                ("Delivery", money(order.delivery_fee, order.currency)),
                *(
                    [(f"Offer: {order.offer_name}", "-" + money(order.discount, order.currency))]
                    if order.discount
                    else []
                ),
                ("Total", f"{total} (paid online)" if paid else f"{total} (pay on delivery)"),
                ("Guest", order.customer_name),
                ("Phone", order.customer_phone),
                ("Email", order.customer_email),
                ("Address", order.delivery_address),
            ],
            "requests": order.customer_notes,
            "requests_label": "Order notes",
            "guest_email": order.customer_email,
            "footer": "Ordered on the website. Reply to this email to write to the guest.",
            "admin_path": "/orders",
        },
        branch=order.branch,
        reply_to=order.customer_email,
    )


#: Permission needed to move an order to each status.
STATUS_PERMISSIONS: dict[str, str] = {
    S.ACCEPTED: "orders.accept_orders",
    S.REJECTED: "orders.accept_orders",
    S.PREPARING: "orders.update_preparation",
    S.READY: "orders.update_preparation",
    S.OUT_FOR_DELIVERY: "orders.dispatch_orders",
    S.COMPLETED: "orders.dispatch_orders",
    S.CANCELLED: "orders.cancel_orders",
}


def set_status(order: Order, to: str, actor=None, *, reason: str = "") -> Order:
    """The single place an order's status changes."""
    reason = reason.strip()
    with transaction.atomic():
        order = Order.objects.select_for_update().get(pk=order.pk)
        frm = order.status
        if to not in TRANSITIONS.get(frm, set()):
            raise ConflictError(
                f"A {S(frm).label.lower()} order can't be changed to {S(to).label.lower()}.",
                code="invalid_transition",
                allowed=allowed_next(order),
            )
        if to in NEEDS_REASON and not reason:
            raise BusinessRuleViolation(
                "Please give a reason (the guest may ask why).", code="reason_required"
            )
        order.status = to
        setattr(order, STAMP[to], timezone.now())
        if to in NEEDS_REASON:
            order.cancellation_reason = reason[:255]
        order.save()
        OrderEvent.objects.create(
            order=order,
            from_status=frm,
            to_status=to,
            actor=actor if getattr(actor, "is_authenticated", False) else None,
            reason=reason[:255],
        )
        # Guest emails follow real status changes only (switched off unless enabled).
        queue_status_update(order)
    if to in NEEDS_REASON and order.payment_status == PaymentStatus.PAID:
        refund_order(order, actor)
    return order


def refund_order(order: Order, actor=None) -> bool:
    """Refund a paid online order in full (a rejected or cancelled one). If Stripe refuses,
    the order says so in its history, for staff to refund it from the Stripe dashboard."""
    if order.payment_method != PaymentMethod.CARD_ONLINE or not order.stripe_payment_intent:
        return False
    staff = actor if getattr(actor, "is_authenticated", False) else None
    try:
        refund_id = payments.refund(order)
    except stripe.StripeError as exc:
        logger.exception("Refund failed for %s", order.reference)
        OrderEvent.objects.create(
            order=order,
            from_status=order.status,
            to_status=order.status,
            actor=staff,
            reason=f"Refund failed, refund it in Stripe: {exc}"[:255],
        )
        return False
    Order.objects.filter(pk=order.pk).update(
        payment_status=PaymentStatus.REFUNDED, refunded_at=timezone.now()
    )
    order.refresh_from_db()
    OrderEvent.objects.create(
        order=order,
        from_status=order.status,
        to_status=order.status,
        actor=staff,
        reason=f"Refunded in full ({refund_id})"[:255],
    )
    return True
