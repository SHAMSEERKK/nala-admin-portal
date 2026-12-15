from rest_framework import serializers

from apps.orders.models import BranchOrderSettings, Order, OrderStatus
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
    class Meta:
        model = BranchOrderSettings
        fields = [
            "accepting_orders",
            "delivery_fee",
            "minimum_order",
            "max_quantity_per_item",
            "payment_note",
        ]
        extra_kwargs = {"max_quantity_per_item": {"min_value": 1, "max_value": 99}}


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
