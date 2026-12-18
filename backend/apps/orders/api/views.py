"""Admin online-order API (branch-scoped: every view requires X-Branch-ID).

Layers: JWT -> admin portal user -> branch -> orders.* permission at that branch. Contact
details and amounts need their own permissions (see OrderListSerializer).
"""

from datetime import datetime, time, timedelta
from zoneinfo import ZoneInfo

from django.db import transaction
from django.db.models import Count, Q, Sum
from django.shortcuts import get_object_or_404
from django.utils import timezone
from django.utils.dateparse import parse_date
from rest_framework.exceptions import ValidationError
from rest_framework.pagination import PageNumberPagination
from rest_framework.response import Response
from rest_framework.views import APIView

from apps.accounts.access import get_access
from apps.accounts.permissions import HasActionPermission
from apps.branches.context import BranchScopedMixin
from apps.core.models import audit
from apps.orders.api import serializers as s
from apps.orders.models import (
    ACTIVE_STATUSES,
    CLOSED_STATUSES,
    UNPAID_ONLINE_STATUSES,
    Order,
    OrderOffer,
    OrderStatus,
)
from apps.orders.notifications import queue_confirmation
from apps.orders.services import STATUS_PERMISSIONS, get_settings, set_status
from apps.orders.tracking import issue_tracking_token, revoke_tracking

P = "orders."


class Pagination(PageNumberPagination):
    page_size = 25
    page_size_query_param = "page_size"
    max_page_size = 100


class OrdersView(BranchScopedMixin, APIView):
    permission_classes = [HasActionPermission]
    required_permissions = {"GET": P + "view_orders", "*": P + "edit_orders"}

    def orders(self):
        # Online-payment orders reach staff only once paid.
        return Order.objects.filter(branch=self.request.branch).exclude(
            status__in=UNPAID_ONLINE_STATUSES
        )

    def ctx(self) -> dict:
        return {"can": get_access(self.request.user).codes(self.request.branch)}

    def detail(self, pk: int) -> Response:
        """The order as it is now (``pk``: internal id)."""
        order = self.orders().prefetch_related("items").get(pk=pk)
        return Response(s.OrderDetailSerializer(order, context=self.ctx()).data)


def day_range(branch, day):
    """The branch's local calendar day as a UTC [start, end) range."""
    tz = ZoneInfo(branch.timezone)
    start = datetime.combine(day, time.min, tzinfo=tz)
    return start, start + timedelta(days=1)


def branch_today(branch):
    return timezone.now().astimezone(ZoneInfo(branch.timezone)).date()


class OrderListView(OrdersView):
    """Filters: ``status`` (comma list) or ``group`` (active | closed), ``date``
    (YYYY-MM-DD, branch time), ``search`` (reference, name, phone, email). Also returns the
    number of orders per status for the same date and search, for the status tabs."""

    def get(self, request):
        qs = self.orders()
        if raw := request.query_params.get("date"):
            day = parse_date(raw)
            if day is None:
                raise ValidationError({"date": "Use the format YYYY-MM-DD."})
            start, end = day_range(request.branch, day)
            qs = qs.filter(created_at__gte=start, created_at__lt=end)
        if search := request.query_params.get("search", "").strip():
            match = Q(reference__icontains=search) | Q(customer_name__icontains=search)
            if P + "view_order_customers" in self.ctx()["can"]:
                match |= Q(customer_phone__icontains=search) | Q(customer_email__icontains=search)
            qs = qs.filter(match)
        counts = dict(qs.values_list("status").annotate(n=Count("id")))
        if raw := request.query_params.get("status"):
            wanted = [x for x in raw.split(",") if x in OrderStatus.values]
            qs = qs.filter(status__in=wanted)
        group = request.query_params.get("group")
        if group == "active":
            qs = qs.filter(status__in=ACTIVE_STATUSES)
        elif group == "closed":
            qs = qs.filter(status__in=CLOSED_STATUSES)
        # Active orders oldest first (the next to handle on top); history newest first.
        qs = qs.order_by("created_at" if group == "active" else "-created_at")
        paginator = Pagination()
        page = paginator.paginate_queryset(qs.prefetch_related("items"), request, view=self)
        response = paginator.get_paginated_response(
            s.OrderListSerializer(page, many=True, context=self.ctx()).data
        )
        response.data["counts"] = {status: counts.get(status, 0) for status in OrderStatus.values}
        return response


class OrderDetailView(OrdersView):
    def get_object(self, pk) -> Order:
        return get_object_or_404(self.orders().prefetch_related("items"), public_id=pk)

    def get(self, request, pk):
        return self.detail(self.get_object(pk).pk)

    def patch(self, request, pk):
        """Staff notes only; the order's contents and prices can't be edited."""
        order = self.get_object(pk)
        ser = s.OrderNotesSerializer(data=request.data)
        ser.is_valid(raise_exception=True)
        order.internal_notes = ser.validated_data["internal_notes"]
        order.save(update_fields=["internal_notes", "updated_at"])
        return self.detail(order.pk)


class OrderStatusView(OrdersView):
    """POST {status, reason?}: accept, reject, start preparing, ready, out for delivery,
    completed or cancelled, following the allowed transitions."""

    def get_required_permissions(self, request):
        to = request.data.get("status") if hasattr(request.data, "get") else None
        # An unknown status passes here and is refused as invalid (400) below.
        return STATUS_PERMISSIONS.get(to if isinstance(to, str) else None, P + "view_orders")

    def post(self, request, pk):
        order = get_object_or_404(self.orders(), public_id=pk)
        ser = s.StatusChangeSerializer(data=request.data)
        ser.is_valid(raise_exception=True)
        order = set_status(
            order, ser.validated_data["status"], request.user, reason=ser.validated_data["reason"]
        )
        return self.detail(order.pk)


class OrderSettingsView(OrdersView):
    required_permissions = {"*": P + "manage_order_settings"}

    def get(self, request):
        return Response(s.OrderSettingsSerializer(get_settings(request.branch)).data)

    def patch(self, request):
        settings = get_settings(request.branch)
        ser = s.OrderSettingsSerializer(settings, data=request.data, partial=True)
        ser.is_valid(raise_exception=True)
        with transaction.atomic():
            ser.save()
        audit(request.user, request.branch, "orders.settings_updated", settings, request.data)
        return Response(ser.data)


class OrderSummaryView(OrdersView):
    """Today's online orders for the dashboard: counts by status and order value."""

    def get(self, request):
        today = branch_today(request.branch)
        start, end = day_range(request.branch, today)
        todays = self.orders().filter(created_at__gte=start, created_at__lt=end)
        counts = dict(todays.values_list("status").annotate(n=Count("id")))
        valid = todays.exclude(status__in=[OrderStatus.CANCELLED, OrderStatus.REJECTED])
        value = valid.aggregate(total=Sum("total"))["total"] or 0
        return Response(
            {
                "date": today.isoformat(),
                "orders_today": todays.count(),
                "value_today": f"{value:.2f}"
                if "dashboard.view_sales" in self.ctx()["can"]
                else None,
                "currency": request.branch.currency,
                "active": self.orders().filter(status__in=ACTIVE_STATUSES).count(),
                "new": self.orders().filter(status=OrderStatus.NEW).count(),
                "by_status": {status: counts.get(status, 0) for status in OrderStatus.values},
            }
        )


class ResendConfirmationView(OrdersView):
    """Send the confirmation email again with a NEW tracking link (the old link stops
    working): for a guest who lost the email, or a link that was shared by mistake."""

    def post(self, request, pk):
        order = get_object_or_404(self.orders(), public_id=pk)
        with transaction.atomic():
            token = issue_tracking_token(order)
            queue_confirmation(order, token)
        audit(request.user, request.branch, "orders.confirmation_resent", order)
        return self.detail(order.pk)


class RevokeTrackingView(OrdersView):
    """Switch the order's tracking link off (no new link is sent)."""

    def post(self, request, pk):
        order = get_object_or_404(self.orders(), public_id=pk)
        revoke_tracking(order)
        audit(request.user, request.branch, "orders.tracking_revoked", order)
        return self.detail(order.pk)


class OfferListView(OrdersView):
    """Whole-order offers of the branch: list and add."""

    required_permissions = {"*": P + "manage_order_settings"}

    def get(self, request):
        offers = OrderOffer.objects.filter(branch=request.branch)
        return Response(s.OfferSerializer(offers, many=True).data)

    def post(self, request):
        ser = s.OfferSerializer(data=request.data)
        ser.is_valid(raise_exception=True)
        offer = ser.save(branch=request.branch)
        audit(request.user, request.branch, "orders.offer_created", offer, request.data)
        return Response(s.OfferSerializer(offer).data, status=201)


class OfferDetailView(OrdersView):
    """One offer: change (e.g. switch off) or delete it. Orders keep the offer's name."""

    required_permissions = {"*": P + "manage_order_settings"}

    def offer(self, pk):
        return get_object_or_404(OrderOffer, branch=self.request.branch, public_id=pk)

    def patch(self, request, pk):
        offer = self.offer(pk)
        ser = s.OfferSerializer(offer, data=request.data, partial=True)
        ser.is_valid(raise_exception=True)
        ser.save()
        audit(request.user, request.branch, "orders.offer_updated", offer, request.data)
        return Response(ser.data)

    def delete(self, request, pk):
        offer = self.offer(pk)
        audit(request.user, request.branch, "orders.offer_deleted", offer, {"name": offer.name})
        offer.delete()
        return Response(status=204)
