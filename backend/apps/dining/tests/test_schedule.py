"""Schedule resolution, dynamic slots, booking rules, closures, durations, gap-aware
allocation, alternatives and schedule-change protection (PostgreSQL)."""

from datetime import date, datetime, time, timedelta
from zoneinfo import ZoneInfo

import pytest
from freezegun import freeze_time

from apps.core.exceptions import BusinessRuleViolation, ConflictError
from apps.dining.models import (
    BookingRule,
    ClosingPolicy,
    OperatingPeriod,
    Reservation,
    ScheduleClosure,
    SpecialOperatingDay,
)
from apps.dining.services import reservations as svc
from apps.dining.services import schedule_admin as admin_svc
from apps.dining.services.alternatives import suggest
from apps.dining.services.schedule import resolve_day
from apps.dining.services.slots import generate_slots, preview_candidates
from apps.dining.tests.conftest import TODAY, at, table_codes

pytestmark = pytest.mark.django_db
SUNDAY = date(2026, 12, 6)
MONDAY = date(2026, 12, 7)


def book(branch, guests, start, minutes=None, source="admin", **kw):
    return svc.create_reservation(
        branch, guests=guests, start=start, duration_minutes=minutes, source=source, **kw
    )[0]


def starts(data, state=None):
    return [s["start_at"][11:16] for s in data["slots"] if state is None or s["state"] == state]


def hours(branch, weekday, *periods):
    OperatingPeriod.objects.filter(branch=branch, weekday=weekday).delete()
    for o, c in periods:
        OperatingPeriod.objects.create(branch=branch, weekday=weekday, opens_at=o, closes_at=c)


# --- schedule resolution -------------------------------------------------------------------------


def test_weekly_schedule_repeats_every_week(frozen, setup_branch):
    branch = setup_branch["branch"]
    hours(branch, 6, (time(9), time(16)))
    for week in range(3):
        sched = resolve_day(branch, SUNDAY + timedelta(weeks=week))
        assert sched.source == "weekly"
        assert [p.ends_at.astimezone(ZoneInfo("Europe/London")).hour for p in sched.periods] == [16]


def test_closed_weekday_has_no_periods(frozen, setup_branch):
    branch = setup_branch["branch"]
    OperatingPeriod.objects.filter(branch=branch, weekday=0).delete()
    sched = resolve_day(branch, MONDAY)
    assert sched.closed and sched.source == "none"
    assert generate_slots(branch, MONDAY, 2, online=False)["closed"]


def test_split_hours_never_cross_the_closed_gap(frozen, setup_branch):
    branch = setup_branch["branch"]
    hours(branch, 0, (time(9), time(15)), (time(17), time(22)))
    data = generate_slots(branch, MONDAY, 2, online=False, duration_minutes=60)
    times = starts(data)
    assert "14:00" in times and "14:30" not in times  # 14:30+60 would cross 15:00
    assert "15:00" not in times and "16:30" not in times and "17:00" in times
    with pytest.raises(BusinessRuleViolation) as exc:
        book(branch, 2, at("14:30", MONDAY), 60)
    assert exc.value.code == "outside_hours"


def test_date_override_replaces_weekly_hours(frozen, setup_branch):
    branch = setup_branch["branch"]
    hours(branch, 6, (time(9), time(16)))
    SpecialOperatingDay.objects.create(
        branch=branch, date=SUNDAY, opens_at=time(9), closes_at=time(12)
    )
    sched = resolve_day(branch, SUNDAY)
    assert sched.source == "special_hours"
    assert starts(generate_slots(branch, SUNDAY, 2, online=False, duration_minutes=60))[-1] == (
        "11:00"
    )
    assert resolve_day(branch, SUNDAY + timedelta(weeks=1)).source == "weekly"


def test_holiday_wins_over_everything(frozen, setup_branch):
    branch = setup_branch["branch"]
    xmas = date(2026, 12, 25)
    SpecialOperatingDay.objects.create(branch=branch, date=xmas, is_closed=True, kind="holiday")
    sched = resolve_day(branch, xmas)
    assert sched.closed and sched.source == "holiday"
    with pytest.raises(BusinessRuleViolation) as exc:
        book(branch, 2, at("12:00", xmas))
    assert exc.value.code == "branch_closed"


def test_overnight_period_belongs_to_its_service_date(frozen, setup_branch):
    branch = setup_branch["branch"]
    hours(branch, 4, (time(18), time(2)))  # Friday 18:00 - Saturday 02:00
    friday = date(2026, 12, 4)
    data = generate_slots(branch, friday, 2, online=False, duration_minutes=60)
    assert data["periods"][0]["ends_next_day"]
    assert starts(data)[-1] == "01:00"
    res = book(branch, 2, at("00:30", friday + timedelta(days=1)), 60)
    assert res.service_date == friday


def test_arbitrary_opening_time_anchors_the_grid(frozen, setup_branch):
    branch = setup_branch["branch"]
    s = setup_branch["settings"]
    s.slot_interval_minutes = 15
    s.save()
    SpecialOperatingDay.objects.create(
        branch=branch, date=MONDAY, opens_at=time(11, 15), closes_at=time(14)
    )
    times = starts(generate_slots(branch, MONDAY, 2, online=False, duration_minutes=60))
    assert times[:3] == ["11:15", "11:30", "11:45"] and times[-1] == "13:00"


@pytest.mark.parametrize(("interval", "count"), [(15, 53), (30, 27), (60, 14)])
def test_configurable_intervals(frozen, setup_branch, interval, count):
    s = setup_branch["settings"]
    s.slot_interval_minutes = interval
    s.save()
    data = generate_slots(setup_branch["branch"], TODAY, 2, online=False, duration_minutes=60)
    assert len(data["slots"]) == count  # 09:00 .. 22:00


def test_partial_closure_removes_time_for_everyone(frozen, setup_branch):
    branch = setup_branch["branch"]
    ScheduleClosure.objects.create(
        branch=branch, kind="partial_closure", starts_at=at("13:00"), ends_at=at("14:00")
    )
    data = generate_slots(branch, TODAY, 2, online=False, duration_minutes=60)
    by_start = {s["start_at"][11:16]: s for s in data["slots"]}
    assert by_start["12:00"]["available"]  # ends exactly at 13:00
    assert by_start["12:30"]["reason"] == "closed_period"
    assert by_start["13:30"]["reason"] == "closed_period"
    assert by_start["14:00"]["available"]
    with pytest.raises(BusinessRuleViolation) as exc:
        book(branch, 2, at("13:30"), 60)
    assert exc.value.code == "closed_period"


def test_online_booking_block_only_stops_online_bookings(frozen, setup_branch):
    branch = setup_branch["branch"]
    ScheduleClosure.objects.create(
        branch=branch, kind="booking_block", starts_at=at("18:00"), ends_at=at("20:00")
    )
    online = {
        s["start_at"][11:16]: s["available"]
        for s in generate_slots(branch, TODAY, 2, online=True)["slots"]
    }
    staff = {
        s["start_at"][11:16]: s["available"]
        for s in generate_slots(branch, TODAY, 2, online=False)["slots"]
    }
    assert not online["18:30"] and staff["18:30"]
    assert book(branch, 2, at("18:30")).status == "confirmed"


# --- durations & buffers -------------------------------------------------------------------------


def test_fixed_duration_rejects_other_durations(frozen, setup_branch):
    s = setup_branch["settings"]
    s.flexible_duration_enabled = False
    s.save()
    with pytest.raises(BusinessRuleViolation) as exc:
        book(setup_branch["branch"], 2, at("12:00"), 90)
    assert exc.value.code == "invalid_duration"
    assert book(setup_branch["branch"], 2, at("12:00")).end_at == at("13:00")


def test_flexible_duration_accepts_only_allowed_values(frozen, setup_branch):
    branch = setup_branch["branch"]
    assert book(branch, 2, at("12:00"), 45).end_at == at("12:45")
    with pytest.raises(BusinessRuleViolation) as exc:
        book(branch, 2, at("14:00"), 50)
    assert exc.value.code == "invalid_duration"
    assert 50 not in exc.value.extra["allowed_durations"]


def test_settings_validation_min_max_and_default(frozen, setup_branch):
    branch = setup_branch["branch"]
    with pytest.raises(BusinessRuleViolation):
        admin_svc.update_settings(branch, None, min_duration_minutes=150, max_duration_minutes=90)
    with pytest.raises(BusinessRuleViolation):
        admin_svc.update_settings(branch, None, allowed_durations=[30, 45])  # default 60 missing
    with pytest.raises(BusinessRuleViolation):
        admin_svc.update_settings(branch, None, allowed_durations=[20, 60], min_duration_minutes=30)
    settings = admin_svc.update_settings(branch, None, allowed_durations=[60, 30, 30, 90])
    assert settings.allowed_durations == [30, 60, 90]


@pytest.mark.parametrize(("buffer", "free_at"), [(0, "13:00"), (5, "13:30")])
def test_cleaning_buffer_blocks_the_next_start(frozen, setup_branch, buffer, free_at):
    branch, t2 = setup_branch["branch"], setup_branch["tables"]["T2"]
    s = setup_branch["settings"]
    s.cleaning_buffer_minutes = buffer
    s.save()
    for code in ("T1", "T3"):
        setup_branch["tables"][code].is_active = False
        setup_branch["tables"][code].save()
    book(branch, 4, at("12:00"), 60, table_ids=[t2.id])
    data = generate_slots(branch, TODAY, 4, online=False, duration_minutes=60)
    by_start = {x["start_at"][11:16]: x["state"] for x in data["slots"]}
    assert by_start["12:30"] == "full"
    assert by_start[free_at] == "available"
    if buffer:
        assert by_start["13:00"] == "full"  # blocked until 13:05; next grid start 13:30


def test_existing_booking_keeps_its_buffer_after_settings_change(frozen, setup_branch):
    branch, t2 = setup_branch["branch"], setup_branch["tables"]["T2"]
    res = book(branch, 4, at("12:00"), 60, table_ids=[t2.id])
    assert res.cleaning_buffer_minutes == 0
    admin_svc.update_settings(branch, None, cleaning_buffer_minutes=30)
    # The 12:00 booking still releases its table at 13:00 (snapshot); a new booking at
    # 13:00 needs its own 30 min buffer only after it.
    assert table_codes(book(branch, 4, at("13:00"), 60, table_ids=[t2.id])) == ["T2"]


def test_cleaning_closing_policy_requires_buffer_before_close(frozen, setup_branch):
    s = setup_branch["settings"]
    s.cleaning_buffer_minutes = 15
    s.closing_policy = ClosingPolicy.CLEANING_WITHIN_HOURS
    s.save()
    data = generate_slots(setup_branch["branch"], TODAY, 2, online=False, duration_minutes=60)
    by_start = {x["start_at"][11:16]: x for x in data["slots"]}
    assert by_start["21:30"]["available"]
    assert by_start["22:00"]["reason"] == "past_closing"


# --- booking rules -------------------------------------------------------------------------------


def make_rule(branch, name, start, end, **kw):
    rule, _ = admin_svc.save_rule(
        branch, None, None, name=name, start_time=start, end_time=end, **kw
    )
    return rule


def test_service_period_rules_change_interval_and_duration(frozen, setup_branch):
    branch = setup_branch["branch"]
    make_rule(
        branch,
        "Dinner",
        time(16),
        time(22),
        slot_interval_minutes=60,
        dining_duration_minutes=120,
        allowed_durations=[90, 120],
    )
    data = generate_slots(branch, TODAY, 2, online=False)
    by_start = {x["start_at"][11:16]: x for x in data["slots"]}
    assert by_start["15:30"]["duration_minutes"] == 60  # branch default
    assert by_start["16:00"]["duration_minutes"] == 120 and by_start["16:00"]["rule_name"] == (
        "Dinner"
    )
    assert "16:30" not in by_start and "17:00" in by_start
    res = book(branch, 2, at("18:00"))
    assert res.end_at == at("20:00") and res.booking_rule_name == "Dinner"
    with pytest.raises(BusinessRuleViolation):
        book(branch, 2, at("18:00"), 60)  # 60 not allowed at dinner


def test_date_rule_overrides_weekday_rule(frozen, setup_branch):
    branch = setup_branch["branch"]
    make_rule(branch, "Lunch", time(11), time(16), weekdays=[1], dining_duration_minutes=60)
    make_rule(
        branch,
        "Lunch (event)",
        time(12),
        time(14),
        specific_date=TODAY,
        dining_duration_minutes=90,
    )
    cfg = resolve_day(branch, TODAY).config_at(at("12:30"))
    assert cfg.rule_name == "Lunch (event)" and cfg.default_duration == 90
    assert resolve_day(branch, TODAY).config_at(at("15:00")).rule_name == "Lunch"


def test_overlapping_rules_of_same_level_are_rejected(frozen, setup_branch):
    branch = setup_branch["branch"]
    make_rule(branch, "Lunch", time(11), time(16), weekdays=[0, 1])
    with pytest.raises(BusinessRuleViolation) as exc:
        make_rule(branch, "Brunch", time(10), time(12), weekdays=[1])
    assert exc.value.code == "conflicting_rules"
    make_rule(branch, "Brunch", time(10), time(12), weekdays=[2])  # different day: fine
    disabled = make_rule(branch, "Old", time(10), time(12), weekdays=[1], is_active=False)
    assert BookingRule.objects.filter(pk=disabled.pk, is_active=False).exists()


def test_rule_restricted_to_its_service_period(frozen, setup_branch):
    branch = setup_branch["branch"]
    make_rule(branch, "Lunch", time(11), time(15), restrict_to_period=True)
    data = generate_slots(branch, TODAY, 2, online=False, duration_minutes=60)
    by_start = {x["start_at"][11:16]: x for x in data["slots"]}
    assert by_start["14:00"]["available"]
    assert by_start["14:30"]["reason"] == "outside_service_period"


# --- gaps, allocation, alternatives --------------------------------------------------------------


def test_short_gaps_are_bookable_only_if_duration_allows(frozen, setup_branch):
    branch, t2 = setup_branch["branch"], setup_branch["tables"]["T2"]
    for code in ("T1", "T3"):
        setup_branch["tables"][code].is_active = False
        setup_branch["tables"][code].save()
    book(branch, 4, at("11:00"), 30, table_ids=[t2.id])
    book(branch, 4, at("12:00"), 60, table_ids=[t2.id])
    book(branch, 4, at("13:30"), 60, table_ids=[t2.id])
    short = generate_slots(branch, TODAY, 4, online=False, duration_minutes=30)
    by_start = {x["start_at"][11:16]: x["state"] for x in short["slots"]}
    assert by_start["11:30"] == "available" and by_start["13:00"] == "available"
    hour = generate_slots(branch, TODAY, 4, online=False, duration_minutes=60)
    by_start = {x["start_at"][11:16]: x["state"] for x in hour["slots"]}
    assert by_start["11:30"] == "full" and by_start["13:00"] == "full"  # never shortened


def test_gap_optimization_prefers_the_tight_gap(frozen, setup_branch):
    branch, tables = setup_branch["branch"], setup_branch["tables"]
    tables["T1"].is_active = False
    tables["T1"].save()
    from apps.dining.models import RestaurantTable

    t4 = RestaurantTable.objects.create(
        branch=branch, section=setup_branch["section"], code="T4", max_capacity=4, display_order=9
    )
    # T4 has a 30-minute gap 12:00-12:30; T2 (better display order) is free all afternoon.
    book(branch, 4, at("11:00"), 60, table_ids=[t4.id])
    book(branch, 4, at("12:30"), 60, table_ids=[t4.id])
    res = book(branch, 4, at("12:00"), 30)
    assert table_codes(res) == ["T4"]


def test_gap_optimization_off_keeps_plain_ranking(frozen, setup_branch):
    branch, tables = setup_branch["branch"], setup_branch["tables"]
    s = setup_branch["settings"]
    s.gap_optimization_enabled = False
    s.save()
    tables["T1"].is_active = False
    tables["T1"].save()
    from apps.dining.models import RestaurantTable

    t4 = RestaurantTable.objects.create(
        branch=branch, section=setup_branch["section"], code="T4", max_capacity=4, display_order=9
    )
    book(branch, 4, at("11:00"), 60, table_ids=[t4.id])
    book(branch, 4, at("12:30"), 60, table_ids=[t4.id])
    assert table_codes(book(branch, 4, at("12:00"), 30)) == ["T2"]


def test_alternatives_offer_times_durations_and_dates(frozen, setup_branch):
    branch, tables = setup_branch["branch"], setup_branch["tables"]
    for code in ("T2", "T3"):
        tables[code].is_active = False
        tables[code].save()
    book(branch, 8, at("12:00"), 60)
    book(branch, 8, at("13:30"), 60)
    alt = suggest(branch, TODAY, 8, around=at("13:00"), duration_minutes=60)
    assert alt["earlier"] and alt["later"]
    assert alt["earlier"][-1]["start_at"].startswith("2026-12-01T11:00")
    assert alt["later"][0]["start_at"].startswith("2026-12-01T14:30")
    assert alt["shorter_durations"][0]["duration_minutes"] == 30  # 13:00-13:30 fits
    assert alt["other_dates"][0]["date"] == "2026-12-02"
    with pytest.raises(ConflictError) as exc:
        book(branch, 8, at("13:00"), 60)
    assert exc.value.code == "no_availability" and exc.value.extra["suggestions"]["later"]


# --- schedule changes vs existing reservations ---------------------------------------------------


def test_weekly_change_conflicts_are_listed_and_refused(frozen, setup_branch):
    branch = setup_branch["branch"]
    hours(branch, 6, (time(9), time(16)))
    late = [book(branch, 2, at(t, SUNDAY), 60) for t in ("13:30", "14:00", "15:00")]
    early = book(branch, 2, at("11:00", SUNDAY), 60)
    proposed = [
        {"weekday": p.weekday, "opens_at": p.opens_at, "closes_at": p.closes_at}
        for p in OperatingPeriod.objects.filter(branch=branch).exclude(weekday=6)
    ] + [{"weekday": 6, "opens_at": time(9), "closes_at": time(13)}]
    _, impact = admin_svc.save_weekly_hours(branch, None, proposed, dry_run=True)
    assert sorted(c["reference"] for c in impact.conflicts) == sorted(r.reference for r in late)
    assert early.reference not in {c["reference"] for c in impact.conflicts}
    with pytest.raises(ConflictError) as exc:
        admin_svc.save_weekly_hours(branch, None, proposed)
    assert exc.value.code == "schedule_conflicts"
    assert OperatingPeriod.objects.get(branch=branch, weekday=6).closes_at == time(16)
    for res in late:
        svc.cancel(res, None, "Closing early")
    admin_svc.save_weekly_hours(branch, None, proposed)
    assert OperatingPeriod.objects.get(branch=branch, weekday=6).closes_at == time(13)
    assert Reservation.objects.get(pk=early.pk).status == "confirmed"  # untouched


def test_weekly_validation(frozen, setup_branch):
    branch = setup_branch["branch"]
    with pytest.raises(BusinessRuleViolation) as exc:
        admin_svc.save_weekly_hours(
            branch,
            None,
            [
                {"weekday": 0, "opens_at": time(9), "closes_at": time(15)},
                {"weekday": 0, "opens_at": time(14), "closes_at": time(20)},
            ],
        )
    assert exc.value.code == "overlapping_hours"
    with pytest.raises(BusinessRuleViolation):
        admin_svc.save_weekly_hours(
            branch, None, [{"weekday": 0, "opens_at": time(9), "closes_at": time(9)}]
        )


def test_override_scopes_dates_range_weekday_and_restore(frozen, setup_branch):
    branch = setup_branch["branch"]
    admin_svc.apply_override(
        branch,
        None,
        action="close",
        scope="range",
        start_date=date(2026, 12, 24),
        end_date=date(2026, 12, 26),
        note="Christmas",
    )
    assert all(resolve_day(branch, date(2026, 12, d)).closed for d in (24, 25, 26))
    admin_svc.apply_override(
        branch, None, action="restore", scope="dates", dates=[date(2026, 12, 26)]
    )
    assert not resolve_day(branch, date(2026, 12, 26)).closed
    admin_svc.apply_override(
        branch,
        None,
        action="special_hours",
        scope="weekday",
        weekday=6,
        periods=[{"opens_at": time(9), "closes_at": time(16)}],
    )
    assert not SpecialOperatingDay.objects.filter(branch=branch, date=SUNDAY).exists()
    assert list(
        OperatingPeriod.objects.filter(branch=branch, weekday=6).values_list("closes_at", flat=True)
    ) == [time(16)]


def test_holiday_override_with_bookings_is_refused(frozen, setup_branch):
    branch = setup_branch["branch"]
    res = book(branch, 2, at("12:00", SUNDAY))
    result = admin_svc.apply_override(
        branch, None, action="holiday", scope="date", dates=[SUNDAY], dry_run=True
    )
    assert result["conflicts"][0]["reference"] == res.reference and not result["applied"]
    with pytest.raises(ConflictError):
        admin_svc.apply_override(branch, None, action="holiday", scope="date", dates=[SUNDAY])


def test_partial_closure_conflicts_but_online_block_does_not(frozen, setup_branch):
    branch = setup_branch["branch"]
    book(branch, 2, at("13:00"), 60)
    with pytest.raises(ConflictError):
        admin_svc.add_closures(
            branch,
            None,
            kind="partial_closure",
            scope="date",
            dates=[TODAY],
            start_time=time(13),
            end_time=time(14),
        )
    created, _ = admin_svc.add_closures(
        branch,
        None,
        kind="booking_block",
        scope="date",
        dates=[TODAY],
        start_time=time(13),
        end_time=time(14),
    )
    assert len(created) == 1


def test_settings_preview_uses_unsaved_values(frozen, setup_branch):
    branch = setup_branch["branch"]
    draft = admin_svc.draft_settings(branch, slot_interval_minutes=15)
    data = preview_candidates(branch, TODAY, settings=draft, duration_minutes=60)
    assert starts(data)[:2] == ["09:00", "09:15"]
    assert (
        setup_branch["settings"]
        .__class__.objects.get(pk=setup_branch["settings"].pk)
        .slot_interval_minutes
        == 30
    )


# --- time zones & DST ----------------------------------------------------------------------------


def test_bst_spring_forward_slots_last_exactly_their_duration(setup_branch):
    branch = setup_branch["branch"]
    hours(branch, 6, (time(0, 30), time(4)))
    spring = date(2027, 3, 28)  # Sunday, clocks go forward at 01:00 GMT
    with freeze_time(datetime(2027, 3, 20, 12, tzinfo=ZoneInfo("UTC"))):
        data = generate_slots(branch, spring, 2, online=False, duration_minutes=60)
    for slot in data["slots"]:
        start = datetime.fromisoformat(slot["start_at"])
        end = datetime.fromisoformat(slot["end_at"])
        assert end - start == timedelta(minutes=60)
    assert data["slots"][0]["start_at"].endswith("+00:00")
    assert data["slots"][-1]["start_at"].endswith("+00:00") or data["slots"][-1][
        "start_at"
    ].endswith("+01:00")


def test_autumn_ambiguous_time_resolves_to_first_occurrence(setup_branch):
    branch = setup_branch["branch"]
    autumn = date(2027, 10, 31)  # 01:30 happens twice
    SpecialOperatingDay.objects.create(
        branch=branch, date=autumn, opens_at=time(1, 30), closes_at=time(5)
    )
    sched = resolve_day(branch, autumn)
    assert sched.periods[0].starts_at == datetime(2027, 10, 31, 0, 30, tzinfo=ZoneInfo("UTC"))


def test_india_branch_uses_its_own_zone(frozen, branches):
    branch = branches["GLO"]
    branch.timezone = "Asia/Kolkata"
    branch.save()
    for wd in range(7):
        OperatingPeriod.objects.create(
            branch=branch, weekday=wd, opens_at=time(9), closes_at=time(23)
        )
    sched = resolve_day(branch, TODAY)
    assert sched.periods[0].starts_at == datetime(2026, 12, 1, 3, 30, tzinfo=ZoneInfo("UTC"))


def test_invalid_branch_timezone_is_reported(frozen, branches):
    branch = branches["GLO"]
    branch.timezone = "Mars/Olympus"
    with pytest.raises(BusinessRuleViolation) as exc:
        resolve_day(branch, TODAY)
    assert exc.value.code == "invalid_branch_timezone"
