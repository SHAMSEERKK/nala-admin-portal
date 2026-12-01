"""Inventory, expiry tracking and wastage (V2 spec section 2C; design in
docs/architecture/inventory.md).

Shape of the data:

- ``InventoryCategory``, ``Supplier`` and ``InventoryItem`` form one catalogue shared by
  every branch ("Tomato, kg" means the same thing in Redhill and Gloucestershire).
- ``BranchItemSetting`` holds the per-branch reorder and par levels.
- ``StockBatch`` is one purchase received at one branch: quantity, unit price, total,
  received date and expiry date. Expiry is tracked per batch, so tomatoes bought on two
  days carry two expiry dates.
- ``StockMovement`` is the append-only stock ledger. Every change to a batch's quantity
  writes exactly one movement priced at that batch's unit cost, so stock value at any
  date and every report figure are sums over this table (decision D7).
- ``StockTransaction`` groups the movements of one staff action (usage, waste or an
  adjustment) and carries its reason, business date, remarks and void status.
- ``Stocktake`` / ``StocktakeLine``: end-of-shift counts and wastage logging.

Integrity rules enforced by the database: positive received quantities, remaining
quantities never negative, non-negative unit costs, expiry after receipt, waste always
has a reason, idempotency keys unique per branch, catalogue names unique
(case-insensitive) among non-archived rows.
"""

import secrets
import string

from django.conf import settings
from django.core.validators import MaxValueValidator, MinValueValidator
from django.db import models
from django.db.models import F, Q
from django.db.models.functions import Upper

from apps.branches.models import Branch
from apps.core.models import ArchivableModel, PublicIdModel, TimeStampedModel

QTY = {"max_digits": 12, "decimal_places": 3}
UNIT_COST = {"max_digits": 12, "decimal_places": 4}
MONEY = {"max_digits": 12, "decimal_places": 2}

# ---------------------------------------------------------------------------------------
# Choices
# ---------------------------------------------------------------------------------------


class Unit(models.TextChoices):
    KG = "kg", "Kilograms (kg)"
    G = "g", "Grams (g)"
    L = "l", "Litres (L)"
    ML = "ml", "Millilitres (ml)"
    PCS = "pcs", "Pieces (pcs)"
    DOZEN = "dozen", "Dozen"
    PACK = "pack", "Packs"
    BOX = "box", "Boxes"
    BOTTLE = "bottle", "Bottles"
    CAN = "can", "Cans"
    BAG = "bag", "Bags"
    BUNCH = "bunch", "Bunches"


class BatchStatus(models.TextChoices):
    #: In date with quantity left.
    ACTIVE = "active", "Active"
    #: Everything was used (the last of it was used or adjusted away, not thrown out).
    DEPLETED = "depleted", "Used up"
    #: Expired (the remaining stock was written off automatically) or the last of it was
    #: thrown away.
    WASTED = "wasted", "Waste"
    #: Receipt entered by mistake and cancelled before any stock was used.
    VOIDED = "voided", "Voided"


class BatchSource(models.TextChoices):
    PURCHASE = "purchase", "Purchase"
    #: Created by a stocktake gain when no usable batch existed to add it to.
    STOCKTAKE = "stocktake", "Stocktake gain"


class TransactionKind(models.TextChoices):
    USAGE = "usage", "Usage"
    WASTE = "waste", "Waste"
    ADJUSTMENT = "adjustment", "Adjustment"


class MovementKind(models.TextChoices):
    PURCHASE = "purchase", "Purchase"
    USAGE = "usage", "Usage"
    WASTE = "waste", "Waste"
    ADJUSTMENT = "adjustment", "Adjustment"


class WasteReason(models.TextChoices):
    EXPIRED = "expired", "Expired"
    SPOILED = "spoiled", "Spoiled"
    OVERCOOKED = "overcooked", "Overcooked"
    DROPPED = "dropped", "Dropped"
    DAMAGED = "damaged", "Damaged"
    OTHER = "other", "Other"


class UsageReason(models.TextChoices):
    KITCHEN = "kitchen", "Kitchen production"
    STAFF_MEAL = "staff_meal", "Staff meal"
    COMPLIMENTARY = "complimentary", "Complimentary"
    #: Stock that was used but never logged (found at a stocktake or expiry review).
    UNRECORDED = "unrecorded", "Used, not logged"
    OTHER = "other", "Other"


class AdjustmentReason(models.TextChoices):
    COUNT_CORRECTION = "count_correction", "Count correction"
    DATA_ENTRY_ERROR = "data_entry_error", "Data entry error"
    FOUND = "found", "Stock found"
    MISSING = "missing", "Stock missing"
    #: Gain found at a stocktake.
    STOCKTAKE_GAIN = "stocktake_gain", "Stocktake gain"
    OTHER = "other", "Other"


REASONS_BY_KIND = {
    TransactionKind.USAGE: UsageReason,
    TransactionKind.WASTE: WasteReason,
    TransactionKind.ADJUSTMENT: AdjustmentReason,
}


class TransactionSource(models.TextChoices):
    MANUAL = "manual", "Manual entry"
    #: Automatic write-off of what was left when a batch expired.
    EXPIRED = "expired", "Expired automatically"
    #: Part of an expiry write-off moved to usage ("7 kg had been used").
    EXPIRY_REVIEW = "expiry_review", "Expiry correction"
    STOCKTAKE = "stocktake", "Stocktake"


class StocktakeShift(models.TextChoices):
    MORNING = "morning", "Morning"
    AFTERNOON = "afternoon", "Afternoon"
    EVENING = "evening", "Evening"
    CLOSING = "closing", "Closing"


class StocktakeStatus(models.TextChoices):
    DRAFT = "draft", "Draft"
    COMPLETED = "completed", "Completed"
    CANCELLED = "cancelled", "Cancelled"


_REF_ALPHABET = "".join(c for c in string.ascii_uppercase + string.digits if c not in "0O1IL")


def random_code(length: int = 4) -> str:
    return "".join(secrets.choice(_REF_ALPHABET) for _ in range(length))


# ---------------------------------------------------------------------------------------
# Per-branch settings
# ---------------------------------------------------------------------------------------


class InventorySettings(TimeStampedModel):
    branch = models.OneToOneField(
        Branch, on_delete=models.CASCADE, related_name="inventory_settings"
    )
    #: Batches expiring within this many days are flagged "expiring soon".
    expiry_alert_days = models.PositiveSmallIntegerField(
        default=2, validators=[MaxValueValidator(60)]
    )

    class Meta:
        db_table = "inventory_settings"
        verbose_name_plural = "inventory settings"

    def __str__(self) -> str:
        return f"Inventory settings for {self.branch}"


# ---------------------------------------------------------------------------------------
# Catalogue (shared by every branch)
# ---------------------------------------------------------------------------------------


class InventoryCategory(PublicIdModel, TimeStampedModel, ArchivableModel):
    name = models.CharField(max_length=80)
    description = models.CharField(max_length=255, blank=True)
    display_order = models.PositiveIntegerField(default=0)

    class Meta:
        db_table = "inventory_category"
        ordering = ["display_order", "name"]
        verbose_name_plural = "inventory categories"
        constraints = [
            models.UniqueConstraint(
                Upper("name"),
                condition=Q(archived_at__isnull=True),
                name="inventory_category_name_unique",
            )
        ]

    def __str__(self) -> str:
        return self.name


class Supplier(PublicIdModel, TimeStampedModel, ArchivableModel):
    name = models.CharField(max_length=120)
    contact_name = models.CharField(max_length=120, blank=True)
    phone = models.CharField(max_length=30, blank=True)
    email = models.EmailField(blank=True)
    address = models.CharField(max_length=500, blank=True)
    #: VAT registration (UK) or other tax number shown on invoices.
    tax_number = models.CharField(max_length=40, blank=True)
    notes = models.CharField(max_length=500, blank=True)

    class Meta:
        db_table = "inventory_supplier"
        ordering = ["name"]
        constraints = [
            models.UniqueConstraint(
                Upper("name"),
                condition=Q(archived_at__isnull=True),
                name="inventory_supplier_name_unique",
            )
        ]

    def __str__(self) -> str:
        return self.name


class InventoryItem(PublicIdModel, TimeStampedModel, ArchivableModel):
    name = models.CharField(max_length=120)
    sku = models.CharField(max_length=40, blank=True, help_text="Optional stock code.")
    category = models.ForeignKey(
        InventoryCategory, null=True, blank=True, on_delete=models.PROTECT, related_name="items"
    )
    unit = models.CharField(max_length=10, choices=Unit.choices)
    default_supplier = models.ForeignKey(
        Supplier, null=True, blank=True, on_delete=models.PROTECT, related_name="items"
    )
    #: Standard purchase price per unit; pre-fills the unit price when stock is received.
    default_unit_cost = models.DecimalField(null=True, blank=True, **UNIT_COST)
    #: Shelf life in days; pre-fills the validity period when stock is received. Empty
    #: for items that don't expire (salt, sugar, ...).
    default_validity_days = models.PositiveSmallIntegerField(
        null=True, blank=True, validators=[MinValueValidator(1), MaxValueValidator(3650)]
    )
    description = models.CharField(max_length=255, blank=True)

    class Meta:
        db_table = "inventory_item"
        ordering = ["name"]
        permissions = [
            ("view_inventory", "Can view inventory, stock and wastage"),
            ("manage_catalogue", "Can manage inventory items, categories and suppliers"),
            ("receive_stock", "Can receive, edit and void stock batches"),
            ("record_usage", "Can record stock usage"),
            ("record_waste", "Can record wastage and review expired stock"),
            ("adjust_stock", "Can adjust stock and void stock transactions"),
            ("manage_stocktakes", "Can run stocktakes"),
            ("view_inventory_reports", "Can view inventory and wastage reports"),
            ("manage_inventory_settings", "Can change inventory settings"),
        ]
        constraints = [
            models.UniqueConstraint(
                Upper("name"),
                condition=Q(archived_at__isnull=True),
                name="inventory_item_name_unique",
            ),
            models.UniqueConstraint(
                Upper("sku"),
                condition=Q(archived_at__isnull=True) & ~Q(sku=""),
                name="inventory_item_sku_unique",
            ),
            models.CheckConstraint(
                condition=Q(default_unit_cost__isnull=True) | Q(default_unit_cost__gte=0),
                name="inventory_item_cost_non_negative",
            ),
        ]

    def __str__(self) -> str:
        return self.name


class BranchItemSetting(TimeStampedModel):
    branch = models.ForeignKey(Branch, on_delete=models.CASCADE, related_name="+")
    item = models.ForeignKey(
        InventoryItem, on_delete=models.CASCADE, related_name="branch_settings"
    )
    #: "Low stock" at or below this quantity.
    reorder_level = models.DecimalField(null=True, blank=True, **QTY)
    #: Target quantity after restocking; suggested order = par - on hand.
    par_level = models.DecimalField(null=True, blank=True, **QTY)

    class Meta:
        db_table = "inventory_branch_item_setting"
        constraints = [
            models.UniqueConstraint(fields=["branch", "item"], name="inventory_branch_item_unique"),
            models.CheckConstraint(
                condition=(Q(reorder_level__isnull=True) | Q(reorder_level__gte=0))
                & (Q(par_level__isnull=True) | Q(par_level__gte=0)),
                name="inventory_branch_item_levels_non_negative",
            ),
        ]

    def __str__(self) -> str:
        return f"{self.item} @ {self.branch}"


# ---------------------------------------------------------------------------------------
# Stock
# ---------------------------------------------------------------------------------------


class StockBatch(PublicIdModel, TimeStampedModel):
    branch = models.ForeignKey(Branch, on_delete=models.PROTECT, related_name="stock_batches")
    item = models.ForeignKey(InventoryItem, on_delete=models.PROTECT, related_name="batches")
    batch_code = models.CharField(max_length=40)
    supplier = models.ForeignKey(
        Supplier, null=True, blank=True, on_delete=models.PROTECT, related_name="batches"
    )
    invoice_number = models.CharField(max_length=60, blank=True)
    source = models.CharField(
        max_length=20, choices=BatchSource.choices, default=BatchSource.PURCHASE
    )

    #: Branch-local business date the stock arrived.
    received_on = models.DateField()
    #: First branch-local day the stock may no longer be used: received_on + validity
    #: days. The batch turns Wasted at the start of this day. NULL = doesn't expire.
    expires_on = models.DateField(null=True, blank=True)

    quantity_received = models.DecimalField(**QTY)
    quantity_remaining = models.DecimalField(**QTY)
    unit_cost = models.DecimalField(**UNIT_COST)
    #: quantity_received x unit_cost, rounded to pennies (what the invoice line cost).
    total_cost = models.DecimalField(**MONEY)

    status = models.CharField(
        max_length=12, choices=BatchStatus.choices, default=BatchStatus.ACTIVE
    )
    #: When the batch was found expired (by the scheduler or lazily by a stock action).
    expired_at = models.DateTimeField(null=True, blank=True)
    notes = models.CharField(max_length=255, blank=True)
    received_by = models.ForeignKey(
        settings.AUTH_USER_MODEL, null=True, blank=True, on_delete=models.SET_NULL, related_name="+"
    )
    idempotency_key = models.UUIDField(null=True, blank=True)

    voided_at = models.DateTimeField(null=True, blank=True)
    voided_by = models.ForeignKey(
        settings.AUTH_USER_MODEL, null=True, blank=True, on_delete=models.SET_NULL, related_name="+"
    )
    void_reason = models.CharField(max_length=255, blank=True)

    class Meta:
        db_table = "inventory_stock_batch"
        ordering = ["-received_on", "-id"]
        verbose_name_plural = "stock batches"
        constraints = [
            models.CheckConstraint(
                condition=Q(quantity_received__gt=0), name="inventory_batch_received_positive"
            ),
            models.CheckConstraint(
                condition=Q(quantity_remaining__gte=0),
                name="inventory_batch_remaining_non_negative",
            ),
            models.CheckConstraint(
                condition=Q(unit_cost__gte=0) & Q(total_cost__gte=0),
                name="inventory_batch_cost_non_negative",
            ),
            models.CheckConstraint(
                condition=Q(expires_on__isnull=True) | Q(expires_on__gt=F("received_on")),
                name="inventory_batch_expiry_after_receipt",
            ),
            models.UniqueConstraint(
                fields=["branch", "batch_code"], name="inventory_batch_code_unique_per_branch"
            ),
            models.UniqueConstraint(
                fields=["branch", "idempotency_key"],
                condition=Q(idempotency_key__isnull=False),
                name="inventory_batch_idempotency",
            ),
        ]
        indexes = [
            models.Index(fields=["branch", "item", "status"]),
            models.Index(fields=["branch", "received_on"]),
            # The expiry scheduler and the alert lists scan only live batches.
            models.Index(
                fields=["branch", "expires_on"],
                name="inventory_batch_live_expiry",
                condition=Q(status="active"),
            ),
        ]

    def __str__(self) -> str:
        return self.batch_code

    @property
    def validity_days(self) -> int | None:
        if self.expires_on is None:
            return None
        return (self.expires_on - self.received_on).days


class StockTransaction(PublicIdModel, TimeStampedModel):
    """One staff action that took stock out (usage, waste) or corrected it (adjustment).

    ``quantity`` and ``value`` are the signed totals of the action's movements (negative
    for usage and waste). A void writes reversing movements and keeps this row.
    """

    branch = models.ForeignKey(Branch, on_delete=models.PROTECT, related_name="+")
    item = models.ForeignKey(InventoryItem, on_delete=models.PROTECT, related_name="transactions")
    kind = models.CharField(max_length=12, choices=TransactionKind.choices)
    reason = models.CharField(max_length=30)
    source = models.CharField(
        max_length=20, choices=TransactionSource.choices, default=TransactionSource.MANUAL
    )
    #: Set when staff picked one batch (always for adjustments and expiry reviews).
    batch = models.ForeignKey(
        StockBatch, null=True, blank=True, on_delete=models.PROTECT, related_name="transactions"
    )
    stocktake = models.ForeignKey(
        "Stocktake", null=True, blank=True, on_delete=models.PROTECT, related_name="transactions"
    )
    quantity = models.DecimalField(**QTY)
    value = models.DecimalField(**MONEY)
    #: Branch-local date the stock was used / wasted (the "waste date").
    business_date = models.DateField()
    remarks = models.CharField(max_length=500, blank=True)
    actor = models.ForeignKey(
        settings.AUTH_USER_MODEL, null=True, blank=True, on_delete=models.SET_NULL, related_name="+"
    )
    idempotency_key = models.UUIDField(null=True, blank=True)

    voided_at = models.DateTimeField(null=True, blank=True)
    voided_by = models.ForeignKey(
        settings.AUTH_USER_MODEL, null=True, blank=True, on_delete=models.SET_NULL, related_name="+"
    )
    void_reason = models.CharField(max_length=255, blank=True)

    class Meta:
        db_table = "inventory_stock_transaction"
        ordering = ["-business_date", "-created_at", "-id"]
        constraints = [
            models.CheckConstraint(
                condition=~Q(quantity=0), name="inventory_transaction_quantity_non_zero"
            ),
            models.CheckConstraint(
                condition=Q(kind="adjustment") | Q(quantity__lt=0),
                name="inventory_transaction_out_is_negative",
            ),
            models.CheckConstraint(condition=~Q(reason=""), name="inventory_transaction_reason"),
            models.UniqueConstraint(
                fields=["branch", "idempotency_key"],
                condition=Q(idempotency_key__isnull=False),
                name="inventory_transaction_idempotency",
            ),
        ]
        indexes = [
            models.Index(fields=["branch", "kind", "business_date"]),
            models.Index(fields=["branch", "item", "business_date"]),
        ]

    def __str__(self) -> str:
        return f"{self.kind} {self.quantity} {self.item}"


class StockMovement(models.Model):
    """Append-only stock ledger: one signed quantity change on one batch."""

    branch = models.ForeignKey(Branch, on_delete=models.PROTECT, related_name="+")
    item = models.ForeignKey(InventoryItem, on_delete=models.PROTECT, related_name="movements")
    batch = models.ForeignKey(StockBatch, on_delete=models.PROTECT, related_name="movements")
    transaction = models.ForeignKey(
        StockTransaction,
        null=True,
        blank=True,
        on_delete=models.PROTECT,
        related_name="movements",
    )
    kind = models.CharField(max_length=12, choices=MovementKind.choices)
    quantity = models.DecimalField(**QTY)
    unit_cost = models.DecimalField(**UNIT_COST)
    value = models.DecimalField(**MONEY)
    #: Cancels an earlier movement (voided receipt or transaction, or a receipt edit).
    is_reversal = models.BooleanField(default=False)
    #: Branch-local date the change belongs to; reports and valuations group by it.
    business_date = models.DateField()
    occurred_at = models.DateTimeField(auto_now_add=True)
    actor = models.ForeignKey(
        settings.AUTH_USER_MODEL, null=True, blank=True, on_delete=models.SET_NULL, related_name="+"
    )
    note = models.CharField(max_length=255, blank=True)

    class Meta:
        db_table = "inventory_stock_movement"
        ordering = ["-business_date", "-occurred_at", "-id"]
        constraints = [
            models.CheckConstraint(
                condition=~Q(quantity=0), name="inventory_movement_quantity_non_zero"
            ),
        ]
        indexes = [
            models.Index(fields=["branch", "item", "business_date"]),
            models.Index(fields=["branch", "kind", "business_date"]),
        ]

    def __str__(self) -> str:
        return f"{self.kind} {self.quantity} ({self.batch_id})"


class Stocktake(PublicIdModel, TimeStampedModel):
    branch = models.ForeignKey(Branch, on_delete=models.PROTECT, related_name="+")
    reference = models.CharField(max_length=24)
    count_date = models.DateField()
    shift = models.CharField(max_length=12, choices=StocktakeShift.choices)
    #: Optional scope: count only this category.
    category = models.ForeignKey(
        InventoryCategory, null=True, blank=True, on_delete=models.PROTECT, related_name="+"
    )
    status = models.CharField(
        max_length=12, choices=StocktakeStatus.choices, default=StocktakeStatus.DRAFT
    )
    notes = models.CharField(max_length=500, blank=True)
    started_by = models.ForeignKey(
        settings.AUTH_USER_MODEL, null=True, blank=True, on_delete=models.SET_NULL, related_name="+"
    )
    completed_by = models.ForeignKey(
        settings.AUTH_USER_MODEL, null=True, blank=True, on_delete=models.SET_NULL, related_name="+"
    )
    completed_at = models.DateTimeField(null=True, blank=True)
    cancelled_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        db_table = "inventory_stocktake"
        ordering = ["-count_date", "-created_at"]
        constraints = [
            models.UniqueConstraint(
                fields=["branch", "reference"], name="inventory_stocktake_reference_unique"
            )
        ]
        indexes = [models.Index(fields=["branch", "status", "count_date"])]

    def __str__(self) -> str:
        return self.reference


class StocktakeLine(models.Model):
    stocktake = models.ForeignKey(Stocktake, on_delete=models.CASCADE, related_name="lines")
    item = models.ForeignKey(InventoryItem, on_delete=models.PROTECT, related_name="+")
    #: What staff physically counted (usable stock, after any waste on this line was
    #: thrown out). NULL = not counted; the line is skipped on completion.
    counted_qty = models.DecimalField(null=True, blank=True, **QTY)
    #: Wastage logged during the count (thrown out at the end of the shift).
    waste_qty = models.DecimalField(default=0, **QTY)
    waste_reason = models.CharField(max_length=20, choices=WasteReason.choices, blank=True)
    note = models.CharField(max_length=255, blank=True)
    #: Filled on completion: system stock at that moment, and the counted difference
    #: after waste (counted - (expected - waste)).
    expected_qty = models.DecimalField(null=True, blank=True, **QTY)
    variance_qty = models.DecimalField(null=True, blank=True, **QTY)
    variance_value = models.DecimalField(null=True, blank=True, **MONEY)
    waste_value = models.DecimalField(null=True, blank=True, **MONEY)

    class Meta:
        db_table = "inventory_stocktake_line"
        ordering = ["item__name"]
        constraints = [
            models.UniqueConstraint(fields=["stocktake", "item"], name="inventory_stocktake_item"),
            models.CheckConstraint(
                condition=(Q(counted_qty__isnull=True) | Q(counted_qty__gte=0))
                & Q(waste_qty__gte=0),
                name="inventory_stocktake_line_quantities",
            ),
            models.CheckConstraint(
                condition=Q(waste_qty=0) | ~Q(waste_reason=""),
                name="inventory_stocktake_line_waste_reason",
            ),
        ]

    def __str__(self) -> str:
        return f"{self.stocktake} / {self.item}"
