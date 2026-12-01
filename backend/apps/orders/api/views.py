"""Admin online-order API (branch-scoped: every view requires X-Branch-ID).

Layers: JWT -> admin portal user -> orders.view_orders / orders.manage_orders -> branch.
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

from apps.accounts.permissions import HasActionPermission
from apps.branches.context import BranchScopedMixin
from apps.core.models import audit
from apps.orders.api import serializers as s
from apps.orders.models import ACTIVE_STATUSES, CLOSED_STATUSES, Order, OrderStatus
from apps.orders.notifications import queue_confirmation
from apps.orders.services import get_settings, set_status
from apps.orders.tracking import issue_tracking_token, revoke_tracking

P = "orders."


class Pagination(PageNumberPagination):
    page_size = 25
    page_size_query_param = "page_size"
    max_page_size = 100


class OrdersView(BranchScopedMixin, APIView):
    permission_classes = [HasActionPermission]
    required_permissions = {"GET": P + "view_orders", "*": P + "manage_orders"}

    def orders(self):
        return Order.objects.filter(branch=self.request.branch)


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
            qs = qs.filter(
                Q(reference__icontains=search)
                | Q(customer_name__icontains=search)
                | Q(customer_phone__icontains=search)
                | Q(customer_email__icontains=search)
            )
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
        response = paginator.get_paginated_response(s.OrderListSerializer(page, many=True).data)
        response.data["counts"] = {status: counts.get(status, 0) for status in OrderStatus.values}
        return response


class OrderDetailView(OrdersView):
    def get_object(self, pk) -> Order:
        return get_object_or_404(self.orders().prefetch_related("items"), public_id=pk)

    def get(self, request, pk):
        return Response(s.OrderDetailSerializer(self.get_object(pk)).data)

    def patch(self, request, pk):
        """Staff notes only; the order's contents and prices can't be edited."""
        order = self.get_object(pk)
        ser = s.OrderNotesSerializer(data=request.data)
        ser.is_valid(raise_exception=True)
        order.internal_notes = ser.validated_data["internal_notes"]
        order.save(update_fields=["internal_notes", "updated_at"])
        return Response(s.OrderDetailSerializer(self.get_object(pk)).data)


class OrderStatusView(OrdersView):
    """POST {status, reason?}: accept, reject, start preparing, ready, out for delivery,
    completed or cancelled, following the allowed transitions."""

    def post(self, request, pk):
        order = get_object_or_404(self.orders(), public_id=pk)
        ser = s.StatusChangeSerializer(data=request.data)
        ser.is_valid(raise_exception=True)
        order = set_status(
            order, ser.validated_data["status"], request.user, reason=ser.validated_data["reason"]
        )
        return Response(
            s.OrderDetailSerializer(self.orders().prefetch_related("items").get(pk=order.pk)).data
        )


class OrderSettingsView(OrdersView):
    def get(self, request):
        return Response(s.OrderSettingsSerializer(get_settings(request.branch)).data)

    def patch(self, request):
        settings = get_settings(request.branch)
        ser = s.OrderSettingsSerializer(settings, data=request.data, partial=True)
        ser.is_valid(raise_exception=True)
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
                "value_today": f"{value:.2f}",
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
        return Response(
            s.OrderDetailSerializer(self.orders().prefetch_related("items").get(pk=order.pk)).data
        )


class RevokeTrackingView(OrdersView):
    """Switch the order's tracking link off (no new link is sent)."""

    def post(self, request, pk):
        order = get_object_or_404(self.orders(), public_id=pk)
        revoke_tracking(order)
        audit(request.user, request.branch, "orders.tracking_revoked", order)
        return Response(
            s.OrderDetailSerializer(self.orders().prefetch_related("items").get(pk=order.pk)).data
        )
