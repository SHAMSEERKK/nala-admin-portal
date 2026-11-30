"""Alternative availability suggestions when a requested booking can't be made.

Reused by the admin portal and (later) the customer website. Suggestions keep the guest
count; the requested duration is preserved wherever possible. Nothing is ever chosen
automatically: the caller shows the options and the user picks one explicitly.

Order of preference:
1. same date, same duration, earlier / later start times (nearest first);
2. same date, same time, shorter durations the branch allows (explicit alternative);
3. other dates within ``alternative_search_days``, same duration, around the same time.
"""

from datetime import date, datetime, timedelta

from apps.branches.models import Branch
from apps.dining.services.schedule import ScheduleData, branch_tz, get_settings
from apps.dining.services.slots import generate_slots


def _public(slot: dict, include_internal: bool) -> dict:
    keys = ("id", "start_at", "end_at", "label", "duration_minutes")
    data = {k: slot[k] for k in keys}
    if include_internal:
        data["release_at"] = slot["release_at"]
        data["rule_name"] = slot["rule_name"]
    return data


def suggest(
    branch: Branch,
    day: date,
    guests: int,
    *,
    around: datetime | None = None,
    duration_minutes: int | None = None,
    online: bool = False,
    per_side: int = 3,
    include_internal: bool = True,
    exclude_reservation: int | None = None,
) -> dict:
    settings = get_settings(branch)
    tz = branch_tz(branch)
    data = ScheduleData(
        branch, day - timedelta(days=1), day + timedelta(days=settings.alternative_search_days)
    )
    sched = data.resolve(day)
    same_day = generate_slots(
        branch,
        day,
        guests,
        online=online,
        duration_minutes=duration_minutes,
        exclude_reservation=exclude_reservation,
        schedule=sched,
    )
    available = [s for s in same_day["slots"] if s["available"]]
    pivot = around or (datetime.fromisoformat(available[0]["start_at"]) if available else None)

    earlier, later = [], []
    if pivot is not None:
        for slot in available:
            start = datetime.fromisoformat(slot["start_at"])
            (earlier if start < pivot else later if start > pivot else []).append(slot)
        earlier = earlier[-per_side:]
        later = later[:per_side]

    shorter: list[dict] = []
    requested = duration_minutes or same_day["default_duration_minutes"]
    if pivot is not None:
        for dur in sorted(
            (d for d in same_day["allowed_durations"] if d < requested), reverse=True
        ):
            alt = generate_slots(
                branch,
                day,
                guests,
                online=online,
                duration_minutes=dur,
                exclude_reservation=exclude_reservation,
                schedule=sched,
            )
            match = next(
                (s for s in alt["slots"] if s["available"] and s["start_at"] == pivot.isoformat()),
                None,
            )
            if match:
                shorter.append(match)

    other_dates: list[dict] = []
    local_time = pivot.astimezone(tz).time() if pivot else None
    for offset in range(1, settings.alternative_search_days + 1):
        other = day + timedelta(days=offset)
        alt_sched = data.resolve(other)
        if alt_sched.closed:
            continue
        alt = generate_slots(
            branch,
            other,
            guests,
            online=online,
            duration_minutes=duration_minutes,
            exclude_reservation=exclude_reservation,
            schedule=alt_sched,
        )
        free = [s for s in alt["slots"] if s["available"]]
        if not free:
            continue
        if local_time is not None:
            target = datetime.combine(other, local_time, tzinfo=tz)
            free.sort(key=lambda s: abs(datetime.fromisoformat(s["start_at"]) - target))
        other_dates.append(
            {
                "date": other.isoformat(),
                "slots": [
                    _public(s, include_internal)
                    for s in sorted(free[:3], key=lambda s: s["start_at"])
                ],
            }
        )
        if len(other_dates) >= 3:
            break

    return {
        "date": day.isoformat(),
        "guests": guests,
        "duration_minutes": requested,
        "earlier": [_public(s, include_internal) for s in earlier],
        "later": [_public(s, include_internal) for s in later],
        "shorter_durations": [_public(s, include_internal) for s in shorter],
        "other_dates": other_dates,
    }
