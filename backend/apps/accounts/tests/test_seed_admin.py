from io import StringIO

import pytest
from django.contrib.auth import get_user_model
from django.core.management import CommandError, call_command

pytestmark = pytest.mark.django_db


@pytest.fixture(autouse=True)
def _isolate_seed_env(monkeypatch):
    for name in ("DEV_ADMIN_EMAIL", "DEV_ADMIN_NAME", "DEV_ADMIN_PASSWORD"):
        monkeypatch.delenv(name, raising=False)


def seed(*args):
    out = StringIO()
    call_command("seed_admin", *args, stdout=out)
    return out.getvalue()


def test_creates_development_super_admin_with_hashed_password():
    output = seed()

    user = get_user_model().objects.get(email="nalaadmin@gmail.com")
    assert user.full_name == "Nala Admin"
    assert user.is_active and user.is_staff and user.is_superuser
    assert user.check_password("123")
    assert user.password != "123"
    assert user.password.startswith(("md5$", "pbkdf2_", "argon2", "bcrypt", "scrypt"))
    assert "Created" in output
    assert "123" not in output


def test_reads_credentials_from_environment(monkeypatch):
    monkeypatch.setenv("DEV_ADMIN_EMAIL", "Owner@Example.com")
    monkeypatch.setenv("DEV_ADMIN_NAME", "Owner")
    monkeypatch.setenv("DEV_ADMIN_PASSWORD", "dev-pass")

    seed()

    user = get_user_model().objects.get(email="owner@example.com")
    assert user.full_name == "Owner"
    assert user.check_password("dev-pass")


def test_is_idempotent_and_does_not_reset_password():
    seed()
    user = get_user_model().objects.get(email="nalaadmin@gmail.com")
    user.set_password("changed-by-admin")
    user.save()

    output = seed()

    assert get_user_model().objects.filter(email__iexact="nalaadmin@gmail.com").count() == 1
    user.refresh_from_db()
    assert user.check_password("changed-by-admin")
    assert "already exists" in output


def test_reset_password_flag_resets_existing_admin_password():
    seed()
    seed("--password", "new-dev-pass", "--reset-password")

    user = get_user_model().objects.get(email="nalaadmin@gmail.com")
    assert user.check_password("new-dev-pass")


def test_does_not_elevate_existing_non_admin_account():
    get_user_model().objects.create_user(email="nalaadmin@gmail.com", password="customer-pass")

    with pytest.raises(CommandError, match="not an active Super Admin"):
        seed()

    user = get_user_model().objects.get(email="nalaadmin@gmail.com")
    assert not user.is_staff
    assert not user.is_superuser
    assert user.check_password("customer-pass")


def test_refuses_to_run_in_production(settings):
    settings.ENVIRONMENT = "production"

    with pytest.raises(CommandError, match="cannot run in production"):
        seed()

    assert not get_user_model().objects.exists()


def test_seeded_admin_can_log_in_through_api(api_client):
    seed()

    response = api_client.post(
        "/api/v1/admin/auth/login/",
        {"email": "nalaadmin@gmail.com", "password": "123"},
        format="json",
    )

    assert response.status_code == 200
    assert response.json()["user"]["email"] == "nalaadmin@gmail.com"
