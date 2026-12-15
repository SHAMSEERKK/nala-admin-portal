"""Admin Portal authentication endpoints (docs/architecture/admin-auth.md).

Flow:
- GET  csrf/     -> CSRF token for the SPA (kept in memory, sent as X-CSRFToken)
- POST login/    -> access token in the body, refresh token in an HttpOnly cookie
- POST refresh/  -> rotates the refresh cookie, returns a new access token
- POST logout/   -> blacklists the refresh token and clears the cookie
- GET  me/       -> current admin profile and permissions (Bearer access token)
- POST password/ -> change own password; ends every other session
"""

import logging
from contextlib import suppress

from django.contrib.auth import authenticate
from django.contrib.auth.models import update_last_login
from django.db import transaction
from django.middleware.csrf import get_token
from drf_spectacular.utils import OpenApiResponse, extend_schema
from rest_framework import status
from rest_framework.exceptions import AuthenticationFailed
from rest_framework.permissions import AllowAny
from rest_framework.response import Response
from rest_framework.throttling import AnonRateThrottle, UserRateThrottle
from rest_framework.views import APIView
from rest_framework_simplejwt.exceptions import TokenError
from rest_framework_simplejwt.settings import api_settings as jwt_settings
from rest_framework_simplejwt.tokens import RefreshToken

from apps.accounts.auth.cookies import clear_refresh_cookie, get_refresh_cookie, set_refresh_cookie
from apps.accounts.auth.csrf import enforce_csrf
from apps.accounts.auth.serializers import (
    AccessTokenSerializer,
    AdminLoginResponseSerializer,
    AdminLoginSerializer,
    AdminUserSerializer,
    ChangePasswordSerializer,
    CsrfTokenSerializer,
)
from apps.accounts.models import User
from apps.accounts.permissions import IsAdminPortalUser, is_admin_portal_user
from apps.accounts.staff import end_sessions
from apps.core.models import audit

logger = logging.getLogger(__name__)

INVALID_CREDENTIALS = "Invalid email or password."
SESSION_EXPIRED = "Your session has expired. Please sign in again."


class AdminLoginThrottle(AnonRateThrottle):
    scope = "admin_login"


class AdminRefreshThrottle(AnonRateThrottle):
    scope = "admin_refresh"


class AdminPasswordThrottle(UserRateThrottle):
    """Guessing the current password from an unlocked screen is as limited as signing in."""

    scope = "admin_login"


class _CookieAuthView(APIView):
    """Base for endpoints authenticated by the refresh cookie rather than a Bearer token."""

    authentication_classes: list = []
    permission_classes = [AllowAny]

    def get_authenticate_header(self, request) -> str:
        # Makes DRF answer 401 (not 403) when AuthenticationFailed is raised.
        return 'Bearer realm="admin"'


@extend_schema(tags=["admin-auth"], responses=CsrfTokenSerializer)
class AdminCsrfView(_CookieAuthView):
    throttle_classes: list = []

    def get(self, request):
        return Response({"csrfToken": get_token(request)})


@extend_schema(
    tags=["admin-auth"],
    request=AdminLoginSerializer,
    responses={
        200: AdminLoginResponseSerializer,
        401: OpenApiResponse(description=INVALID_CREDENTIALS),
    },
)
class AdminLoginView(_CookieAuthView):
    throttle_classes = [AdminLoginThrottle]

    def post(self, request):
        enforce_csrf(request)
        serializer = AdminLoginSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)

        user = authenticate(
            request,
            username=serializer.validated_data["email"],
            password=serializer.validated_data["password"],
        )
        # One generic message for unknown email, wrong password, inactive or non-admin
        # accounts, so the response never reveals which accounts exist.
        if user is None or not is_admin_portal_user(user):
            raise AuthenticationFailed(INVALID_CREDENTIALS)

        refresh = RefreshToken.for_user(user)
        update_last_login(None, user)
        logger.info("Admin login succeeded for user %s", user.public_id)

        response = Response(
            {"access": str(refresh.access_token), "user": AdminUserSerializer(user).data}
        )
        set_refresh_cookie(response, str(refresh))
        return response


@extend_schema(
    tags=["admin-auth"],
    request=None,
    responses={200: AccessTokenSerializer, 401: OpenApiResponse(description=SESSION_EXPIRED)},
)
class AdminRefreshView(_CookieAuthView):
    throttle_classes = [AdminRefreshThrottle]

    def post(self, request):
        enforce_csrf(request)
        raw_token = get_refresh_cookie(request)
        if raw_token is None:
            raise AuthenticationFailed(SESSION_EXPIRED)

        try:
            old_refresh = RefreshToken(raw_token)  # verifies signature, expiry, blacklist
            user = User.objects.get(public_id=old_refresh[jwt_settings.USER_ID_CLAIM])
        except (TokenError, KeyError, User.DoesNotExist, ValueError):
            return self._expired()

        # Rotate: the presented token can never be used again.
        old_refresh.blacklist()
        if not is_admin_portal_user(user):
            return self._expired()

        new_refresh = RefreshToken.for_user(user)
        response = Response({"access": str(new_refresh.access_token)})
        set_refresh_cookie(response, str(new_refresh))
        return response

    @staticmethod
    def _expired() -> Response:
        response = Response({"detail": SESSION_EXPIRED}, status=status.HTTP_401_UNAUTHORIZED)
        response["WWW-Authenticate"] = 'Bearer realm="admin"'
        clear_refresh_cookie(response)
        return response


@extend_schema(tags=["admin-auth"], request=None, responses={204: None})
class AdminLogoutView(_CookieAuthView):
    throttle_classes: list = []

    def post(self, request):
        enforce_csrf(request)
        raw_token = get_refresh_cookie(request)
        if raw_token is not None:
            # An already expired or revoked token leaves nothing to revoke.
            with suppress(TokenError):
                RefreshToken(raw_token).blacklist()
        response = Response(status=status.HTTP_204_NO_CONTENT)
        clear_refresh_cookie(response)
        return response


@extend_schema(tags=["admin-auth"], responses=AdminUserSerializer)
class AdminMeView(APIView):
    permission_classes = [IsAdminPortalUser]

    def get(self, request):
        return Response(AdminUserSerializer(request.user).data)


@extend_schema(
    tags=["admin-auth"], request=ChangePasswordSerializer, responses=AccessTokenSerializer
)
class AdminPasswordView(APIView):
    permission_classes = [IsAdminPortalUser]
    throttle_classes = [AdminPasswordThrottle]

    def post(self, request):
        enforce_csrf(request)
        user = request.user
        serializer = ChangePasswordSerializer(data=request.data, context={"user": user})
        serializer.is_valid(raise_exception=True)
        with transaction.atomic():
            user.set_password(serializer.validated_data["new_password"])
            user.must_change_password = False
            user.save(update_fields=["password", "must_change_password"])
            end_sessions(user)
            audit(user, None, "staff.password_changed", user)
            refresh = RefreshToken.for_user(user)
        response = Response({"access": str(refresh.access_token)})
        set_refresh_cookie(response, str(refresh))
        return response
