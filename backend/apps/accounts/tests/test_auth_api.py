from datetime import timedelta

import pytest
from django.conf import settings
from django.urls import reverse
from freezegun import freeze_time
from rest_framework.test import APIClient
from rest_framework_simplejwt.token_blacklist.models import BlacklistedToken

from conftest import ADMIN_PASSWORD

LOGIN = reverse("admin-auth:login")
REFRESH = reverse("admin-auth:refresh")
LOGOUT = reverse("admin-auth:logout")
ME = reverse("admin-auth:me")
CSRF = reverse("admin-auth:csrf")
COOKIE = settings.ADMIN_REFRESH_COOKIE["name"]

pytestmark = pytest.mark.django_db


def login(client, email="admin@nala.test", password=ADMIN_PASSWORD):
    return client.post(LOGIN, {"email": email, "password": password}, format="json")


# --- login -----------------------------------------------------------------------------


def test_login_returns_access_token_profile_and_httponly_refresh_cookie(api_client, admin_user):
    response = login(api_client)

    assert response.status_code == 200
    body = response.json()
    assert body["access"]
    assert "refresh" not in body
    access = body["user"].pop("access")
    assert "staff.manage_staff" in access["central"]  # Super Admins hold everything
    assert body["user"] == {
        "id": str(admin_user.public_id),
        "name": "Test Admin",
        "email": "admin@nala.test",
        "is_active": True,
        "is_staff": True,
        "is_superuser": True,
        "must_change_password": False,
    }
    cookie = response.cookies[COOKIE]
    assert cookie["httponly"]
    assert cookie["path"] == "/api/v1/admin/auth/"
    assert cookie["samesite"] == "Strict"


def test_login_email_is_case_insensitive(api_client, admin_user):
    assert login(api_client, email="  ADMIN@Nala.Test ").status_code == 200


@pytest.mark.parametrize(
    ("email", "password"),
    [("admin@nala.test", "wrong-password"), ("nobody@nala.test", ADMIN_PASSWORD)],
)
def test_invalid_credentials_get_one_generic_error(api_client, admin_user, email, password):
    response = login(api_client, email=email, password=password)

    assert response.status_code == 401
    assert response.json() == {"detail": "Invalid email or password."}
    assert COOKIE not in response.cookies


def test_inactive_admin_cannot_log_in(api_client, admin_user):
    admin_user.is_active = False
    admin_user.save()

    response = login(api_client)

    assert response.status_code == 401
    assert response.json() == {"detail": "Invalid email or password."}


def test_customer_account_cannot_log_in_to_admin(api_client, customer_user):
    response = login(api_client, email="guest@nala.test")

    assert response.status_code == 401
    assert response.json() == {"detail": "Invalid email or password."}


def test_login_validates_payload(api_client):
    response = api_client.post(LOGIN, {"email": "not-an-email"}, format="json")

    assert response.status_code == 400
    assert set(response.json()) == {"email", "password"}


def test_login_is_throttled(api_client, admin_user):
    statuses = [login(api_client, password="wrong").status_code for _ in range(6)]

    assert statuses[:5] == [401] * 5
    assert statuses[5] == 429


# --- CSRF ------------------------------------------------------------------------------


def test_cookie_endpoints_require_csrf_token(admin_user):
    client = APIClient(enforce_csrf_checks=True)

    assert login(client).status_code == 403

    token = client.get(CSRF).json()["csrfToken"]
    response = client.post(
        LOGIN,
        {"email": "admin@nala.test", "password": ADMIN_PASSWORD},
        format="json",
        HTTP_X_CSRFTOKEN=token,
    )
    assert response.status_code == 200

    assert client.post(REFRESH).status_code == 403
    assert client.post(REFRESH, HTTP_X_CSRFTOKEN=token).status_code == 200


# --- current user ----------------------------------------------------------------------


def test_me_requires_authentication(api_client):
    response = api_client.get(ME)

    assert response.status_code == 401


def test_me_returns_profile_for_admin(api_client, admin_user):
    access = login(api_client).json()["access"]

    response = api_client.get(ME, HTTP_AUTHORIZATION=f"Bearer {access}")

    assert response.status_code == 200
    assert response.json()["email"] == "admin@nala.test"
    assert "password" not in response.json()


def test_me_rejects_non_admin_token(api_client, customer_user):
    from rest_framework_simplejwt.tokens import RefreshToken

    access = str(RefreshToken.for_user(customer_user).access_token)

    response = api_client.get(ME, HTTP_AUTHORIZATION=f"Bearer {access}")

    assert response.status_code == 403


def test_me_rejects_garbage_token(api_client):
    response = api_client.get(ME, HTTP_AUTHORIZATION="Bearer not-a-jwt")

    assert response.status_code == 401


def test_access_token_carries_public_id_not_primary_key(api_client, admin_user):
    from rest_framework_simplejwt.tokens import AccessToken

    access = AccessToken(login(api_client).json()["access"])

    assert access["user_id"] == str(admin_user.public_id)


def test_expired_access_token_is_rejected(api_client, admin_user):
    with freeze_time("2026-01-01 10:00:00"):
        access = login(api_client).json()["access"]
    with freeze_time("2026-01-01 10:00:00") as frozen:
        frozen.tick(settings.SIMPLE_JWT["ACCESS_TOKEN_LIFETIME"] + timedelta(seconds=1))
        response = api_client.get(ME, HTTP_AUTHORIZATION=f"Bearer {access}")

    assert response.status_code == 401


# --- refresh ---------------------------------------------------------------------------


def test_refresh_rotates_cookie_and_returns_new_access_token(api_client, admin_user):
    login(api_client)
    first_cookie = api_client.cookies[COOKIE].value

    response = api_client.post(REFRESH)

    assert response.status_code == 200
    assert response.json()["access"]
    assert response.cookies[COOKIE].value != first_cookie
    assert BlacklistedToken.objects.count() == 1


def test_refresh_token_cannot_be_reused_after_rotation(api_client, admin_user):
    login(api_client)
    old_cookie = api_client.cookies[COOKIE].value
    api_client.post(REFRESH)

    api_client.cookies[COOKIE] = old_cookie
    response = api_client.post(REFRESH)

    assert response.status_code == 401
    assert response.cookies[COOKIE].value == ""  # cleared


def test_refresh_without_cookie_is_rejected(api_client):
    response = api_client.post(REFRESH)

    assert response.status_code == 401


def test_refresh_with_tampered_cookie_is_rejected(api_client):
    api_client.cookies[COOKIE] = "not-a-token"

    assert api_client.post(REFRESH).status_code == 401


def test_refresh_rejected_after_admin_is_deactivated(api_client, admin_user):
    login(api_client)
    admin_user.is_active = False
    admin_user.save()

    assert api_client.post(REFRESH).status_code == 401


def test_expired_refresh_token_is_rejected(api_client, admin_user):
    with freeze_time("2026-01-01 10:00:00") as frozen:
        login(api_client)
        frozen.tick(settings.SIMPLE_JWT["REFRESH_TOKEN_LIFETIME"] + timedelta(seconds=1))
        response = api_client.post(REFRESH)

    assert response.status_code == 401


# --- logout ----------------------------------------------------------------------------


def test_logout_blacklists_refresh_token_and_clears_cookie(api_client, admin_user):
    login(api_client)
    refresh_cookie = api_client.cookies[COOKIE].value

    response = api_client.post(LOGOUT)

    assert response.status_code == 204
    assert response.cookies[COOKIE].value == ""
    api_client.cookies[COOKIE] = refresh_cookie
    assert api_client.post(REFRESH).status_code == 401


def test_logout_without_session_is_harmless(api_client):
    assert api_client.post(LOGOUT).status_code == 204
