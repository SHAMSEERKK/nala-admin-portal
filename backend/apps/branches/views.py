from drf_spectacular.utils import extend_schema
from rest_framework.response import Response
from rest_framework.views import APIView

from apps.accounts.permissions import HasActionPermission, IsAdminPortalUser
from apps.branches.context import BranchScopedMixin
from apps.branches.models import Branch
from apps.branches.serializers import BranchProfileSerializer, BranchSerializer
from apps.core.models import audit


@extend_schema(tags=["admin-branches"], responses=BranchSerializer(many=True))
class AccessibleBranchListView(APIView):
    """Branches the signed-in admin can switch between (feeds the branch selector).

    Not branch-scoped itself: it is what the client uses to choose X-Branch-ID.
    """

    permission_classes = [IsAdminPortalUser]

    def get(self, request):
        branches = Branch.objects.accessible_to(request.user)
        return Response(BranchSerializer(branches, many=True).data)


@extend_schema(
    tags=["admin-branches"],
    request=BranchProfileSerializer,
    responses=BranchProfileSerializer,
)
class BranchProfileView(BranchScopedMixin, APIView):
    """GET / PATCH the selected branch's contact profile (X-Branch-ID): phone, email, address
    and website. Shown on the customer website; every change is audited."""

    permission_classes = [HasActionPermission]
    required_permissions = {"GET": "branches.view_profile", "PATCH": "branches.manage_profile"}

    def get(self, request):
        return Response(BranchProfileSerializer(request.branch).data)

    def patch(self, request):
        ser = BranchProfileSerializer(request.branch, data=request.data, partial=True)
        ser.is_valid(raise_exception=True)
        ser.save()
        audit(
            request.user, request.branch, "branches.profile_updated", request.branch, request.data
        )
        return Response(ser.data)
