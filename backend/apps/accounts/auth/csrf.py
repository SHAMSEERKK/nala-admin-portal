"""CSRF enforcement for the cookie-based admin auth endpoints.

DRF API views are CSRF-exempt by default. Login, refresh and logout rely on a cookie
(the refresh token), so they must be protected against cross-site requests. This uses
Django's own CsrfViewMiddleware logic, the same way DRF's SessionAuthentication does.
"""

from django.middleware.csrf import CsrfViewMiddleware
from rest_framework.exceptions import PermissionDenied


class _CsrfCheck(CsrfViewMiddleware):
    def _reject(self, request, reason):
        return reason


def _no_response(request):  # pragma: no cover - never called
    return None


def enforce_csrf(request) -> None:
    check = _CsrfCheck(_no_response)
    check.process_request(request)
    reason = check.process_view(request, None, (), {})
    if reason:
        raise PermissionDenied(f"CSRF failed: {reason}")
