"""End-of-shift stocktakes (V2 spec 2C): staff count usable stock and log what was
thrown out during the shift; completing the count posts the differences.

For each counted line, on completion (all under the item's batch locks):

1. ``expected`` = usable stock now (in date, received on or before the count date).
2. Waste on the line is posted first (FEFO), with its reason.
3. ``variance = counted - (expected - waste)``. A shortfall is usage nobody logged
   ("Used, not logged"); a surplus is a stocktake gain added to the newest usable batch
   (or a new stocktake batch when none is left). A purchase is never invented.

Expired stock awaiting review is not usable, so it is never part of ``expected``.
"""

from datetime import date, timedelta
from decimal import Decimal

from django.db import transaction
from django.db.models import Q

from apps.branches.models import Branch
from apps.core.exceptions import BusinessRuleViolation, ConflictError
from apps.core.models import audit
from apps.inventory.models import (
    AdjustmentReason,
    BatchSource,
    BatchStatus,
    InventoryCategory,
    InventoryItem,
    StockBatch,
    Stocktake,
    StocktakeLine,
    StocktakeStatus,
    TransactionKind,
    TransactionSource,
    UsageReason,
    WasteReason,
    random_code,
)
from apps.inventory.services.common import ZERO, branch_today, money, now, qty
from apps.inventory.services.stock import (
    _allocate,
    _lock_item_batches,
    _write_transaction,
)


def items_for_count(branch: Branch, category: InventoryCategory | None = None):
    """Items this branch stocks: it has levels set for them or has ever received them."""
    qs = InventoryItem.objects.filter(archived_at__isnull=True).filter(
        Q(branch_settings__branch=branch) | Q(batches__branch=branch)
    )
    if category is not None:
        qs = qs.filter(category=category)
    return qs.distinct().order_by("name")


def _count_date(value: date | None, today: date) -> date:
    value = value or today
    if value > today:
        raise BusinessRuleViolation(
            "The count date can't be in the future.", code="future_date", field="count_date"
        )
    if value < today - timedelta(days=1):
        raise BusinessRuleViolation(
            "A stocktake can be dated today or yesterday only.",
            code="date_too_old",
            field="count_date",
        )
    return value


@transaction.atomic
def start_stocktake(
    branch: Branch,
    actor,
    *,
    shift: str,
    count_date: date | None = None,
    category: InventoryCategory | None = None,
    notes: str = "",
) -> Stocktake:
    today = branch_today(branch)
    count_date = _count_date(count_date, today)
    stocktake = Stocktake.objects.create(
        branch=branch,
        reference=f"ST-{count_date:%y%m%d}-{random_code(4)}",
        count_date=count_date,
        shift=shift,
        category=category,
        notes=notes.strip(),
        started_by=actor if getattr(actor, "is_authenticated", False) else None,
    )
    StocktakeLine.objects.bulk_create(
        StocktakeLine(stocktake=stocktake, item=item) for item in items_for_count(branch, category)
    )
    audit(actor, branch, "stocktake.started", stocktake, {"shift": shift})
    return stocktake


def _lock_draft(stocktake: Stocktake) -> Stocktake:
    stocktake = Stocktake.objects.select_for_update().get(pk=stocktake.pk)
    if stocktake.status != StocktakeStatus.DRAFT:
        raise ConflictError(
            f"This stocktake is {stocktake.get_status_display().lower()} and can't change.",
            code="stocktake_closed",
        )
    return stocktake


@transaction.atomic
def save_counts(
    branch: Branch,
    actor,
    stocktake: Stocktake,
    *,
    lines: list[dict] | None = None,
    notes: str | None = None,
) -> Stocktake:
    """Save draft counts. Each line: item, counted_qty (None = not counted), waste_qty,
    waste_reason, note. Items not yet on the sheet are added."""
    stocktake = _lock_draft(stocktake)
    if notes is not None:
        stocktake.notes = notes.strip()
        stocktake.save(update_fields=["notes", "updated_at"])
    existing = {line.item_id: line for line in stocktake.lines.all()}
    for data in lines or []:
        item = data["item"]
        line = existing.get(item.id) or StocktakeLine(stocktake=stocktake, item=item)
        for field in ("counted_qty", "waste_qty", "waste_reason", "note"):
            if field in data:
                setattr(line, field, data[field])
        line.waste_qty = qty(line.waste_qty or 0)
        if line.counted_qty is not None:
            line.counted_qty = qty(line.counted_qty)
        if line.waste_qty > 0 and not line.waste_reason:
            raise BusinessRuleViolation(
                f"Choose a waste reason for {item.name}.", code="waste_reason_required"
            )
        if line.waste_qty == 0:
            line.waste_reason = ""
        line.save()
        existing[item.id] = line
    return stocktake


def _gain_batch(
    branch: Branch, item: InventoryItem, usable: list[StockBatch], gain: Decimal, count_date, today
) -> StockBatch:
    """Where a counted surplus goes: the newest usable batch, else a new (locked)
    stocktake batch costed at the last known price."""
    if usable:
        return max(usable, key=lambda b: (b.received_on, b.id))
    last = (
        StockBatch.objects.filter(branch=branch, item=item)
        .exclude(status=BatchStatus.VOIDED)
        .order_by("-received_on", "-id")
        .first()
    )
    unit_cost = last.unit_cost if last else (item.default_unit_cost or ZERO)
    expires_on = None
    if item.default_validity_days:
        expires_on = max(
            count_date + timedelta(days=item.default_validity_days), today + timedelta(days=1)
        )
    batch = StockBatch.objects.create(
        branch=branch,
        item=item,
        batch_code=f"{count_date:%y%m%d}-ST{random_code(3)}",
        source=BatchSource.STOCKTAKE,
        received_on=count_date,
        expires_on=expires_on,
        quantity_received=gain,
        quantity_remaining=ZERO,
        unit_cost=unit_cost,
        total_cost=money(gain * unit_cost),
        notes="Created by a stocktake gain",
    )
    return StockBatch.objects.select_for_update().get(pk=batch.pk)


@transaction.atomic
def complete_stocktake(branch: Branch, actor, stocktake: Stocktake) -> Stocktake:
    stocktake = _lock_draft(stocktake)
    today = branch_today(branch)
    lines = list(
        stocktake.lines.select_related("item")
        .filter(Q(counted_qty__isnull=False) | Q(waste_qty__gt=0))
        .order_by("item_id")
    )
    if not lines:
        raise BusinessRuleViolation(
            "Enter at least one count or waste quantity before completing.",
            code="nothing_counted",
        )
    count_date = stocktake.count_date
    remarks = f"Stocktake {stocktake.reference}"
    for line in lines:
        item = line.item
        usable = [b for b in _lock_item_batches(branch, item, today) if b.received_on <= count_date]
        expected = qty(sum((b.quantity_remaining for b in usable), ZERO))
        if line.waste_qty > expected:
            raise BusinessRuleViolation(
                f"{item.name}: waste of {line.waste_qty.normalize():f} {item.unit} is more than "
                f"the {expected.normalize():f} {item.unit} in stock.",
                code="waste_exceeds_stock",
            )
        line.expected_qty = expected
        line.waste_value = None
        line.variance_qty = None
        line.variance_value = None
        if line.waste_qty > 0:
            waste = _write_transaction(
                branch,
                actor,
                item=item,
                kind=TransactionKind.WASTE,
                reason=line.waste_reason or WasteReason.OTHER,
                allocations=_allocate(usable, line.waste_qty),
                sign=-1,
                business_date=count_date,
                today=today,
                remarks=line.note or remarks,
                source=TransactionSource.STOCKTAKE,
                stocktake=stocktake,
            )
            line.waste_value = -waste.value
        if line.counted_qty is not None:
            available = qty(expected - line.waste_qty)
            variance = qty(line.counted_qty - available)
            line.variance_qty = variance
            line.variance_value = ZERO
            if variance < 0:
                usage = _write_transaction(
                    branch,
                    actor,
                    item=item,
                    kind=TransactionKind.USAGE,
                    reason=UsageReason.UNRECORDED,
                    allocations=_allocate(
                        [b for b in usable if b.quantity_remaining > 0], -variance
                    ),
                    sign=-1,
                    business_date=count_date,
                    today=today,
                    remarks=remarks,
                    source=TransactionSource.STOCKTAKE,
                    stocktake=stocktake,
                )
                line.variance_value = usage.value
            elif variance > 0:
                target = _gain_batch(
                    branch,
                    item,
                    [b for b in usable if b.quantity_remaining > 0],
                    variance,
                    count_date,
                    today,
                )
                gain = _write_transaction(
                    branch,
                    actor,
                    item=item,
                    kind=TransactionKind.ADJUSTMENT,
                    reason=AdjustmentReason.STOCKTAKE_GAIN,
                    allocations=[(target, variance)],
                    sign=1,
                    business_date=count_date,
                    today=today,
                    remarks=remarks,
                    source=TransactionSource.STOCKTAKE,
                    batch=target,
                    stocktake=stocktake,
                )
                line.variance_value = gain.value
        line.save()
    stocktake.status = StocktakeStatus.COMPLETED
    stocktake.completed_by = actor if getattr(actor, "is_authenticated", False) else None
    stocktake.completed_at = now()
    stocktake.save()
    audit(actor, branch, "stocktake.completed", stocktake, {"lines": len(lines)})
    return stocktake


@transaction.atomic
def cancel_stocktake(branch: Branch, actor, stocktake: Stocktake) -> Stocktake:
    stocktake = _lock_draft(stocktake)
    stocktake.status = StocktakeStatus.CANCELLED
    stocktake.cancelled_at = now()
    stocktake.save()
    audit(actor, branch, "stocktake.cancelled", stocktake)
    return stocktake
