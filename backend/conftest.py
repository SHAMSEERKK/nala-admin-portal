import pytest
from django.core.cache import cache
from rest_framework.test import APIClient

ADMIN_PASSWORD = "Correct-Horse-9"


@pytest.fixture(autouse=True)
def _clear_cache():
    # Throttle counters live in the cache; keep tests independent.
    cache.clear()
    yield
    cache.clear()


@pytest.fixture
def api_client() -> APIClient:
    return APIClient()


@pytest.fixture
def admin_user(django_user_model):
    return django_user_model.objects.create_superuser(
        email="admin@nala.test", password=ADMIN_PASSWORD, full_name="Test Admin"
    )


@pytest.fixture
def customer_user(django_user_model):
    return django_user_model.objects.create_user(email="guest@nala.test", password=ADMIN_PASSWORD)


@pytest.fixture
def staff_with(django_user_model):
    """staff_with(branch, "dining.view_tables", ...) -> staff user holding exactly these
    permissions at that branch."""

    def _make(branch, *codes, email="staff@nala.test"):
        from apps.accounts.models import Role, RolePermission, UserBranchRole

        user = django_user_model.objects.create_user(
            email=email, password=ADMIN_PASSWORD, is_staff=True
        )
        role = Role.objects.create(name=f"Test role for {email}")
        RolePermission.objects.bulk_create(RolePermission(role=role, code=c) for c in codes)
        UserBranchRole.objects.create(user=user, role=role, branch=branch)
        return user

    return _make
