"""Stock services: receiving, FEFO usage, expiry, waste review, adjustments, voids,
valuation exactness and the expiry scheduler (PostgreSQL)."""

from datetime import datetime, timedelta
from zoneinfo import ZoneInfo

import pytest
from freezegun import freeze_time

from apps.core.exceptions import BusinessRuleViolation, ConflictError
from apps.inventory.models import (
    BatchStatus,
    MovementKind,
    StockBatch,
    StockMovement,
    StockTransaction,
    TransactionKind,
    TransactionSource,
)
from apps.inventory.services import stock
from apps.inventory.services.stock import book_value
from apps.inventory.tasks import expire_batches
from apps.inventory.tests.conftest import NOW, TODAY, D, days, receive

pytestmark = pytest.mark.django_db


def usage(branch, item, quantity, **kwargs):
    kwargs.setdefault("reason", "kitchen")
    return stock.record_stock_out(
        branch, None, kind=TransactionKind.USAGE, item=item, quantity=D(quantity), **kwargs
    )


def waste(branch, item, quantity, reason="spoiled", **kwargs):
    return stock.record_stock_out(
        branch,
        None,
        kind=TransactionKind.WASTE,
        item=item,
        quantity=D(quantity),
        reason=reason,
        **kwargs,
    )


def reload(batch):
    return StockBatch.objects.get(pk=batch.pk)


# --- receiving -------------------------------------------------------------------------


def test_receive_calculates_total_and_expiry_from_validity(frozen, branch, tomato):
    batch = receive(branch, tomato, "10", "1.25", validity_days=3)
    assert batch.total_cost == D("12.50")
    assert batch.received_on == TODAY
    assert batch.expires_on == days(3)  # usable 1, 2, 3 Dec; wasted from the start of 4 Dec
    assert batch.validity_days == 3
    assert batch.quantity_remaining == D("10")
    assert batch.status == BatchStatus.ACTIVE
    assert batch.batch_code.startswith("261201-")
    purchase = StockMovement.objects.get(batch=batch)
    assert (purchase.kind, purchase.quantity, purchase.value) == ("purchase", D("10"), D("12.50"))


def test_receive_uses_item_default_validity_unless_told_otherwise(frozen, branch, tomato):
    assert receive(branch, tomato, "1").expires_on == days(3)
    assert receive(branch, tomato, "1", validity_days=None).expires_on is None
    assert receive(branch, tomato, "1", expires_on=days(5)).expires_on == days(5)


def test_receive_rejects_future_already_expired_and_mismatched_dates(frozen, branch, tomato):
    with pytest.raises(BusinessRuleViolation) as exc:
        receive(branch, tomato, "1", received_on=days(1))
    assert exc.value.code == "future_date"
    with pytest.raises(BusinessRuleViolation) as exc:
        receive(branch, tomato, "1", received_on=days(-3), validity_days=3)
    assert exc.value.code == "already_expired"
    with pytest.raises(BusinessRuleViolation) as exc:
        receive(branch, tomato, "1", validity_days=3, expires_on=days(5))
    assert exc.value.code == "expiry_mismatch"


def test_receive_is_idempotent_per_key(frozen, branch, tomato):
    key = "3f8f3f8e-9a51-4f0c-9a55-0f3e2b1d6c11"
    first = receive(branch, tomato, "10", idempotency_key=key)
    second = receive(branch, tomato, "10", idempotency_key=key)
    assert first.pk == second.pk
    assert StockBatch.objects.count() == 1


# --- usage & FEFO ----------------------------------------------------------------------


def test_usage_takes_first_expiring_batch_first(frozen, branch, tomato):
    later = receive(branch, tomato, "5", validity_days=5)
    sooner = receive(branch, tomato, "5", validity_days=2)
    txn = usage(branch, tomato, "7")
    assert txn.quantity == D("-7")
    assert reload(sooner).quantity_remaining == 0
    assert reload(sooner).status == BatchStatus.DEPLETED
    assert reload(later).quantity_remaining == D("3")
    assert txn.value == D("-10.50")


def test_usage_refuses_more_than_available_and_says_how_much(frozen, branch, tomato):
    receive(branch, tomato, "2")
    with pytest.raises(BusinessRuleViolation) as exc:
        usage(branch, tomato, "2.5")
    assert exc.value.code == "insufficient_stock"
    assert exc.value.extra["available"] == "2.000"
    assert "Only 2 kg" in exc.value.detail


def test_expired_stock_is_never_usable_even_before_the_scheduler_runs(frozen, branch, tomato):
    batch = receive(branch, tomato, "4", validity_days=1)
    frozen.move_to(NOW + timedelta(days=1))  # 2 Dec = expiry day
    with pytest.raises(BusinessRuleViolation) as exc:
        usage(branch, tomato, "1")
    assert exc.value.code == "insufficient_stock"
    # The failed attempt rolled back, but the effective status is already Wasted.
    assert stock.effective_status(reload(batch), days(1)) == BatchStatus.WASTED


def test_chosen_batch_must_be_usable_and_belong_to_item(frozen, branch, tomato, salt):
    batch = receive(branch, tomato, "4")
    with pytest.raises(BusinessRuleViolation) as exc:
        usage(branch, salt, "1", batch=batch)
    assert exc.value.code == "batch_item_mismatch"
    usage(branch, tomato, "4", batch=batch)
    with pytest.raises(ConflictError) as exc:
        usage(branch, tomato, "1", batch=batch)
    assert exc.value.code == "batch_not_usable"


def test_usage_dates_cannot_be_in_the_future_or_before_receipt(frozen, branch, tomato):
    batch = receive(branch, tomato, "4")
    with pytest.raises(BusinessRuleViolation) as exc:
        usage(branch, tomato, "1", business_date=days(1))
    assert exc.value.code == "future_date"
    with pytest.raises(BusinessRuleViolation) as exc:
        usage(branch, tomato, "1", batch=batch, business_date=days(-1))
    assert exc.value.code == "before_receipt"


# --- waste -----------------------------------------------------------------------------


def test_partial_waste_keeps_batch_active_and_prices_the_loss(frozen, branch, tomato):
    batch = receive(branch, tomato, "10", "2.00")
    txn = waste(branch, tomato, "1.5", reason="dropped", remarks="Crate fell")
    assert (txn.quantity, txn.value, txn.reason) == (D("-1.5"), D("-3.00"), "dropped")
    batch = reload(batch)
    assert batch.quantity_remaining == D("8.5")
    assert batch.status == BatchStatus.ACTIVE


def test_waste_reason_other_needs_remarks(frozen, branch, tomato):
    receive(branch, tomato, "1")
    with pytest.raises(BusinessRuleViolation) as exc:
        waste(branch, tomato, "1", reason="other")
    assert (exc.value.code, exc.value.extra["field"]) == ("remarks_required", "remarks")
    with pytest.raises(BusinessRuleViolation) as exc:
        waste(branch, tomato, "1", reason="not-a-reason")
    assert exc.value.code == "invalid_reason"


def test_batch_ends_wasted_when_last_of_it_is_thrown_out_else_used_up(frozen, branch, tomato):
    a = receive(branch, tomato, "2", validity_days=2)
    b = receive(branch, tomato, "2", validity_days=3)
    usage(branch, tomato, "1", batch=a)
    waste(branch, tomato, "1", batch=a)
    usage(branch, tomato, "2", batch=b)
    assert reload(a).status == BatchStatus.WASTED
    assert reload(b).status == BatchStatus.DEPLETED


# --- expiry scheduler & waste review ---------------------------------------------------


def test_scheduler_uses_each_branch_time_zone(frozen, branch, other_branch, tomato):
    other_branch.timezone = "Asia/Kolkata"
    other_branch.save()
    london = receive(branch, tomato, "1", validity_days=3)
    with freeze_time(datetime(2026, 12, 1, 8, 0, tzinfo=ZoneInfo("Asia/Kolkata"))):
        kolkata = receive(other_branch, tomato, "1", validity_days=3)
    # 19:00 UTC on 3 Dec = 00:30 on 4 Dec in Kolkata, still 3 Dec in London.
    frozen.move_to(datetime(2026, 12, 3, 19, 0, tzinfo=ZoneInfo("UTC")))
    assert expire_batches() == 1
    assert reload(kolkata).status == BatchStatus.WASTED
    assert reload(london).status == BatchStatus.ACTIVE


# --- valuation exactness ---------------------------------------------------------------


def test_emptied_batch_is_worth_exactly_zero_despite_rounding(frozen, branch, tomato):
    batch = receive(branch, tomato, "3", "0.3333")  # total 1.00 (0.9999 rounded)
    assert batch.total_cost == D("1.00")
    for _ in range(3):
        usage(branch, tomato, "1")
    values = list(
        StockMovement.objects.filter(batch=batch, kind="usage").values_list("value", flat=True)
    )
    assert sum(values) == D("-1.00")  # last movement absorbed the rounding penny
    assert book_value(reload(batch)) == 0


# --- adjustments -----------------------------------------------------------------------


def test_adjustments_up_and_down(frozen, branch, tomato):
    batch = receive(branch, tomato, "2")
    with pytest.raises(BusinessRuleViolation) as exc:
        stock.adjust_batch(branch, None, batch, quantity_change=D("-3"), reason="missing")
    assert exc.value.code == "insufficient_stock"
    stock.adjust_batch(branch, None, batch, quantity_change=D("-2"), reason="missing")
    assert reload(batch).status == BatchStatus.DEPLETED
    txn = stock.adjust_batch(branch, None, batch, quantity_change=D("0.5"), reason="found")
    assert txn.value == D("0.75")
    assert reload(batch).status == BatchStatus.ACTIVE
    assert reload(batch).quantity_remaining == D("0.5")


# --- voids -----------------------------------------------------------------------------


def test_void_waste_restores_stock_and_cannot_repeat(frozen, branch, tomato):
    batch = receive(branch, tomato, "5")
    txn = waste(branch, tomato, "5")
    assert reload(batch).status == BatchStatus.WASTED
    stock.void_transaction(branch, None, txn, "Typed the wrong item")
    batch = reload(batch)
    assert batch.quantity_remaining == D("5") and batch.status == BatchStatus.ACTIVE
    net = StockMovement.objects.filter(transaction=txn).values_list("value", flat=True)
    assert sum(net) == 0
    with pytest.raises(ConflictError) as exc:
        stock.void_transaction(branch, None, txn, "again")
    assert exc.value.code == "already_voided"


def test_cannot_void_a_gain_that_was_already_used(frozen, branch, tomato):
    batch = receive(branch, tomato, "1")
    gain = stock.adjust_batch(branch, None, batch, quantity_change=D("2"), reason="found")
    usage(branch, tomato, "3")
    with pytest.raises(ConflictError) as exc:
        stock.void_transaction(branch, None, gain, "mistake")
    assert exc.value.code == "stock_already_used"


def test_void_untouched_receipt_only(frozen, branch, tomato):
    batch = receive(branch, tomato, "4", "2.00")
    stock.void_batch(branch, None, batch, "Entered twice")
    batch = reload(batch)
    assert batch.status == BatchStatus.VOIDED and batch.quantity_remaining == 0
    assert book_value(batch) == 0
    used = receive(branch, tomato, "4")
    usage(branch, tomato, "1")
    with pytest.raises(ConflictError) as exc:
        stock.void_batch(branch, None, used, "nope")
    assert exc.value.code == "batch_in_use"


# --- editing receipts ------------------------------------------------------------------


def test_edit_quantity_and_price_while_untouched_reposts_the_receipt(frozen, branch, tomato):
    batch = receive(branch, tomato, "100", "1.50")
    batch = stock.update_batch(branch, None, batch, quantity_received=D("10"), unit_cost=D("1.40"))
    assert (batch.quantity_remaining, batch.total_cost) == (D("10"), D("14.00"))
    assert book_value(batch) == D("14.00")
    kinds = list(
        StockMovement.objects.filter(batch=batch)
        .order_by("id")
        .values_list("kind", "is_reversal", "quantity")
    )
    assert kinds == [
        ("purchase", False, D("100")),
        ("purchase", True, D("-100")),
        ("purchase", False, D("10")),
    ]


def test_cannot_edit_quantity_after_stock_left_the_batch(frozen, branch, tomato):
    batch = receive(branch, tomato, "10")
    usage(branch, tomato, "1")
    with pytest.raises(ConflictError) as exc:
        stock.update_batch(branch, None, batch, quantity_received=D("12"))
    assert exc.value.code == "batch_in_use"
    # Non-financial fields can still change.
    batch = stock.update_batch(branch, None, batch, invoice_number="INV-9", notes="Late delivery")
    assert batch.invoice_number == "INV-9"


def test_received_date_change_keeps_validity_period(frozen, branch, tomato):
    batch = receive(branch, tomato, "5", validity_days=3)
    batch = stock.update_batch(branch, None, batch, received_on=days(-1))
    assert batch.expires_on == days(2)
    assert StockTransaction.objects.count() == 0
    assert StockMovement.objects.filter(batch=batch, kind=MovementKind.PURCHASE).count() == 3


# --- automatic expiry write-off (owner's examples) ---------------------------------------


def expiry_waste(batch):
    return StockTransaction.objects.filter(
        batch=batch, kind="waste", source=TransactionSource.EXPIRED, voided_at__isnull=True
    )


def test_scheduler_writes_off_remaining_stock_at_branch_midnight(frozen, branch, tomato):
    """10 kg at 100/kg, 2 days' validity, none used: 10 kg waste = 1,000."""
    batch = receive(branch, tomato, "10", "100", validity_days=2)  # expires 3 Dec
    frozen.move_to(datetime(2026, 12, 2, 23, 59, tzinfo=ZoneInfo("Europe/London")))
    assert expire_batches() == 0
    frozen.move_to(datetime(2026, 12, 3, 0, 1, tzinfo=ZoneInfo("Europe/London")))
    assert expire_batches() == 1
    batch = reload(batch)
    assert (batch.status, batch.quantity_remaining) == (BatchStatus.WASTED, 0)
    assert batch.get_status_display() == "Waste"
    waste = expiry_waste(batch).get()
    assert (waste.quantity, waste.value, waste.reason) == (D("-10"), D("-1000.00"), "expired")
    assert waste.business_date == days(2)
    assert expire_batches() == 0  # idempotent


def test_used_before_expiry_reduces_the_waste(frozen, branch, tomato):
    """7 kg used, the remaining 3 kg expires: 3 kg waste = 300."""
    batch = receive(branch, tomato, "10", "100", validity_days=2)
    stock.update_used_quantity(branch, None, batch, used_quantity_total=D("7"))
    frozen.move_to(NOW + timedelta(days=2))
    expire_batches()
    waste = expiry_waste(batch).get()
    assert (waste.quantity, waste.value) == (D("-3"), D("-300.00"))
    assert stock.used_quantity(reload(batch)) == D("7")


def test_updating_used_quantity_after_expiry_moves_it_out_of_waste(frozen, branch, tomato):
    """Forgot to record usage: the 10 kg write-off becomes 7 kg used + 3 kg waste."""
    batch = receive(branch, tomato, "10", "100", validity_days=2)
    frozen.move_to(NOW + timedelta(days=2))
    expire_batches()
    stock.update_used_quantity(branch, None, reload(batch), used_quantity_total=D("7"))
    batch = reload(batch)
    assert expiry_waste(batch).get().value == D("-300.00")
    assert stock.used_quantity(batch) == D("7")
    assert (batch.status, batch.quantity_remaining) == (BatchStatus.WASTED, 0)
    assert book_value(batch) == 0
    # All of it used after all: no waste left, the batch is Used up.
    stock.update_used_quantity(branch, None, batch, used_quantity_total=D("10"))
    assert not expiry_waste(batch).exists()
    assert reload(batch).status == BatchStatus.DEPLETED


def test_used_quantity_rules(frozen, branch, tomato):
    batch = receive(branch, tomato, "10", validity_days=2)
    stock.update_used_quantity(branch, None, batch, used_quantity_total=D("4"))
    with pytest.raises(BusinessRuleViolation) as exc:
        stock.update_used_quantity(branch, None, batch, used_quantity_total=D("3"))
    assert exc.value.code == "below_recorded_usage"
    with pytest.raises(BusinessRuleViolation) as exc:
        stock.update_used_quantity(branch, None, batch, used_quantity_total=D("11"))
    assert exc.value.code == "insufficient_stock"
    frozen.move_to(NOW + timedelta(days=2))
    with pytest.raises(BusinessRuleViolation) as exc:  # only 6 kg was written off
        stock.update_used_quantity(branch, None, reload(batch), used_quantity_total=D("10.5"))
    assert exc.value.code == "exceeds_expiry_waste"


def test_expiry_write_off_cannot_be_voided_directly(frozen, branch, tomato):
    batch = receive(branch, tomato, "5", validity_days=1)
    frozen.move_to(NOW + timedelta(days=1))
    expire_batches()
    with pytest.raises(ConflictError) as exc:
        stock.void_transaction(branch, None, expiry_waste(batch).get(), "nope")
    assert exc.value.code == "expiry_entry"


def test_voided_usage_on_an_expired_batch_is_written_off(frozen, branch, tomato):
    batch = receive(branch, tomato, "5", validity_days=2)
    txn = usage(branch, tomato, "5")
    frozen.move_to(NOW + timedelta(days=2))
    stock.void_transaction(branch, None, txn, "Wasn't used")
    batch = reload(batch)
    assert (batch.status, batch.quantity_remaining) == (BatchStatus.WASTED, 0)
    assert expiry_waste(batch).get().quantity == D("-5")


def test_correcting_expiry_date_undoes_the_write_off(frozen, branch, tomato):
    batch = receive(branch, tomato, "5", validity_days=1)
    frozen.move_to(NOW + timedelta(days=1))
    expire_batches()
    batch = stock.update_batch(branch, None, reload(batch), validity_days=5)
    assert (batch.status, batch.quantity_remaining) == (BatchStatus.ACTIVE, D("5"))
    assert batch.expired_at is None and not expiry_waste(batch).exists()
    # Moving it back to an expired date writes it off straight away.
    batch = stock.update_batch(branch, None, batch, validity_days=1)
    assert (batch.status, batch.quantity_remaining) == (BatchStatus.WASTED, 0)
