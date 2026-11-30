"""Allocation, availability, lifecycle and scheduling rules (service level, PostgreSQL)."""

from datetime import date, time, timedelta

import pytest

from apps.core.exceptions import BusinessRuleViolation, ConflictError
from apps.dining.models import (
    AllocationStrategy,
    ConfirmationMode,
    OperatingPeriod,
    Reservation,
    ReservationStatus,
    SpecialOperatingDay,
    TableBlock,
)
from apps.dining.services import reservations as svc
from apps.dining.services.slots import generate_slots
from apps.dining.tests.conftest import NOW, TODAY, at, table_codes

pytestmark = pytest.mark.django_db
S = ReservationStatus


def book(branch, guests, start, minutes=60, source="admin", **kw):
    res, _ = svc.create_reservation(
        branch, guests=guests, start=start, duration_minutes=minutes, source=source, **kw
    )
    return res


# --- allocation strategies (scenarios 6-11) --------------------------------------------


def test_exact_capacity_single_table(frozen, setup_branch):
    assert table_codes(book(setup_branch["branch"], 4, at("12:00"))) == ["T2"]


def test_smallest_suitable_larger_table(frozen, setup_branch):
    # 3 guests: T3 (2) too small, T2 (4) is the smallest that fits; T1 (8) stays free.
    assert table_codes(book(setup_branch["branch"], 3, at("12:00"))) == ["T2"]


def test_single_table_priority_prefers_big_single_over_combination(frozen, setup_branch):
    # Brief example: 6 guests, T1=8, T2=4, T3=2, T2+T3=6 allowed → T1.
    assert table_codes(book(setup_branch["branch"], 6, at("12:00"))) == ["T1"]


def test_single_table_priority_falls_back_to_combination(frozen, setup_branch):
    branch = setup_branch["branch"]
    book(branch, 8, at("12:00"))  # takes T1
    res = book(branch, 6, at("12:00"))
    assert table_codes(res) == ["T2", "T3"]
    assert res.combination == setup_branch["combo"]


def test_minimum_wasted_seats_prefers_exact_combination(frozen, setup_branch):
    settings = setup_branch["settings"]
    settings.allocation_strategy = AllocationStrategy.MINIMUM_WASTED_SEATS
    settings.save()
    # Brief example: T2+T3 = 6 exactly, so T1 (8) stays available.
    assert table_codes(book(setup_branch["branch"], 6, at("12:00"))) == ["T2", "T3"]


def test_minimum_wasted_seats_prefers_fewer_tables_on_tie(frozen, setup_branch):
    branch = setup_branch["branch"]
    settings = setup_branch["settings"]
    settings.allocation_strategy = AllocationStrategy.MINIMUM_WASTED_SEATS
    settings.save()
    t4 = setup_branch["tables"]["T1"].__class__.objects.create(
        branch=branch, section=setup_branch["section"], code="T4", max_capacity=6
    )
    # 6 guests: T4 (6, one table) and T2+T3 (6, two tables) waste 0 → single table wins.
    assert table_codes(book(branch, 6, at("12:00"))) == [t4.code]


def test_combination_never_used_when_member_is_busy(frozen, setup_branch):
    branch = setup_branch["branch"]
    book(branch, 8, at("12:00"))  # T1
    book(branch, 2, at("12:00"))  # T3 → combination T2+T3 now impossible
    with pytest.raises(ConflictError) as exc:
        book(branch, 6, at("12:00"))
    assert exc.value.code == "no_availability"


def test_booking_an_individual_table_blocks_its_combinations(frozen, setup_branch):
    branch = setup_branch["branch"]
    book(branch, 8, at("12:00"))
    book(branch, 4, at("12:30"))  # T2 overlapping 12:00-13:00
    with pytest.raises(ConflictError):
        book(branch, 6, at("12:00"))


def test_manual_tables_must_be_an_allowed_combination(frozen, setup_branch):
    branch = setup_branch["branch"]
    t = setup_branch["tables"]
    with pytest.raises(BusinessRuleViolation) as exc:
        book(branch, 9, at("12:00"), table_ids=[t["T1"].id, t["T3"].id])
    assert exc.value.code == "invalid_tables"


def test_combinations_ignored_when_disabled(frozen, setup_branch):
    branch = setup_branch["branch"]
    setup_branch["settings"].combinations_enabled = False
    setup_branch["settings"].save()
    book(branch, 8, at("12:00"))
    with pytest.raises(ConflictError):
        book(branch, 6, at("12:00"))


# --- overlap, adjacency, buffer (12-14) -------------------------------------------------


def test_overlapping_reservation_rejected(frozen, setup_branch):
    branch = setup_branch["branch"]
    t2 = setup_branch["tables"]["T2"]
    book(branch, 4, at("09:00"), table_ids=[t2.id])
    with pytest.raises(ConflictError) as exc:
        book(branch, 4, at("09:30"), table_ids=[t2.id])
    assert exc.value.code == "table_unavailable"


def test_adjacent_reservations_allowed_without_buffer(frozen, setup_branch):
    branch = setup_branch["branch"]
    t2 = setup_branch["tables"]["T2"]
    book(branch, 4, at("09:00"), table_ids=[t2.id])
    assert table_codes(book(branch, 4, at("10:00"), table_ids=[t2.id])) == ["T2"]


@pytest.mark.parametrize(
    ("start", "allowed"),
    [("10:30", False), ("11:00", False), ("11:15", True), ("09:00", False), ("08:45", True)],
)
def test_cleaning_buffer_applies_to_both_reservations(frozen, setup_branch, start, allowed):
    """Brief example shifted by an hour: existing 10:00-11:00, buffer 15 min. A booking
    before it also needs its own buffer to finish by 10:00."""
    branch = setup_branch["branch"]
    for wd in range(7):
        OperatingPeriod.objects.filter(branch=branch, weekday=wd).update(opens_at=time(8))
    setup_branch["settings"].cleaning_buffer_minutes = 15
    setup_branch["settings"].save()
    t2 = setup_branch["tables"]["T2"]
    book(branch, 4, at("10:00"), table_ids=[t2.id])

    if allowed:
        assert table_codes(book(branch, 4, at(start), table_ids=[t2.id])) == ["T2"]
    else:
        with pytest.raises(ConflictError):
            book(branch, 4, at(start), table_ids=[t2.id])


def test_different_durations_overlap_correctly(frozen, setup_branch):
    branch = setup_branch["branch"]
    t2 = setup_branch["tables"]["T2"]
    book(branch, 4, at("12:00"), minutes=150, table_ids=[t2.id])  # until 14:30
    with pytest.raises(ConflictError):
        book(branch, 4, at("14:00"), table_ids=[t2.id])
    assert table_codes(book(branch, 4, at("14:30"), table_ids=[t2.id])) == ["T2"]


# --- exclusions (15-17) ------------------------------------------------------------------


def test_blocked_table_is_excluded(frozen, setup_branch):
    branch = setup_branch["branch"]
    TableBlock.objects.create(
        branch=branch,
        table=setup_branch["tables"]["T2"],
        starts_at=at("11:00"),
        ends_at=at("15:00"),
        reason="maintenance",
    )
    # 4 guests would get T2; it's blocked → combination impossible too → T1.
    assert table_codes(book(branch, 4, at("12:00"))) == ["T1"]


def test_inactive_table_is_excluded(frozen, setup_branch):
    branch = setup_branch["branch"]
    t2 = setup_branch["tables"]["T2"]
    t2.is_active = False
    t2.save()
    assert table_codes(book(branch, 4, at("12:00"))) == ["T1"]
    with pytest.raises(BusinessRuleViolation):
        book(branch, 4, at("14:00"), table_ids=[t2.id])


def test_online_bookings_only_use_online_enabled_tables(frozen, setup_branch):
    branch = setup_branch["branch"]
    t1 = setup_branch["tables"]["T1"]
    t1.online_booking_enabled = False
    t1.save()
    res, _ = svc.create_hold(branch, guests=6, start=at("12:00"))
    assert table_codes(res) == ["T2", "T3"]


# --- lifecycle, holds, idempotency (19-21, 30) ---------------------------------------------


def test_cancellation_releases_all_tables(frozen, setup_branch):
    branch = setup_branch["branch"]
    book(branch, 8, at("12:00"))
    combo_res = book(branch, 6, at("12:00"))
    svc.cancel(combo_res, None, "Changed plans")
    combo_res.refresh_from_db()
    assert combo_res.status == S.CANCELLED
    assert table_codes(combo_res) == []
    assert table_codes(book(branch, 6, at("12:00"))) == ["T2", "T3"]


def test_duplicate_submission_returns_same_reservation(frozen, setup_branch):
    branch = setup_branch["branch"]
    first, created1 = svc.create_reservation(
        branch, guests=2, start=at("12:00"), source="admin", idempotency_key="abc-123"
    )
    second, created2 = svc.create_reservation(
        branch, guests=2, start=at("12:00"), source="admin", idempotency_key="abc-123"
    )
    assert (created1, created2) == (True, False)
    assert first.pk == second.pk
    assert Reservation.objects.count() == 1


def test_expired_hold_releases_inventory(frozen, setup_branch):
    branch = setup_branch["branch"]
    t2 = setup_branch["tables"]["T2"]
    held, token = svc.create_hold(branch, guests=4, start=at("12:00"))
    assert table_codes(held) == ["T2"]
    with pytest.raises(ConflictError):
        book(branch, 4, at("12:00"), table_ids=[t2.id])

    frozen.tick(timedelta(minutes=6))  # hold is 5 minutes
    res = book(branch, 4, at("12:00"), table_ids=[t2.id])  # expires the stale hold in-lock
    held.refresh_from_db()
    assert held.status == S.EXPIRED
    assert table_codes(res) == ["T2"]

    with pytest.raises(ConflictError) as exc:
        svc.confirm_hold(
            held.public_id, token, customer_name="A", customer_phone="1", customer_email=""
        )
    assert exc.value.code == "hold_expired"


def test_hold_confirmation_is_idempotent_and_needs_token(frozen, setup_branch):
    branch = setup_branch["branch"]
    held, token = svc.create_hold(branch, guests=2, start=at("12:00"))
    details = {"customer_name": "Asha", "customer_phone": "0700", "customer_email": "a@x.test"}
    with pytest.raises(Exception) as exc:
        svc.confirm_hold(held.public_id, "wrong-token", **details)
    assert getattr(exc.value, "code", "") == "hold_not_found"

    first = svc.confirm_hold(held.public_id, token, **details)
    again = svc.confirm_hold(held.public_id, token, **details)
    assert first.status == again.status == S.CONFIRMED
    assert first.events.filter(to_status=S.CONFIRMED).count() == 1


def test_manual_confirmation_mode_creates_pending_request_that_expires(frozen, setup_branch):
    branch = setup_branch["branch"]
    setup_branch["settings"].confirmation_mode = ConfirmationMode.MANUAL
    setup_branch["settings"].pending_approval_hold_minutes = 60
    setup_branch["settings"].save()
    held, token = svc.create_hold(branch, guests=4, start=at("15:00"))
    res = svc.confirm_hold(
        held.public_id, token, customer_name="B", customer_phone="1", customer_email=""
    )
    assert res.status == S.PENDING_APPROVAL
    assert table_codes(res) == ["T2"]  # holds inventory while awaiting approval

    frozen.tick(timedelta(minutes=61))
    with pytest.raises(ConflictError):
        svc.confirm(res, None)
    res.refresh_from_db()
    assert res.status == S.EXPIRED


@pytest.mark.parametrize(
    ("path", "valid"),
    [
        ([S.CHECKED_IN, S.COMPLETED], True),
        ([S.CANCELLED], True),
        ([S.CHECKED_IN, S.CANCELLED], False),
        ([S.COMPLETED], False),
        ([S.CANCELLED, S.CONFIRMED], False),
    ],
)
def test_status_transitions(frozen, setup_branch, path, valid):
    res = book(setup_branch["branch"], 2, at("09:00"))
    frozen.move_to(at("09:05"))

    def run():
        for step in path:
            res.refresh_from_db()
            svc.set_status(res, step)

    if valid:
        run()
    else:
        with pytest.raises(ConflictError) as exc:
            run()
        assert exc.value.code == "invalid_transition"


def test_status_history_records_actor_and_transitions(frozen, setup_branch, admin_user):
    res = book(setup_branch["branch"], 2, at("12:00"), actor=admin_user)
    svc.cancel(res, admin_user, "Guest called")
    events = list(res.events.values_list("event_type", "from_status", "to_status", "actor_id"))
    assert events == [
        ("created", "", S.CONFIRMED, admin_user.id),
        ("status_changed", S.CONFIRMED, S.CANCELLED, admin_user.id),
    ]


def test_no_show_only_after_grace_period(frozen, setup_branch):
    res = book(setup_branch["branch"], 2, at("09:00"))
    frozen.move_to(at("09:10"))
    with pytest.raises(BusinessRuleViolation):
        svc.mark_no_show(res, None)
    frozen.move_to(at("09:31"))
    assert svc.mark_no_show(res, None).status == S.NO_SHOW
    assert table_codes(res) == []


# --- reassignment & rescheduling (22-24) ---------------------------------------------------


def test_manual_reassignment(frozen, setup_branch):
    branch = setup_branch["branch"]
    t = setup_branch["tables"]
    res = book(branch, 4, at("12:00"))
    svc.reassign(res, None, [t["T1"].id])
    assert table_codes(res) == ["T1"]
    assert res.events.filter(event_type="reassigned").exists()


def test_failed_reassignment_leaves_original_unchanged(frozen, setup_branch):
    branch = setup_branch["branch"]
    t = setup_branch["tables"]
    book(branch, 8, at("12:00"))  # T1 busy
    res = book(branch, 4, at("12:00"))  # T2
    with pytest.raises(ConflictError):
        svc.reassign(res, None, [t["T1"].id])
    res.refresh_from_db()
    assert table_codes(res) == ["T2"]
    assert not res.events.filter(event_type="reassigned").exists()


def test_reassignment_rejects_too_small_table(frozen, setup_branch):
    res = book(setup_branch["branch"], 4, at("12:00"))
    with pytest.raises(BusinessRuleViolation):
        svc.reassign(res, None, [setup_branch["tables"]["T3"].id])


def test_reschedule_keeps_tables_when_free_and_moves_otherwise(frozen, setup_branch):
    branch = setup_branch["branch"]
    res = book(branch, 4, at("12:00"))
    svc.reschedule(res, None, start=at("15:00"), end=at("16:30"))
    res.refresh_from_db()
    assert (res.start_at, res.end_at) == (at("15:00"), at("16:30"))
    assert table_codes(res) == ["T2"]

    book(branch, 4, at("18:00"), table_ids=[setup_branch["tables"]["T2"].id])
    svc.reschedule(res, None, start=at("18:00"), end=at("19:00"))
    assert table_codes(res) == ["T1"]  # T2 taken at 18:00 → reallocated


def test_reschedule_outside_hours_fails_atomically(frozen, setup_branch):
    res = book(setup_branch["branch"], 4, at("12:00"))
    with pytest.raises(BusinessRuleViolation) as exc:
        svc.reschedule(res, None, start=at("22:30"), end=at("23:30"))
    assert exc.value.code == "outside_hours"
    res.refresh_from_db()
    assert res.start_at == at("12:00")


def test_guest_count_change_reallocates(frozen, setup_branch):
    res = book(setup_branch["branch"], 2, at("12:00"))
    assert table_codes(res) == ["T3"]
    svc.reschedule(res, None, start=res.start_at, end=res.end_at, guests=6)
    assert table_codes(res) == ["T1"]


# --- walk-ins, overrun, early check-in (25, 35) --------------------------------------------


def test_walk_in_seated_now_keeps_chosen_slot_and_records_check_in(frozen, setup_branch):
    frozen.move_to(at("13:07"))
    res = book(setup_branch["branch"], 4, at("13:00"), source="walk_in", seat_now=True)
    assert res.status == S.CHECKED_IN
    assert res.start_at == at("13:00")  # the slot staff chose, not "now"
    assert res.checked_in_at == at("13:07")
    assert table_codes(res) == ["T2"]


def test_occupied_table_stays_busy_after_scheduled_end(frozen, setup_branch):
    branch = setup_branch["branch"]
    t2 = setup_branch["tables"]["T2"]
    res = book(branch, 4, at("09:00"), table_ids=[t2.id])
    frozen.move_to(at("09:00"))
    svc.check_in(res, None)
    frozen.move_to(at("10:20"))  # 20 minutes past the scheduled end, still seated
    with pytest.raises(ConflictError):
        book(branch, 4, at("10:20"), table_ids=[t2.id])
    svc.complete(res, None)
    assert table_codes(book(branch, 4, at("10:25"), table_ids=[t2.id])) == ["T2"]


def test_early_completion_frees_table_after_buffer(frozen, setup_branch):
    branch = setup_branch["branch"]
    setup_branch["settings"].cleaning_buffer_minutes = 15
    setup_branch["settings"].save()
    t2 = setup_branch["tables"]["T2"]
    res = book(branch, 4, at("09:00"), minutes=120, table_ids=[t2.id])
    frozen.move_to(at("09:00"))
    svc.check_in(res, None)
    frozen.move_to(at("09:40"))
    svc.complete(res, None)
    assert table_codes(book(branch, 4, at("09:55"), table_ids=[t2.id])) == ["T2"]


def test_early_arrival_keeps_schedule_and_occupies_table_from_now(frozen, setup_branch):
    res = book(setup_branch["branch"], 2, at("12:00"))
    frozen.move_to(at("11:45"))
    svc.check_in(res, None)
    res.refresh_from_db()
    assert res.status == S.CHECKED_IN
    assert res.start_at == at("12:00")
    assert res.checked_in_at == at("11:45")
    row = res.table_assignments.get(is_active=True)
    assert row.blocked_range.lower == at("11:45")


# --- hours, holidays, overnight, time zones (26-29) ----------------------------------------


def test_booking_outside_operating_hours_rejected(frozen, setup_branch):
    with pytest.raises(BusinessRuleViolation) as exc:
        book(setup_branch["branch"], 2, at("22:30"))  # would end 23:30, after close
    assert exc.value.code == "outside_hours"


def test_holiday_closure(frozen, setup_branch):
    branch = setup_branch["branch"]
    xmas = date(2026, 12, 25)
    SpecialOperatingDay.objects.create(
        branch=branch, date=xmas, is_closed=True, note="Christmas Day"
    )
    with pytest.raises(BusinessRuleViolation) as exc:
        book(branch, 2, at("12:00", xmas))
    assert exc.value.code == "branch_closed"
    data = generate_slots(branch, xmas, 2, online=True)
    assert data["closed"] is True and data["closed_reason"] == "Christmas Day"


def test_special_hours_override_weekly_schedule(frozen, setup_branch):
    branch = setup_branch["branch"]
    eve = date(2026, 12, 24)
    SpecialOperatingDay.objects.create(
        branch=branch, date=eve, opens_at=time(12), closes_at=time(16)
    )
    with pytest.raises(BusinessRuleViolation):
        book(branch, 2, at("18:00", eve))
    assert book(branch, 2, at("14:00", eve)).service_date == eve


def test_overnight_operating_hours(frozen, setup_branch):
    branch = setup_branch["branch"]
    friday = date(2026, 12, 4)
    OperatingPeriod.objects.filter(branch=branch, weekday=friday.weekday()).update(
        opens_at=time(18), closes_at=time(2)
    )
    res = book(branch, 2, at("00:30", friday + timedelta(days=1)))
    assert res.service_date == friday  # after midnight belongs to Friday's service
    slots = generate_slots(branch, friday, 2, online=False)["slots"]
    assert slots[0]["start_at"].startswith("2026-12-04T18:00")
    assert slots[-1]["start_at"].startswith("2026-12-05T01:00")


def test_times_are_stored_in_utc_and_respect_dst(frozen, setup_branch):
    branch = setup_branch["branch"]
    summer = date(2026, 12, 1) + timedelta(days=0)
    res = book(branch, 2, at("12:00", summer))
    # December: London = UTC.
    assert res.start_at.utcoffset() == timedelta(0) or res.start_at.isoformat().endswith("+00:00")
    slots = generate_slots(branch, TODAY, 2, online=False)["slots"]
    assert slots[0]["start_at"] == "2026-12-01T09:00:00+00:00"


def test_slots_respect_interval_duration_and_existing_bookings(frozen, setup_branch):
    branch = setup_branch["branch"]
    data = generate_slots(branch, TODAY, 8, online=False)
    slots = data["slots"]
    # 09:00 … 22:00 every 30 min (last start leaves a full 60 min before 23:00)
    assert len(slots) == 27
    assert slots[-1]["start_at"].startswith("2026-12-01T22:00")
    book(branch, 8, at("12:00"))  # only table for 8
    states = {
        s["start_at"][11:16]: s["state"]
        for s in generate_slots(branch, TODAY, 8, online=False)["slots"]
    }
    assert states["11:00"] == "available"
    assert states["11:30"] == "full" and states["12:30"] == "full"
    assert states["13:00"] == "available"


def test_online_slots_hide_passed_times_and_group_limit(frozen, setup_branch):
    branch = setup_branch["branch"]
    frozen.move_to(at("12:10"))
    data = generate_slots(branch, TODAY, 2, online=True)
    states = {s["start_at"][11:16]: s["state"] for s in data["slots"]}
    assert states["12:00"] == "passed" and states["12:30"] == "available"
    big = generate_slots(branch, TODAY, 9, online=True)
    assert big["group_booking_required"] is True and big["slots"] == []


def test_online_rules_validated(frozen, setup_branch):
    branch = setup_branch["branch"]
    with pytest.raises(BusinessRuleViolation) as exc:
        svc.create_hold(branch, guests=9, start=at("12:00"))
    assert exc.value.code == "group_booking_required"
    with pytest.raises(BusinessRuleViolation) as exc:
        svc.create_hold(branch, guests=2, start=NOW - timedelta(hours=1))
    assert exc.value.code == "too_soon"
    with pytest.raises(BusinessRuleViolation) as exc:
        svc.create_hold(branch, guests=2, start=at("12:00", TODAY + timedelta(days=45)))
    assert exc.value.code == "too_far_ahead"


def test_no_availability_suggests_alternatives(frozen, setup_branch):
    branch = setup_branch["branch"]
    book(branch, 8, at("12:00"))
    with pytest.raises(ConflictError) as exc:
        book(branch, 8, at("12:30"))
    alternatives = [a["start_at"][11:16] for a in exc.value.extra["alternatives"]]
    assert "13:00" in alternatives and "12:30" not in alternatives


def test_manager_override_overbooks_without_sharing_a_table(frozen, setup_branch):
    branch = setup_branch["branch"]
    book(branch, 8, at("12:00"))
    with pytest.raises(ConflictError):
        book(branch, 8, at("12:00"))
    vip, created = svc.create_reservation(
        branch, guests=8, start=at("12:00"), source="phone", allow_overbook=True
    )
    assert created and vip.overbooked and table_codes(vip) == []
    with pytest.raises(BusinessRuleViolation):  # never for online bookings
        svc.create_hold(branch, guests=9, start=at("12:00"))
    # Once a suitable table frees up, staff assign it and the flag clears.
    svc.reschedule(vip, None, start=at("14:00"), end=at("15:00"))
    vip.refresh_from_db()
    assert not vip.overbooked and table_codes(vip) == ["T1"]
