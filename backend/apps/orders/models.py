"""Online food orders (delivery), per branch.

An order keeps its own snapshot of every product name, option and price at the time it
was placed, so later menu changes never rewrite past orders. Payment isn't taken yet
(guests pay on delivery); ``payment_method`` / ``payment_status`` are the place a future
payment step plugs in without changing the order structure. ``fulfilment`` leaves room
for collection or dine-in orders later.
"""

import secrets
import string
from decimal import Decimal

from django.conf import settings
from django.core.validators import MinValueValidator
from django.db import models
from django.db.models import Q

from apps.branches.models import Branch
from apps.core.models import PublicIdModel, TimeStampedModel
from apps.menu.models import MenuItem, MenuItemVariant

ZERO = Decimal("0.00")


class OrderStatus(models.TextChoices):
    NEW = "new", "New"
    ACCEPTED = "accepted", "Accepted"
    PREPARING = "preparing", "Preparing"
    READY = "ready", "Ready"
    OUT_FOR_DELIVERY = "out_for_delivery", "Out for delivery"
    COMPLETED = "completed", "Completed"
    REJECTED = "rejected", "Rejected"
    CANCELLED = "cancelled", "Cancelled"
    #: Paying online: placed, but the guest hasn't finished paying at Stripe yet.
    AWAITING_PAYMENT = "awaiting_payment", "Awaiting payment"
    #: Paying online: the guest left Stripe's payment page without paying (it expired).
    PAYMENT_ABANDONED = "payment_abandoned", "Payment not completed"


#: Still being handled (shown as "active" to staff).
ACTIVE_STATUSES = frozenset(
    {
        OrderStatus.NEW,
        OrderStatus.ACCEPTED,
        OrderStatus.PREPARING,
        OrderStatus.READY,
        OrderStatus.OUT_FOR_DELIVERY,
    }
)
CLOSED_STATUSES = frozenset({OrderStatus.COMPLETED, OrderStatus.REJECTED, OrderStatus.CANCELLED})
#: Online-payment orders that were never paid: kept for the record, never shown to staff.
UNPAID_ONLINE_STATUSES = frozenset({OrderStatus.AWAITING_PAYMENT, OrderStatus.PAYMENT_ABANDONED})


class Fulfilment(models.TextChoices):
    DELIVERY = "delivery", "Delivery"


class PaymentMethod(models.TextChoices):
    PAY_ON_DELIVERY = "pay_on_delivery", "Pay on delivery"
    CARD_ONLINE = "card_online", "Paid online (card)"


class PaymentStatus(models.TextChoices):
    UNPAID = "unpaid", "Unpaid"
    PAID = "paid", "Paid"
    REFUNDED = "refunded", "Refunded"


class BranchOrderSettings(TimeStampedModel):
    """Per-branch online ordering rules (edited from the admin Orders page)."""

    branch = models.OneToOneField(Branch, on_delete=models.CASCADE, related_name="order_settings")
    accepting_orders = models.BooleanField(default=True)
    delivery_fee = models.DecimalField(
        max_digits=10,
        decimal_places=2,
        default=Decimal("3.50"),
        validators=[MinValueValidator(ZERO)],
    )
    minimum_order = models.DecimalField(
        max_digits=10,
        decimal_places=2,
        default=Decimal("15.00"),
        validators=[MinValueValidator(ZERO)],
    )
    max_quantity_per_item = models.PositiveSmallIntegerField(default=20)
    payment_note = models.CharField(
        max_length=200, default="Pay by card or cash when your order arrives."
    )
    #: When the website takes orders, Monday first: 7 entries, each ``null`` (no orders that
    #: day) or ``{"opens": "HH:MM", "closes": "HH:MM"}`` in the branch's timezone; a close at
    #: or before the opening time runs past midnight. Empty: no limit (orders at any time).
    order_hours = models.JSONField(default=list, blank=True)
    #: Deliveries only within this distance of the restaurant (straight line, by postcode).
    #: Null: no limit.
    delivery_radius_miles = models.DecimalField(
        max_digits=5,
        decimal_places=1,
        null=True,
        blank=True,
        validators=[MinValueValidator(Decimal("0.5"))],
    )
    #: Where the radius is measured from: the branch postcode's position, looked up when the
    #: radius is saved (or the first time it's needed).
    origin_postcode = models.CharField(max_length=10, blank=True)
    origin_latitude = models.FloatField(null=True, blank=True)
    origin_longitude = models.FloatField(null=True, blank=True)
    #: How guests may pay: online by card (Stripe; needs the server's Stripe keys) and/or
    #: by card or cash on delivery. At least one is on.
    pay_online = models.BooleanField(default=False)
    pay_on_delivery = models.BooleanField(default=True)

    class Meta:
        verbose_name_plural = "branch order settings"

    def __str__(self) -> str:
        return f"Order settings for {self.branch}"


_REF_ALPHABET = "".join(c for c in string.ascii_uppercase + string.digits if c not in "0O1IL")


def generate_reference() -> str:
    return "O-" + "".join(secrets.choice(_REF_ALPHABET) for _ in range(7))


class Order(PublicIdModel, TimeStampedModel):
    branch = models.ForeignKey(Branch, on_delete=models.PROTECT, related_name="orders")
    reference = models.CharField(max_length=12, unique=True, default=generate_reference)
    status = models.CharField(max_length=20, choices=OrderStatus.choices, default=OrderStatus.NEW)
    fulfilment = models.CharField(
        max_length=20, choices=Fulfilment.choices, default=Fulfilment.DELIVERY
    )

    customer_name = models.CharField(max_length=150)
    customer_email = models.EmailField()
    #: The guest's WhatsApp number, for order updates.
    customer_phone = models.CharField(max_length=30)
    delivery_address = models.TextField()
    customer_notes = models.TextField(blank=True)
    internal_notes = models.TextField(blank=True)

    currency = models.CharField(max_length=3, default="GBP")
    subtotal = models.DecimalField(max_digits=10, decimal_places=2)
    delivery_fee = models.DecimalField(max_digits=10, decimal_places=2, default=ZERO)
    #: Taken off by a whole-order offer (OrderOffer); total = subtotal + delivery_fee - discount.
    discount = models.DecimalField(max_digits=10, decimal_places=2, default=ZERO)
    #: The offer's name as the guest saw it when ordering (kept if the offer is later changed).
    offer_name = models.CharField(max_length=80, blank=True)
    total = models.DecimalField(max_digits=10, decimal_places=2)
    # Payment: on delivery, or online by card through Stripe Checkout (apps.orders.payments).
    payment_method = models.CharField(
        max_length=30, choices=PaymentMethod.choices, default=PaymentMethod.PAY_ON_DELIVERY
    )
    payment_status = models.CharField(
        max_length=20, choices=PaymentStatus.choices, default=PaymentStatus.UNPAID
    )
    #: Stripe Checkout: the payment page this order was sent to, and the payment once made.
    stripe_session_id = models.CharField(max_length=255, blank=True, db_index=True)
    stripe_checkout_url = models.URLField(max_length=1000, blank=True)
    stripe_payment_intent = models.CharField(max_length=255, blank=True)
    paid_at = models.DateTimeField(null=True, blank=True)
    refunded_at = models.DateTimeField(null=True, blank=True)

    # NULL (not "") when absent: the unique constraint below applies to real keys only.
    idempotency_key = models.CharField(max_length=100, null=True, blank=True)  # noqa: DJ001
    # Order tracking without login: a random token is the guest's private access credential.
    # Only its SHA-256 hash is stored; the raw token exists in the guest's email and browser.
    # Expires, and can be revoked (or regenerated, which revokes the old link).
    tracking_token_hash = models.CharField(max_length=64, blank=True, db_index=True)
    tracking_expires_at = models.DateTimeField(null=True, blank=True)
    tracking_revoked_at = models.DateTimeField(null=True, blank=True)
    accepted_at = models.DateTimeField(null=True, blank=True)
    preparing_at = models.DateTimeField(null=True, blank=True)
    ready_at = models.DateTimeField(null=True, blank=True)
    dispatched_at = models.DateTimeField(null=True, blank=True)
    completed_at = models.DateTimeField(null=True, blank=True)
    cancelled_at = models.DateTimeField(null=True, blank=True)
    cancellation_reason = models.CharField(max_length=255, blank=True)

    class Meta:
        ordering = ["-created_at", "-id"]
        permissions = [
            ("view_orders", "Can view online orders"),
            ("manage_orders", "Can accept, update and cancel online orders"),
        ]
        constraints = [
            models.UniqueConstraint(
                fields=["branch", "idempotency_key"],
                condition=Q(idempotency_key__isnull=False),
                name="order_unique_idempotency_key_per_branch",
            ),
            models.CheckConstraint(
                condition=Q(subtotal__gte=0) & Q(delivery_fee__gte=0) & Q(total__gte=0),
                name="order_amounts_not_negative",
            ),
        ]
        indexes = [models.Index(fields=["branch", "status", "-created_at"])]

    def __str__(self) -> str:
        return self.reference


class OrderItem(models.Model):
    """One line of an order, with the product's name, option and price as ordered."""

    order = models.ForeignKey(Order, on_delete=models.CASCADE, related_name="items")
    menu_item = models.ForeignKey(
        MenuItem, null=True, blank=True, on_delete=models.SET_NULL, related_name="+"
    )
    variant = models.ForeignKey(
        MenuItemVariant, null=True, blank=True, on_delete=models.SET_NULL, related_name="+"
    )
    name = models.CharField(max_length=120)
    variant_name = models.CharField(max_length=80, blank=True)
    unit_price = models.DecimalField(max_digits=10, decimal_places=2)
    quantity = models.PositiveSmallIntegerField(validators=[MinValueValidator(1)])
    line_total = models.DecimalField(max_digits=10, decimal_places=2)
    notes = models.CharField(max_length=200, blank=True)

    class Meta:
        ordering = ["id"]
        constraints = [
            models.CheckConstraint(
                condition=Q(quantity__gte=1), name="order_item_quantity_positive"
            )
        ]

    def __str__(self) -> str:
        return f"{self.quantity} x {self.name}"


class OrderEvent(models.Model):
    """Status history: who changed what, when and why."""

    order = models.ForeignKey(Order, on_delete=models.CASCADE, related_name="events")
    from_status = models.CharField(max_length=20, blank=True)
    to_status = models.CharField(max_length=20)
    actor = models.ForeignKey(
        settings.AUTH_USER_MODEL, null=True, blank=True, on_delete=models.SET_NULL, related_name="+"
    )
    reason = models.CharField(max_length=255, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["created_at", "id"]

    def __str__(self) -> str:
        return f"{self.order} {self.from_status or 'created'} -> {self.to_status}"


class NotificationKind(models.TextChoices):
    CONFIRMATION = "confirmation", "Order confirmation"
    STATUS_UPDATE = "status_update", "Status update"


class NotificationStatus(models.TextChoices):
    PENDING = "pending", "Pending"
    SENT = "sent", "Sent"
    FAILED = "failed", "Failed"


class OrderNotification(models.Model):
    """One email to the guest about an order (an outbox row).

    Written in the same transaction as the change that causes it and sent by a Celery
    worker afterwards, so an email never goes out for a rolled-back order and a failed
    email never undoes an order. Retried with back-off; the outcome is kept for staff.
    """

    order = models.ForeignKey(Order, on_delete=models.CASCADE, related_name="notifications")
    kind = models.CharField(max_length=20, choices=NotificationKind.choices)
    #: For status updates: the status the email announces.
    order_status = models.CharField(max_length=20, blank=True)
    channel = models.CharField(max_length=20, default="email")
    recipient = models.EmailField()
    status = models.CharField(
        max_length=10, choices=NotificationStatus.choices, default=NotificationStatus.PENDING
    )
    attempts = models.PositiveSmallIntegerField(default=0)
    last_error = models.CharField(max_length=500, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)
    sent_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        ordering = ["created_at", "id"]

    def __str__(self) -> str:
        return f"{self.order} {self.kind} -> {self.recipient} ({self.status})"


class OfferKind(models.TextChoices):
    PERCENT_OFF = "percent_off", "% off the order"
    AMOUNT_OFF = "amount_off", "Amount off the order"
    FREE_DELIVERY = "free_delivery", "Free delivery"


class OrderOffer(PublicIdModel, TimeStampedModel):
    """A whole-order deal applied automatically at checkout, e.g. "10% off orders over £40" or
    "Free delivery over £30". When several apply, the guest gets the one that saves the most.
    The minimum is on the food (subtotal), before delivery."""

    branch = models.ForeignKey(Branch, on_delete=models.CASCADE, related_name="order_offers")
    #: shown to guests, e.g. "10% off orders over £40"
    name = models.CharField(max_length=80)
    kind = models.CharField(max_length=20, choices=OfferKind.choices)
    #: percent (1 to 100) or amount in the branch currency; unused for free delivery
    value = models.DecimalField(max_digits=8, decimal_places=2, default=ZERO)
    min_subtotal = models.DecimalField(max_digits=10, decimal_places=2, default=ZERO)
    #: optional dates (inclusive, branch's own calendar); empty means no limit
    starts_on = models.DateField(null=True, blank=True)
    ends_on = models.DateField(null=True, blank=True)
    active = models.BooleanField(default=True)

    class Meta:
        ordering = ["min_subtotal", "name"]

    def __str__(self) -> str:
        return self.name
