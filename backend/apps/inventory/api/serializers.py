"""Request validation and response shapes for the inventory admin API.

Request serializers validate shape only; business rules live in services. Related
objects are referenced by public UUID. Catalogue objects (items, categories, suppliers)
resolve among non-archived rows; batches resolve within the request's branch only, so an
id from another branch is simply "not found" (no IDOR).
"""

from decimal import Decimal

from rest_framework import serializers

from apps.inventory.models import (
    AdjustmentReason,
    InventoryCategory,
    InventoryItem,
    StockBatch,
    StocktakeShift,
    Supplier,
    TransactionKind,
    UsageReason,
    WasteReason,
)
from apps.inventory.services.queries import suggested_order
from apps.inventory.services.stock import effective_status

QTY_MAX = Decimal("999999999.999")


def qty_field(**kwargs):
    kwargs.setdefault("min_value", Decimal("0.001"))
    return serializers.DecimalField(max_digits=12, decimal_places=3, max_value=QTY_MAX, **kwargs)


def cost_field(**kwargs):
    return serializers.DecimalField(
        max_digits=12, decimal_places=4, min_value=Decimal("0"), **kwargs
    )


class CatalogueRelatedField(serializers.SlugRelatedField):
    """Resolves a public UUID among non-archived rows of a catalogue model."""

    def __init__(self, model, **kwargs):
        self.model = model
        super().__init__(slug_field="public_id", **kwargs)

    def get_queryset(self):
        return self.model.objects.filter(archived_at__isnull=True)

    def to_internal_value(self, data):
        try:
            return super().to_internal_value(data)
        except serializers.ValidationError:
            raise serializers.ValidationError("Not found.") from None


class BranchBatchField(serializers.SlugRelatedField):
    def __init__(self, **kwargs):
        super().__init__(slug_field="public_id", **kwargs)

    def get_queryset(self):
        return StockBatch.objects.filter(branch=self.context["branch"]).select_related("item")

    def to_internal_value(self, data):
        try:
            return super().to_internal_value(data)
        except serializers.ValidationError:
            raise serializers.ValidationError("Not found in this branch.") from None


def ref(obj, label: str = "name"):
    if obj is None:
        return None
    return {"id": str(obj.public_id), "name": getattr(obj, label)}


def person(user):
    return user.get_full_name() or user.email if user else None


# --- settings & catalogue ----------------------------------------------------------------


class SettingsSerializer(serializers.Serializer):
    expiry_alert_days = serializers.IntegerField(min_value=0, max_value=60)


class CategorySerializer(serializers.ModelSerializer):
    id = serializers.UUIDField(source="public_id", read_only=True)
    item_count = serializers.IntegerField(read_only=True, default=0)

    class Meta:
        model = InventoryCategory
        fields = ["id", "name", "description", "display_order", "item_count"]


class SupplierSerializer(serializers.ModelSerializer):
    id = serializers.UUIDField(source="public_id", read_only=True)
    item_count = serializers.IntegerField(read_only=True, default=0)

    class Meta:
        model = Supplier
        fields = [
            "id",
            "name",
            "contact_name",
            "phone",
            "email",
            "address",
            "tax_number",
            "notes",
            "item_count",
        ]


class ItemWriteSerializer(serializers.Serializer):
    name = serializers.CharField(max_length=120)
    sku = serializers.CharField(max_length=40, allow_blank=True, required=False)
    category = CatalogueRelatedField(InventoryCategory, allow_null=True, required=False)
    unit = serializers.ChoiceField(choices=InventoryItem._meta.get_field("unit").choices)
    default_supplier = CatalogueRelatedField(Supplier, allow_null=True, required=False)
    default_unit_cost = cost_field(allow_null=True, required=False)
    default_validity_days = serializers.IntegerField(
        min_value=1, max_value=3650, allow_null=True, required=False
    )
    description = serializers.CharField(max_length=255, allow_blank=True, required=False)
    reorder_level = qty_field(min_value=Decimal("0"), allow_null=True, required=False)
    par_level = qty_field(min_value=Decimal("0"), allow_null=True, required=False)


class ItemSerializer(serializers.ModelSerializer):
    """Catalogue item with this branch's stock position (from ``with_stock``)."""

    id = serializers.UUIDField(source="public_id", read_only=True)
    category = serializers.SerializerMethodField()
    default_supplier = serializers.SerializerMethodField()
    unit_label = serializers.CharField(source="get_unit_display", read_only=True)
    on_hand = serializers.DecimalField(max_digits=14, decimal_places=3, read_only=True)
    stock_value = serializers.DecimalField(max_digits=14, decimal_places=2, read_only=True)
    next_expiry = serializers.DateField(read_only=True)
    usable_batch_count = serializers.IntegerField(read_only=True)
    last_unit_cost = serializers.DecimalField(
        max_digits=12, decimal_places=4, read_only=True, allow_null=True
    )
    reorder_level = serializers.DecimalField(
        max_digits=12, decimal_places=3, read_only=True, allow_null=True
    )
    par_level = serializers.DecimalField(
        max_digits=12, decimal_places=3, read_only=True, allow_null=True
    )
    stock_status = serializers.CharField(read_only=True)
    suggested_order = serializers.SerializerMethodField()
    expiring_soon = serializers.SerializerMethodField()

    class Meta:
        model = InventoryItem
        fields = [
            "id",
            "name",
            "sku",
            "category",
            "unit",
            "unit_label",
            "default_supplier",
            "default_unit_cost",
            "default_validity_days",
            "description",
            "on_hand",
            "stock_value",
            "next_expiry",
            "usable_batch_count",
            "last_unit_cost",
            "reorder_level",
            "par_level",
            "stock_status",
            "suggested_order",
            "expiring_soon",
        ]

    def get_category(self, obj):
        return ref(obj.category)

    def get_default_supplier(self, obj):
        return ref(obj.default_supplier)

    def get_suggested_order(self, obj):
        value = suggested_order(obj)
        return None if value is None else f"{value:.3f}"

    def get_expiring_soon(self, obj):
        horizon = self.context.get("expiring_horizon")
        return bool(horizon and obj.next_expiry and obj.next_expiry <= horizon)


class ItemOptionSerializer(serializers.ModelSerializer):
    id = serializers.UUIDField(source="public_id", read_only=True)
    category = serializers.SerializerMethodField()
    default_supplier = serializers.SerializerMethodField()
    on_hand = serializers.DecimalField(max_digits=14, decimal_places=3, read_only=True)
    last_unit_cost = serializers.DecimalField(
        max_digits=12, decimal_places=4, read_only=True, allow_null=True
    )

    class Meta:
        model = InventoryItem
        fields = [
            "id",
            "name",
            "sku",
            "unit",
            "category",
            "default_supplier",
            "default_unit_cost",
            "default_validity_days",
            "on_hand",
            "last_unit_cost",
        ]

    def get_category(self, obj):
        return ref(obj.category)

    def get_default_supplier(self, obj):
        return ref(obj.default_supplier)


# --- batches -----------------------------------------------------------------------------


class ReceiveSerializer(serializers.Serializer):
    item = CatalogueRelatedField(InventoryItem)
    quantity = qty_field()
    unit_cost = cost_field()
    received_on = serializers.DateField(required=False)
    validity_days = serializers.IntegerField(
        min_value=1, max_value=3650, allow_null=True, required=False
    )
    expires_on = serializers.DateField(allow_null=True, required=False)
    supplier = CatalogueRelatedField(Supplier, allow_null=True, required=False)
    invoice_number = serializers.CharField(max_length=60, allow_blank=True, required=False)
    batch_code = serializers.CharField(max_length=40, allow_blank=True, required=False)
    notes = serializers.CharField(max_length=255, allow_blank=True, required=False)
    idempotency_key = serializers.UUIDField(required=False)


class BatchUpdateSerializer(serializers.Serializer):
    supplier = CatalogueRelatedField(Supplier, allow_null=True, required=False)
    invoice_number = serializers.CharField(max_length=60, allow_blank=True, required=False)
    batch_code = serializers.CharField(max_length=40, allow_blank=True, required=False)
    notes = serializers.CharField(max_length=255, allow_blank=True, required=False)
    received_on = serializers.DateField(required=False)
    validity_days = serializers.IntegerField(
        min_value=1, max_value=3650, allow_null=True, required=False
    )
    expires_on = serializers.DateField(allow_null=True, required=False)
    quantity_received = qty_field(required=False)
    unit_cost = cost_field(required=False)


class BatchSerializer(serializers.ModelSerializer):
    id = serializers.UUIDField(source="public_id", read_only=True)
    item = serializers.SerializerMethodField()
    supplier = serializers.SerializerMethodField()
    status = serializers.SerializerMethodField()
    used_qty = serializers.SerializerMethodField()
    wasted_qty = serializers.DecimalField(
        max_digits=14, decimal_places=3, read_only=True, default=None
    )
    waste_cost = serializers.DecimalField(
        max_digits=14, decimal_places=2, read_only=True, default=None
    )
    expiring_soon = serializers.SerializerMethodField()
    days_to_expiry = serializers.SerializerMethodField()
    validity_days = serializers.IntegerField(read_only=True)
    remaining_value = serializers.DecimalField(
        max_digits=14, decimal_places=2, read_only=True, default=None
    )
    received_by = serializers.SerializerMethodField()

    class Meta:
        model = StockBatch
        fields = [
            "id",
            "batch_code",
            "item",
            "supplier",
            "invoice_number",
            "source",
            "received_on",
            "expires_on",
            "validity_days",
            "days_to_expiry",
            "quantity_received",
            "quantity_remaining",
            "unit_cost",
            "total_cost",
            "remaining_value",
            "status",
            "used_qty",
            "wasted_qty",
            "waste_cost",
            "expiring_soon",
            "expired_at",
            "notes",
            "received_by",
            "created_at",
            "voided_at",
            "void_reason",
        ]

    def get_item(self, obj):
        return {"id": str(obj.item.public_id), "name": obj.item.name, "unit": obj.item.unit}

    def get_supplier(self, obj):
        return ref(obj.supplier)

    def get_status(self, obj):
        return effective_status(obj, self.context["today"])

    def get_used_qty(self, obj):
        wasted = getattr(obj, "wasted_qty", None)
        if wasted is None:
            return None
        return f"{obj.quantity_received - obj.quantity_remaining - wasted:.3f}"

    def get_days_to_expiry(self, obj):
        if obj.expires_on is None:
            return None
        return (obj.expires_on - self.context["today"]).days

    def get_expiring_soon(self, obj):
        horizon = self.context.get("expiring_horizon")
        today = self.context["today"]
        return bool(
            horizon
            and obj.expires_on
            and obj.status == "active"
            and obj.quantity_remaining > 0
            and today < obj.expires_on <= horizon
        )

    def get_received_by(self, obj):
        return person(obj.received_by)


# --- usage, waste, adjustments -----------------------------------------------------------


class StockOutSerializer(serializers.Serializer):
    item = CatalogueRelatedField(InventoryItem)
    quantity = qty_field()
    reason = serializers.CharField(max_length=30)
    business_date = serializers.DateField(required=False)
    batch = BranchBatchField(allow_null=True, required=False)
    remarks = serializers.CharField(max_length=500, allow_blank=True, required=False)
    idempotency_key = serializers.UUIDField(required=False)

    def __init__(self, *args, kind: str, **kwargs):
        super().__init__(*args, **kwargs)
        choices = UsageReason if kind == TransactionKind.USAGE else WasteReason
        allowed = [c for c in choices.choices if c[0] != UsageReason.UNRECORDED]
        self.fields["reason"] = serializers.ChoiceField(choices=allowed)


class UpdateUsageSerializer(serializers.Serializer):
    """Total quantity of one purchase used so far (not the increase)."""

    used_quantity = serializers.DecimalField(
        max_digits=12, decimal_places=3, min_value=Decimal("0"), max_value=QTY_MAX
    )
    remarks = serializers.CharField(max_length=500, allow_blank=True, required=False)


class AdjustSerializer(serializers.Serializer):
    quantity_change = serializers.DecimalField(
        max_digits=12, decimal_places=3, min_value=-QTY_MAX, max_value=QTY_MAX
    )
    reason = serializers.ChoiceField(
        choices=[c for c in AdjustmentReason.choices if c[0] != AdjustmentReason.STOCKTAKE_GAIN]
    )
    business_date = serializers.DateField(required=False)
    remarks = serializers.CharField(max_length=500, allow_blank=True, required=False)
    idempotency_key = serializers.UUIDField(required=False)


class VoidSerializer(serializers.Serializer):
    reason = serializers.CharField(max_length=255)


REASON_LABELS = {
    **dict(UsageReason.choices),
    **dict(WasteReason.choices),
    **dict(AdjustmentReason.choices),
}


def transaction_payload(txn) -> dict:
    batches = [
        {
            "id": str(m.batch.public_id),
            "batch_code": m.batch.batch_code,
            "quantity": f"{m.quantity:.3f}",
            "value": f"{m.value:.2f}",
        }
        for m in txn.movements.all()
        if not m.is_reversal
    ]
    return {
        "id": str(txn.public_id),
        "kind": txn.kind,
        "reason": txn.reason,
        "reason_label": REASON_LABELS.get(txn.reason, txn.reason),
        "source": txn.source,
        "item": {"id": str(txn.item.public_id), "name": txn.item.name, "unit": txn.item.unit},
        "batches": batches,
        "stocktake": (
            {"id": str(txn.stocktake.public_id), "reference": txn.stocktake.reference}
            if txn.stocktake
            else None
        ),
        "quantity": f"{txn.quantity:.3f}",
        "value": f"{txn.value:.2f}",
        "business_date": txn.business_date.isoformat(),
        "remarks": txn.remarks,
        "actor": person(txn.actor),
        "created_at": txn.created_at.isoformat(),
        "voided_at": txn.voided_at.isoformat() if txn.voided_at else None,
        "voided_by": person(txn.voided_by),
        "void_reason": txn.void_reason,
    }


def movement_payload(m) -> dict:
    return {
        "id": m.id,
        "kind": m.kind,
        "quantity": f"{m.quantity:.3f}",
        "unit_cost": f"{m.unit_cost:.4f}",
        "value": f"{m.value:.2f}",
        "is_reversal": m.is_reversal,
        "business_date": m.business_date.isoformat(),
        "occurred_at": m.occurred_at.isoformat(),
        "item": {"id": str(m.item.public_id), "name": m.item.name, "unit": m.item.unit},
        "batch": {"id": str(m.batch.public_id), "batch_code": m.batch.batch_code},
        "transaction": (
            {
                "id": str(m.transaction.public_id),
                "kind": m.transaction.kind,
                "reason": m.transaction.reason,
                "reason_label": REASON_LABELS.get(m.transaction.reason, m.transaction.reason),
            }
            if m.transaction
            else None
        ),
        "actor": person(m.actor),
        "note": m.note,
    }


# --- stocktakes --------------------------------------------------------------------------


class StocktakeCreateSerializer(serializers.Serializer):
    shift = serializers.ChoiceField(choices=StocktakeShift.choices)
    count_date = serializers.DateField(required=False)
    category = CatalogueRelatedField(InventoryCategory, allow_null=True, required=False)
    notes = serializers.CharField(max_length=500, allow_blank=True, required=False)


class StocktakeLineInputSerializer(serializers.Serializer):
    item = CatalogueRelatedField(InventoryItem)
    counted_qty = serializers.DecimalField(
        max_digits=12,
        decimal_places=3,
        min_value=Decimal("0"),
        max_value=QTY_MAX,
        allow_null=True,
        required=False,
    )
    waste_qty = serializers.DecimalField(
        max_digits=12, decimal_places=3, min_value=Decimal("0"), max_value=QTY_MAX, required=False
    )
    waste_reason = serializers.ChoiceField(
        choices=WasteReason.choices, allow_blank=True, required=False
    )
    note = serializers.CharField(max_length=255, allow_blank=True, required=False)


class StocktakeUpdateSerializer(serializers.Serializer):
    notes = serializers.CharField(max_length=500, allow_blank=True, required=False)
    lines = StocktakeLineInputSerializer(many=True, required=False)
