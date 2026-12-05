"""Dynamic booking-slot generation (nothing is pre-created per date).

For a service date the schedule resolver returns operating periods split into segments,
each with its own booking configuration (branch defaults or a booking rule). Candidate
start times step from each segment's start (the anchor, so an 11:15 opening yields
11:15, 11:30, …) by that segment's interval. A candidate is kept when the whole dining
period fits the schedule (closing policy, service-period restriction, closures), and is
*available* when the allocation engine can seat the party for [start, start + duration)
plus the new booking's cleaning buffer on a snapshot of the day's reservations and
blocks. Slot interval and dining duration are independent.

Because availability checks the continuous free range of real tables, short gaps
between bookings are offered automatically whenever an allowed duration fits them;
off-grid times are never generated.
"""

from datetime import date, datetime, timedelta

from apps.branches.models import Branch
from apps.dining.models import BranchBookingSettings
from apps.dining.services.allocation import AllocationRequest, allocate
from apps.dining.services.availability import build_snapshot
from apps.dining.services.schedule import (
    DaySchedule,
    ScheduleData,
    Segment,
    branch_tz,
    fits,
    get_settings,
    now,
    resolve_day,
    seat_now_allowed,
)

REASON_TEXT = {
    "passed": "This time has passed.",
    "too_soon": "Too soon to book online.",
    "too_far_ahead": "Beyond the advance booking limit.",
    "full": "No suitable table is free for the whole time.",
    "duration_not_allowed": "This duration isn't offered at this time.",
    "past_closing": "Would run past closing time.",
    "outside_service_period": "Would run past the end of the service period.",
    "closed_period": "The restaurant is closed for part of this time.",
}


def iter_candidates(sched: DaySchedule, duration: int | None, *, online: bool):
    """Yield (segment, start, duration, schedule_reason) for every grid start time.

    ``duration`` None = each segment's default. A requested duration the segment doesn't
    allow yields reason ``duration_not_allowed`` (never silently shortened).
    """
    for seg in sched.segments:
        cfg = seg.config
        step = timedelta(minutes=cfg.interval)
        dur = cfg.default_duration if duration is None else duration
        allowed = duration is None or duration in cfg.durations
        start = seg.starts_at
        while start < seg.ends_at:
            reason = None if allowed else "duration_not_allowed"
            if reason is None:
                reason = fits(sched, seg, start, dur, online=online)
            if reason == "past_closing" and start + timedelta(minutes=dur) > seg.period.ends_at:
                # Every later start in this period ends even later: stop listing them.
                break
            yield seg, start, dur, reason
            start += step


def _slot_payload(sched: DaySchedule, seg: Segment, start: datetime, dur: int) -> dict:
    tz = branch_tz(sched.branch)
    end = start + timedelta(minutes=dur)
    release = end + timedelta(minutes=seg.config.buffer)
    return {
        "id": start.isoformat(),
        "start_at": start.isoformat(),
        "end_at": end.isoformat(),
        "release_at": release.isoformat(),
        "label": f"{start.astimezone(tz):%H:%M}-{end.astimezone(tz):%H:%M}",
        "duration_minutes": dur,
        "cleaning_buffer_minutes": seg.config.buffer,
        "slot_interval_minutes": seg.config.interval,
        "rule_name": seg.config.rule_name,
    }


def _day_header(sched: DaySchedule, guests: int, duration: int | None) -> dict:
    durations = sorted({d for s in sched.segments for d in s.config.durations}) or list(
        sched.defaults.durations
    )
    first = sched.segments[0].config if sched.segments else sched.defaults
    resolved = sched.as_dict()
    return {
        "date": sched.service_date.isoformat(),
        "guests": guests,
        "closed": sched.closed,
        "closed_reason": (sched.note or "Closed") if sched.closed else "",
        "group_booking_required": False,
        "timezone": sched.branch.timezone,
        "schedule_source": sched.source,
        "periods": resolved["periods"],
        "closures": resolved["closures"],
        "segments": resolved["segments"],
        "slot_interval_minutes": first.interval,
        "duration_minutes": duration or first.default_duration,
        "default_duration_minutes": first.default_duration,
        "requested_duration_minutes": duration,
        "allowed_durations": durations,
        "flexible_duration_enabled": any(s.config.flexible for s in sched.segments)
        or sched.defaults.flexible,
        "cleaning_buffer_minutes": first.buffer,
        "slots": [],
    }


def free_seats(
    snap,
    start: datetime,
    end: datetime,
    *,
    online: bool,
    section_id: int | None,
    buffer: timedelta,
    exclude_reservation: int | None = None,
) -> int:
    """Seats on tables free for [start, end) (+ the new booking's buffer)."""
    return sum(
        table.max_capacity
        for table in snap.tables.values()
        if (not online or table.online_booking_enabled)
        and (not section_id or table.section_id == section_id)
        and snap.is_free(table.id, start, end, exclude_reservation, buffer)
    )


def generate_slots(
    branch: Branch,
    day: date,
    guests: int,
    *,
    online: bool,
    section_id: int | None = None,
    duration_minutes: int | None = None,
    walk_in: bool = False,
    exclude_reservation: int | None = None,
    schedule: DaySchedule | None = None,
) -> dict:
    """Bookable start times for a date, party size and (optional) duration.

    ``walk_in``: staff seating guests at the door. The slot currently in progress stays
    selectable (it is "passed" only once a full interval has gone by) and each slot says
    whether guests can be seated for it right now (``seatable_now``).
    ``exclude_reservation``: rescheduling — ignore that booking's own tables.
    """
    settings = get_settings(branch)
    sched = schedule or resolve_day(branch, day)
    result = _day_header(sched, guests, duration_minutes)

    if online and guests > settings.max_online_guests:
        result.update(
            group_booking_required=True,
            max_online_guests=settings.max_online_guests,
            phone=branch.phone,
        )
        return result
    if sched.closed:
        return result

    snap = build_snapshot(
        branch,
        sched.periods[0].starts_at,
        sched.periods[-1].ends_at,
        buffer=timedelta(minutes=settings.cleaning_buffer_minutes),
    )
    current = now()
    earliest = current + timedelta(minutes=settings.min_advance_minutes if online else 0)
    latest = current + timedelta(days=settings.max_advance_days)

    for seg, start, dur, reason in iter_candidates(sched, duration_minutes, online=online):
        interval = timedelta(minutes=seg.config.interval)
        floor = current - interval + timedelta(microseconds=1) if walk_in else earliest
        if start < floor:
            state, reason = "passed", ("passed" if start < current else "too_soon")
        elif start > latest:
            state, reason = "unavailable", "too_far_ahead"
        elif reason:
            state = "unavailable"
        else:
            req = AllocationRequest(
                guests=guests,
                start=start,
                end=start + timedelta(minutes=dur),
                strategy=settings.allocation_strategy,
                online=online,
                section_id=section_id,
                combinations_enabled=settings.combinations_enabled,
                exclude_reservation=exclude_reservation,
                buffer=timedelta(minutes=seg.config.buffer),
            )
            state = "available" if allocate(snap, req) else "full"
            reason = None if state == "available" else "full"
            seats = free_seats(
                snap,
                start,
                start + timedelta(minutes=dur),
                online=online,
                section_id=section_id,
                buffer=timedelta(minutes=seg.config.buffer),
                exclude_reservation=exclude_reservation,
            )
        slot = {
            **_slot_payload(sched, seg, start, dur),
            "state": state,
            "available": state == "available",
            "reason": reason,
            "reason_text": REASON_TEXT.get(reason, "") if reason else "",
            # Free seats for the whole stay (incl. cleaning) on tables this channel may use:
            # a figure for guests, never which tables. 0 when the time can't be booked at all.
            "seats_available": seats if state in ("available", "full") else 0,
        }
        if walk_in:
            slot["seatable_now"] = state == "available" and seat_now_allowed(
                start, interval, current
            )
        result["slots"].append(slot)
    return result


def preview_candidates(
    branch: Branch,
    day: date,
    *,
    settings: BranchBookingSettings | None = None,
    duration_minutes: int | None = None,
) -> dict:
    """Candidate start times from the schedule alone (no tables), optionally for UNSAVED
    settings: the Booking Settings page preview uses the real generator this way."""
    data = ScheduleData(branch, day - timedelta(days=1), day, settings=settings)
    sched = data.resolve(day)
    result = _day_header(sched, 0, duration_minutes)
    for seg, start, dur, reason in iter_candidates(sched, duration_minutes, online=False):
        result["slots"].append(
            {
                **_slot_payload(sched, seg, start, dur),
                "state": "unavailable" if reason else "available",
                "available": reason is None,
                "reason": reason,
                "reason_text": REASON_TEXT.get(reason, "") if reason else "",
            }
        )
    return result


def nearest_alternatives(
    branch: Branch,
    day: date,
    guests: int,
    around: datetime,
    *,
    online: bool,
    limit: int = 6,
    duration_minutes: int | None = None,
) -> list[dict]:
    """Available slots on the same day, closest to the requested time first."""
    data = generate_slots(branch, day, guests, online=online, duration_minutes=duration_minutes)
    available = [s for s in data["slots"] if s["available"]]
    available.sort(key=lambda s: abs(datetime.fromisoformat(s["start_at"]) - around))
    return sorted(available[:limit], key=lambda s: s["start_at"])
