from rest_framework import serializers

from apps.orders.availability import ordering_status, validate_order_hours
from apps.orders.delivery import set_origin
from apps.orders.models import BranchOrderSettings, Order, OrderStatus, PaymentMethod
from apps.orders.payments import stripe_ready
from apps.orders.services import STATUS_PERMISSIONS, allowed_next
from apps.orders.tracking import tracking_state

PHONE = r"^[0-9+()\-\s]{7,20}$"
# No postcode format is enforced for now (decided 2026-12-01): a delivery address only needs to
# be 10+ characters. Add a postcode / delivery-zone check here once delivery zones exist.


# --- admin ------------------------------------------------------------------------------------


class OrderItemSerializer(serializers.Serializer):
    name = serializers.CharField()
    variant_name = serializers.CharField()
    quantity = serializers.IntegerField()
    unit_price = serializers.DecimalField(max_digits=10, decimal_places=2)
    line_total = serializers.DecimalField(max_digits=10, decimal_places=2)
    notes = serializers.CharField()


class OrderListSerializer(serializers.ModelSerializer):
    """``context["can"]``: the caller's permission codes at the order's branch. Without the
    matching permission, contact details are blank and amounts null."""

    CONTACT_FIELDS = ("customer_phone", "customer_email", "delivery_address")
    AMOUNT_FIELDS = ("total", "subtotal", "delivery_fee")

    id = serializers.UUIDField(source="public_id", read_only=True)
    status_label = serializers.CharField(source="get_status_display", read_only=True)
    item_count = serializers.SerializerMethodField()

    class Meta:
        model = Order
        fields = [
            "id",
            "reference",
            "status",
            "status_label",
            "fulfilment",
            "created_at",
            "customer_name",
            "customer_phone",
            "delivery_address",
            "item_count",
            "total",
            "currency",
            "payment_status",
        ]

    def to_representation(self, instance):
        data = super().to_representation(instance)
        if "orders.view_order_customers" not in self.context["can"]:
            data.update({f: "" for f in self.CONTACT_FIELDS if f in data})
            for n in data.get("notifications", []):
                n["recipient"] = ""
        if "orders.view_order_amounts" not in self.context["can"]:
            data.update({f: None for f in self.AMOUNT_FIELDS if f in data})
            for line in data.get("items", []):
                line["unit_price"] = line["line_total"] = None
        return data

    def get_item_count(self, obj: Order) -> int:
        return sum(i.quantity for i in obj.items.all())


class OrderDetailSerializer(OrderListSerializer):
    items = OrderItemSerializer(many=True, read_only=True)
    events = serializers.SerializerMethodField()
    allowed_next = serializers.SerializerMethodField()
    notifications = serializers.SerializerMethodField()
    tracking = serializers.SerializerMethodField()

    class Meta(OrderListSerializer.Meta):
        fields = [
            *OrderListSerializer.Meta.fields,
            "customer_email",
            "customer_notes",
            "internal_notes",
            "items",
            "subtotal",
            "delivery_fee",
            "payment_method",
            "paid_at",
            "refunded_at",
            "accepted_at",
            "preparing_at",
            "ready_at",
            "dispatched_at",
            "completed_at",
            "cancelled_at",
            "cancellation_reason",
            "events",
            "allowed_next",
            "notifications",
            "tracking",
            "updated_at",
        ]

    def get_events(self, obj: Order) -> list[dict]:
        return [
            {
                "from_status": e.from_status,
                "to_status": e.to_status,
                "at": e.created_at.isoformat(),
                "by": (e.actor.full_name or e.actor.email) if e.actor else None,
                "reason": e.reason,
            }
            for e in obj.events.select_related("actor").all()
        ]

    def get_allowed_next(self, obj: Order) -> list[str]:
        """Next steps this person may take."""
        return [x for x in allowed_next(obj) if STATUS_PERMISSIONS[x] in self.context["can"]]

    def get_notifications(self, obj: Order) -> list[dict]:
        return [
            {
                "kind": n.kind,
                "order_status": n.order_status,
                "recipient": n.recipient,
                "status": n.status,
                "attempts": n.attempts,
                "last_error": n.last_error,
                "created_at": n.created_at.isoformat(),
                "sent_at": n.sent_at.isoformat() if n.sent_at else None,
            }
            for n in obj.notifications.all()
        ]

    def get_tracking(self, obj: Order) -> dict:
        return {
            "state": tracking_state(obj),
            "expires_at": obj.tracking_expires_at.isoformat() if obj.tracking_expires_at else None,
        }


class StatusChangeSerializer(serializers.Serializer):
    status = serializers.ChoiceField(choices=OrderStatus.choices)
    reason = serializers.CharField(max_length=255, allow_blank=True, required=False, default="")


class OrderNotesSerializer(serializers.Serializer):
    internal_notes = serializers.CharField(max_length=2000, allow_blank=True)


class OrderSettingsSerializer(serializers.ModelSerializer):
    """``origin_*`` (read only): where the delivery radius is measured from, looked up from
    the branch postcode when a radius is saved. ``open_now`` / ``next_open``: the order
    hours as they stand right now."""

    order_hours = serializers.JSONField(required=False)
    #: whether the server has its Stripe keys (online payment can only be on when it does)
    stripe_ready = serializers.SerializerMethodField()
    open_now = serializers.SerializerMethodField()
    next_open = serializers.SerializerMethodField()

    class Meta:
        model = BranchOrderSettings
        fields = [
            "accepting_orders",
            "delivery_fee",
            "minimum_order",
            "max_quantity_per_item",
            "payment_note",
            "order_hours",
            "delivery_radius_miles",
            "origin_postcode",
            "origin_latitude",
            "origin_longitude",
            "pay_online",
            "pay_on_delivery",
            "stripe_ready",
            "open_now",
            "next_open",
        ]
        read_only_fields = ["origin_postcode", "origin_latitude", "origin_longitude"]
        extra_kwargs = {
            "max_quantity_per_item": {"min_value": 1, "max_value": 99},
            "delivery_radius_miles": {"max_value": 100},
        }

    def validate_order_hours(self, value):
        try:
            return validate_order_hours(value)
        except ValueError as exc:
            raise serializers.ValidationError(str(exc)) from exc

    def get_stripe_ready(self, obj) -> bool:
        return stripe_ready()

    def validate(self, attrs):
        online = attrs.get("pay_online", self.instance.pay_online if self.instance else False)
        delivery = attrs.get(
            "pay_on_delivery", self.instance.pay_on_delivery if self.instance else True
        )
        if not online and not delivery:
            raise serializers.ValidationError(
                {"pay_on_delivery": ["Keep at least one way to pay switched on."]}
            )
        if attrs.get("pay_online") and not stripe_ready():
            raise serializers.ValidationError(
                {"pay_online": ["Online payment needs the Stripe keys on the server first."]}
            )
        return attrs

    def _status(self, obj):
        if not hasattr(self, "_hours_status"):
            self._hours_status = ordering_status(obj, obj.branch)
        return self._hours_status

    def get_open_now(self, obj) -> bool:
        return self._status(obj)["open"]

    def get_next_open(self, obj):
        when = self._status(obj)["next_open"]
        return when.isoformat() if when else None

    def save(self, **kwargs):
        settings = super().save(**kwargs)
        if settings.delivery_radius_miles is not None:
            # (Re)measure from the branch postcode; it may have changed since.
            if set_origin(settings, settings.branch):
                settings.save(
                    update_fields=["origin_postcode", "origin_latitude", "origin_longitude"]
                )
            elif settings.origin_latitude is None:
                raise serializers.ValidationError(
                    {
                        "delivery_radius_miles": [
                            "We couldn't find the restaurant's postcode to measure from. "
                            "Check the postcode in Settings, then try again."
                        ]
                    }
                )
        return settings


# --- public (customer website) ----------------------------------------------------------------


class PublicLineSerializer(serializers.Serializer):
    item_id = serializers.UUIDField()
    variant_id = serializers.UUIDField(required=False, allow_null=True)
    quantity = serializers.IntegerField(min_value=1, max_value=99)
    notes = serializers.CharField(max_length=200, allow_blank=True, required=False, default="")


class PublicOrderCreateSerializer(serializers.Serializer):
    """Only what the guest chooses: products, options, quantities and their details.
    Prices and totals are never accepted from the browser."""

    items = PublicLineSerializer(many=True, allow_empty=False, max_length=100)
    customer_name = serializers.CharField(min_length=2, max_length=150)
    customer_email = serializers.EmailField()
    customer_phone = serializers.RegexField(PHONE, max_length=30)
    delivery_address = serializers.CharField(min_length=10, max_length=500)
    customer_notes = serializers.CharField(max_length=500, allow_blank=True, required=False)
    #: card_online: pay now on Stripe's page; pay_on_delivery. Omitted: the branch's default.
    payment_method = serializers.ChoiceField(choices=PaymentMethod.choices, required=False)

    def validate_customer_phone(self, value: str) -> str:
        if sum(c.isdigit() for c in value) < 10:
            raise serializers.ValidationError("Enter a phone number with at least 10 digits.")
        return value


def mask_email(value: str) -> str:
    """a***@gmail.com: enough to recognise, not enough to harvest."""
    name, _, domain = value.partition("@")
    return f"{name[:1]}***@{domain}" if domain else "***"


def mask_phone(value: str) -> str:
    digits = [c for c in value if c.isdigit()]
    return "*** " + "".join(digits[-3:]) if len(digits) >= 3 else "***"


class PublicOrderSerializer(serializers.ModelSerializer):
    """What the guest sees: their own order, its items and progress. Contact details are
    masked (the page only needs to reassure the guest it's their order); no ids."""

    customer_email = serializers.SerializerMethodField()
    customer_phone = serializers.SerializerMethodField()
    status_label = serializers.CharField(source="get_status_display", read_only=True)
    items = OrderItemSerializer(many=True, read_only=True)
    branch = serializers.SerializerMethodField()

    class Meta:
        model = Order
        fields = [
            "reference",
            "status",
            "status_label",
            "created_at",
            "customer_name",
            "customer_email",
            "customer_phone",
            "delivery_address",
            "customer_notes",
            "items",
            "subtotal",
            "delivery_fee",
            "total",
            "currency",
            "payment_method",
            "payment_status",
            "accepted_at",
            "preparing_at",
            "ready_at",
            "dispatched_at",
            "completed_at",
            "cancelled_at",
            "cancellation_reason",
            "branch",
        ]

    def get_customer_email(self, obj: Order) -> str:
        return mask_email(obj.customer_email)

    def get_customer_phone(self, obj: Order) -> str:
        return mask_phone(obj.customer_phone)

    def get_branch(self, obj: Order) -> dict:
        return {"name": obj.branch.name, "phone": obj.branch.phone, "timezone": obj.branch.timezone}
