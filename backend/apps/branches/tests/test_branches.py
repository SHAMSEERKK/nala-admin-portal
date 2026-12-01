from io import StringIO

import pytest
from django.core.exceptions import ValidationError
from django.core.management import call_command
from django.db import IntegrityError
from django.urls import reverse
from django.utils import timezone
from rest_framework_simplejwt.tokens import RefreshToken

from apps.branches.models import Branch

pytestmark = pytest.mark.django_db

LIST = reverse("admin-branches:list")


def bearer(user) -> dict:
    return {"HTTP_AUTHORIZATION": f"Bearer {RefreshToken.for_user(user).access_token}"}


@pytest.fixture
def staff_user(django_user_model):
    return django_user_model.objects.create_user(
        email="manager@nala.test", password="x-pass-123", is_staff=True
    )


def seed(*args) -> str:
    out = StringIO()
    call_command("seed_branches", *args, stdout=out)
    return out.getvalue()


# --- seeder ----------------------------------------------------------------------------


def test_seed_creates_gloucestershire_and_redhill():
    output = seed()

    branches = {b.code: b for b in Branch.objects.all()}
    assert set(branches) == {"GLO", "RED"}
    assert branches["GLO"].name == "Gloucestershire"
    assert branches["RED"].name == "Redhill"
    assert branches["RED"].region == "Surrey"
    for branch in branches.values():
        assert branch.timezone == "Europe/London"
        assert branch.currency == "GBP"
        assert branch.country == "GB"
        assert branch.public_id is not None
    assert "2 created" in output


def test_seed_is_idempotent_and_keeps_later_edits():
    seed()
    Branch.objects.filter(code="RED").update(phone="01737 000000")

    output = seed()

    assert Branch.objects.count() == 2
    assert Branch.objects.get(code="RED").phone == "01737 000000"
    assert "2 unchanged" in output


def test_seed_update_flag_refreshes_seeded_fields():
    seed()
    Branch.objects.filter(code="GLO").update(name="Old name")

    seed("--update")

    assert Branch.objects.get(code="GLO").name == "Gloucestershire"


# --- model -----------------------------------------------------------------------------


def test_branch_code_is_unique_case_insensitively():
    Branch.objects.create(code="RED", name="Redhill", slug="redhill")

    with pytest.raises(IntegrityError):
        Branch.objects.create(code="red", name="Other", slug="other")


def test_invalid_timezone_is_rejected():
    branch = Branch(code="X", name="X", slug="x", timezone="Mars/Olympus")

    with pytest.raises(ValidationError):
        branch.full_clean()


# --- access policy & list endpoint ------------------------------------------------------


def test_super_admin_lists_active_branches(api_client, admin_user):
    seed()
    Branch.objects.create(code="OLD", name="Closed", slug="closed", archived_at=timezone.now())

    response = api_client.get(LIST, **bearer(admin_user))

    assert response.status_code == 200
    body = response.json()
    assert [b["name"] for b in body] == ["Gloucestershire", "Redhill"]
    assert body[1]["id"] == str(Branch.objects.get(code="RED").public_id)
    assert body[1]["currency"] == "GBP"
    assert "archived_at" not in body[1]


def test_staff_without_branch_assignment_sees_no_branches(api_client, staff_user):
    seed()

    response = api_client.get(LIST, **bearer(staff_user))

    assert response.status_code == 200
    assert response.json() == []


def test_branch_list_requires_admin(api_client, customer_user):
    assert api_client.get(LIST).status_code == 401
    assert api_client.get(LIST, **bearer(customer_user)).status_code == 403


def test_admin_edits_the_branch_contact_profile_shown_on_the_website(api_client, admin_user, db):
    from io import StringIO

    from django.core.management import call_command

    from apps.branches.models import Branch
    from apps.core.models import AuditLog

    call_command("seed_branches", stdout=StringIO())
    red = Branch.objects.get(code="RED")
    api_client.force_authenticate(admin_user)
    headers = {"HTTP_X_BRANCH_ID": str(red.public_id)}
    url = "/api/v1/admin/branches/current/profile/"

    assert api_client.get(url, **headers).json()["phone"] == ""
    bad = api_client.patch(url, {"phone": "call me"}, format="json", **headers)
    assert bad.status_code == 400
    saved = api_client.patch(
        url,
        {
            "phone": "01737 123456",
            "email": "redhill@nala.restaurant",
            "address_line1": "1 Station Road",
            "postal_code": "RH1 1AA",
            "name": "Hacked",  # read-only: ignored
        },
        format="json",
        **headers,
    )
    assert saved.status_code == 200 and saved.json()["name"] == "Redhill"
    assert AuditLog.objects.filter(action="branches.profile_updated").exists()

    api_client.force_authenticate(None)
    public = api_client.get("/api/v1/public/branches/default/").json()
    assert public["phone"] == "01737 123456" and public["email"] == "redhill@nala.restaurant"
    assert public["address_line1"] == "1 Station Road" and public["postal_code"] == "RH1 1AA"
    assert api_client.get(url, **headers).status_code == 401  # admins only
