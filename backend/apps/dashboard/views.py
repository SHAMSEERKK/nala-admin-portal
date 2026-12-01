"""Branch-scoped dashboard summary.

Returns the selected branch and its local time now; metric values are null until the
modules that own them (orders, reservations, inventory) exist. Each module fills in its
metric here, filtered by request.branch.
"""

from datetime import datetime
from zoneinfo import ZoneInfo

from django.db.models import Sum
from drf_spectacular.utils import extend_schema, inline_serializer
from rest_framework import serializers
from rest_framework.response import Response
from rest_framework.views import APIView

from apps.accounts.permissions import IsAdminPortalUser
from apps.branches.context import BranchScopedMixin
from apps.branches.serializers import BranchSerializer
from apps.dining.models import Reservation, ReservationStatus
from apps.inventory.services.queries import alert_count
from apps.orders.api.views import day_range
from apps.orders.models import Order, OrderStatus

METRIC_KEYS = ("revenue_today", "orders_today", "active_reservations", "inventory_alerts")


@extend_schema(
    tags=["admin-dashboard"],
    responses=inline_serializer(
        "DashboardSummary",
        {
            "branch": BranchSerializer(),
            "local_time": serializers.DateTimeField(),
            "metrics": serializers.DictField(child=serializers.JSONField(allow_null=True)),
        },
    ),
)
class DashboardSummaryView(BranchScopedMixin, APIView):
    permission_classes = [IsAdminPortalUser]

    def get(self, request):
        branch = request.branch
        local_now = datetime.now(ZoneInfo(branch.timezone))
        metrics = dict.fromkeys(METRIC_KEYS)
        # Today's live bookings (confirmed, seated, awaiting approval) for this branch.
        metrics["active_reservations"] = Reservation.objects.filter(
            branch=branch,
            service_date=local_now.date(),
            status__in=[
                ReservationStatus.CONFIRMED,
                ReservationStatus.CHECKED_IN,
                ReservationStatus.PENDING_APPROVAL,
            ],
        ).count()
        # Today's online orders and their value (rejected and cancelled orders excluded).
        start, end = day_range(branch, local_now.date())
        todays = Order.objects.filter(branch=branch, created_at__gte=start, created_at__lt=end)
        metrics["orders_today"] = todays.count()
        value = todays.exclude(status__in=[OrderStatus.CANCELLED, OrderStatus.REJECTED]).aggregate(
            total=Sum("total")
        )["total"]
        metrics["revenue_today"] = f"{value or 0:.2f}"
        # Low / out-of-stock items and batches expiring soon.
        metrics["inventory_alerts"] = alert_count(branch)
        return Response(
            {
                "branch": BranchSerializer(branch).data,
                "local_time": local_now.isoformat(),
                "metrics": metrics,
            }
        )
