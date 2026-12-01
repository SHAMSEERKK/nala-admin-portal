"""Read models for the admin portal: per-branch stock levels on catalogue items, batch
book values, the overview strip and the alert lists.

Stock value is always the ledger book value (sum of a batch's movement values), the same
figure the reports use, so screens and reports never disagree by a penny.
"""

from datetime import date, timedelta
from decimal import Decimal

from django.db.models import (
    Case,
    CharField,
    Count,
    DecimalField,
    Exists,
    F,
    OuterRef,
    Q,
    QuerySet,
    Subquery,
    Sum,
    Value,
    When,
)
from django.db.models.functions import Coalesce

from apps.branches.models import Branch
from apps.inventory.models import (
    BatchStatus,
    BranchItemSetting,
    InventoryItem,
    MovementKind,
    StockBatch,
    StockMovement,
)
from apps.inventory.services.common import ZERO, branch_today, get_settings
from apps.inventory.services.stock import expire_due_batches, usable_q

DEC_QTY = DecimalField(max_digits=14, decimal_places=3)
DEC_MONEY = DecimalField(max_digits=14, decimal_places=2)


class StockStatus:
    IN_STOCK = "in_stock"
    LOW_STOCK = "low_stock"
    OUT_OF_STOCK = "out_of_stock"
    #: Never received here and no levels set: the branch doesn't stock this item.
    NOT_STOCKED = "not_stocked"


def _sum_sq(qs, field: str, output):
    return Coalesce(
        Subquery(qs.values("item").annotate(s=Sum(field)).values("s")[:1], output_field=output),
        Value(ZERO),
        output_field=output,
    )


def with_stock(qs: QuerySet, branch: Branch, today: date) -> QuerySet:
    """Annotate catalogue items with this branch's stock position."""
    batches = StockBatch.objects.filter(branch=branch, item=OuterRef("pk"))
    usable = batches.filter(usable_q(today))
    settings = BranchItemSetting.objects.filter(branch=branch, item=OuterRef("pk"))
    return qs.annotate(
        on_hand=_sum_sq(usable, "quantity_remaining", DEC_QTY),
        stock_value=_sum_sq(
            StockMovement.objects.filter(branch=branch, item=OuterRef("pk")).filter(
                usable_q(today, "batch__")
            ),
            "value",
            DEC_MONEY,
        ),
        next_expiry=Subquery(
            usable.filter(expires_on__isnull=False).order_by("expires_on").values("expires_on")[:1]
        ),
        usable_batch_count=Coalesce(
            Subquery(
                usable.values("item").annotate(c=Count("pk")).values("c")[:1],
            ),
            Value(0),
        ),
        last_unit_cost=Subquery(
            batches.exclude(status=BatchStatus.VOIDED)
            .order_by("-received_on", "-id")
            .values("unit_cost")[:1]
        ),
        reorder_level=Subquery(settings.values("reorder_level")[:1], output_field=DEC_QTY),
        par_level=Subquery(settings.values("par_level")[:1], output_field=DEC_QTY),
        has_setting=Exists(settings),
        ever_stocked=Exists(batches),
    ).annotate(
        stock_status=Case(
            When(
                Q(on_hand__gt=0, reorder_level__isnull=False, on_hand__lte=F("reorder_level")),
                then=Value(StockStatus.LOW_STOCK),
            ),
            When(on_hand__gt=0, then=Value(StockStatus.IN_STOCK)),
            When(Q(has_setting=True) | Q(ever_stocked=True), then=Value(StockStatus.OUT_OF_STOCK)),
            default=Value(StockStatus.NOT_STOCKED),
            output_field=CharField(),
        )
    )


def _batch_sum(field: str, output, **filters):
    return Coalesce(
        Subquery(
            StockMovement.objects.filter(batch=OuterRef("pk"), **filters)
            .values("batch")
            .annotate(s=Sum(field))
            .values("s")[:1],
            output_field=output,
        ),
        Value(ZERO),
        output_field=output,
    )


def with_book_value(qs: QuerySet) -> QuerySet:
    """Annotate batches with their remaining book value and their waste (quantity and
    cost, positive numbers). Used = received - remaining - waste."""
    return qs.annotate(
        remaining_value=_batch_sum("value", DEC_MONEY),
        wasted_qty=-_batch_sum("quantity", DEC_QTY, kind=MovementKind.WASTE),
        waste_cost=-_batch_sum("value", DEC_MONEY, kind=MovementKind.WASTE),
    )


def suggested_order(item) -> Decimal | None:
    """Only for items at or below their reorder level: the quantity that brings stock back
    to par (or up to the reorder level when no par is set). Healthy items get None."""
    if item.reorder_level is None or item.on_hand > item.reorder_level:
        return None
    target = item.par_level if item.par_level is not None else item.reorder_level
    return target - item.on_hand if target > item.on_hand else None


def expiring_soon_q(today: date, alert_days: int) -> Q:
    return usable_q(today) & Q(expires_on__lte=today + timedelta(days=alert_days))


def overview(branch: Branch) -> dict:
    today = branch_today(branch)
    settings = get_settings(branch)
    items = list(
        with_stock(InventoryItem.objects.filter(archived_at__isnull=True), branch, today).values(
            "stock_status", "stock_value"
        )
    )
    batches = with_book_value(StockBatch.objects.filter(branch=branch))
    expiring = batches.filter(expiring_soon_q(today, settings.expiry_alert_days))
    month_start = today.replace(day=1)
    movements = StockMovement.objects.filter(branch=branch)

    def total(qs, field="remaining_value") -> Decimal:
        return sum((getattr(b, field) for b in qs), ZERO)

    def movement_value(kind: str, since: date) -> Decimal:
        value = movements.filter(kind=kind, business_date__gte=since).aggregate(v=Sum("value"))
        return value["v"] or ZERO

    expiring_list = list(expiring)
    statuses = [i["stock_status"] for i in items]
    return {
        "today": today.isoformat(),
        "expiry_alert_days": settings.expiry_alert_days,
        "items_tracked": sum(1 for s in statuses if s != StockStatus.NOT_STOCKED),
        "in_stock": statuses.count(StockStatus.IN_STOCK),
        "low_stock": statuses.count(StockStatus.LOW_STOCK),
        "out_of_stock": statuses.count(StockStatus.OUT_OF_STOCK),
        "stock_value": str(sum((i["stock_value"] for i in items), ZERO)),
        "expiring_soon": len(expiring_list),
        "expiring_soon_value": str(total(expiring_list)),
        "waste_today": str(-movement_value(MovementKind.WASTE, today)),
        "waste_this_month": str(-movement_value(MovementKind.WASTE, month_start)),
        "purchases_this_month": str(movement_value(MovementKind.PURCHASE, month_start)),
    }


def alert_count(branch: Branch) -> int:
    """Dashboard "Inventory alerts": low or out-of-stock items and batches expiring soon."""
    expire_due_batches(branch)
    data = overview(branch)
    return data["low_stock"] + data["out_of_stock"] + data["expiring_soon"]
