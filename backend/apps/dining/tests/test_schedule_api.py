"""HTTP tests for schedule administration, availability and authorization."""

from datetime import date

import pytest
from django.contrib.auth.models import Permission

from apps.dining.models import BookingRule, OperatingPeriod, ScheduleClosure
from apps.dining.tests.conftest import TODAY, at
from apps.dining.tests.test_api import BASE, PUBLIC, client_for

pytestmark = pytest.mark.django_db
SUNDAY = date(2026, 12, 6)


@pytest.fixture
def admin(api_client, admin_user, setup_branch):
    return client_for(api_client, admin_user, setup_branch["branch"])


def test_availability_returns_schedule_config_and_reasons(frozen, admin):
    r = admin.get(
        f"{BASE}/availability/", {"date": str(TODAY), "guests": 2, "duration_minutes": 60}
    )
    assert r.status_code == 200
    body = r.json()
    assert body["timezone"] == "Europe/London"
    assert body["periods"][0]["label"] == "09:00-23:00"
    assert body["allowed_durations"] == [30, 45, 60, 90, 120, 150]
    slot = body["slots"][0]
    assert slot["id"] == slot["start_at"] and slot["start_at"].endswith("+00:00")
    assert {"reason", "reason_text", "release_at", "rule_name"} <= set(slot)


def test_unavailable_duration_is_rejected_on_create(frozen, admin):
    r = admin.post(
        f"{BASE}/reservations/",
        {
            "guest_count": 2,
            "start_at": at("12:00").isoformat(),
            "duration_minutes": 50,
            "source": "phone",
            "customer_name": "A",
            "customer_phone": "+441234567890",
        },
        format="json",
    )
    assert r.status_code == 422 and r.json()["code"] == "invalid_duration"


def test_weekly_hours_dry_run_then_conflict(frozen, admin, setup_branch):
    admin.post(
        f"{BASE}/reservations/",
        {
            "guest_count": 2,
            "start_at": at("20:00", SUNDAY).isoformat(),
            "source": "phone",
            "customer_name": "Late",
            "customer_phone": "+441234567890",
        },
        format="json",
    )
    periods = [
        {"weekday": wd, "opens_at": "09:00", "closes_at": "16:00" if wd == 6 else "23:00"}
        for wd in range(7)
    ]
    dry = admin.put(f"{BASE}/hours/", {"periods": periods, "dry_run": True}, format="json")
    assert dry.status_code == 200 and dry.json()["conflict_count"] == 1
    assert dry.json()["conflicts"][0]["customer_name"] == "Late"
    real = admin.put(f"{BASE}/hours/", {"periods": periods}, format="json")
    assert real.status_code == 409 and real.json()["code"] == "schedule_conflicts"
    assert (
        OperatingPeriod.objects.get(branch=setup_branch["branch"], weekday=6).closes_at.hour == 23
    )


def test_calendar_override_and_day_detail(frozen, admin):
    r = admin.post(
        f"{BASE}/calendar/overrides/",
        {"action": "holiday", "scope": "date", "dates": ["2026-12-25"], "note": "Christmas"},
        format="json",
    )
    assert r.status_code == 200 and r.json()["applied"]
    cal = admin.get(f"{BASE}/calendar/", {"from": "2026-12-01", "to": "2026-12-31"}).json()
    xmas = next(d for d in cal["days"] if d["date"] == "2026-12-25")
    assert xmas["closed"] and xmas["source"] == "holiday" and xmas["note"] == "Christmas"
    day = admin.get(f"{BASE}/calendar/day/", {"date": "2026-12-25"}).json()
    assert day["source"] == "holiday" and day["special_days"][0]["kind"] == "holiday"


def test_closures_endpoint_creates_range_and_cancels(frozen, admin, setup_branch):
    r = admin.post(
        f"{BASE}/closures/",
        {
            "kind": "partial_closure",
            "scope": "range",
            "start_date": "2026-12-02",
            "end_date": "2026-12-04",
            "start_time": "13:00",
            "end_time": "14:00",
            "reason": "Private event",
        },
        format="json",
    )
    assert r.status_code == 201 and len(r.json()["closures"]) == 3
    closure_id = r.json()["closures"][0]["id"]
    assert admin.post(f"{BASE}/closures/{closure_id}/cancel/").status_code == 200
    assert ScheduleClosure.objects.filter(cancelled_at__isnull=True).count() == 2


def test_booking_rule_crud_and_conflict(frozen, admin):
    payload = {
        "name": "Dinner",
        "weekdays": [4, 5],
        "start_time": "16:00",
        "end_time": "22:00",
        "slot_interval_minutes": 30,
        "dining_duration_minutes": 120,
        "allowed_durations": [90, 120],
    }
    r = admin.post(f"{BASE}/booking-rules/", payload, format="json")
    assert r.status_code == 201, r.json()
    rule_id = r.json()["id"]
    clash = admin.post(
        f"{BASE}/booking-rules/", {**payload, "name": "Late", "weekdays": [5]}, format="json"
    )
    assert clash.status_code == 422 and clash.json()["code"] == "conflicting_rules"
    off = admin.patch(f"{BASE}/booking-rules/{rule_id}/", {"is_active": False}, format="json")
    assert off.status_code == 200 and not off.json()["is_active"]
    assert admin.delete(f"{BASE}/booking-rules/{rule_id}/").status_code == 204
    assert not BookingRule.objects.exists()


def test_settings_preview_does_not_save(frozen, admin, setup_branch):
    r = admin.post(
        f"{BASE}/settings/preview/",
        {"date": str(TODAY), "slot_interval_minutes": 15, "duration_minutes": 60},
        format="json",
    )
    assert r.status_code == 200
    assert [s["start_at"][11:16] for s in r.json()["slots"][:2]] == ["09:00", "09:15"]
    setup_branch["settings"].refresh_from_db()
    assert setup_branch["settings"].slot_interval_minutes == 30
    bad = admin.post(
        f"{BASE}/settings/preview/",
        {"date": str(TODAY), "allowed_durations": [45]},
        format="json",
    )
    assert bad.status_code == 422


def test_settings_patch_validates_durations(frozen, admin):
    r = admin.patch(
        f"{BASE}/settings/",
        {"min_duration_minutes": 30, "max_duration_minutes": 90, "allowed_durations": [30, 120]},
        format="json",
    )
    assert r.status_code == 422 and r.json()["code"] == "invalid_settings"
    ok = admin.patch(f"{BASE}/settings/", {"gap_optimization_enabled": False}, format="json")
    assert ok.status_code == 200 and ok.json()["walk_in_slot_selection"] == "manual"


def test_schedule_changes_require_permission(
    frozen, api_client, django_user_model, setup_branch, monkeypatch
):
    from apps.branches.models import BranchQuerySet

    monkeypatch.setattr(BranchQuerySet, "accessible_to", lambda self, user: self.active())
    staff = django_user_model.objects.create_user(
        email="host@n.test", password="p-pass-123", is_staff=True
    )
    staff.user_permissions.add(
        Permission.objects.get(codename="view_tables"),
        Permission.objects.get(codename="view_reservations"),
    )
    client = client_for(api_client, staff, setup_branch["branch"])
    assert client.get(f"{BASE}/calendar/").status_code == 200
    assert client.get(f"{BASE}/booking-rules/").status_code == 200
    denied = [
        client.post(
            f"{BASE}/calendar/overrides/",
            {"action": "close", "scope": "date", "dates": [str(TODAY)]},
            format="json",
        ),
        client.post(
            f"{BASE}/booking-rules/",
            {"name": "X", "start_time": "10:00", "end_time": "11:00"},
            format="json",
        ),
        client.put(f"{BASE}/hours/", {"periods": []}, format="json"),
        client.patch(f"{BASE}/settings/", {"slot_interval_minutes": 15}, format="json"),
    ]
    assert [r.status_code for r in denied] == [403, 403, 403, 403]


def test_schedule_endpoints_are_branch_isolated(
    frozen, api_client, admin_user, branches, setup_branch
):
    other = branches["GLO"]
    rule = BookingRule.objects.create(
        branch=other, name="Other", start_time="10:00", end_time="11:00"
    )
    client = client_for(api_client, admin_user, setup_branch["branch"])
    assert (
        client.patch(f"{BASE}/booking-rules/{rule.id}/", {"name": "x"}, format="json").status_code
        == 404
    )
    assert client.delete(f"{BASE}/booking-rules/{rule.id}/").status_code == 404
    assert client.get(f"{BASE}/booking-rules/").json() == []


def test_public_availability_hides_internal_details(frozen, api_client, setup_branch):
    BookingRule.objects.create(
        branch=setup_branch["branch"], name="Secret rule", start_time="10:00", end_time="12:00"
    )
    r = api_client.get(
        f"{PUBLIC}/branches/redhill/availability/", {"date": str(TODAY), "guests": 2}
    )
    assert r.status_code == 200
    body = r.json()
    assert "Secret rule" not in str(body)
    assert all("rule_name" not in s for s in body["slots"])


def test_timeline_exposes_gaps_and_closures(frozen, admin, setup_branch):
    ScheduleClosure.objects.create(
        branch=setup_branch["branch"],
        kind="partial_closure",
        starts_at=at("15:00"),
        ends_at=at("16:00"),
    )
    body = admin.get(f"{BASE}/timeline/", {"date": str(TODAY)}).json()
    assert body["closures"][0]["label"] == "15:00-16:00"
    gaps = body["tables"][0]["gaps"]
    assert gaps and gaps[0]["usable"]
    closure = (at("15:00"), at("16:00"))
    from datetime import datetime

    for g in gaps:
        start, end = datetime.fromisoformat(g["start_at"]), datetime.fromisoformat(g["end_at"])
        assert not (start < closure[1] and end > closure[0])  # no gap inside the closure


def test_stats_separate_now_from_future(frozen, admin):
    admin.post(
        f"{BASE}/reservations/",
        {"guest_count": 2, "start_at": at("09:00").isoformat(), "source": "walk_in"},
        format="json",
    )
    body = admin.get(f"{BASE}/stats/").json()
    assert body["tables"]["by_state"]["available"] >= 2  # future booking ≠ unavailable now
    assert body["today"]["walk_ins"] == 1
    assert body["upcoming_window"]["reservations"] == 1
    assert body["today"]["booking_opportunities"] > 0
