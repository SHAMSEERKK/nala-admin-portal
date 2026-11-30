"""Admin Portal access policy.

Layer 1 - ``IsAdminPortalUser``: authenticated, active and ``is_staff``. Customer
accounts are refused.

Layer 2 - ``HasActionPermission``: Django model permissions per view action (e.g.
``dining.manage_tables``). Superusers have every permission. Roles & permissions (a
later phase) will grant these to staff via groups; views don't change.

Branch access (layer 3) is enforced by ``apps.branches.context.BranchScopedMixin``.
"""

from rest_framework.permissions import BasePermission


def is_admin_portal_user(user) -> bool:
    return bool(user is not None and user.is_authenticated and user.is_active and user.is_staff)


class IsAdminPortalUser(BasePermission):
    message = "You do not have access to the Admin Portal."

    def has_permission(self, request, view) -> bool:
        return is_admin_portal_user(request.user)


class HasActionPermission(IsAdminPortalUser):
    """Checks ``view.required_permissions``: a dict of HTTP method (or "*") to permission
    codename(s), or a view method ``get_required_permissions(request)``."""

    message = "You don't have permission to do this."

    def has_permission(self, request, view) -> bool:
        if not super().has_permission(request, view):
            return False
        if hasattr(view, "get_required_permissions"):
            perms = view.get_required_permissions(request)
        else:
            mapping = getattr(view, "required_permissions", {})
            perms = mapping.get(request.method, mapping.get("*", ()))
        if isinstance(perms, str):
            perms = (perms,)
        return request.user.has_perms(perms)
