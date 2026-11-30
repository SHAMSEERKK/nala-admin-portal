from drf_spectacular.utils import extend_schema
from rest_framework.response import Response
from rest_framework.views import APIView

from apps.accounts.permissions import IsAdminPortalUser
from apps.branches.models import Branch
from apps.branches.serializers import BranchSerializer


@extend_schema(tags=["admin-branches"], responses=BranchSerializer(many=True))
class AccessibleBranchListView(APIView):
    """Branches the signed-in admin can switch between (feeds the branch selector).

    Not branch-scoped itself: it is what the client uses to choose X-Branch-ID.
    """

    permission_classes = [IsAdminPortalUser]

    def get(self, request):
        branches = Branch.objects.accessible_to(request.user)
        return Response(BranchSerializer(branches, many=True).data)
