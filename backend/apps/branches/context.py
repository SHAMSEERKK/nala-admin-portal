"""Branch context for admin API requests.

The Admin Portal sends the selected branch with every request as
``X-Branch-ID: <branch public UUID>``. Branch-scoped views mix in ``BranchScopedMixin``;
it resolves and authorises the branch once and exposes it as ``request.branch``.

- Missing or malformed header -> 400 (never "all branches").
- Unknown, archived, or not accessible to the user -> 404 (does not reveal existence).

Future branch-owned querysets should be filtered with ``.filter(branch=request.branch)``
(``BranchScopedMixin.scope_queryset`` does this).
"""

import uuid

from rest_framework import status
from rest_framework.exceptions import APIException, NotFound

from apps.branches.models import Branch

BRANCH_HEADER = "X-Branch-ID"
_META_KEY = "HTTP_X_BRANCH_ID"


class BranchRequired(APIException):
    status_code = status.HTTP_400_BAD_REQUEST
    default_detail = "Select a branch: the X-Branch-ID header is required."
    default_code = "branch_required"


class InvalidBranchId(APIException):
    status_code = status.HTTP_400_BAD_REQUEST
    default_detail = "X-Branch-ID must be a branch UUID."
    default_code = "invalid_branch_id"


def resolve_branch(request) -> Branch:
    raw = request.META.get(_META_KEY, "").strip()
    if not raw:
        raise BranchRequired()
    try:
        public_id = uuid.UUID(raw)
    except ValueError as exc:
        raise InvalidBranchId() from exc

    branch = Branch.objects.accessible_to(request.user).filter(public_id=public_id).first()
    if branch is None:
        raise NotFound("Branch not found.")
    return branch


class BranchScopedMixin:
    """For APIView / ViewSet subclasses whose data belongs to one branch."""

    def load_branch(self, request) -> Branch:
        """The request's branch, resolved once. Called by HasActionPermission (after it has
        refused anonymous and non-staff callers), which checks permissions at this branch."""
        branch = getattr(request, "branch", None)
        if branch is None:
            branch = request.branch = resolve_branch(request)
        return branch

    def initial(self, request, *args, **kwargs):
        super().initial(request, *args, **kwargs)
        self.load_branch(request)

    def scope_queryset(self, queryset):
        return queryset.filter(branch=self.request.branch)
