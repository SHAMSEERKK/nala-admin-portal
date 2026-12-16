"""Admin Portal access policy (docs/architecture/rbac.md).

- ``IsAdminPortalUser``: authenticated, active and ``is_staff``. Customers are refused.
- ``HasActionPermission``: the view's permission codes, held **at the branch in
  X-Branch-ID** for branch-scoped views. For other views: held at any branch; the view then
  limits what it returns and changes to the caller's branches.
"""

from rest_framework.exceptions import PermissionDenied
from rest_framework.permissions import BasePermission

from apps.accounts.access import get_access


def is_admin_portal_user(user) -> bool:
    return bool(user is not None and user.is_authenticated and user.is_active and user.is_staff)


class PasswordChangeRequired(PermissionDenied):
    default_detail = {
        "detail": "Choose your own password to continue.",
        "code": "password_change_required",
    }


class IsAdminPortalUser(BasePermission):
    message = "You do not have access to the Admin Portal."

    def has_permission(self, request, view) -> bool:
        return is_admin_portal_user(request.user)


class HasActionPermission(IsAdminPortalUser):
    """Checks ``view.required_permissions``: a dict of HTTP method (or "*") to permission
    code(s), or a view method ``get_required_permissions(request)``. All codes are needed.
    A method with no declared permission is refused."""

    message = "You don't have permission to do this."

    def has_permission(self, request, view) -> bool:
        if not super().has_permission(request, view):
            return False
        if request.user.must_change_password:
            raise PasswordChangeRequired()
        # Branch first: no access to the branch is a 404 whatever the permission.
        scoped = hasattr(view, "load_branch")
        branch = view.load_branch(request) if scoped else None

        if hasattr(view, "get_required_permissions"):
            codes = view.get_required_permissions(request)
        else:
            mapping = getattr(view, "required_permissions", {})
            codes = mapping.get(request.method, mapping.get("*", ()))
        codes = {codes} if isinstance(codes, str) else set(codes)
        if not codes:
            return False

        access = get_access(request.user)
        if scoped:
            return access.has(codes, branch)
        return all(access.has_anywhere(code) for code in codes)
