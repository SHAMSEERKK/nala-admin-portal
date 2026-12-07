"""HTTP-level tests: validation, branch isolation, permissions, public booking flow,
statistics, timeline and protection rules (PostgreSQL)."""

from datetime import timedelta

import pytest
from django.contrib.auth.models import Permission
from rest_framework_simplejwt.tokens import RefreshToken

from apps.dining.models import Reservation, RestaurantTable, TableSection
from apps.dining.tests.conftest import TODAY, at

pytestmark = pytest.mark.django_db
BASE = "/api/v1/admin/dining"
PUBLIC = "/api/v1/public"


def client_for(api_client, user, branch):
    token = RefreshToken.for_user(user).access_token
    api_client.credentials(
        HTTP_AUTHORIZATION=f"Bearer {token}", HTTP_X_BRANCH_ID=str(branch.public_id)
    )
    return api_client


@pytest.fixture
def admin(api_client, admin_user, setup_branch):
    return client_for(api_client, admin_user, setup_branch["branch"])


def new_table(admin, section, **overrides):
    payload = {"section": str(section.public_id), "code": "T9", "max_capacity": 4, **overrides}
    return admin.post(f"{BASE}/tables/", payload, format="json")


# --- table management (1-5) ----------------------------------------------------------------


def test_create_valid_table(frozen, admin, setup_branch):
    response = new_table(admin, setup_branch["section"], code="p1", name="Patio", min_capacity=2)
    assert response.status_code == 201, response.json()
    body = response.json()
    assert (
        body["code"] == "P1" and body["min_capacity"] == 2 and body["section"]["name"] == "Indoor"
    )


def test_duplicate_table_code_rejected_within_branch(frozen, admin, setup_branch):
    response = new_table(admin, setup_branch["section"], code="t1")
    assert response.status_code == 422
    assert response.json()["code"] == "duplicate_table_code"


def test_same_table_code_allowed_in_another_branch(
    frozen, api_client, admin_user, branches, setup_branch
):
    other = branches["GLO"]
    section = TableSection.objects.create(branch=other, name="Indoor")
    client = client_for(api_client, admin_user, other)
    response = new_table(client, section, code="T1")
    assert response.status_code == 201


@pytest.mark.parametrize(
    ("payload", "field"),
    [
        ({"max_capacity": 0}, "max_capacity"),
        ({"min_capacity": 6, "max_capacity": 4}, "min_capacity"),
    ],
)
def test_invalid_capacity_rejected(frozen, admin, setup_branch, payload, field):
    response = new_table(admin, setup_branch["section"], **payload)
    assert response.status_code == 400
    assert field in response.json()


def test_section_must_belong_to_branch(frozen, admin, branches, setup_branch):
    foreign = TableSection.objects.create(branch=branches["GLO"], name="Garden")
    response = new_table(admin, foreign)
    assert response.status_code == 400 and "section" in response.json()


def test_cross_branch_access_is_refused(frozen, api_client, admin_user, branches, setup_branch):
    glo_client = client_for(api_client, admin_user, branches["GLO"])
    red_table = setup_branch["tables"]["T1"]
    assert glo_client.get(f"{BASE}/tables/{red_table.public_id}/").status_code == 404
    listing = glo_client.get(f"{BASE}/tables/").json()
    assert listing["count"] == 0
    response = glo_client.patch(
        f"{BASE}/tables/{red_table.public_id}/", {"name": "x"}, format="json"
    )
    assert response.status_code == 404


def test_staff_without_branch_or_permission_is_refused(
    frozen, api_client, django_user_model, setup_branch
):
    staff = django_user_model.objects.create_user(
        email="s@n.test", password="p-pass-123", is_staff=True
    )
    client = client_for(api_client, staff, setup_branch["branch"])
    # No branch assignment yet -> branch not found for this user.
    assert client.get(f"{BASE}/tables/").status_code in (403, 404)
    staff.user_permissions.add(Permission.objects.get(codename="view_tables"))
    assert client.get(f"{BASE}/tables/").status_code == 404  # still no branch access


def test_missing_permission_returns_403(
    frozen, api_client, django_user_model, setup_branch, monkeypatch
):
    from apps.branches.models import BranchQuerySet

    monkeypatch.setattr(BranchQuerySet, "accessible_to", lambda self, user: self.active())
    staff = django_user_model.objects.create_user(
        email="v@n.test", password="p-pass-123", is_staff=True
    )
    staff.user_permissions.add(Permission.objects.get(codename="view_tables"))
    client = client_for(api_client, staff, setup_branch["branch"])
    assert client.get(f"{BASE}/tables/").status_code == 200
    assert new_table(client, setup_branch["section"]).status_code == 403


def test_unauthenticated_requests_get_401(api_client, setup_branch):
    assert api_client.get(f"{BASE}/tables/").status_code == 401


# --- protection rules (36, 37) --------------------------------------------------------------


def make_reservation(admin, guests=4, start="12:00", **extra):
    payload = {
        "source": "phone",
        "guest_count": guests,
        "start_at": at(start).isoformat(),
        "customer_name": "Guest",
        **extra,
    }
    return admin.post(f"{BASE}/reservations/", payload, format="json")


def test_deactivation_blocked_by_future_reservations(frozen, admin, setup_branch):
    t2 = setup_branch["tables"]["T2"]
    created = make_reservation(admin, tables=[str(t2.public_id)])
    assert created.status_code == 201, created.json()

    response = admin.post(f"{BASE}/tables/{t2.public_id}/deactivate/")
    assert response.status_code == 409
    body = response.json()
    assert body["code"] == "table_has_reservations"
    assert body["conflicts"][0]["reference"] == created.json()["reference"]
    assert admin.post(f"{BASE}/tables/{t2.public_id}/archive/").status_code == 409

    admin.post(
        f"{BASE}/reservations/{created.json()['id']}/cancel/", {"reason": "x"}, format="json"
    )
    assert admin.post(f"{BASE}/tables/{t2.public_id}/deactivate/").json()["is_active"] is False


def test_capacity_reduction_cannot_invalidate_reservation(frozen, admin, setup_branch):
    t2 = setup_branch["tables"]["T2"]
    make_reservation(admin, tables=[str(t2.public_id)])
    response = admin.patch(f"{BASE}/tables/{t2.public_id}/", {"max_capacity": 3}, format="json")
    assert response.status_code == 409 and response.json()["code"] == "capacity_conflict"


def test_block_conflicting_with_reservation_requires_resolution(frozen, admin, setup_branch):
    t2 = setup_branch["tables"]["T2"]
    reservation = make_reservation(admin, tables=[str(t2.public_id)]).json()
    payload = {
        "table": str(t2.public_id),
        "starts_at": at("11:30").isoformat(),
        "ends_at": at("12:30").isoformat(),
        "reason": "maintenance",
    }
    response = admin.post(f"{BASE}/blocks/", payload, format="json")
    assert response.status_code == 409
    assert response.json()["code"] == "block_conflicts"
    assert Reservation.objects.get(public_id=reservation["id"]).status == "confirmed"  # untouched

    payload.update(starts_at=at("14:00").isoformat(), ends_at=at("16:00").isoformat())
    assert admin.post(f"{BASE}/blocks/", payload, format="json").status_code == 201


# --- combinations ------------------------------------------------------------------------


def test_combination_validation(frozen, admin, setup_branch):
    t = setup_branch["tables"]
    dup = {
        "name": "Again",
        "tables": [str(t["T3"].public_id), str(t["T2"].public_id)],
        "capacity": 6,
    }
    response = admin.post(f"{BASE}/combinations/", dup, format="json")
    assert response.status_code == 422 and response.json()["code"] == "duplicate_combination"

    repeated = {"name": "Bad", "tables": [str(t["T1"].public_id)] * 2, "capacity": 9}
    assert admin.post(f"{BASE}/combinations/", repeated, format="json").status_code == 400

    t["T1"].combinable = False
    t["T1"].save()
    not_allowed = {
        "name": "X",
        "tables": [str(t["T1"].public_id), str(t["T3"].public_id)],
        "capacity": 10,
    }
    response = admin.post(f"{BASE}/combinations/", not_allowed, format="json")
    assert response.status_code == 422 and response.json()["code"] == "invalid_combination"


# --- reservations through the API ---------------------------------------------------------


def test_reservation_conflict_returns_409_with_alternatives(frozen, admin, setup_branch):
    assert make_reservation(admin, guests=8).status_code == 201
    response = make_reservation(admin, guests=8, start="12:30")
    assert response.status_code == 409
    body = response.json()
    assert body["code"] == "no_availability" and body["alternatives"]


def test_reservation_validation_errors(frozen, admin, setup_branch):
    response = make_reservation(admin, start="22:30")
    assert response.status_code == 422 and response.json()["code"] == "outside_hours"
    response = make_reservation(admin, guests=50)
    assert response.status_code == 422 and response.json()["code"] == "invalid_guest_count"
    response = admin.post(
        f"{BASE}/reservations/", {"source": "phone", "guest_count": 2}, format="json"
    )
    assert response.status_code == 400


def test_idempotent_reservation_creation(frozen, admin, setup_branch):
    headers = {"HTTP_IDEMPOTENCY_KEY": "key-1"}
    payload = {
        "source": "phone",
        "guest_count": 2,
        "start_at": at("12:00").isoformat(),
        "customer_name": "A",
    }
    a = admin.post(f"{BASE}/reservations/", payload, format="json", **headers)
    b = admin.post(f"{BASE}/reservations/", payload, format="json", **headers)
    assert (a.status_code, b.status_code) == (201, 200)
    assert a.json()["id"] == b.json()["id"]


def test_lifecycle_actions_and_invalid_transition(frozen, admin, admin_user, setup_branch):
    res = make_reservation(admin, guests=2, start="09:00").json()
    frozen.move_to(at("09:05"))
    client_for(admin, admin_user, setup_branch["branch"])  # fresh token after the clock jump
    url = f"{BASE}/reservations/{res['id']}"
    assert admin.post(f"{url}/check-in/").json()["status"] == "checked_in"
    response = admin.post(f"{url}/cancel/", {}, format="json")
    assert response.status_code == 409 and response.json()["code"] == "invalid_transition"
    done = admin.post(f"{url}/complete/").json()
    assert done["status"] == "completed"
    assert [e["to_status"] for e in done["events"] if e["to_status"]] == [
        "confirmed",
        "checked_in",
        "completed",
    ]


def test_reassign_and_reschedule_endpoints(frozen, admin, setup_branch):
    t1 = setup_branch["tables"]["T1"]
    res = make_reservation(admin).json()
    url = f"{BASE}/reservations/{res['id']}"
    moved = admin.post(f"{url}/reassign/", {"tables": [str(t1.public_id)]}, format="json")
    assert [t["code"] for t in moved.json()["tables"]] == ["T1"]
    later = admin.post(
        f"{url}/reschedule/",
        {"start_at": at("19:00").isoformat(), "duration_minutes": 90},
        format="json",
    ).json()
    assert later["start_at"].startswith("2026-12-01T19:00") and later["end_at"].startswith(
        "2026-12-01T20:30"
    )


def test_walk_in_through_api(frozen, admin, admin_user, setup_branch):
    frozen.move_to(at("13:00"))
    client_for(admin, admin_user, setup_branch["branch"])  # fresh token after the clock jump
    response = admin.post(
        f"{BASE}/reservations/",
        {
            "source": "walk_in",
            "guest_count": 3,
            "start_at": at("13:00").isoformat(),
            "seat_now": True,
        },
        format="json",
    )
    assert response.status_code == 201
    assert response.json()["status"] == "checked_in"


def test_overbook_requires_confirm_permission_and_flags_reservation(frozen, admin, setup_branch):
    make_reservation(admin, guests=8)
    response = make_reservation(admin, guests=8, allow_overbook=True)
    assert response.status_code == 201
    assert response.json()["overbooked"] is True and response.json()["tables"] == []


# --- statistics & timeline (32, 33) ---------------------------------------------------------


def test_dashboard_statistics(frozen, admin, setup_branch):
    t = setup_branch["tables"]
    make_reservation(admin, guests=2, start="09:00", tables=[str(t["T3"].public_id)])  # 09:00-10:00
    make_reservation(admin, guests=4, start="12:00", tables=[str(t["T2"].public_id)])
    t["T1"].is_active = False
    t["T1"].save()

    stats = admin.get(f"{BASE}/stats/", {"at": at("09:30").isoformat()}).json()
    assert stats["is_now"] is False
    assert stats["tables"]["by_state"]["reserved"] == 1  # T3
    assert stats["tables"]["by_state"]["available"] == 1  # T2
    assert stats["tables"]["by_state"]["inactive"] == 1  # T1
    assert stats["tables"]["seating_capacity"] == 6
    assert stats["today"]["reservations"] == 2 and stats["today"]["covers"] == 6

    now_stats = admin.get(f"{BASE}/stats/").json()
    assert now_stats["is_now"] is True and now_stats["today"]["upcoming"] == 2


def test_timeline_shows_combined_reservation_on_each_table(frozen, admin, setup_branch):
    make_reservation(admin, guests=8)  # T1
    combo = make_reservation(admin, guests=6).json()  # T2 + T3
    data = admin.get(f"{BASE}/timeline/", {"date": TODAY.isoformat()}).json()
    rows = {r["code"]: r["items"] for r in data["tables"]}
    assert [i["reference"] for i in rows["T2"]] == [combo["reference"]]
    assert [i["reference"] for i in rows["T3"]] == [combo["reference"]]
    assert rows["T2"][0]["tables"] == ["T2", "T3"]
    assert data["window_start"].startswith("2026-12-01T09:00")


def test_table_list_filters_and_states(frozen, admin, setup_branch):
    make_reservation(admin, guests=8, start="12:00")
    listing = admin.get(
        f"{BASE}/tables/", {"at": at("12:15").isoformat(), "state": "reserved"}
    ).json()
    assert [t["code"] for t in listing["results"]] == ["T1"]
    assert listing["results"][0]["current_reservation"]["guest_count"] == 8
    search = admin.get(f"{BASE}/tables/", {"search": "t3"}).json()
    assert [t["code"] for t in search["results"]] == ["T3"]


def test_table_details(frozen, admin, setup_branch):
    t1 = setup_branch["tables"]["T1"]
    make_reservation(admin, guests=8)
    body = admin.get(f"{BASE}/tables/{t1.public_id}/").json()
    assert body["code"] == "T1" and len(body["upcoming"]) == 1 and body["day"]["items"]


# --- customer-facing booking (34) ------------------------------------------------------------


def test_public_booking_flow(frozen, api_client, setup_branch):
    branch = setup_branch["branch"]
    branches = api_client.get(f"{PUBLIC}/branches/").json()
    assert {b["slug"] for b in branches} == {"gloucestershire", "redhill"}

    avail = api_client.get(
        f"{PUBLIC}/branches/{branch.slug}/availability/", {"date": TODAY, "guests": 4}
    )
    slot = next(s for s in avail.json()["slots"] if s["available"])

    hold = api_client.post(
        f"{PUBLIC}/branches/{branch.slug}/holds/",
        {"start_at": slot["start_at"], "guest_count": 4},
        format="json",
    )
    assert hold.status_code == 201
    body = hold.json()
    # The backend picked the table; the guest never sees it.
    assert "tables" not in body

    confirm = api_client.post(
        f"{PUBLIC}/holds/{body['hold_id']}/confirm/",
        {
            "hold_token": body["hold_token"],
            "customer_name": "Priya",
            "customer_phone": "07700 900123",
            "customer_email": "priya@example.com",
        },
        format="json",
    )
    assert confirm.status_code == 200
    result = confirm.json()
    assert result["status"] == "confirmed" and result["reference"].startswith("R-")
    assert "tables" not in result
    assert "internal_notes" not in result and "combination" not in result


def test_public_booking_validation(frozen, api_client, setup_branch):
    slug = setup_branch["branch"].slug
    big = api_client.get(
        f"{PUBLIC}/branches/{slug}/availability/", {"date": TODAY, "guests": 9}
    ).json()
    assert big["group_booking_required"] is True
    response = api_client.post(
        f"{PUBLIC}/branches/{slug}/holds/",
        {"start_at": (at("08:00") - timedelta(hours=2)).isoformat(), "guest_count": 2},
        format="json",
    )
    assert response.status_code == 422 and response.json()["code"] == "too_soon"
    bad_phone = api_client.post(
        f"{PUBLIC}/holds/00000000-0000-0000-0000-000000000000/confirm/",
        {
            "hold_token": "x",
            "customer_name": "A",
            "customer_phone": "abc",
            "customer_email": "a@b.co",
        },
        format="json",
    )
    assert bad_phone.status_code == 400
    unknown = api_client.post(
        f"{PUBLIC}/holds/00000000-0000-0000-0000-000000000000/confirm/",
        {
            "hold_token": "x",
            "customer_name": "A",
            "customer_phone": "0770090012",
            "customer_email": "a@b.co",
        },
        format="json",
    )
    assert unknown.status_code == 404
    assert (
        api_client.get(
            f"{PUBLIC}/branches/nowhere/availability/", {"date": TODAY, "guests": 2}
        ).status_code
        == 404
    )


def test_public_api_is_rate_limited(frozen, api_client, setup_branch, settings):
    from django.core.cache import cache

    cache.clear()
    slug = setup_branch["branch"].slug
    codes = [
        api_client.post(f"{PUBLIC}/branches/{slug}/holds/", {}, format="json").status_code
        for _ in range(11)
    ]
    assert codes[-1] == 429


def test_unique_table_code_ignores_archived(frozen, admin, setup_branch):
    t3 = setup_branch["tables"]["T3"]
    admin.post(f"{BASE}/tables/{t3.public_id}/archive/")
    assert new_table(admin, setup_branch["section"], code="T3").status_code == 201
    assert RestaurantTable.objects.filter(code="T3").count() == 2


def test_public_api_accepts_idempotency_key_from_the_customer_website(api_client, settings, db):
    # The website runs on another origin; its browser must be allowed to send the key the
    # hold endpoint asks for, or no cross-origin booking could ever be made.
    settings.CORS_ALLOWED_ORIGINS = ["https://www.nala.example"]
    response = api_client.options(
        f"{PUBLIC}/branches/redhill/holds/",
        HTTP_ORIGIN="https://www.nala.example",
        HTTP_ACCESS_CONTROL_REQUEST_METHOD="POST",
        HTTP_ACCESS_CONTROL_REQUEST_HEADERS="content-type,idempotency-key",
    )
    assert response.status_code == 200
    allowed = response["access-control-allow-headers"]
    assert "idempotency-key" in allowed and "content-type" in allowed


def test_public_booking_emails_the_guest_once(
    frozen, api_client, setup_branch, django_capture_on_commit_callbacks
):
    from django.core import mail

    branch = setup_branch["branch"]
    branch.email = "restaurant@example.com"
    branch.save(update_fields=["email"])
    avail = api_client.get(
        f"{PUBLIC}/branches/{branch.slug}/availability/", {"date": TODAY, "guests": 2}
    )
    slot = next(s for s in avail.json()["slots"] if s["available"])
    body = api_client.post(
        f"{PUBLIC}/branches/{branch.slug}/holds/",
        {"start_at": slot["start_at"], "guest_count": 2},
        format="json",
    ).json()
    details = {
        "hold_token": body["hold_token"],
        "customer_name": "Priya Shah",
        "customer_phone": "07700 900123",
        "customer_email": "priya@example.com",
    }
    with django_capture_on_commit_callbacks(execute=True):
        first = api_client.post(
            f"{PUBLIC}/holds/{body['hold_id']}/confirm/", details, format="json"
        )
    with django_capture_on_commit_callbacks(execute=True):
        again = api_client.post(
            f"{PUBLIC}/holds/{body['hold_id']}/confirm/", details, format="json"
        )
    assert first.status_code == again.status_code == 200
    assert len(mail.outbox) == 2  # guest + restaurant; the repeated submit sends nothing
    email = next(m for m in mail.outbox if m.to == ["priya@example.com"])
    alert = next(m for m in mail.outbox if m.to == ["restaurant@example.com"])
    assert "New table booking" in alert.subject and alert.reply_to == ["priya@example.com"]
    assert "07700 900123" in alert.body and "Confirmed" in alert.body
    reference = first.json()["reference"]
    assert email.to == ["priya@example.com"]
    assert reference in email.subject and "Your table is booked" in email.subject
    assert "Priya" in email.body and reference in email.body and "Guests:    2" in email.body
    assert reference in email.alternatives[0][0]
