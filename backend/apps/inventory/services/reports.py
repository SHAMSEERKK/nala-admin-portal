"""Inventory and wastage reports (V2 spec 2C "Advanced Financial & Stock Calculation
Engine"). Every figure is a sum over the stock ledger grouped by business date, so
reports are exact, reproducible and include voids (reversals net out on the same date).

Consumption vs sales variance needs recipes linking menu items to ingredients and the
orders module (open question Q12); the report says so instead of inventing a figure.
"""

import csv
import io
from collections import defaultdict
from datetime import date, timedelta
from decimal import Decimal

from django.db.models import Count, Sum

from apps.branches.models import Branch
from apps.core.exceptions import BusinessRuleViolation
from apps.inventory.models import (
    BatchStatus,
    MovementKind,
    StockBatch,
    StockMovement,
    StockTransaction,
    TransactionKind,
    WasteReason,
)
from apps.inventory.services.common import PENNY, ZERO, branch_today, money, qty
from apps.inventory.services.queries import with_book_value
from apps.inventory.services.stock import effective_status

MAX_RANGE_DAYS = 366
KINDS = ("purchase", "usage", "waste", "adjustment")


def _s(value: Decimal, *, places: str = "money") -> str:
    return str(money(value) if places == "money" else qty(value))


def validate_range(date_from: date, date_to: date) -> None:
    if date_to < date_from:
        raise BusinessRuleViolation(
            "The end date must be on or after the start date.", code="invalid_range", field="to"
        )
    if (date_to - date_from).days >= MAX_RANGE_DAYS:
        raise BusinessRuleViolation(
            "Choose a period of one year or less.", code="range_too_long", field="to"
        )


def summary(branch: Branch, date_from: date, date_to: date) -> dict:
    validate_range(date_from, date_to)
    ledger = StockMovement.objects.filter(branch=branch)
    period = ledger.filter(business_date__gte=date_from, business_date__lte=date_to)

    opening_value = ledger.filter(business_date__lt=date_from).aggregate(v=Sum("value"))["v"]
    opening_value = opening_value or ZERO
    by_kind = {row["kind"]: row["v"] for row in period.values("kind").annotate(v=Sum("value"))}
    purchases = by_kind.get(MovementKind.PURCHASE, ZERO)
    usage = -by_kind.get(MovementKind.USAGE, ZERO)
    waste = -by_kind.get(MovementKind.WASTE, ZERO)
    adjustments = by_kind.get(MovementKind.ADJUSTMENT, ZERO)
    closing_value = opening_value + purchases - usage - waste + adjustments

    waste_rows = period.filter(kind=MovementKind.WASTE)
    reason_labels = dict(WasteReason.choices)
    waste_counts = {
        row["reason"]: row["n"]
        for row in StockTransaction.objects.filter(
            branch=branch,
            kind=TransactionKind.WASTE,
            voided_at__isnull=True,
            business_date__gte=date_from,
            business_date__lte=date_to,
        )
        .values("reason")
        .annotate(n=Count("pk"))
    }
    waste_by_reason = sorted(
        (
            {
                "reason": row["transaction__reason"],
                "label": reason_labels.get(row["transaction__reason"], row["transaction__reason"]),
                "value": _s(-row["v"]),
                "count": waste_counts.get(row["transaction__reason"], 0),
            }
            for row in waste_rows.values("transaction__reason").annotate(v=Sum("value"))
            if row["v"]
        ),
        key=lambda r: -Decimal(r["value"]),
    )
    waste_by_item = [
        {
            "id": str(row["item__public_id"]),
            "name": row["item__name"],
            "unit": row["item__unit"],
            "quantity": _s(-row["q"], places="qty"),
            "value": _s(-row["v"]),
        }
        for row in waste_rows.values("item__public_id", "item__name", "item__unit")
        .annotate(q=Sum("quantity"), v=Sum("value"))
        .order_by("v", "item__name")
        if row["q"]
    ][:10]
    daily = {
        row["business_date"]: row["v"]
        for row in waste_rows.values("business_date").annotate(v=Sum("value"))
    }
    waste_by_day = []
    day = date_from
    while day <= date_to:
        waste_by_day.append({"date": day.isoformat(), "value": _s(-(daily.get(day) or ZERO))})
        day += timedelta(days=1)

    purchases_by_supplier = sorted(
        (
            {
                "supplier": row["batch__supplier__name"] or "No supplier",
                "value": _s(row["v"]),
                "batches": row["n"],
            }
            for row in period.filter(kind=MovementKind.PURCHASE)
            .values("batch__supplier__name")
            .annotate(v=Sum("value"), n=Count("batch", distinct=True))
            if row["v"]
        ),
        key=lambda r: -Decimal(r["value"]),
    )

    return {
        "period": {"from": date_from.isoformat(), "to": date_to.isoformat()},
        "currency": branch.currency,
        "totals": {
            "opening_value": _s(opening_value),
            "purchases_value": _s(purchases),
            "usage_value": _s(usage),
            "waste_value": _s(waste),
            "adjustment_value": _s(adjustments),
            "closing_value": _s(closing_value),
            "waste_pct_of_purchases": (
                str((waste / purchases * 100).quantize(Decimal("0.1"))) if purchases else None
            ),
        },
        "waste_by_reason": waste_by_reason,
        "waste_by_item": waste_by_item,
        "waste_by_day": waste_by_day,
        "purchases_by_supplier": purchases_by_supplier,
        "items": _item_rows(ledger, date_from, date_to),
        "consumption_vs_sales": {
            "available": False,
            "detail": "Needs recipes linking menu items to ingredients and the orders module.",
        },
    }


def _item_rows(ledger, date_from: date, date_to: date) -> list[dict]:
    """Opening, purchased, used, wasted, adjusted and closing quantity and value per item."""
    fields = ("item__public_id", "item__name", "item__unit", "item__category__name")
    rows: dict = defaultdict(
        lambda: {f"{k}_{m}": ZERO for k in ("opening", *KINDS) for m in ("qty", "value")}
    )
    meta = {}
    for row in (
        ledger.filter(business_date__lt=date_from)
        .values(*fields)
        .annotate(q=Sum("quantity"), v=Sum("value"))
    ):
        key = row["item__public_id"]
        meta[key] = row
        rows[key]["opening_qty"] += row["q"]
        rows[key]["opening_value"] += row["v"]
    for row in (
        ledger.filter(business_date__gte=date_from, business_date__lte=date_to)
        .values(*fields, "kind")
        .annotate(q=Sum("quantity"), v=Sum("value"))
    ):
        key = row["item__public_id"]
        meta[key] = row
        rows[key][f"{row['kind']}_qty"] += row["q"]
        rows[key][f"{row['kind']}_value"] += row["v"]

    out = []
    for key, r in rows.items():
        closing_qty = r["opening_qty"] + sum(r[f"{k}_qty"] for k in KINDS)
        closing_value = r["opening_value"] + sum(r[f"{k}_value"] for k in KINDS)
        if not any(r.values()) and not closing_qty:
            continue
        m = meta[key]
        out.append(
            {
                "id": str(key),
                "name": m["item__name"],
                "unit": m["item__unit"],
                "category": m["item__category__name"],
                "opening_qty": _s(r["opening_qty"], places="qty"),
                "opening_value": _s(r["opening_value"]),
                "purchased_qty": _s(r["purchase_qty"], places="qty"),
                "purchased_value": _s(r["purchase_value"]),
                "used_qty": _s(-r["usage_qty"], places="qty"),
                "used_value": _s(-r["usage_value"]),
                "wasted_qty": _s(-r["waste_qty"], places="qty"),
                "wasted_value": _s(-r["waste_value"]),
                "adjusted_qty": _s(r["adjustment_qty"], places="qty"),
                "adjusted_value": _s(r["adjustment_value"]),
                "closing_qty": _s(closing_qty, places="qty"),
                "closing_value": _s(closing_value),
            }
        )
    return sorted(out, key=lambda r: r["name"].lower())


# --- per-purchase inventory report -------------------------------------------------------

BATCH_STATUS_LABEL = {
    BatchStatus.ACTIVE: "Active",
    BatchStatus.DEPLETED: "Used up",
    BatchStatus.WASTED: "Waste",
}
BATCH_REPORT_STATUSES = ("active", "depleted", "wasted")


def batch_report(
    branch: Branch,
    date_from: date,
    date_to: date,
    *,
    item_id=None,
    status: str | None = None,
) -> dict:
    """One row per purchase received in the period: purchased quantity, unit price,
    purchase cost, used, remaining, waste quantity and cost, validity, expiry and status.

    Purchase cost = used cost + waste cost + remaining value, for every row and in total.
    """
    validate_range(date_from, date_to)
    today = branch_today(branch)
    qs = (
        with_book_value(
            StockBatch.objects.filter(
                branch=branch, received_on__gte=date_from, received_on__lte=date_to
            ).exclude(status=BatchStatus.VOIDED)
        )
        .select_related("item", "supplier")
        .order_by("received_on", "item__name", "id")
    )
    if item_id:
        qs = qs.filter(item__public_id=item_id)
    rows, totals = [], defaultdict(lambda: ZERO)
    for b in qs:
        row_status = effective_status(b, today)
        if status and row_status != status:
            continue
        used_qty = b.quantity_received - b.quantity_remaining - b.wasted_qty
        used_cost = b.total_cost - b.remaining_value - b.waste_cost
        totals["purchase_cost"] += b.total_cost
        totals["used_cost"] += used_cost
        totals["waste_cost"] += b.waste_cost
        totals["remaining_value"] += b.remaining_value
        rows.append(
            {
                "id": str(b.public_id),
                "batch_code": b.batch_code,
                "item": {"id": str(b.item.public_id), "name": b.item.name, "unit": b.item.unit},
                "supplier": b.supplier.name if b.supplier else None,
                "received_on": b.received_on.isoformat(),
                "purchased_qty": _s(b.quantity_received, places="qty"),
                "unit_price": f"{b.unit_cost:.4f}",
                "purchase_cost": _s(b.total_cost),
                "used_qty": _s(used_qty, places="qty"),
                "used_cost": _s(used_cost),
                "remaining_qty": _s(b.quantity_remaining, places="qty"),
                "remaining_value": _s(b.remaining_value),
                "waste_qty": _s(b.wasted_qty, places="qty"),
                "waste_cost": _s(b.waste_cost),
                "validity_days": b.validity_days,
                "expires_on": b.expires_on.isoformat() if b.expires_on else None,
                "status": row_status,
            }
        )
    return {
        "period": {"from": date_from.isoformat(), "to": date_to.isoformat()},
        "currency": branch.currency,
        "branch": branch.name,
        "totals": {
            "purchases": len(rows),
            "purchase_cost": _s(totals["purchase_cost"]),
            "used_cost": _s(totals["used_cost"]),
            "waste_cost": _s(totals["waste_cost"]),
            "remaining_value": _s(totals["remaining_value"]),
            "waste_pct": (
                str((totals["waste_cost"] / totals["purchase_cost"] * 100).quantize(Decimal("0.1")))
                if totals["purchase_cost"]
                else None
            ),
        },
        "rows": rows,
    }


CSV_HEADER = [
    "Received on",
    "Item",
    "Batch",
    "Supplier",
    "Unit",
    "Purchased qty",
    "Unit price",
    "Purchase cost",
    "Used qty",
    "Remaining qty",
    "Waste qty",
    "Waste cost",
    "Validity (days)",
    "Expiry date",
    "Status",
]


def _price(value: str) -> str:
    """1.5000 -> 1.50; 0.3333 stays 0.3333."""
    d = Decimal(value)
    return f"{d:.2f}" if d == d.quantize(PENNY) else f"{d.normalize():f}"


def batch_report_csv(report: dict) -> str:
    """Excel-friendly CSV (UTF-8 with BOM) with a title block and a totals row."""
    out = io.StringIO()
    out.write("\ufeff")
    w = csv.writer(out)
    t = report["totals"]
    w.writerow([f"Inventory report: {report['branch']}"])
    w.writerow([f"Received {report['period']['from']} to {report['period']['to']}"])
    w.writerow([f"Amounts in {report['currency']}"])
    w.writerow([])
    w.writerow(CSV_HEADER)
    for r in report["rows"]:
        w.writerow(
            [
                r["received_on"],
                r["item"]["name"],
                r["batch_code"],
                r["supplier"] or "",
                r["item"]["unit"],
                r["purchased_qty"],
                _price(r["unit_price"]),
                r["purchase_cost"],
                r["used_qty"],
                r["remaining_qty"],
                r["waste_qty"],
                r["waste_cost"],
                r["validity_days"] if r["validity_days"] is not None else "No expiry",
                r["expires_on"] or "",
                BATCH_STATUS_LABEL.get(r["status"], r["status"]),
            ]
        )
    w.writerow([])
    w.writerow(["Totals", "", "", "", "", "", "", t["purchase_cost"], "", "", "", t["waste_cost"]])
    w.writerow(["Used cost", t["used_cost"]])
    w.writerow(["Remaining stock value", t["remaining_value"]])
    w.writerow(["Waste % of purchase cost", t["waste_pct"] if t["waste_pct"] is not None else ""])
    return out.getvalue()
