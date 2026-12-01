"""Admin inventory API (branch-scoped: every view requires X-Branch-ID).

Layers on every request: authentication (JWT) -> admin portal access -> action
permission (inventory.*) -> branch access (BranchScopedMixin). The catalogue is shared
by all branches, but every stock figure is computed for ``request.branch``. Views stay
thin: validate, call a service, serialize.
"""

from datetime import timedelta

from django.db.models import Count, Prefetch, Q, Sum
from django.http import HttpResponse
from django.shortcuts import get_object_or_404
from django.utils.dateparse import parse_date
from rest_framework import status
from rest_framework.exceptions import ValidationError
from rest_framework.pagination import PageNumberPagination
from rest_framework.response import Response
from rest_framework.views import APIView

from apps.accounts.permissions import HasActionPermission
from apps.branches.context import BranchScopedMixin
from apps.core.models import audit
from apps.inventory.api import serializers as s
from apps.inventory.models import (
    BatchStatus,
    InventoryCategory,
    InventoryItem,
    StockBatch,
    StockMovement,
    Stocktake,
    StocktakeStatus,
    StockTransaction,
    Supplier,
    TransactionKind,
)
from apps.inventory.services import catalogue, queries, reports, stocktakes
from apps.inventory.services import stock as stock_svc
from apps.inventory.services.common import branch_today, get_settings
from apps.inventory.services.stock import UNSET, usable_q

P = "inventory."
VIEW = P + "view_inventory"
CATALOGUE = P + "manage_catalogue"


class Pagination(PageNumberPagination):
    page_size = 25
    page_size_query_param = "page_size"
    max_page_size = 100


class InventoryView(BranchScopedMixin, APIView):
    permission_classes = [HasActionPermission]
    required_permissions: dict = {}

    def initial(self, request, *args, **kwargs):
        super().initial(request, *args, **kwargs)
        # Expired stock is written off before anything is shown or changed, so no screen
        # or report waits for the scheduler.
        stock_svc.expire_due_batches(request.branch)

    @property
    def branch(self):
        return self.request.branch

    def today(self):
        return branch_today(self.branch)

    def ctx(self) -> dict:
        today = self.today()
        return {
            "branch": self.branch,
            "request": self.request,
            "today": today,
            "expiring_horizon": today + timedelta(days=get_settings(self.branch).expiry_alert_days),
        }

    def validated(self, serializer_class, data=None, **kwargs):
        payload = self.request.data if data is None else data
        ser = serializer_class(data=payload, context=self.ctx(), **kwargs)
        ser.is_valid(raise_exception=True)
        return dict(ser.validated_data)

    def paginate(self, items, serialize, extra: dict | None = None):
        paginator = Pagination()
        page = paginator.paginate_queryset(items, self.request, view=self)
        response = paginator.get_paginated_response(serialize(page))
        if extra:
            response.data.update(extra)
        return response


# --- query param helpers -------------------------------------------------------------------


def q_date(request, name: str):
    raw = request.query_params.get(name)
    if not raw:
        return None
    value = parse_date(raw)
    if value is None:
        raise ValidationError({name: "Use the format YYYY-MM-DD."})
    return value


def q_ordering(request, options: dict, default: str):
    key = request.query_params.get("ordering") or default
    if key not in options:
        raise ValidationError({"ordering": f"Use one of: {', '.join(options)}."})
    return options[key]


def q_choice(request, name: str, allowed) -> str | None:
    value = request.query_params.get(name) or None
    if value is not None and value not in allowed:
        raise ValidationError({name: f"Use one of: {', '.join(allowed)}."})
    return value


# --- overview & settings ---------------------------------------------------------------


class OverviewView(InventoryView):
    required_permissions = {"GET": VIEW}

    def get(self, request):
        return Response(queries.overview(self.branch))


class SettingsView(InventoryView):
    required_permissions = {"GET": VIEW, "PATCH": P + "manage_inventory_settings"}

    def get(self, request):
        return Response({"expiry_alert_days": get_settings(self.branch).expiry_alert_days})

    def patch(self, request):
        data = self.validated(s.SettingsSerializer)
        settings = get_settings(self.branch)
        settings.expiry_alert_days = data["expiry_alert_days"]
        settings.save()
        audit(request.user, self.branch, "inventory_settings.updated", settings, data)
        return Response({"expiry_alert_days": settings.expiry_alert_days})


# --- categories & suppliers ------------------------------------------------------------


class CategoryListView(InventoryView):
    required_permissions = {"GET": VIEW, "POST": CATALOGUE}

    def get(self, request):
        categories = InventoryCategory.objects.filter(archived_at__isnull=True).annotate(
            item_count=Count("items", filter=Q(items__archived_at__isnull=True))
        )
        return Response(s.CategorySerializer(categories, many=True).data)

    def post(self, request):
        data = self.validated(s.CategorySerializer)
        category = catalogue.save_category(self.branch, request.user, None, **data)
        return Response(s.CategorySerializer(category).data, status=status.HTTP_201_CREATED)


class CategoryDetailView(InventoryView):
    required_permissions = {"PATCH": CATALOGUE, "DELETE": CATALOGUE}

    def obj(self, pk):
        return get_object_or_404(InventoryCategory, public_id=pk, archived_at__isnull=True)

    def patch(self, request, pk):
        data = self.validated(s.CategorySerializer, partial=True)
        category = catalogue.save_category(self.branch, request.user, self.obj(pk), **data)
        return Response(s.CategorySerializer(category).data)

    def delete(self, request, pk):
        catalogue.archive_category(self.branch, request.user, self.obj(pk))
        return Response(status=status.HTTP_204_NO_CONTENT)


class SupplierListView(InventoryView):
    required_permissions = {"GET": VIEW, "POST": CATALOGUE}

    def get(self, request):
        qs = Supplier.objects.filter(archived_at__isnull=True).annotate(
            item_count=Count("items", filter=Q(items__archived_at__isnull=True))
        )
        if search := request.query_params.get("search", "").strip():
            qs = qs.filter(
                Q(name__icontains=search)
                | Q(contact_name__icontains=search)
                | Q(email__icontains=search)
                | Q(phone__icontains=search)
            )
        return Response(s.SupplierSerializer(qs, many=True).data)

    def post(self, request):
        data = self.validated(s.SupplierSerializer)
        supplier = catalogue.save_supplier(self.branch, request.user, None, **data)
        return Response(s.SupplierSerializer(supplier).data, status=status.HTTP_201_CREATED)


class SupplierDetailView(InventoryView):
    required_permissions = {"PATCH": CATALOGUE, "DELETE": CATALOGUE}

    def obj(self, pk):
        return get_object_or_404(Supplier, public_id=pk, archived_at__isnull=True)

    def patch(self, request, pk):
        data = self.validated(s.SupplierSerializer, partial=True)
        supplier = catalogue.save_supplier(self.branch, request.user, self.obj(pk), **data)
        return Response(s.SupplierSerializer(supplier).data)

    def delete(self, request, pk):
        catalogue.archive_supplier(self.branch, request.user, self.obj(pk))
        return Response(status=status.HTTP_204_NO_CONTENT)


# --- items -----------------------------------------------------------------------------

ITEM_ORDERING = {
    "name": ("name",),
    "-name": ("-name",),
    "on_hand": ("on_hand", "name"),
    "-on_hand": ("-on_hand", "name"),
    "stock_value": ("stock_value", "name"),
    "-stock_value": ("-stock_value", "name"),
    "next_expiry": ("next_expiry", "name"),
}
STOCK_STATUSES = ("in_stock", "low_stock", "out_of_stock", "not_stocked", "attention", "stocked")


def _items(branch, today):
    return queries.with_stock(
        InventoryItem.objects.filter(archived_at__isnull=True).select_related(
            "category", "default_supplier"
        ),
        branch,
        today,
    )


class ItemListView(InventoryView):
    required_permissions = {"GET": VIEW, "POST": CATALOGUE}

    def get(self, request):
        qs = _items(self.branch, self.today())
        if search := request.query_params.get("search", "").strip():
            qs = qs.filter(Q(name__icontains=search) | Q(sku__icontains=search))
        if category := request.query_params.get("category"):
            qs = (
                qs.filter(category__isnull=True)
                if category == "none"
                else qs.filter(category__public_id=category)
            )
        if supplier := request.query_params.get("supplier"):
            qs = qs.filter(default_supplier__public_id=supplier)
        if wanted := q_choice(request, "status", STOCK_STATUSES):
            if wanted == "attention":
                qs = qs.filter(stock_status__in=["low_stock", "out_of_stock"])
            elif wanted == "stocked":
                qs = qs.exclude(stock_status="not_stocked")
            else:
                qs = qs.filter(stock_status=wanted)
        qs = qs.order_by(*q_ordering(request, ITEM_ORDERING, "name"))
        ctx = self.ctx()
        return self.paginate(qs, lambda page: s.ItemSerializer(page, many=True, context=ctx).data)

    def post(self, request):
        data = self.validated(s.ItemWriteSerializer)
        item = catalogue.save_item(self.branch, request.user, None, **data)
        item = _items(self.branch, self.today()).get(pk=item.pk)
        return Response(
            s.ItemSerializer(item, context=self.ctx()).data, status=status.HTTP_201_CREATED
        )


class ItemOptionsView(InventoryView):
    """All active items for pickers (no pagination; the catalogue is hundreds of rows)."""

    required_permissions = {"GET": VIEW}

    def get(self, request):
        qs = _items(self.branch, self.today()).order_by("name")
        return Response(s.ItemOptionSerializer(qs, many=True).data)


class ItemDetailView(InventoryView):
    required_permissions = {"GET": VIEW, "PATCH": CATALOGUE, "DELETE": CATALOGUE}

    def obj(self, pk):
        return get_object_or_404(_items(self.branch, self.today()), public_id=pk)

    def get(self, request, pk):
        item = self.obj(pk)
        ctx = self.ctx()
        batches = queries.with_book_value(
            StockBatch.objects.filter(branch=self.branch, item=item)
            .exclude(status=BatchStatus.VOIDED)
            .select_related("item", "supplier", "received_by")
        ).order_by("-quantity_remaining", "expires_on", "-received_on")[:50]
        movements = (
            StockMovement.objects.filter(branch=self.branch, item=item)
            .select_related("item", "batch", "transaction", "actor")
            .order_by("-business_date", "-occurred_at", "-id")[:30]
        )
        return Response(
            {
                **s.ItemSerializer(item, context=ctx).data,
                "batches": s.BatchSerializer(batches, many=True, context=ctx).data,
                "movements": [s.movement_payload(m) for m in movements],
            }
        )

    def patch(self, request, pk):
        item = self.obj(pk)
        data = self.validated(s.ItemWriteSerializer, partial=True)
        catalogue.save_item(self.branch, request.user, item, **data)
        return Response(s.ItemSerializer(self.obj(pk), context=self.ctx()).data)

    def delete(self, request, pk):
        catalogue.archive_item(self.branch, request.user, self.obj(pk))
        return Response(status=status.HTTP_204_NO_CONTENT)


# --- batches ---------------------------------------------------------------------------

BATCH_ORDERING = {
    "-received_on": ("-received_on", "-id"),
    "received_on": ("received_on", "id"),
    "expires_on": ("expires_on", "id"),
    "-total_cost": ("-total_cost", "-id"),
}
BATCH_STATUSES = ("active", "expiring", "depleted", "wasted", "voided", "open")


def batch_status_q(wanted: str, today, alert_days: int) -> Q:
    if wanted == "active":
        return usable_q(today)
    if wanted == "expiring":
        return queries.expiring_soon_q(today, alert_days)
    if wanted == "wasted":
        return Q(status=BatchStatus.WASTED) | Q(status=BatchStatus.ACTIVE, expires_on__lte=today)
    if wanted == "open":
        return Q(status__in=[BatchStatus.ACTIVE, BatchStatus.WASTED], quantity_remaining__gt=0)
    return Q(status=wanted)


def _batch_qs(branch):
    return queries.with_book_value(
        StockBatch.objects.filter(branch=branch).select_related("item", "supplier", "received_by")
    )


class BatchListView(InventoryView):
    required_permissions = {"GET": VIEW, "POST": P + "receive_stock"}

    def get(self, request):
        today = self.today()
        qs = _batch_qs(self.branch)
        if item := request.query_params.get("item"):
            qs = qs.filter(item__public_id=item)
        if supplier := request.query_params.get("supplier"):
            qs = qs.filter(supplier__public_id=supplier)
        if search := request.query_params.get("search", "").strip():
            qs = qs.filter(
                Q(batch_code__icontains=search)
                | Q(invoice_number__icontains=search)
                | Q(item__name__icontains=search)
            )
        if wanted := q_choice(request, "status", BATCH_STATUSES):
            qs = qs.filter(
                batch_status_q(wanted, today, get_settings(self.branch).expiry_alert_days)
            )
        if received_from := q_date(request, "received_from"):
            qs = qs.filter(received_on__gte=received_from)
        if received_to := q_date(request, "received_to"):
            qs = qs.filter(received_on__lte=received_to)
        qs = qs.order_by(*q_ordering(request, BATCH_ORDERING, "-received_on"))
        ctx = self.ctx()
        totals = qs.aggregate(value=Sum("total_cost"), count=Count("pk"))
        return self.paginate(
            qs,
            lambda page: s.BatchSerializer(page, many=True, context=ctx).data,
            {"summary": {"count": totals["count"], "total_cost": f"{totals['value'] or 0:.2f}"}},
        )

    def post(self, request):
        data = self.validated(s.ReceiveSerializer)
        if "validity_days" not in data:
            data["validity_days"] = UNSET
        batch = stock_svc.receive_stock(self.branch, request.user, **data)
        batch = _batch_qs(self.branch).get(pk=batch.pk)
        return Response(
            s.BatchSerializer(batch, context=self.ctx()).data, status=status.HTTP_201_CREATED
        )


class BatchDetailView(InventoryView):
    required_permissions = {"GET": VIEW, "PATCH": P + "receive_stock"}

    def obj(self, pk):
        return get_object_or_404(_batch_qs(self.branch), public_id=pk)

    def get(self, request, pk):
        batch = self.obj(pk)
        movements = batch.movements.select_related(
            "item", "batch", "transaction", "actor"
        ).order_by("-business_date", "-occurred_at", "-id")
        totals = {
            row["kind"]: row["q"]
            for row in batch.movements.values("kind").annotate(q=Sum("quantity"))
        }
        return Response(
            {
                **s.BatchSerializer(batch, context=self.ctx()).data,
                "adjusted_qty": f"{totals.get('adjustment') or 0:.3f}",
                "editable_quantity": not stock_svc.is_touched(batch),
                "movements": [s.movement_payload(m) for m in movements],
            }
        )

    def patch(self, request, pk):
        data = self.validated(s.BatchUpdateSerializer, partial=True)
        stock_svc.update_batch(self.branch, request.user, self.obj(pk), **data)
        return Response(s.BatchSerializer(self.obj(pk), context=self.ctx()).data)


class BatchActionView(InventoryView):
    PERMS = {
        "void": P + "receive_stock",
        "update-usage": P + "record_usage",
        "adjust": P + "adjust_stock",
    }

    def get_required_permissions(self, request):
        return self.PERMS.get(self.kwargs.get("action"), P + "receive_stock")

    def post(self, request, pk, action):
        batch = get_object_or_404(
            StockBatch.objects.select_related("item"), branch=self.branch, public_id=pk
        )
        if action == "void":
            data = self.validated(s.VoidSerializer)
            stock_svc.void_batch(self.branch, request.user, batch, data["reason"])
        elif action == "update-usage":
            data = self.validated(s.UpdateUsageSerializer)
            stock_svc.update_used_quantity(
                self.branch,
                request.user,
                batch,
                used_quantity_total=data["used_quantity"],
                remarks=data.get("remarks", ""),
            )
        elif action == "adjust":
            data = self.validated(s.AdjustSerializer)
            txn = stock_svc.adjust_batch(self.branch, request.user, batch, **data)
            return Response(_txn_payload(txn), status=status.HTTP_201_CREATED)
        else:
            raise ValidationError({"action": "Unknown action."})
        return Response(
            s.BatchSerializer(_batch_qs(self.branch).get(pk=batch.pk), context=self.ctx()).data
        )


# --- usage, waste, transactions, movements ---------------------------------------------


def _txn_qs():
    return StockTransaction.objects.select_related(
        "item", "actor", "voided_by", "stocktake", "batch"
    ).prefetch_related(
        Prefetch("movements", queryset=StockMovement.objects.select_related("batch").order_by("id"))
    )


def _txn_payload(txn):
    if txn is None:
        return None
    return s.transaction_payload(_txn_qs().get(pk=txn.pk))


class StockOutView(InventoryView):
    """POST usage/ or waste/: take in-date stock out, FEFO unless a batch is chosen."""

    kind = TransactionKind.USAGE

    def get_required_permissions(self, request):
        return P + ("record_usage" if self.kind == TransactionKind.USAGE else "record_waste")

    def post(self, request):
        data = self.validated(s.StockOutSerializer, kind=self.kind)
        txn = stock_svc.record_stock_out(self.branch, request.user, kind=self.kind, **data)
        return Response(_txn_payload(txn), status=status.HTTP_201_CREATED)


class UsageView(StockOutView):
    kind = TransactionKind.USAGE


class WasteView(StockOutView):
    kind = TransactionKind.WASTE


class TransactionListView(InventoryView):
    required_permissions = {"GET": VIEW}

    def get(self, request):
        qs = _txn_qs().filter(branch=self.branch)
        if kind := q_choice(request, "kind", TransactionKind.values):
            qs = qs.filter(kind=kind)
        if item := request.query_params.get("item"):
            qs = qs.filter(item__public_id=item)
        if reason := request.query_params.get("reason"):
            qs = qs.filter(reason=reason)
        if source := request.query_params.get("source"):
            qs = qs.filter(source=source)
        if search := request.query_params.get("search", "").strip():
            qs = qs.filter(Q(item__name__icontains=search) | Q(remarks__icontains=search))
        if date_from := q_date(request, "date_from"):
            qs = qs.filter(business_date__gte=date_from)
        if date_to := q_date(request, "date_to"):
            qs = qs.filter(business_date__lte=date_to)
        voided = request.query_params.get("voided")
        if voided in ("true", "false"):
            qs = qs.filter(voided_at__isnull=voided == "false")
        totals = qs.filter(voided_at__isnull=True).aggregate(value=Sum("value"), count=Count("pk"))
        qs = qs.order_by("-business_date", "-created_at", "-id")
        return self.paginate(
            qs,
            lambda page: [s.transaction_payload(t) for t in page],
            {
                "summary": {
                    "count": totals["count"],
                    "value": f"{-(totals['value'] or 0):.2f}",
                }
            },
        )


class TransactionVoidView(InventoryView):
    required_permissions = {"POST": P + "adjust_stock"}

    def post(self, request, pk):
        txn = get_object_or_404(StockTransaction, branch=self.branch, public_id=pk)
        data = self.validated(s.VoidSerializer)
        stock_svc.void_transaction(self.branch, request.user, txn, data["reason"])
        return Response(_txn_payload(txn))


class MovementListView(InventoryView):
    required_permissions = {"GET": VIEW}

    def get(self, request):
        qs = StockMovement.objects.filter(branch=self.branch).select_related(
            "item", "batch", "transaction", "actor"
        )
        if item := request.query_params.get("item"):
            qs = qs.filter(item__public_id=item)
        if batch := request.query_params.get("batch"):
            qs = qs.filter(batch__public_id=batch)
        if kind := q_choice(request, "kind", ("purchase", "usage", "waste", "adjustment")):
            qs = qs.filter(kind=kind)
        if date_from := q_date(request, "date_from"):
            qs = qs.filter(business_date__gte=date_from)
        if date_to := q_date(request, "date_to"):
            qs = qs.filter(business_date__lte=date_to)
        qs = qs.order_by("-business_date", "-occurred_at", "-id")
        return self.paginate(qs, lambda page: [s.movement_payload(m) for m in page])


class AlertsView(InventoryView):
    """Everything that needs attention: expiring soon, expired awaiting review, low or
    out of stock."""

    required_permissions = {"GET": VIEW}

    def get(self, request):
        today = self.today()
        alert_days = get_settings(self.branch).expiry_alert_days
        ctx = self.ctx()
        batches = _batch_qs(self.branch)
        expiring = batches.filter(queries.expiring_soon_q(today, alert_days)).order_by(
            "expires_on", "id"
        )
        low = (
            _items(self.branch, today)
            .filter(stock_status__in=["low_stock", "out_of_stock"])
            .order_by("on_hand", "name")
        )
        return Response(
            {
                "today": today.isoformat(),
                "expiry_alert_days": alert_days,
                "expiring_soon": s.BatchSerializer(expiring, many=True, context=ctx).data,
                "low_stock": s.ItemSerializer(low, many=True, context=ctx).data,
            }
        )


# --- stocktakes ------------------------------------------------------------------------


def stocktake_payload(st: Stocktake, *, lines=None, today=None) -> dict:
    data = {
        "id": str(st.public_id),
        "reference": st.reference,
        "count_date": st.count_date.isoformat(),
        "shift": st.shift,
        "category": s.ref(st.category),
        "status": st.status,
        "notes": st.notes,
        "started_by": s.person(st.started_by),
        "completed_by": s.person(st.completed_by),
        "completed_at": st.completed_at.isoformat() if st.completed_at else None,
        "cancelled_at": st.cancelled_at.isoformat() if st.cancelled_at else None,
        "created_at": st.created_at.isoformat(),
        "line_count": getattr(st, "line_count", None),
        "counted_count": getattr(st, "counted_count", None),
    }
    if lines is not None:
        data["lines"] = lines
    return data


def _dec(value, places: int = 3) -> str | None:
    return None if value is None else f"{value:.{places}f}"


def _stocktake_lines(st: Stocktake, branch, today) -> list[dict]:
    """Lines with the live system quantity (draft) or the posted figures (completed)."""
    lines = list(st.lines.select_related("item", "item__category").order_by("item__name"))
    live = {}
    if st.status == StocktakeStatus.DRAFT:
        live = {
            row["item_id"]: row["q"]
            for row in StockBatch.objects.filter(
                branch=branch,
                item_id__in=[ln.item_id for ln in lines],
                received_on__lte=st.count_date,
            )
            .filter(usable_q(today))
            .values("item_id")
            .annotate(q=Sum("quantity_remaining"))
        }
    out = []
    for ln in lines:
        system = live.get(ln.item_id, 0) if st.status == StocktakeStatus.DRAFT else ln.expected_qty
        out.append(
            {
                "item": {
                    "id": str(ln.item.public_id),
                    "name": ln.item.name,
                    "unit": ln.item.unit,
                    "category": ln.item.category.name if ln.item.category else None,
                },
                "system_qty": _dec(system),
                "counted_qty": _dec(ln.counted_qty),
                "waste_qty": _dec(ln.waste_qty),
                "waste_reason": ln.waste_reason,
                "note": ln.note,
                "expected_qty": _dec(ln.expected_qty),
                "variance_qty": _dec(ln.variance_qty),
                "variance_value": _dec(ln.variance_value, 2),
                "waste_value": _dec(ln.waste_value, 2),
            }
        )
    return out


def _stocktake_response(view: InventoryView, st: Stocktake) -> Response:
    st = Stocktake.objects.select_related("category", "started_by", "completed_by").get(pk=st.pk)
    return Response(stocktake_payload(st, lines=_stocktake_lines(st, view.branch, view.today())))


class StocktakeListView(InventoryView):
    required_permissions = {"GET": VIEW, "POST": P + "manage_stocktakes"}

    def get(self, request):
        qs = (
            Stocktake.objects.filter(branch=self.branch)
            .select_related("category", "started_by", "completed_by")
            .annotate(
                line_count=Count("lines"),
                counted_count=Count("lines", filter=Q(lines__counted_qty__isnull=False)),
            )
        )
        if wanted := q_choice(request, "status", StocktakeStatus.values):
            qs = qs.filter(status=wanted)
        return self.paginate(
            qs.order_by("-count_date", "-created_at"),
            lambda page: [stocktake_payload(st) for st in page],
        )

    def post(self, request):
        data = self.validated(s.StocktakeCreateSerializer)
        st = stocktakes.start_stocktake(self.branch, request.user, **data)
        return Response(
            stocktake_payload(st, lines=_stocktake_lines(st, self.branch, self.today())),
            status=status.HTTP_201_CREATED,
        )


class StocktakeDetailView(InventoryView):
    required_permissions = {"GET": VIEW, "PATCH": P + "manage_stocktakes"}

    def obj(self, pk):
        return get_object_or_404(
            Stocktake.objects.select_related("category", "started_by", "completed_by"),
            branch=self.branch,
            public_id=pk,
        )

    def get(self, request, pk):
        return _stocktake_response(self, self.obj(pk))

    def patch(self, request, pk):
        st = self.obj(pk)
        data = self.validated(s.StocktakeUpdateSerializer)
        stocktakes.save_counts(self.branch, request.user, st, **data)
        return _stocktake_response(self, st)


class StocktakeActionView(InventoryView):
    required_permissions = {"POST": P + "manage_stocktakes"}

    def post(self, request, pk, action):
        st = get_object_or_404(Stocktake, branch=self.branch, public_id=pk)
        if action == "complete":
            stocktakes.complete_stocktake(self.branch, request.user, st)
        elif action == "cancel":
            stocktakes.cancel_stocktake(self.branch, request.user, st)
        else:
            raise ValidationError({"action": "Unknown action."})
        return _stocktake_response(self, st)


# --- reports ---------------------------------------------------------------------------


class ReportSummaryView(InventoryView):
    required_permissions = {"GET": P + "view_inventory_reports"}

    def get(self, request):
        today = self.today()
        date_to = q_date(request, "to") or today
        date_from = q_date(request, "from") or date_to.replace(day=1)
        return Response(reports.summary(self.branch, date_from, date_to))


class BatchReportView(InventoryView):
    """Per-purchase inventory report; ``?export=csv`` downloads the full report."""

    required_permissions = {"GET": P + "view_inventory_reports"}

    def get(self, request):
        today = self.today()
        date_to = q_date(request, "to") or today
        date_from = q_date(request, "from") or date_to.replace(day=1)
        status_filter = q_choice(request, "status", reports.BATCH_REPORT_STATUSES)
        data = reports.batch_report(
            self.branch,
            date_from,
            date_to,
            item_id=request.query_params.get("item") or None,
            status=status_filter,
        )
        if request.query_params.get("export") == "csv":
            response = HttpResponse(
                reports.batch_report_csv(data), content_type="text/csv; charset=utf-8"
            )
            filename = f"inventory-report-{self.branch.code}-{date_from}-to-{date_to}.csv"
            response["Content-Disposition"] = f'attachment; filename="{filename}"'
            return response
        return Response(data)
