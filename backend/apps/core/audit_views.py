"""The selected branch's audit log (who changed what, when). Changes that belong to no
branch (roles, accounts) are included for people who can view the log of every branch."""

from datetime import datetime, time, timedelta
from zoneinfo import ZoneInfo

from django.db.models import Q
from django.utils.dateparse import parse_date
from drf_spectacular.utils import extend_schema
from rest_framework import serializers
from rest_framework.exceptions import ValidationError
from rest_framework.pagination import PageNumberPagination
from rest_framework.views import APIView

from apps.accounts.access import get_access
from apps.accounts.permissions import HasActionPermission
from apps.branches.context import BranchScopedMixin
from apps.core.models import AuditLog

PERMISSION = "audit.view_audit_log"


class AuditLogSerializer(serializers.ModelSerializer):
    actor = serializers.SerializerMethodField()
    branch = serializers.CharField(source="branch.name", default=None)

    class Meta:
        model = AuditLog
        fields = ["id", "action", "object_type", "changes", "actor", "branch", "created_at"]

    def get_actor(self, obj: AuditLog) -> str | None:
        return obj.actor.get_full_name() if obj.actor else None


class Pagination(PageNumberPagination):
    page_size = 25


@extend_schema(tags=["admin-audit"], responses=AuditLogSerializer(many=True))
class AuditLogView(BranchScopedMixin, APIView):
    """Filters: ``search`` (action or person), ``date`` (YYYY-MM-DD, branch time)."""

    permission_classes = [HasActionPermission]
    required_permissions = {"GET": PERMISSION}

    def get(self, request):
        scope = Q(branch=request.branch)
        if get_access(request.user).has(PERMISSION, None):
            scope |= Q(branch__isnull=True)
        logs = AuditLog.objects.filter(scope).select_related("actor", "branch")
        if search := request.query_params.get("search", "").strip():
            logs = logs.filter(
                Q(action__icontains=search)
                | Q(actor__full_name__icontains=search)
                | Q(actor__email__icontains=search)
            )
        if raw := request.query_params.get("date"):
            day = parse_date(raw)
            if day is None:
                raise ValidationError({"date": "Use the format YYYY-MM-DD."})
            start = datetime.combine(day, time.min, tzinfo=ZoneInfo(request.branch.timezone))
            logs = logs.filter(created_at__gte=start, created_at__lt=start + timedelta(days=1))
        paginator = Pagination()
        page = paginator.paginate_queryset(logs, request, view=self)
        return paginator.get_paginated_response(AuditLogSerializer(page, many=True).data)
