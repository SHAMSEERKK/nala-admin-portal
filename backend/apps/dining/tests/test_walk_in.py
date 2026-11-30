"""Walk-in booking: optional guest details, manual slot selection, seat now vs confirm,
conflicts with online bookings, occupancy (early seat, extend, overrun, cleaning) and
branch time zones including UK DST changes."""

from datetime import UTC, date, datetime, time, timedelta
from zoneinfo import ZoneInfo

import pytest
from freezegun import freeze_time

from apps.branches.models import Branch
from apps.core.exceptions import BusinessRuleViolation, ConflictError
from apps.dining.models import (
    AllocationStrategy,
    OperatingPeriod,
    Reservation,
    ReservationStatus,
)
from apps.dining.services import overview
from apps.dining.services import reservations as svc
from apps.dining.services.slots import generate_slots
from apps.dining.tests.conftest import at, table_codes
from apps.dining.tests.test_api import BASE, client_for

S = ReservationStatus
LONDON = ZoneInfo("Europe/London")


def walk_in(admin, start="14:00", guests=4, **extra):
    payload = {"source": "walk_in", "guest_count": guests, "start_at": at(start).isoformat()}
    payload.update(extra)
    return admin.post(f"{BASE}/reservations/", payload, format="json")


def book(branch, guests, start, source="admin", **kw):
    res, _ = svc.create_reservation(branch, guests=guests, start=start, source=source, **kw)
    return res


@pytest.fixture
def admin(api_client, admin_user, setup_branch):
    return client_for(api_client, admin_user, setup_branch["branch"])


# --- optional customer information ----------------------------------------------------------


def test_walk_in_without_any_guest_details_stores_nulls(frozen, admin, admin_user):
    response = walk_in(admin)
    assert response.status_code == 201, response.json()
    body = response.json()
    assert body["source"] == "walk_in"
    assert body["status"] == "confirmed"  # a later slot: booked, not seated
    assert body["customer_name"] is None
    assert body["customer_phone"] is None
    assert body["customer_email"] is None
    assert body["created_by"] == admin_user.get_full_name()
    assert body["reference"].startswith("R-")
    assert body["start_at"].startswith("2026-12-01T14:00")
    assert body["end_at"].startswith("2026-12-01T15:00")


@pytest.mark.parametrize(
    "details",
    [
        {"customer_phone": "07700 900123", "customer_email": "a@example.com"},  # no name
        {"customer_name": "Sam", "customer_email": "a@example.com"},  # no phone
        {"customer_name": "Sam", "customer_phone": "07700 900123"},  # no email
        {"customer_name": "", "customer_phone": "", "customer_email": ""},  # all blank
        {"customer_name": None, "customer_phone": None, "customer_email": None},
    ],
)
def test_walk_in_accepts_any_missing_detail(frozen, admin, details):
    response = walk_in(admin, **details)
    assert response.status_code == 201, response.json()
    res = Reservation.objects.get(reference=response.json()["reference"])
    for field in ("customer_name", "customer_phone", "customer_email"):
        given = (details.get(field) or "").strip()
        assert getattr(res, field) == (given or None)  # never "" or a placeholder


def test_optional_details_are_validated_when_given(frozen, admin):
    response = walk_in(admin, customer_phone="call me", customer_email="not-an-email")
    assert response.status_code == 400
    errors = response.json()
    assert "customer_phone" in errors and "customer_email" in errors
    assert Reservation.objects.count() == 0


def test_valid_details_are_trimmed_and_stored(frozen, admin):
    response = walk_in(admin, customer_name="  Sam Lee ", customer_phone="+44 7700 900123")
    assert response.status_code == 201
    assert response.json()["customer_name"] == "Sam Lee"
    assert response.json()["customer_phone"] == "+44 7700 900123"


def test_phone_bookings_still_require_a_name(frozen, admin):
    response = admin.post(
        f"{BASE}/reservations/",
        {"source": "phone", "guest_count": 2, "start_at": at("14:00").isoformat()},
        format="json",
    )
    assert response.status_code == 400
    assert "customer_name" in response.json()


# --- mandatory fields and manual slot selection ---------------------------------------------


def test_guest_count_is_required(frozen, admin):
    response = admin.post(
        f"{BASE}/reservations/",
        {"source": "walk_in", "start_at": at("14:00").isoformat()},
        format="json",
    )
    assert response.status_code == 400
    assert "guest_count" in response.json()


def test_time_slot_is_required_never_defaulted_to_now(frozen, admin):
    response = admin.post(
        f"{BASE}/reservations/", {"source": "walk_in", "guest_count": 2}, format="json"
    )
    assert response.status_code == 400
    assert response.json()["start_at"] == ["Select a time slot."]
    assert Reservation.objects.count() == 0


def test_time_off_the_slot_grid_is_rejected(frozen, admin):
    response = walk_in(admin, start="14:10")
    assert response.status_code == 422
    assert response.json()["code"] == "invalid_slot"


def test_slot_outside_opening_hours_is_rejected(frozen, admin):
    response = walk_in(admin, start="22:30")  # would end 23:30, branch closes 23:00
    assert response.status_code == 422
    assert response.json()["code"] == "outside_hours"


def test_finished_slot_is_rejected(frozen, admin, admin_user, setup_branch):
    frozen.move_to(at("13:10"))
    client_for(admin, admin_user, setup_branch["branch"])
    response = walk_in(admin, start="12:30")
    assert response.status_code == 422
    assert response.json()["code"] == "too_soon"


def test_walk_in_slots_keep_current_slot_selectable(frozen, admin, admin_user, setup_branch):
    frozen.move_to(at("13:10"))
    client_for(admin, admin_user, setup_branch["branch"])
    response = admin.get(f"{BASE}/slots/", {"date": "2026-12-01", "guests": 2, "walk_in": "true"})
    assert response.status_code == 200
    body = response.json()
    by_start = {datetime.fromisoformat(s["start_at"]): s for s in body["slots"]}
    assert by_start[at("12:30")]["state"] == "passed"
    current = by_start[at("13:00")]
    assert current["available"] and current["seatable_now"]
    assert by_start[at("13:30")]["seatable_now"]  # early seating, within one interval
    assert not by_start[at("15:00")]["seatable_now"]
    assert current["label"] == "13:00-14:00"
    assert body["timezone"] == "Europe/London"
    assert body["cleaning_buffer_minutes"] == 0
    # Regular (phone) bookings can't start in the past.
    regular = admin.get(f"{BASE}/slots/", {"date": "2026-12-01", "guests": 2}).json()
    assert {datetime.fromisoformat(s["start_at"]): s for s in regular["slots"]}[at("13:00")][
        "state"
    ] == "passed"


def test_slots_reflect_guest_count_and_existing_bookings(frozen, setup_branch):
    branch = setup_branch["branch"]
    book(branch, 8, at("14:00"))  # T1 taken; 8 guests can't be seated anywhere else
    slots = {
        datetime.fromisoformat(s["start_at"]): s
        for s in generate_slots(branch, date(2026, 12, 1), 8, online=False, walk_in=True)["slots"]
    }
    assert not slots[at("14:00")]["available"]
    assert slots[at("15:00")]["available"]
    small = generate_slots(branch, date(2026, 12, 1), 2, online=False, walk_in=True)["slots"]
    assert {datetime.fromisoformat(s["start_at"]): s for s in small}[at("14:00")]["available"]


# --- confirm & seat vs confirm booking ------------------------------------------------------


def test_seat_now_checks_in_for_current_slot(frozen, admin, admin_user, setup_branch):
    frozen.move_to(at("13:10"))
    client_for(admin, admin_user, setup_branch["branch"])
    response = walk_in(admin, start="13:00", seat_now=True)
    assert response.status_code == 201
    body = response.json()
    assert body["status"] == "checked_in"
    assert datetime.fromisoformat(body["checked_in_at"]) == at("13:10")
    assert datetime.fromisoformat(body["start_at"]) == at("13:00")


def test_seat_now_refused_for_a_future_slot(frozen, admin):
    response = walk_in(admin, start="14:00", seat_now=True)  # now is 08:00
    assert response.status_code == 422
    assert response.json()["code"] == "seat_now_not_current"
    assert Reservation.objects.count() == 0


def test_future_walk_in_is_confirmed_not_occupying_now(frozen, admin, setup_branch):
    response = walk_in(admin, start="14:00")
    assert response.json()["status"] == "confirmed"
    states = overview.table_states(setup_branch["branch"], at("13:00"))
    t2 = setup_branch["tables"]["T2"]
    assert states[t2.id].state == "available"
    assert overview.table_states(setup_branch["branch"], at("14:10"))[t2.id].state == "reserved"


def test_seat_early_occupies_table_from_now(frozen, setup_branch):
    branch = setup_branch["branch"]
    frozen.move_to(at("13:40"))
    res = book(branch, 4, at("14:00"), source="walk_in", seat_now=True)
    row = res.table_assignments.get(is_active=True)
    assert row.blocked_range.lower == at("13:40")
    assert overview.table_states(branch, at("13:45"))[row.table_id].state == "occupied"


# --- online conflict prevention (cleaning buffer) -------------------------------------------


def test_walk_in_blocks_its_table_for_online_and_staff_bookings(frozen, admin, setup_branch):
    branch, tables = setup_branch["branch"], setup_branch["tables"]
    setup_branch["settings"].cleaning_buffer_minutes = 15
    setup_branch["settings"].save()
    response = walk_in(admin, start="13:00", tables=[str(tables["T2"].public_id)])
    assert response.status_code == 201
    # Online customers: T2 and the T2+T3 combination are out until 14:15.
    hold, _ = svc.create_hold(branch, guests=4, start=at("14:00"))
    assert table_codes(hold) == ["T1"]
    # Staff can't put another walk-in on T2 at 14:00 (buffer), but can at 14:30.
    clash = walk_in(admin, start="14:00", tables=[str(tables["T2"].public_id)])
    assert clash.status_code == 409 and clash.json()["code"] == "table_unavailable"
    assert walk_in(admin, start="14:30", tables=[str(tables["T2"].public_id)]).status_code == 201
    # Other tables stay available.
    assert table_codes(book(branch, 2, at("13:00"))) == ["T3"]


def test_combination_is_unavailable_when_member_is_booked(frozen, setup_branch):
    branch = setup_branch["branch"]
    book(branch, 2, at("13:00"), source="walk_in", table_ids=[setup_branch["tables"]["T3"].id])
    book(branch, 8, at("13:00"))  # T1
    with pytest.raises(ConflictError) as exc:
        svc.create_hold(branch, guests=6, start=at("13:00"))  # T2+T3 would need T3
    assert exc.value.code == "no_availability"


def test_table_availability_explains_why_tables_are_unavailable(frozen, admin, setup_branch):
    setup_branch["settings"].cleaning_buffer_minutes = 15
    setup_branch["settings"].save()
    walk_in(admin, start="13:00", tables=[str(setup_branch["tables"]["T2"].public_id)])
    body = admin.get(
        f"{BASE}/availability/tables/", {"start_at": at("13:30").isoformat(), "guests": 6}
    ).json()
    by_code = {t["code"]: t for t in body["tables"]}
    assert by_code["T2"]["free"] is False
    assert "Booked 13:00-14:15" in by_code["T2"]["reason"]
    assert by_code["T3"]["reason"] == "Too small: seats up to 2"
    assert by_code["T1"]["reason"] is None and by_code["T1"]["fits"]
    assert body["suggested"]["codes"] == ["T1"]
    assert body["release_at"].startswith("2026-12-01T14:45")


def test_table_availability_shows_next_booking(frozen, admin, setup_branch):
    walk_in(admin, start="15:00", tables=[str(setup_branch["tables"]["T2"].public_id)])
    body = admin.get(
        f"{BASE}/availability/tables/", {"start_at": at("13:00").isoformat(), "guests": 4}
    ).json()
    t2 = next(t for t in body["tables"] if t["code"] == "T2")
    assert t2["free"] and t2["next_booking"]["start_at"].startswith("2026-12-01T15:00")


@pytest.mark.parametrize(
    ("strategy", "expected"),
    [
        (AllocationStrategy.SINGLE_TABLE_PRIORITY, ["T1"]),
        (AllocationStrategy.MINIMUM_WASTED_SEATS, ["T2", "T3"]),
    ],
)
def test_walk_in_automatic_allocation_strategies(frozen, admin, setup_branch, strategy, expected):
    setup_branch["settings"].allocation_strategy = strategy
    setup_branch["settings"].save()
    suggested = admin.get(
        f"{BASE}/availability/tables/", {"start_at": at("14:00").isoformat(), "guests": 6}
    ).json()["suggested"]
    assert sorted(suggested["codes"]) == expected
    response = walk_in(admin, guests=6)
    assert sorted(t["code"] for t in response.json()["tables"]) == expected


def test_manual_allocation_rejects_too_small_table(frozen, admin, setup_branch):
    response = walk_in(admin, guests=4, tables=[str(setup_branch["tables"]["T3"].public_id)])
    assert response.status_code == 422
    assert response.json()["code"] == "invalid_tables"


def test_no_table_available_returns_conflict_with_alternatives(frozen, admin, setup_branch):
    assert walk_in(admin, guests=8).status_code == 201
    response = walk_in(admin, guests=8)
    assert response.status_code == 409
    assert response.json()["code"] == "no_availability"
    assert response.json()["alternatives"]


def test_walk_in_cannot_be_overbooked(frozen, admin):
    response = walk_in(admin, allow_overbook=True)
    assert response.status_code == 400


def test_duplicate_submission_returns_the_same_booking(frozen, admin):
    first = admin.post(
        f"{BASE}/reservations/",
        {"source": "walk_in", "guest_count": 2, "start_at": at("14:00").isoformat()},
        format="json",
        HTTP_IDEMPOTENCY_KEY="walkin-123",
    )
    second = admin.post(
        f"{BASE}/reservations/",
        {"source": "walk_in", "guest_count": 2, "start_at": at("14:00").isoformat()},
        format="json",
        HTTP_IDEMPOTENCY_KEY="walkin-123",
    )
    assert first.status_code == 201 and second.status_code == 200
    assert first.json()["id"] == second.json()["id"]
    assert Reservation.objects.count() == 1


# --- occupancy: overrun, extend, complete, cleaning -----------------------------------------


def test_overrun_stays_occupied_and_flags_next_booking(frozen, setup_branch):
    branch, t2 = setup_branch["branch"], setup_branch["tables"]["T2"]
    seated = book(branch, 4, at("12:00"), table_ids=[t2.id])
    book(branch, 4, at("13:00"), table_ids=[t2.id])
    frozen.move_to(at("12:00"))
    svc.check_in(seated, None)
    frozen.move_to(at("13:05"))  # five minutes past the scheduled end, still seated
    state = overview.table_states(branch, at("13:05"))[t2.id]
    assert state.state == "occupied" and state.overrun
    assert state.current.pk == seated.pk
    assert state.next_conflict
    with pytest.raises(ConflictError):  # no new booking onto the occupied table
        book(branch, 4, at("13:30"), table_ids=[t2.id])


def test_extend_booking_on_free_table(frozen, setup_branch):
    branch = setup_branch["branch"]
    res = book(branch, 4, at("12:00"))
    frozen.move_to(at("12:00"))
    svc.check_in(res, None)
    svc.extend(res, None, 30)
    res.refresh_from_db()
    assert res.end_at == at("13:30")
    assert res.events.filter(event_type="extended").exists()


def test_extend_refused_when_next_booking_needs_table(frozen, setup_branch):
    branch, t2 = setup_branch["branch"], setup_branch["tables"]["T2"]
    res = book(branch, 4, at("12:00"), table_ids=[t2.id])
    book(branch, 4, at("13:00"), table_ids=[t2.id])
    with pytest.raises(ConflictError) as exc:
        svc.extend(res, None, 30)
    assert exc.value.code == "table_unavailable"
    res.refresh_from_db()
    assert res.end_at == at("13:00")  # unchanged


def test_extend_via_api_validates_minutes(frozen, admin, setup_branch):
    body = walk_in(admin).json()
    bad = admin.post(f"{BASE}/reservations/{body['id']}/extend/", {"minutes": 0}, format="json")
    assert bad.status_code == 400
    ok = admin.post(f"{BASE}/reservations/{body['id']}/extend/", {"minutes": 30}, format="json")
    assert ok.status_code == 200 and ok.json()["end_at"].startswith("2026-12-01T15:30")


def test_complete_then_cleaning_releases_table_early(frozen, setup_branch):
    branch, t2 = setup_branch["branch"], setup_branch["tables"]["T2"]
    setup_branch["settings"].cleaning_buffer_minutes = 30
    setup_branch["settings"].save()
    res = book(branch, 4, at("12:00"), table_ids=[t2.id])
    frozen.move_to(at("12:00"))
    svc.check_in(res, None)
    frozen.move_to(at("12:40"))
    svc.complete(res, None)
    res.refresh_from_db()
    assert res.completed_at == at("12:40") and res.end_at == at("13:00")  # schedule kept
    state = overview.table_states(branch, at("12:45"))[t2.id]
    assert state.state == "cleaning" and state.cleaning.pk == res.pk
    with pytest.raises(ConflictError):
        book(branch, 4, at("12:50"), table_ids=[t2.id])  # still cleaning until 13:10
    frozen.move_to(at("12:50"))
    svc.mark_cleaned(res, None)
    res.refresh_from_db()
    assert res.cleaning_completed_at == at("12:50")
    assert overview.table_states(branch, at("12:50"))[t2.id].state == "available"
    assert table_codes(book(branch, 4, at("13:00"), table_ids=[t2.id])) == ["T2"]


def test_cleaning_done_requires_completed_reservation(frozen, setup_branch):
    res = book(setup_branch["branch"], 4, at("12:00"))
    with pytest.raises(ConflictError):
        svc.mark_cleaned(res, None)


def test_early_check_in_refused_when_table_still_busy(frozen, setup_branch):
    branch, t2 = setup_branch["branch"], setup_branch["tables"]["T2"]
    book(branch, 4, at("11:00"), table_ids=[t2.id])
    later = book(branch, 4, at("12:00"), table_ids=[t2.id])
    frozen.move_to(at("11:40"))
    with pytest.raises(ConflictError) as exc:
        svc.check_in(later, None)
    assert exc.value.code == "table_unavailable"
    later.refresh_from_db()
    assert later.status == S.CONFIRMED  # nothing changed


# --- time zones and daylight saving ---------------------------------------------------------


def _overnight_hours(branch, opens=time(18), closes=time(3)):
    OperatingPeriod.objects.filter(branch=branch).delete()
    for wd in range(7):
        OperatingPeriod.objects.create(branch=branch, weekday=wd, opens_at=opens, closes_at=closes)


def _assert_real_hour_slots(slots, tz):
    starts = [datetime.fromisoformat(s["start_at"]) for s in slots]
    assert starts == sorted(starts) and len(set(starts)) == len(starts)
    for s in slots:
        start, end = datetime.fromisoformat(s["start_at"]), datetime.fromisoformat(s["end_at"])
        assert (end.astimezone(UTC) - start.astimezone(UTC)) == timedelta(minutes=60)
        local = start.astimezone(tz)
        # Round-trips: every slot is a real, unambiguous instant.
        assert local.astimezone(UTC) == start.astimezone(UTC)


def test_uk_spring_forward_slots_are_real_hours(setup_branch):
    branch = setup_branch["branch"]
    _overnight_hours(branch)
    with freeze_time(datetime(2027, 3, 20, 12, tzinfo=UTC)):
        data = generate_slots(branch, date(2027, 3, 27), 2, online=False)
    slots = data["slots"]
    _assert_real_hour_slots(slots, LONDON)
    local_times = [datetime.fromisoformat(s["start_at"]).astimezone(LONDON) for s in slots]
    assert not any(t.hour == 1 and t.date() == date(2027, 3, 28) for t in local_times)
    # Closing is 03:00 BST (= 02:00 UTC); the last 60-minute slot starts 01:00 UTC.
    assert datetime.fromisoformat(slots[-1]["end_at"]) == datetime(2027, 3, 28, 2, tzinfo=UTC)
    assert datetime.fromisoformat(slots[0]["start_at"]) == datetime(2027, 3, 27, 18, tzinfo=UTC)


def test_uk_fall_back_slots_are_real_hours(setup_branch):
    branch = setup_branch["branch"]
    _overnight_hours(branch)
    with freeze_time(datetime(2027, 10, 25, 12, tzinfo=UTC)):
        slots = generate_slots(branch, date(2027, 10, 30), 2, online=False)["slots"]
    _assert_real_hour_slots(slots, LONDON)
    # 18:00 BST = 17:00 UTC opening; 03:00 GMT = 03:00 UTC closing (one extra real hour).
    assert datetime.fromisoformat(slots[0]["start_at"]) == datetime(2027, 10, 30, 17, tzinfo=UTC)
    assert datetime.fromisoformat(slots[-1]["end_at"]) == datetime(2027, 10, 31, 3, tzinfo=UTC)


def test_booking_across_dst_change_lasts_real_duration(setup_branch):
    branch = setup_branch["branch"]
    _overnight_hours(branch)
    with freeze_time(datetime(2027, 3, 20, 12, tzinfo=UTC)):
        start = datetime(2027, 3, 28, 0, 30, tzinfo=UTC)  # 00:30 GMT, ends 02:30 BST
        res = book(branch, 2, start, source="walk_in")
    assert res.end_at - res.start_at == timedelta(minutes=60)
    assert res.service_date == date(2027, 3, 27)


def test_branch_in_another_time_zone_uses_its_own_hours(frozen, setup_branch):
    branch = setup_branch["branch"]
    Branch.objects.filter(pk=branch.pk).update(timezone="Asia/Kolkata")
    branch.refresh_from_db()
    slots = generate_slots(branch, date(2026, 12, 2), 2, online=False, walk_in=True)["slots"]
    first = datetime.fromisoformat(slots[0]["start_at"])
    kolkata = ZoneInfo("Asia/Kolkata")
    assert first.astimezone(kolkata).time() == time(9)  # 09:00 IST
    assert first.astimezone(UTC) == datetime(2026, 12, 2, 3, 30, tzinfo=UTC)
    assert slots[0]["label"] == "09:00-10:00"
    # Server "now" is 08:00 London = 13:30 IST on 1 Dec: today's earlier slots are over.
    today = generate_slots(branch, date(2026, 12, 1), 2, online=False, walk_in=True)["slots"]
    open_today = [s for s in today if s["state"] != "passed"]
    assert datetime.fromisoformat(open_today[0]["start_at"]).astimezone(kolkata).time() == time(
        13, 30
    )


def test_invalid_branch_time_zone_gives_clear_error(frozen, admin, setup_branch):
    Branch.objects.filter(pk=setup_branch["branch"].pk).update(timezone="Mars/Olympus")
    response = admin.get(f"{BASE}/slots/", {"date": "2026-12-01", "guests": 2, "walk_in": "true"})
    assert response.status_code == 422
    assert response.json()["code"] == "invalid_branch_timezone"


# --- branch isolation ---------------------------------------------------------------------


def test_walk_in_cannot_use_another_branchs_table(frozen, admin, branches, setup_branch):
    other = branches["GLO"]
    from apps.dining.models import RestaurantTable, TableSection

    section = TableSection.objects.create(branch=other, name="Other")
    foreign = RestaurantTable.objects.create(
        branch=other, section=section, code="X1", max_capacity=4
    )
    response = walk_in(admin, tables=[str(foreign.public_id)])
    assert response.status_code in (400, 404)
    assert Reservation.objects.count() == 0


def test_walk_ins_are_branch_scoped(frozen, admin, admin_user, branches, setup_branch):
    body = walk_in(admin).json()
    client_for(admin, admin_user, branches["GLO"])
    assert admin.get(f"{BASE}/reservations/{body['id']}/").status_code == 404
    assert admin.get(f"{BASE}/reservations/").json()["count"] == 0


def test_rule_violation_never_leaves_partial_rows(frozen, setup_branch):
    branch = setup_branch["branch"]
    with pytest.raises(BusinessRuleViolation):
        book(branch, 2, at("14:10"), source="walk_in")
    assert Reservation.objects.count() == 0
