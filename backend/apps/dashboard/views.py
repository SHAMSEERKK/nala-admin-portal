"""Branch-scoped dashboard summary.

Returns the selected branch and its local time now; metric values are null until the
modules that own them (orders, reservations, inventory) exist. Each module fills in its
metric here, filtered by request.branch.
"""

from datetime import datetime
from zoneinfo import ZoneInfo

from drf_spectacular.utils import extend_schema, inline_serializer
from rest_framework import serializers
from rest_framework.response import Response
from rest_framework.views import APIView

from apps.accounts.permissions import IsAdminPortalUser
from apps.branches.context import BranchScopedMixin
from apps.branches.serializers import BranchSerializer
from apps.dining.models import Reservation, ReservationStatus
from apps.inventory.services.queries import alert_count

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
        # Low / out-of-stock items, batches expiring soon, expired stock awaiting review.
        metrics["inventory_alerts"] = alert_count(branch)
        return Response(
            {
                "branch": BranchSerializer(branch).data,
                "local_time": local_now.isoformat(),
                "metrics": metrics,
            }
        )
