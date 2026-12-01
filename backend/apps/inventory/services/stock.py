"""Every change to stock quantities goes through this module.

Rules (docs/architecture/inventory.md):

- Batch rows are locked (``SELECT ... FOR UPDATE``, ascending id) before their quantity
  changes, so two people using the last 2 kg at once can't both succeed.
- Each quantity change writes one ``StockMovement`` priced at the batch's unit cost. The
  movement that empties a batch takes exactly the batch's remaining book value, so an
  empty batch is always worth exactly 0.00 and rounding pennies never accumulate.
- Stock is taken first-expired-first-out (FEFO) unless staff pick a batch.
- When a batch expires, whatever is left is written off automatically as waste (reason
  Expired) at the batch's unit price: 10 kg left x 100 = 1,000. Usage recorded before
  expiry reduces that: 7 kg used, 3 kg left -> 300. Expired stock is never usable, even
  before the scheduler runs: any action that meets an expired batch writes it off first.
- Nothing is deleted. Voids write reversing movements dated like the originals, so
  reports for that date net to zero.
"""

from datetime import date, timedelta
from decimal import Decimal
from uuid import UUID

from django.db import IntegrityError, transaction
from django.db.models import Q, Sum

from apps.branches.models import Branch
from apps.core.exceptions import BusinessRuleViolation, ConflictError
from apps.core.models import audit
from apps.inventory.models import (
    REASONS_BY_KIND,
    BatchSource,
    BatchStatus,
    InventoryItem,
    MovementKind,
    StockBatch,
    StockMovement,
    Stocktake,
    StockTransaction,
    Supplier,
    TransactionKind,
    TransactionSource,
    UsageReason,
    WasteReason,
    random_code,
)
from apps.inventory.services.common import ZERO, branch_today, money, now, qty

#: Sentinel: "validity_days" not sent (use the item's default) vs sent as null (no expiry).
UNSET = object()

MAX_BACKDATE_DAYS = 365


# ---------------------------------------------------------------------------------------
# Queries shared with the API layer
# ---------------------------------------------------------------------------------------


def usable_q(today: date, prefix: str = "") -> Q:
    """Batches stock can be taken from today: active, quantity left, not expired."""
    p = prefix
    return Q(**{f"{p}status": BatchStatus.ACTIVE, f"{p}quantity_remaining__gt": 0}) & (
        Q(**{f"{p}expires_on__isnull": True}) | Q(**{f"{p}expires_on__gt": today})
    )


def effective_status(batch: StockBatch, today: date) -> str:
    if (
        batch.status == BatchStatus.ACTIVE
        and batch.expires_on is not None
        and batch.expires_on <= today
    ):
        return BatchStatus.WASTED
    return batch.status


def expired_with_stock(batch: StockBatch, today: date) -> bool:
    """Past its expiry date with quantity left: due for the automatic write-off."""
    return (
        batch.status in (BatchStatus.ACTIVE, BatchStatus.WASTED)
        and batch.quantity_remaining > 0
        and batch.expires_on is not None
        and batch.expires_on <= today
    )


def book_value(batch: StockBatch) -> Decimal:
    return batch.movements.aggregate(v=Sum("value"))["v"] or ZERO


def is_touched(batch: StockBatch) -> bool:
    """Any stock used, wasted or adjusted from this batch (anything but its receipt)?"""
    return batch.movements.exclude(kind=MovementKind.PURCHASE).exists()


def jsonable(data: dict) -> dict:
    """Audit-log friendly copy of service kwargs."""
    out = {}
    for key, value in data.items():
        if isinstance(value, Decimal | date | UUID):
            out[key] = str(value)
        elif hasattr(value, "_meta"):
            out[key] = str(getattr(value, "public_id", value.pk))
        else:
            out[key] = value
    return out


# ---------------------------------------------------------------------------------------
# Internals
# ---------------------------------------------------------------------------------------


def _move(
    batch: StockBatch,
    kind: str,
    quantity: Decimal,
    *,
    actor,
    business_date: date,
    txn: StockTransaction | None = None,
    reversal: bool = False,
    value: Decimal | None = None,
    note: str = "",
) -> StockMovement:
    """Apply a signed change to a LOCKED batch and write its ledger row. The caller saves
    the batch (after ``_settle``)."""
    quantity = qty(quantity)
    if quantity < 0 and -quantity > batch.quantity_remaining:
        raise BusinessRuleViolation(
            "Not enough stock in this batch.", code="insufficient_stock", field="quantity"
        )
    if quantity < 0 and -quantity == batch.quantity_remaining:
        value = -book_value(batch)
    elif value is None:
        value = money(quantity * batch.unit_cost)
    batch.quantity_remaining = qty(batch.quantity_remaining + quantity)
    return StockMovement.objects.create(
        branch_id=batch.branch_id,
        item_id=batch.item_id,
        batch=batch,
        transaction=txn,
        kind=kind,
        quantity=quantity,
        unit_cost=batch.unit_cost,
        value=value,
        is_reversal=reversal,
        business_date=business_date,
        actor=actor if getattr(actor, "is_authenticated", False) else None,
        note=note[:255],
    )


def _settle(batch: StockBatch, today: date, *, ended_by: str | None = None) -> None:
    """Derive the stored status after a change.

    Quantity left: Active, or Wasted (awaiting review) once expired. Emptied: Wasted if
    the last of it was thrown away, otherwise Used up. ``ended_by=None`` leaves an empty
    batch's status alone (e.g. editing the expiry date of a finished batch).
    """
    if batch.status == BatchStatus.VOIDED:
        return
    expired = batch.expires_on is not None and batch.expires_on <= today
    if batch.quantity_remaining > 0:
        if expired:
            batch.status = BatchStatus.WASTED
            batch.expired_at = batch.expired_at or now()
        else:
            batch.status = BatchStatus.ACTIVE
            batch.expired_at = None
    elif ended_by is not None:
        batch.status = (
            BatchStatus.WASTED if ended_by == MovementKind.WASTE else BatchStatus.DEPLETED
        )
        if expired:
            batch.expired_at = batch.expired_at or now()


def _lock_batch(batch: StockBatch) -> StockBatch:
    return StockBatch.objects.select_for_update().select_related("item").get(pk=batch.pk)


def _lock_item_batches(branch: Branch, item: InventoryItem, today: date) -> list[StockBatch]:
    """Lock the item's active batches (ascending id) and write off any expired ones.
    Returns the usable ones."""
    batches = list(
        StockBatch.objects.select_for_update()
        .filter(branch=branch, item=item, status=BatchStatus.ACTIVE)
        .order_by("id")
    )
    usable = []
    for batch in batches:
        if batch.expires_on is not None and batch.expires_on <= today:
            if batch.quantity_remaining > 0:
                _auto_waste(batch, today)
        elif batch.quantity_remaining > 0:
            usable.append(batch)
    return usable


def fefo_key(batch: StockBatch):
    return (batch.expires_on or date.max, batch.received_on, batch.id)


def _allocate(batches: list[StockBatch], quantity: Decimal) -> list[tuple[StockBatch, Decimal]]:
    allocations = []
    left = quantity
    for batch in sorted(batches, key=fefo_key):
        if left <= 0:
            break
        take = min(left, batch.quantity_remaining)
        allocations.append((batch, take))
        left -= take
    return allocations


def _business_date(branch: Branch, value: date | None, today: date) -> date:
    value = value or today
    if value > today:
        raise BusinessRuleViolation(
            "The date can't be in the future.", code="future_date", field="business_date"
        )
    if value < today - timedelta(days=MAX_BACKDATE_DAYS):
        raise BusinessRuleViolation(
            "The date is too far in the past.", code="date_too_old", field="business_date"
        )
    return value


def _check_reason(kind: str, reason: str, remarks: str) -> None:
    if reason not in REASONS_BY_KIND[kind].values:
        raise BusinessRuleViolation("Choose a valid reason.", code="invalid_reason", field="reason")
    if reason == "other" and not remarks.strip():
        raise BusinessRuleViolation(
            "Add remarks to explain the reason.", code="remarks_required", field="remarks"
        )


def _idempotent(model, branch: Branch, key):
    if key is None:
        return None
    return model.objects.filter(branch=branch, idempotency_key=key).first()


def _write_transaction(
    branch: Branch,
    actor,
    *,
    item: InventoryItem,
    kind: str,
    reason: str,
    allocations: list[tuple[StockBatch, Decimal]],
    sign: int,
    business_date: date,
    today: date,
    remarks: str = "",
    source: str = TransactionSource.MANUAL,
    batch: StockBatch | None = None,
    stocktake: Stocktake | None = None,
    idempotency_key=None,
) -> StockTransaction:
    """Create the transaction and its movements on already LOCKED batches."""
    total = qty(sum((q for _, q in allocations), ZERO))
    txn = StockTransaction.objects.create(
        branch=branch,
        item=item,
        kind=kind,
        reason=reason,
        source=source,
        batch=batch,
        stocktake=stocktake,
        quantity=total * sign,
        value=ZERO,
        business_date=business_date,
        remarks=remarks,
        actor=actor if getattr(actor, "is_authenticated", False) else None,
        idempotency_key=idempotency_key,
    )
    movement_kind = {
        TransactionKind.USAGE: MovementKind.USAGE,
        TransactionKind.WASTE: MovementKind.WASTE,
        TransactionKind.ADJUSTMENT: MovementKind.ADJUSTMENT,
    }[kind]
    value = ZERO
    for alloc_batch, amount in allocations:
        movement = _move(
            alloc_batch,
            movement_kind,
            amount * sign,
            actor=actor,
            business_date=business_date,
            txn=txn,
        )
        value += movement.value
        _settle(alloc_batch, today, ended_by=movement_kind)
        alloc_batch.save(update_fields=["quantity_remaining", "status", "expired_at", "updated_at"])
    txn.value = value
    txn.save(update_fields=["value", "updated_at"])
    return txn


def _with_idempotency(model, branch, key, create):
    """Run ``create`` in a savepoint; a concurrent duplicate key returns the winner."""
    existing = _idempotent(model, branch, key)
    if existing is not None:
        return existing
    try:
        with transaction.atomic():
            return create()
    except IntegrityError:
        existing = _idempotent(model, branch, key)
        if existing is not None:
            return existing
        raise


# ---------------------------------------------------------------------------------------
# Receiving stock
# ---------------------------------------------------------------------------------------


def resolve_expiry(
    item: InventoryItem, received_on: date, expires_on: date | None, validity_days=UNSET
) -> date | None:
    """Expiry date from an explicit date, a validity period, or the item's default.

    ``validity_days`` UNSET means "not sent": fall back to the item's default shelf life.
    ``None`` means the stock doesn't expire.
    """
    if (
        expires_on is not None
        and validity_days not in (UNSET, None)
        and received_on + timedelta(days=validity_days) != expires_on
    ):
        raise BusinessRuleViolation(
            "The expiry date doesn't match the validity period.",
            code="expiry_mismatch",
            field="expires_on",
        )
    if expires_on is None:
        days = item.default_validity_days if validity_days is UNSET else validity_days
        expires_on = received_on + timedelta(days=days) if days else None
    if expires_on is not None and expires_on <= received_on:
        raise BusinessRuleViolation(
            "The expiry date must be after the received date.",
            code="invalid_expiry",
            field="expires_on",
        )
    return expires_on


def _new_batch_code(branch: Branch, received_on: date) -> str:
    for _ in range(10):
        code = f"{received_on:%y%m%d}-{random_code(4)}"
        if not StockBatch.objects.filter(branch=branch, batch_code=code).exists():
            return code
    raise ConflictError("Couldn't generate a batch code. Please try again.")  # pragma: no cover


def receive_stock(
    branch: Branch,
    actor,
    *,
    item: InventoryItem,
    quantity: Decimal,
    unit_cost: Decimal,
    received_on: date | None = None,
    expires_on: date | None = None,
    validity_days=UNSET,
    supplier: Supplier | None = None,
    invoice_number: str = "",
    batch_code: str = "",
    notes: str = "",
    idempotency_key=None,
) -> StockBatch:
    """Record a purchase as a new batch plus its ``purchase`` movement."""
    today = branch_today(branch)
    if item.archived_at is not None:
        raise BusinessRuleViolation("This item is archived.", code="item_archived", field="item")
    received_on = received_on or today
    if received_on > today:
        raise BusinessRuleViolation(
            "The received date can't be in the future.", code="future_date", field="received_on"
        )
    if received_on < today - timedelta(days=MAX_BACKDATE_DAYS):
        raise BusinessRuleViolation(
            "The received date is too far in the past.", code="date_too_old", field="received_on"
        )
    expires_on = resolve_expiry(item, received_on, expires_on, validity_days)
    if expires_on is not None and expires_on <= today:
        raise BusinessRuleViolation(
            "This stock would already be expired. Check the received date and validity period.",
            code="already_expired",
            field="expires_on",
        )
    quantity = qty(quantity)
    unit_cost = Decimal(unit_cost)
    batch_code = batch_code.strip().upper()

    def create() -> StockBatch:
        batch = StockBatch.objects.create(
            branch=branch,
            item=item,
            batch_code=batch_code or _new_batch_code(branch, received_on),
            supplier=supplier,
            invoice_number=invoice_number.strip(),
            source=BatchSource.PURCHASE,
            received_on=received_on,
            expires_on=expires_on,
            quantity_received=quantity,
            quantity_remaining=ZERO,
            unit_cost=unit_cost,
            total_cost=money(quantity * unit_cost),
            notes=notes.strip(),
            received_by=actor if getattr(actor, "is_authenticated", False) else None,
            idempotency_key=idempotency_key,
        )
        _move(
            batch,
            MovementKind.PURCHASE,
            quantity,
            actor=actor,
            business_date=received_on,
            value=batch.total_cost,
        )
        batch.save(update_fields=["quantity_remaining"])
        return batch

    if batch_code and StockBatch.objects.filter(branch=branch, batch_code=batch_code).exists():
        raise BusinessRuleViolation(
            "A batch with this code already exists in this branch.",
            code="duplicate_batch_code",
            field="batch_code",
        )
    batch = _with_idempotency(StockBatch, branch, idempotency_key, create)
    audit(
        actor,
        branch,
        "batch.received",
        batch,
        jsonable(
            {
                "item": item.name,
                "quantity": quantity,
                "unit_cost": unit_cost,
                "expires_on": expires_on,
                "batch_code": batch.batch_code,
            }
        ),
    )
    return batch


@transaction.atomic
def update_batch(branch: Branch, actor, batch: StockBatch, **data) -> StockBatch:
    """Edit a receipt. Supplier, invoice, notes, code and expiry can always change (a later
    expiry date undoes the automatic write-off; an earlier one past today triggers it).
    Quantity, unit price and received date only while no stock has left the batch; the
    old receipt is reversed and the corrected one posted (the ledger stays append-only).
    """
    batch = _lock_batch(batch)
    if batch.status == BatchStatus.VOIDED:
        raise ConflictError("A voided batch can't be edited.", code="batch_voided")
    today = branch_today(branch)

    financial = {
        key
        for key in ("quantity_received", "unit_cost", "received_on")
        if key in data and data[key] != getattr(batch, key)
    }
    if financial and is_touched(batch):
        raise ConflictError(
            "Stock from this batch has already been used, wasted or adjusted, so its quantity, "
            "unit price and received date can't change. Record an adjustment instead.",
            code="batch_in_use",
        )

    received_on = data.get("received_on", batch.received_on)
    if received_on > today:
        raise BusinessRuleViolation(
            "The received date can't be in the future.", code="future_date", field="received_on"
        )
    if "expires_on" in data or "validity_days" in data:
        expires_on = resolve_expiry(
            batch.item,
            received_on,
            data.get("expires_on"),
            data.get("validity_days", None if "expires_on" in data else UNSET),
        )
    elif batch.expires_on is not None and received_on != batch.received_on:
        # Same validity period, counted from the corrected received date.
        expires_on = received_on + timedelta(days=batch.validity_days or 0)
    else:
        expires_on = batch.expires_on
    if expires_on is not None and expires_on <= received_on:
        raise BusinessRuleViolation(
            "The expiry date must be after the received date.",
            code="invalid_expiry",
            field="expires_on",
        )

    code = data.get("batch_code", batch.batch_code).strip().upper() or batch.batch_code
    if (
        code != batch.batch_code
        and StockBatch.objects.filter(branch=branch, batch_code=code).exclude(pk=batch.pk).exists()
    ):
        raise BusinessRuleViolation(
            "A batch with this code already exists in this branch.",
            code="duplicate_batch_code",
            field="batch_code",
        )

    if financial:
        old_received = batch.received_on
        _move(
            batch,
            MovementKind.PURCHASE,
            -batch.quantity_remaining,
            actor=actor,
            business_date=old_received,
            reversal=True,
            note="Receipt corrected",
        )
        batch.quantity_received = qty(data.get("quantity_received", batch.quantity_received))
        batch.unit_cost = Decimal(data.get("unit_cost", batch.unit_cost))
        batch.received_on = received_on
        batch.total_cost = money(batch.quantity_received * batch.unit_cost)
        _move(
            batch,
            MovementKind.PURCHASE,
            batch.quantity_received,
            actor=actor,
            business_date=received_on,
            value=batch.total_cost,
            note="Receipt corrected",
        )

    batch.expires_on = expires_on
    batch.batch_code = code
    for key in ("supplier", "invoice_number", "notes"):
        if key in data:
            value = data[key]
            setattr(batch, key, value.strip() if isinstance(value, str) else value)
    _settle(batch, today)
    batch.save()
    if batch.expires_on is None or batch.expires_on > today:
        # Expiry date corrected to later: undo the automatic write-off, the stock is back.
        for txn in batch.transactions.filter(
            kind=TransactionKind.WASTE, source=TransactionSource.EXPIRED, voided_at__isnull=True
        ):
            _void(txn, actor, today, "Expiry date corrected")
        batch = _lock_batch(batch)
    elif expired_with_stock(batch, today):
        _auto_waste(batch, today, actor)
    audit(actor, branch, "batch.updated", batch, jsonable(data))
    return batch


@transaction.atomic
def void_batch(branch: Branch, actor, batch: StockBatch, reason: str) -> StockBatch:
    """Cancel a receipt entered by mistake. Only while none of it has been used."""
    batch = _lock_batch(batch)
    if batch.status == BatchStatus.VOIDED:
        raise ConflictError("This batch is already voided.", code="already_voided")
    if is_touched(batch):
        raise ConflictError(
            "Stock from this batch has already been used, wasted or adjusted, so the receipt "
            "can't be voided. Record an adjustment instead.",
            code="batch_in_use",
        )
    _move(
        batch,
        MovementKind.PURCHASE,
        -batch.quantity_remaining,
        actor=actor,
        business_date=batch.received_on,
        reversal=True,
        note=f"Receipt voided: {reason}",
    )
    batch.status = BatchStatus.VOIDED
    batch.voided_at = now()
    batch.voided_by = actor if getattr(actor, "is_authenticated", False) else None
    batch.void_reason = reason.strip()
    batch.save()
    audit(actor, branch, "batch.voided", batch, {"reason": reason})
    return batch


# ---------------------------------------------------------------------------------------
# Usage and waste
# ---------------------------------------------------------------------------------------


def _insufficient(available: Decimal, unit: str) -> BusinessRuleViolation:
    shown = f"{available.normalize():f}" if available else "0"
    return BusinessRuleViolation(
        f"Only {shown} {unit} is available to use.",
        code="insufficient_stock",
        field="quantity",
        available=str(available),
    )


def record_stock_out(
    branch: Branch,
    actor,
    *,
    kind: str,
    item: InventoryItem,
    quantity: Decimal,
    reason: str,
    business_date: date | None = None,
    batch: StockBatch | None = None,
    remarks: str = "",
    idempotency_key=None,
) -> StockTransaction:
    """Usage or waste of in-date stock, FEFO across batches unless one is chosen."""
    if kind not in (TransactionKind.USAGE, TransactionKind.WASTE):
        raise ValueError(kind)
    today = branch_today(branch)
    business_date = _business_date(branch, business_date, today)
    remarks = remarks.strip()
    _check_reason(kind, reason, remarks)
    quantity = qty(quantity)

    def create() -> StockTransaction:
        if batch is not None:
            locked = _lock_batch(batch)
            if locked.item_id != item.id:
                raise BusinessRuleViolation(
                    "This batch belongs to another item.", code="batch_item_mismatch", field="batch"
                )
            if expired_with_stock(locked, today):
                _auto_waste(locked, today)
            if not StockBatch.objects.filter(pk=locked.pk).filter(usable_q(today)).exists():
                raise ConflictError(
                    "This batch can't be used: it is expired, used up, wasted or voided.",
                    code="batch_not_usable",
                )
            if locked.received_on > business_date:
                raise BusinessRuleViolation(
                    "This batch hadn't been received on that date.",
                    code="before_receipt",
                    field="business_date",
                )
            if quantity > locked.quantity_remaining:
                raise _insufficient(locked.quantity_remaining, item.unit)
            allocations = [(locked, quantity)]
        else:
            usable = [
                b for b in _lock_item_batches(branch, item, today) if b.received_on <= business_date
            ]
            available = qty(sum((b.quantity_remaining for b in usable), ZERO))
            if quantity > available:
                raise _insufficient(available, item.unit)
            allocations = _allocate(usable, quantity)
        return _write_transaction(
            branch,
            actor,
            item=item,
            kind=kind,
            reason=reason,
            allocations=allocations,
            sign=-1,
            business_date=business_date,
            today=today,
            remarks=remarks,
            batch=batch,
            idempotency_key=idempotency_key,
        )

    txn = _with_idempotency(StockTransaction, branch, idempotency_key, create)
    audit(
        actor,
        branch,
        f"stock.{kind}",
        txn,
        jsonable({"item": item.name, "quantity": quantity, "reason": reason}),
    )
    return txn


def _auto_waste(batch: StockBatch, today: date, actor=None) -> StockTransaction:
    """Expiry write-off: everything left in a LOCKED expired batch becomes waste (reason
    Expired) at the batch's unit price, dated the expiry day."""
    batch.expired_at = batch.expired_at or now()
    return _write_transaction(
        batch.branch,
        actor,
        item=batch.item,
        kind=TransactionKind.WASTE,
        reason=WasteReason.EXPIRED,
        allocations=[(batch, batch.quantity_remaining)],
        sign=-1,
        business_date=batch.expires_on,
        today=today,
        remarks="Expired: the remaining stock was written off automatically.",
        source=TransactionSource.EXPIRED,
        batch=batch,
    )


def used_quantity(batch: StockBatch) -> Decimal:
    used = batch.movements.filter(kind=MovementKind.USAGE).aggregate(q=Sum("quantity"))["q"]
    return -(used or ZERO)


@transaction.atomic
def update_used_quantity(
    branch: Branch, actor, batch: StockBatch, *, used_quantity_total: Decimal, remarks: str = ""
) -> StockBatch:
    """Set how much of one purchase has been used in total.

    Before expiry the increase is recorded as usage. After expiry it comes out of the
    automatic write-off, so only what was really left counts as waste: 10 kg bought and
    written off at expiry, then "7 kg was used" -> 7 kg usage, 3 kg waste.
    """
    today = branch_today(branch)
    batch = _lock_batch(batch)
    unit = batch.item.unit
    if batch.status == BatchStatus.VOIDED:
        raise ConflictError("A voided batch can't be updated.", code="batch_voided")
    if expired_with_stock(batch, today):
        _auto_waste(batch, today)
    target = qty(used_quantity_total)
    used_now = used_quantity(batch)
    if target < used_now:
        raise BusinessRuleViolation(
            f"{used_now.normalize():f} {unit} is already recorded as used. To lower it, void "
            "the usage entry under Stock Out.",
            code="below_recorded_usage",
            field="used_quantity",
        )
    diff = qty(target - used_now)
    if diff == 0:
        return batch
    remarks = remarks.strip()
    if batch.expires_on is None or batch.expires_on > today:
        if diff > batch.quantity_remaining:
            raise BusinessRuleViolation(
                f"Only {batch.quantity_remaining.normalize():f} {unit} is left, so the used "
                f"quantity can be at most {(used_now + batch.quantity_remaining).normalize():f}.",
                code="insufficient_stock",
                field="used_quantity",
            )
        _write_transaction(
            branch,
            actor,
            item=batch.item,
            kind=TransactionKind.USAGE,
            reason=UsageReason.KITCHEN,
            allocations=[(batch, diff)],
            sign=-1,
            business_date=today,
            today=today,
            remarks=remarks,
            batch=batch,
        )
    else:
        write_offs = list(
            batch.transactions.filter(
                kind=TransactionKind.WASTE,
                source=TransactionSource.EXPIRED,
                voided_at__isnull=True,
            ).order_by("id")
        )
        written_off = -sum((t.quantity for t in write_offs), ZERO)
        if diff > written_off:
            raise BusinessRuleViolation(
                f"Only {written_off.normalize():f} {unit} was written off at expiry, so the used "
                f"quantity can be at most {(used_now + written_off).normalize():f}.",
                code="exceeds_expiry_waste",
                field="used_quantity",
            )
        for txn in write_offs:
            _void(txn, actor, today, "Corrected: part of the expired stock had been used")
        batch = _lock_batch(batch)
        _write_transaction(
            branch,
            actor,
            item=batch.item,
            kind=TransactionKind.USAGE,
            reason=UsageReason.UNRECORDED,
            allocations=[(batch, diff)],
            sign=-1,
            # Used before it expired: dated the last usable day (never before receipt).
            business_date=max(batch.received_on, batch.expires_on - timedelta(days=1)),
            today=today,
            remarks=remarks or "Used before expiry; recorded after the expiry write-off.",
            source=TransactionSource.EXPIRY_REVIEW,
            batch=batch,
        )
        if batch.quantity_remaining > 0:
            _auto_waste(batch, today, actor)
    audit(
        actor,
        branch,
        "batch.usage_updated",
        batch,
        jsonable({"used_before": used_now, "used_after": target}),
    )
    return batch


# ---------------------------------------------------------------------------------------
# Adjustments and voids
# ---------------------------------------------------------------------------------------


def adjust_batch(
    branch: Branch,
    actor,
    batch: StockBatch,
    *,
    quantity_change: Decimal,
    reason: str,
    business_date: date | None = None,
    remarks: str = "",
    source: str = TransactionSource.MANUAL,
    stocktake: Stocktake | None = None,
    idempotency_key=None,
) -> StockTransaction:
    """Correct one batch's quantity up or down (count error, found / missing stock)."""
    today = branch_today(branch)
    business_date = _business_date(branch, business_date, today)
    remarks = remarks.strip()
    _check_reason(TransactionKind.ADJUSTMENT, reason, remarks)
    change = qty(quantity_change)
    if change == 0:
        raise BusinessRuleViolation(
            "Enter a quantity other than zero.", code="invalid_quantity", field="quantity_change"
        )

    def create() -> StockTransaction:
        locked = _lock_batch(batch)
        if locked.status == BatchStatus.VOIDED:
            raise ConflictError("A voided batch can't be adjusted.", code="batch_voided")
        if locked.received_on > business_date:
            raise BusinessRuleViolation(
                "This batch hadn't been received on that date.",
                code="before_receipt",
                field="business_date",
            )
        if change < 0 and -change > locked.quantity_remaining:
            raise BusinessRuleViolation(
                f"Only {locked.quantity_remaining.normalize():f} {locked.item.unit} is left "
                "in this batch.",
                code="insufficient_stock",
                field="quantity_change",
            )
        return _write_transaction(
            branch,
            actor,
            item=locked.item,
            kind=TransactionKind.ADJUSTMENT,
            reason=reason,
            allocations=[(locked, abs(change))],
            sign=1 if change > 0 else -1,
            business_date=business_date,
            today=today,
            remarks=remarks,
            source=source,
            batch=locked,
            stocktake=stocktake,
            idempotency_key=idempotency_key,
        )

    txn = _with_idempotency(StockTransaction, branch, idempotency_key, create)
    audit(
        actor,
        branch,
        "stock.adjustment",
        txn,
        jsonable({"batch": batch.batch_code, "quantity_change": change, "reason": reason}),
    )
    return txn


def _void(txn: StockTransaction, actor, today: date, reason: str) -> StockTransaction:
    """Reverse a transaction's movements onto the same batches and mark it voided."""
    txn = StockTransaction.objects.select_for_update().get(pk=txn.pk)
    if txn.voided_at is not None:
        raise ConflictError("This entry is already voided.", code="already_voided")
    movements = list(txn.movements.filter(is_reversal=False).order_by("batch_id", "id"))
    batches = {
        b.id: b
        for b in StockBatch.objects.select_for_update()
        .filter(id__in={m.batch_id for m in movements})
        .order_by("id")
    }
    for m in movements:
        batch = batches[m.batch_id]
        if m.quantity > 0 and batch.quantity_remaining < m.quantity:
            raise ConflictError(
                "Some of this stock has already been used, so the adjustment can't be voided. "
                "Record a new adjustment instead.",
                code="stock_already_used",
            )
        _move(
            batch,
            m.kind,
            -m.quantity,
            actor=actor,
            business_date=m.business_date,
            txn=txn,
            reversal=True,
            value=-m.value,
            note=f"Voided: {reason}"[:255],
        )
        _settle(batch, today, ended_by=m.kind)
        batch.save(update_fields=["quantity_remaining", "status", "expired_at", "updated_at"])
    txn.voided_at = now()
    txn.voided_by = actor if getattr(actor, "is_authenticated", False) else None
    txn.void_reason = reason.strip()
    txn.save(update_fields=["voided_at", "voided_by", "void_reason", "updated_at"])
    return txn


@transaction.atomic
def void_transaction(branch: Branch, actor, txn: StockTransaction, reason: str):
    """Undo a usage, waste or adjustment entered by mistake: the stock goes back to the
    same batches. Stock returned to an expired batch is written off again."""
    if txn.source == TransactionSource.STOCKTAKE:
        raise ConflictError(
            "Changes posted by a completed stocktake can't be voided. Record an adjustment "
            "or run a new count instead.",
            code="stocktake_entry",
        )
    if txn.source == TransactionSource.EXPIRED:
        raise ConflictError(
            "Expired stock is written off automatically. If some of it had been used, update "
            "the batch's used quantity instead.",
            code="expiry_entry",
        )
    today = branch_today(branch)
    txn = _void(txn, actor, today, reason)
    for batch in StockBatch.objects.select_for_update().filter(
        id__in=txn.movements.values("batch_id")
    ):
        if expired_with_stock(batch, today):
            _auto_waste(batch, today, actor)
    audit(actor, branch, f"stock.{txn.kind}.voided", txn, {"reason": reason})
    return txn


# ---------------------------------------------------------------------------------------
# Expiry scheduler
# ---------------------------------------------------------------------------------------


def expire_due_batches(branch: Branch | None = None) -> int:
    """Write off the remaining stock of batches whose expiry date has been reached in the
    branch's local time. Idempotent; run by Celery beat (``apps.inventory.tasks``) and at
    the start of every inventory request, so screens and reports never show stale stock.
    """
    branches = [branch] if branch else list(Branch.objects.active())
    count = 0
    for b in branches:
        today = branch_today(b)
        with transaction.atomic():
            due = list(
                StockBatch.objects.select_for_update(skip_locked=True)
                .filter(
                    branch=b,
                    status__in=[BatchStatus.ACTIVE, BatchStatus.WASTED],
                    quantity_remaining__gt=0,
                    expires_on__lte=today,
                )
                .select_related("item")
                .order_by("id")
            )
            for batch in due:
                batch.branch = b
                txn = _auto_waste(batch, today)
                audit(
                    None,
                    b,
                    "batch.expired",
                    batch,
                    {
                        "expires_on": str(batch.expires_on),
                        "wasted_quantity": str(-txn.quantity),
                        "waste_value": str(-txn.value),
                    },
                )
            count += len(due)
    return count
