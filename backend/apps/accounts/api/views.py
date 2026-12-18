"""Staff and role management API. Not branch-scoped: one person can work at several
branches, so results are limited to what the caller may see instead of by X-Branch-ID.
Rules and changes live in apps.accounts.staff."""

from django.db.models import Count, Q
from django.shortcuts import get_object_or_404
from drf_spectacular.types import OpenApiTypes
from drf_spectacular.utils import extend_schema
from rest_framework import status
from rest_framework.response import Response
from rest_framework.views import APIView

from apps.accounts import staff as svc
from apps.accounts.access import get_access
from apps.accounts.api import serializers as s
from apps.accounts.models import Role, RoleScope
from apps.accounts.permissions import HasActionPermission
from apps.accounts.rbac import CATALOGUE
from apps.branches.models import Branch


def reads_roles(request) -> str:
    """Role definitions are needed to study them and to understand staff: either view
    permission will do."""
    if get_access(request.user).has_anywhere("staff.view_staff"):
        return "staff.view_staff"
    return "roles.view_roles"


@extend_schema(tags=["admin-staff"], responses=OpenApiTypes.OBJECT)
class PermissionCatalogueView(APIView):
    permission_classes = [HasActionPermission]

    def get_required_permissions(self, request):
        return reads_roles(request)

    def get(self, request):
        central = get_access(request.user).central
        return Response(
            [
                {
                    "key": m.key,
                    "label": m.label,
                    "permissions": [
                        {
                            "code": p.code,
                            "label": p.label,
                            "description": p.description,
                            "requires": list(p.requires),
                            "central": p.central,
                            # whether the caller may put it in a role
                            "grantable": p.code in central,
                        }
                        for p in m.permissions
                    ],
                }
                for m in CATALOGUE
            ]
        )


class RolesView(APIView):
    permission_classes = [HasActionPermission]

    def get_required_permissions(self, request):
        return reads_roles(request) if request.method == "GET" else "roles.manage_roles"

    def roles(self):
        return (
            Role.objects.filter(archived_at__isnull=True)
            .prefetch_related("permissions")
            .annotate(
                people=Count(
                    "assignments__user",
                    filter=Q(assignments__revoked_at__isnull=True),
                    distinct=True,
                )
            )
        )

    def role(self, pk) -> Role:
        return get_object_or_404(self.roles(), public_id=pk)

    def out(self, pk, **kwargs) -> Response:
        ctx = {"request": self.request}
        return Response(s.RoleSerializer(self.role(pk), context=ctx).data, **kwargs)


@extend_schema(tags=["admin-staff"], request=s.RoleWriteSerializer, responses=s.RoleSerializer)
class RoleListView(RolesView):
    def get(self, request):
        ctx = {"request": request}
        return Response(s.RoleSerializer(self.roles(), many=True, context=ctx).data)

    def post(self, request):
        ser = s.RoleWriteSerializer(data=request.data)
        ser.is_valid(raise_exception=True)
        role = svc.save_role(request.user, None, **ser.validated_data)
        return self.out(role.public_id, status=status.HTTP_201_CREATED)


@extend_schema(tags=["admin-staff"], request=s.RoleWriteSerializer, responses=s.RoleSerializer)
class RoleDetailView(RolesView):
    def get(self, request, pk):
        return self.out(pk)

    def patch(self, request, pk):
        role = self.role(pk)
        ser = s.RoleWriteSerializer(data=request.data, partial=True)
        ser.is_valid(raise_exception=True)
        svc.save_role(request.user, role, **ser.validated_data)
        return self.out(pk)

    def delete(self, request, pk):
        svc.delete_role(request.user, self.role(pk))
        return Response(status=status.HTTP_204_NO_CONTENT)


class StaffView(APIView):
    permission_classes = [HasActionPermission]
    required_permissions = {"GET": "staff.view_staff", "*": "staff.manage_staff"}

    def person(self, pk):
        return get_object_or_404(svc.visible_staff(self.request.user), public_id=pk)

    def out(self, pk, **kwargs) -> Response:
        ctx = {"request": self.request}
        return Response(s.StaffSerializer(self.person(pk), context=ctx).data, **kwargs)


@extend_schema(tags=["admin-staff"], request=s.StaffCreateSerializer, responses=s.StaffSerializer)
class StaffListView(StaffView):
    """Filters: ``branch`` (id), ``role`` (id), ``active`` (true | false), ``search``."""

    def get(self, request):
        q = request.query_params
        people = svc.visible_staff(request.user)
        if search := q.get("search", "").strip():
            people = people.filter(
                Q(full_name__icontains=search)
                | Q(email__icontains=search)
                | Q(phone__icontains=search)
            )
        if q.get("active") in ("true", "false"):
            people = people.filter(is_active=q["active"] == "true")
        rows = s.StaffSerializer(people, many=True, context={"request": request}).data
        # Filter on the visible assignments, so a filter never reveals hidden ones.
        if branch := q.get("branch"):
            rows = [
                r
                for r in rows
                if r["is_superuser"]
                or any(a["branch"] is None or a["branch"]["id"] == branch for a in r["access"])
            ]
        if role := q.get("role"):
            rows = [r for r in rows if any(a["role"]["id"] == role for a in r["access"])]
        return Response(rows)

    def post(self, request):
        ser = s.StaffCreateSerializer(data=request.data)
        ser.is_valid(raise_exception=True)
        data = ser.validated_data
        user = svc.create_staff(
            request.user,
            email=data["email"],
            full_name=data["full_name"],
            phone=data.get("phone", ""),
            password=data["password"],
            grants=s.to_grants(data["access"]),
        )
        return self.out(user.public_id, status=status.HTTP_201_CREATED)


@extend_schema(tags=["admin-staff"], request=s.StaffWriteSerializer, responses=s.StaffSerializer)
class StaffDetailView(StaffView):
    def get(self, request, pk):
        return self.out(pk)

    def patch(self, request, pk):
        target = self.person(pk)
        ser = s.StaffWriteSerializer(data=request.data, partial=True)
        ser.is_valid(raise_exception=True)
        svc.update_staff(request.user, target, dict(ser.validated_data))
        return self.out(pk)


@extend_schema(tags=["admin-staff"], request=s.StaffAccessSerializer, responses=s.StaffSerializer)
class StaffAccessView(StaffView):
    """PUT the person's complete list of roles per branch (as far as the caller sees it)."""

    def put(self, request, pk):
        target = self.person(pk)
        ser = s.StaffAccessSerializer(data=request.data)
        ser.is_valid(raise_exception=True)
        svc.set_access(request.user, target, s.to_grants(ser.validated_data["access"]))
        if not svc.visible_staff(request.user).filter(pk=target.pk).exists():
            # No longer works at any of the caller's branches.
            return Response(status=status.HTTP_204_NO_CONTENT)
        return self.out(pk)


@extend_schema(tags=["admin-staff"], request=None, responses=s.StaffSerializer)
class StaffActiveView(StaffView):
    required_permissions = {"POST": "staff.deactivate_staff"}
    active = True

    def post(self, request, pk):
        svc.set_active(request.user, self.person(pk), self.active)
        return self.out(pk)


@extend_schema(
    tags=["admin-staff"], request=s.TemporaryPasswordSerializer, responses=s.StaffSerializer
)
class StaffResetPasswordView(StaffView):
    def post(self, request, pk):
        target = self.person(pk)
        ser = s.TemporaryPasswordSerializer(data=request.data, context={"target": target})
        ser.is_valid(raise_exception=True)
        svc.reset_password(request.user, target, ser.validated_data["password"])
        return self.out(pk)


@extend_schema(tags=["admin-staff"], responses=OpenApiTypes.OBJECT)
class StaffOptionsView(StaffView):
    """The branches and roles the caller may grant."""

    required_permissions = {"GET": "staff.manage_staff"}

    def get(self, request):
        roles = list(Role.objects.filter(archived_at__isnull=True).prefetch_related("permissions"))

        def grantable(scope, branch):
            return [
                {"id": str(r.public_id), "name": r.name, "description": r.description}
                for r in roles
                if r.scope == scope and svc.can_grant(request.user, r, branch)
            ]

        branches = [
            {
                "id": str(b.public_id),
                "name": b.name,
                "roles": grantable(RoleScope.BRANCH, b),
            }
            for b in Branch.objects.accessible_to(request.user)
        ]
        return Response(
            {
                "branches": [b for b in branches if b["roles"]],
                "all_branches": grantable(RoleScope.ALL, None),
            }
        )
