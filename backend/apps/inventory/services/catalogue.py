"""Catalogue: categories, suppliers and items (shared by every branch), plus each
branch's reorder and par levels. Nothing is hard-deleted (decision D8)."""

from django.db import IntegrityError, transaction

from apps.branches.models import Branch
from apps.core.exceptions import BusinessRuleViolation, ConflictError
from apps.core.models import audit
from apps.inventory.models import (
    BatchStatus,
    BranchItemSetting,
    InventoryCategory,
    InventoryItem,
    StockBatch,
    Supplier,
)
from apps.inventory.services.common import now
from apps.inventory.services.stock import jsonable


def _save(obj, *, duplicate_message: str, duplicate_code: str, field: str = "name"):
    try:
        with transaction.atomic():
            obj.save()
    except IntegrityError as exc:
        raise BusinessRuleViolation(duplicate_message, code=duplicate_code, field=field) from exc


def _apply(obj, data: dict) -> None:
    for name, value in data.items():
        setattr(obj, name, value.strip() if isinstance(value, str) else value)


# --- categories --------------------------------------------------------------------------


def save_category(branch: Branch, actor, category: InventoryCategory | None, **data):
    creating = category is None
    category = category or InventoryCategory()
    _apply(category, data)
    _save(
        category,
        duplicate_message="A category with this name already exists.",
        duplicate_code="duplicate_category",
    )
    audit(actor, branch, "category.created" if creating else "category.updated", category, data)
    return category


@transaction.atomic
def archive_category(branch: Branch, actor, category: InventoryCategory) -> None:
    if category.items.filter(archived_at__isnull=True).exists():
        raise ConflictError(
            "Move or archive the items in this category first.", code="category_in_use"
        )
    category.archived_at = now()
    category.save(update_fields=["archived_at", "updated_at"])
    audit(actor, branch, "category.archived", category)


# --- suppliers ---------------------------------------------------------------------------


def save_supplier(branch: Branch, actor, supplier: Supplier | None, **data) -> Supplier:
    creating = supplier is None
    supplier = supplier or Supplier()
    _apply(supplier, data)
    _save(
        supplier,
        duplicate_message="A supplier with this name already exists.",
        duplicate_code="duplicate_supplier",
    )
    audit(actor, branch, "supplier.created" if creating else "supplier.updated", supplier, data)
    return supplier


@transaction.atomic
def archive_supplier(branch: Branch, actor, supplier: Supplier) -> None:
    """Archived suppliers stay on past batches; items that default to them lose the
    default (it can't be picked any more)."""
    supplier.archived_at = now()
    supplier.save(update_fields=["archived_at", "updated_at"])
    InventoryItem.objects.filter(default_supplier=supplier).update(default_supplier=None)
    audit(actor, branch, "supplier.archived", supplier)


# --- items -------------------------------------------------------------------------------

LEVEL_FIELDS = ("reorder_level", "par_level")


def _save_levels(branch: Branch, item: InventoryItem, levels: dict) -> BranchItemSetting:
    setting, _ = BranchItemSetting.objects.get_or_create(branch=branch, item=item)
    for name, value in levels.items():
        setattr(setting, name, value)
    if (
        setting.reorder_level is not None
        and setting.par_level is not None
        and setting.par_level < setting.reorder_level
    ):
        raise BusinessRuleViolation(
            "The par level can't be below the reorder level.",
            code="invalid_levels",
            field="par_level",
        )
    setting.save()
    return setting


@transaction.atomic
def save_item(branch: Branch, actor, item: InventoryItem | None, **data) -> InventoryItem:
    """Create or edit a catalogue item. ``reorder_level`` / ``par_level`` apply to the
    current branch only. Creating an item also starts tracking it at this branch."""
    creating = item is None
    levels = {k: data.pop(k) for k in LEVEL_FIELDS if k in data}
    if (
        item is not None
        and "unit" in data
        and data["unit"] != item.unit
        and StockBatch.objects.filter(item=item).exists()
    ):
        raise BusinessRuleViolation(
            "The unit can't change after stock has been received for this item.",
            code="unit_locked",
            field="unit",
        )
    item = item or InventoryItem()
    _apply(item, data)
    if item.sku:
        item.sku = item.sku.upper()
    try:
        with transaction.atomic():
            item.save()
    except IntegrityError as exc:
        field = "sku" if "sku" in str(exc) else "name"
        message = (
            "Another item already uses this stock code."
            if field == "sku"
            else "An item with this name already exists."
        )
        raise BusinessRuleViolation(message, code=f"duplicate_item_{field}", field=field) from exc
    if creating or levels:
        _save_levels(branch, item, levels)
    audit(
        actor,
        branch,
        "item.created" if creating else "item.updated",
        item,
        jsonable({**data, **levels}),
    )
    return item


@transaction.atomic
def archive_item(branch: Branch, actor, item: InventoryItem) -> None:
    """Archive only once no branch holds stock of it (expired stock awaiting review
    counts: it must be reviewed first)."""
    holding = (
        StockBatch.objects.filter(
            item=item,
            quantity_remaining__gt=0,
            status__in=[BatchStatus.ACTIVE, BatchStatus.WASTED],
        )
        .select_related("branch")
        .values_list("branch__name", flat=True)
        .distinct()
    )
    names = sorted(set(holding))
    if names:
        raise ConflictError(
            f"This item still has stock at {', '.join(names)}. Use, waste or adjust it to zero "
            "before archiving.",
            code="item_in_stock",
        )
    item.archived_at = now()
    item.save(update_fields=["archived_at", "updated_at"])
    audit(actor, branch, "item.archived", item)
