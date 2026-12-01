"""Stocktakes, catalogue rules and reports (PostgreSQL)."""

from datetime import timedelta

import pytest

from apps.core.exceptions import BusinessRuleViolation, ConflictError
from apps.inventory.models import (
    BatchSource,
    BranchItemSetting,
    InventoryCategory,
    InventoryItem,
    StockBatch,
    StocktakeStatus,
    StockTransaction,
    TransactionKind,
    Unit,
)
from apps.inventory.services import catalogue, reports, stock, stocktakes
from apps.inventory.tests.conftest import NOW, TODAY, D, days, receive

pytestmark = pytest.mark.django_db


def start(branch, **kwargs):
    kwargs.setdefault("shift", "closing")
    return stocktakes.start_stocktake(branch, None, **kwargs)


def count(branch, st, item, counted=None, waste="0", reason="", note=""):
    return stocktakes.save_counts(
        branch,
        None,
        st,
        lines=[
            {
                "item": item,
                "counted_qty": None if counted is None else D(counted),
                "waste_qty": D(waste),
                "waste_reason": reason,
                "note": note,
            }
        ],
    )


# --- stocktakes ------------------------------------------------------------------------


def test_stocktake_lists_items_this_branch_stocks(frozen, branch, other_branch, tomato, salt):
    receive(branch, tomato, "5")
    receive(other_branch, salt, "1")
    st = start(branch)
    assert [line.item.name for line in st.lines.all()] == ["Tomato"]


def test_stocktake_shortfall_waste_and_gain(frozen, branch, tomato, salt):
    older = receive(branch, tomato, "6", "1.00", validity_days=2)
    newer = receive(branch, tomato, "4", "2.00", validity_days=5)
    receive(branch, salt, "1", "0.80", validity_days=None)
    st = start(branch)
    # Tomato: 10 in system, 1 kg thrown out at close, 7 kg counted -> 2 kg used unlogged.
    count(branch, st, tomato, counted="7", waste="1", reason="spoiled")
    # Salt: 1 in system, 1.5 counted -> 0.5 kg gain added to the newest usable batch.
    count(branch, st, salt, counted="1.5")
    st = stocktakes.complete_stocktake(branch, None, st)
    assert st.status == StocktakeStatus.COMPLETED

    lines = {line.item.name: line for line in st.lines.all()}
    tom = lines["Tomato"]
    assert (tom.expected_qty, tom.variance_qty) == (D("10"), D("-2"))
    assert tom.waste_value == D("1.00")  # FEFO: the older batch at 1.00/kg
    assert tom.variance_value == D("-2.00")
    assert lines["Sea salt"].variance_qty == D("0.5")
    assert lines["Sea salt"].variance_value == D("0.40")

    kinds = sorted(
        StockTransaction.objects.filter(stocktake=st).values_list("kind", "reason", "quantity")
    )
    assert kinds == [
        ("adjustment", "stocktake_gain", D("0.5")),
        ("usage", "unrecorded", D("-2")),
        ("waste", "spoiled", D("-1")),
    ]
    assert StockBatch.objects.get(pk=older.pk).quantity_remaining == D("3")
    assert StockBatch.objects.get(pk=newer.pk).quantity_remaining == D("4")


def test_stocktake_gain_without_usable_batch_creates_a_stocktake_batch(frozen, branch, tomato):
    old = receive(branch, tomato, "2", "1.20")
    stock.record_stock_out(
        branch, None, kind=TransactionKind.USAGE, item=tomato, quantity=D("2"), reason="kitchen"
    )
    st = start(branch)
    count(branch, st, tomato, counted="1")
    stocktakes.complete_stocktake(branch, None, st)
    gain = StockBatch.objects.exclude(pk=old.pk).get()
    assert gain.source == BatchSource.STOCKTAKE
    assert (gain.quantity_remaining, gain.unit_cost) == (D("1"), D("1.2000"))
    assert gain.expires_on == days(3)  # item default shelf life from the count date


def test_stocktake_rules(frozen, branch, tomato):
    receive(branch, tomato, "2")
    st = start(branch)
    with pytest.raises(BusinessRuleViolation) as exc:
        stocktakes.complete_stocktake(branch, None, st)
    assert exc.value.code == "nothing_counted"
    with pytest.raises(BusinessRuleViolation) as exc:
        count(branch, st, tomato, waste="1")
    assert exc.value.code == "waste_reason_required"
    count(branch, st, tomato, waste="3", reason="dropped")
    with pytest.raises(BusinessRuleViolation) as exc:
        stocktakes.complete_stocktake(branch, None, st)
    assert exc.value.code == "waste_exceeds_stock"
    stocktakes.cancel_stocktake(branch, None, st)
    with pytest.raises(ConflictError) as exc:
        count(branch, st, tomato, counted="1")
    assert exc.value.code == "stocktake_closed"
    with pytest.raises(BusinessRuleViolation) as exc:
        start(branch, count_date=TODAY - timedelta(days=2))
    assert exc.value.code == "date_too_old"


def test_expired_stock_is_not_expected_in_a_count(frozen, branch, tomato):
    receive(branch, tomato, "3", validity_days=1)
    receive(branch, tomato, "2", validity_days=4)
    frozen.move_to(NOW + timedelta(days=1))
    st = start(branch)
    count(branch, st, tomato, counted="2")
    st = stocktakes.complete_stocktake(branch, None, st)
    line = st.lines.get()
    assert (line.expected_qty, line.variance_qty) == (D("2"), D("0"))


def test_stocktake_entries_cannot_be_voided(frozen, branch, tomato):
    receive(branch, tomato, "3")
    st = start(branch)
    count(branch, st, tomato, counted="2")
    stocktakes.complete_stocktake(branch, None, st)
    txn = StockTransaction.objects.get(stocktake=st)
    with pytest.raises(ConflictError) as exc:
        stock.void_transaction(branch, None, txn, "oops")
    assert exc.value.code == "stocktake_entry"


# --- catalogue -------------------------------------------------------------------------


def test_catalogue_names_unique_case_insensitively(db, branch):
    catalogue.save_item(branch, None, None, name="Basmati Rice", unit=Unit.KG)
    with pytest.raises(BusinessRuleViolation) as exc:
        catalogue.save_item(branch, None, None, name="basmati rice", unit=Unit.KG)
    assert exc.value.code == "duplicate_item_name"
    catalogue.save_category(branch, None, None, name="Dairy")
    with pytest.raises(BusinessRuleViolation) as exc:
        catalogue.save_category(branch, None, None, name="DAIRY")
    assert exc.value.code == "duplicate_category"


def test_new_item_is_tracked_at_the_creating_branch_with_levels(db, branch):
    item = catalogue.save_item(
        branch, None, None, name="Cream", unit=Unit.L, reorder_level=D("2"), par_level=D("6")
    )
    setting = BranchItemSetting.objects.get(branch=branch, item=item)
    assert (setting.reorder_level, setting.par_level) == (D("2"), D("6"))
    with pytest.raises(BusinessRuleViolation) as exc:
        catalogue.save_item(branch, None, item, par_level=D("1"))
    assert exc.value.code == "invalid_levels"


def test_unit_locked_after_stock_and_archive_rules(frozen, branch, other_branch, tomato):
    receive(other_branch, tomato, "1")
    with pytest.raises(BusinessRuleViolation) as exc:
        catalogue.save_item(branch, None, tomato, unit=Unit.G)
    assert exc.value.code == "unit_locked"
    with pytest.raises(ConflictError) as exc:
        catalogue.archive_item(branch, None, tomato)
    assert exc.value.code == "item_in_stock"
    assert "Gloucestershire" in exc.value.detail
    with pytest.raises(ConflictError) as exc:
        catalogue.archive_category(branch, None, tomato.category)
    assert exc.value.code == "category_in_use"


def test_archiving_a_supplier_clears_item_defaults(db, branch, tomato, supplier):
    catalogue.archive_supplier(branch, None, supplier)
    tomato.refresh_from_db()
    assert tomato.default_supplier is None
    # The name can be reused once archived.
    catalogue.save_supplier(branch, None, None, name="Fresh Farms Ltd")


# --- reports ---------------------------------------------------------------------------


def test_report_totals_reconcile_opening_to_closing(frozen, branch, tomato, salt):
    frozen.move_to(NOW - timedelta(days=5))
    receive(branch, salt, "10", "0.50", validity_days=None)  # opening stock: 5.00
    frozen.move_to(NOW)
    receive(branch, tomato, "10", "1.50", validity_days=3)  # purchase 15.00
    stock.record_stock_out(
        branch, None, kind=TransactionKind.USAGE, item=tomato, quantity=D("4"), reason="kitchen"
    )
    stock.record_stock_out(
        branch, None, kind=TransactionKind.WASTE, item=tomato, quantity=D("1"), reason="dropped"
    )
    voided = stock.record_stock_out(
        branch, None, kind=TransactionKind.WASTE, item=salt, quantity=D("2"), reason="spoiled"
    )
    stock.void_transaction(branch, None, voided, "wrong item")

    before = reports.summary(branch, days(-30), days(-6))["totals"]
    assert (before["purchases_value"], before["closing_value"]) == ("0.00", "0.00")
    assert reports.summary(branch, days(-5), days(-5))["totals"]["purchases_value"] == "5.00"
    data = reports.summary(branch, TODAY, TODAY)
    t = data["totals"]
    assert (t["opening_value"], t["purchases_value"]) == ("5.00", "15.00")
    assert (t["usage_value"], t["waste_value"], t["closing_value"]) == ("6.00", "1.50", "12.50")
    assert t["waste_pct_of_purchases"] == "10.0"
    assert data["waste_by_reason"] == [
        {"reason": "dropped", "label": "Dropped", "value": "1.50", "count": 1}
    ]
    assert data["waste_by_item"][0]["name"] == "Tomato"
    rows = {r["name"]: r for r in data["items"]}
    assert rows["Tomato"]["closing_qty"] == "5.000" and rows["Tomato"]["closing_value"] == "7.50"
    assert rows["Sea salt"]["opening_qty"] == "10.000"
    assert rows["Sea salt"]["wasted_qty"] == "0.000"  # voided waste nets out
    assert data["consumption_vs_sales"]["available"] is False


def test_report_range_validation(db, branch):
    with pytest.raises(BusinessRuleViolation) as exc:
        reports.summary(branch, TODAY, TODAY - timedelta(days=1))
    assert exc.value.code == "invalid_range"
    with pytest.raises(BusinessRuleViolation) as exc:
        reports.summary(branch, TODAY - timedelta(days=400), TODAY)
    assert exc.value.code == "range_too_long"


def test_reports_are_branch_isolated(frozen, branch, other_branch, tomato):
    receive(other_branch, tomato, "10", "1.00")
    assert reports.summary(branch, TODAY, TODAY)["totals"]["purchases_value"] == "0.00"


def test_category_reuse_after_archive(db, branch):
    cat = InventoryCategory.objects.create(name="Bakery")
    catalogue.archive_category(branch, None, cat)
    catalogue.save_category(branch, None, None, name="Bakery")
    assert InventoryItem.objects.count() == 0
