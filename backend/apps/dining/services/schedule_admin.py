"""Administering schedules: weekly hours, date overrides (special hours, holidays,
closures), partial-day closures / online booking blocks, booking rules and settings.

Protection rules (spec 17):
- every change that could make an existing booking invalid is checked first against all
  upcoming reservations of the branch, using the SAME resolver as bookings, applied to
  the *proposed* schedule;
- conflicting changes are refused (409 ``schedule_conflicts`` listing the affected
  reservations). Nothing is cancelled or moved silently; staff reschedule / cancel the
  listed reservations, then apply the change;
- every mutating call accepts ``dry_run`` and returns the same impact preview without
  saving;
- changes run under the branch schedule EXCLUSIVE lock; bookings hold a SHARE lock while
  they re-validate, so a booking can't be confirmed against hours being closed at the
  same moment;
- booking intervals, durations and cleaning buffers apply prospectively: existing
  bookings keep their agreed times and their snapshotted buffer.
"""

from __future__ import annotations

import itertools
from collections import Counter, defaultdict
from dataclasses import dataclass
from datetime import date, time, timedelta

from django.db import transaction
from django.db.models import Count, Q, Sum

from apps.branches.models import Branch
from apps.core.exceptions import BusinessRuleViolation, ConflictError
from apps.core.models import audit
from apps.dining.models import (
    BookingRule,
    BranchBookingSettings,
    ClosureKind,
    OperatingPeriod,
    Reservation,
    ReservationSource,
    ReservationStatus,
    ScheduleClosure,
    SpecialDayKind,
    SpecialOperatingDay,
    TableBlock,
)
from apps.dining.services.schedule import (
    LEVEL_DATE,
    ScheduleData,
    branch_tz,
    get_settings,
    local_datetime,
    lock_schedule,
    now,
    rule_level,
)

S = ReservationStatus
UPCOMING = [S.PENDING_APPROVAL, S.HELD, S.CONFIRMED]
MAX_RANGE_DAYS = 366
WEEKDAY_NAMES = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"]

REASON_TEXT = {
    "closed": "The branch would be closed on this date.",
    "outside_hours": "The booking would fall outside the new opening hours.",
    "closure": "The booking overlaps the new closure.",
}


# ---------------------------------------------------------------------------------------
# Conflict detection
# ---------------------------------------------------------------------------------------


def upcoming_reservations(branch: Branch, *, dates: set[date] | None = None) -> list[Reservation]:
    """Reservations that haven't started yet and still hold (or will hold) a table."""
    current = now()
    qs = (
        Reservation.objects.filter(branch=branch, status__in=UPCOMING, start_at__gte=current)
        .exclude(Q(status__in=[S.HELD, S.PENDING_APPROVAL]) & Q(hold_expires_at__lte=current))
        .prefetch_related("table_assignments__table")
        .order_by("start_at")
    )
    if dates is not None:
        qs = qs.filter(service_date__in=dates)
    return list(qs)


def _table_codes(res: Reservation) -> list[str]:
    return sorted(a.table.code for a in res.table_assignments.all() if a.is_active)


def reservation_conflict(data: ScheduleData, res: Reservation) -> str | None:
    sched = data.resolve(res.service_date)
    if sched.closed:
        return "closed"
    if not any(p.contains(res.start_at, res.end_at) for p in sched.periods):
        return "outside_hours"
    # Existing bookings are only invalidated by real closures, never by online-only blocks.
    if any(c.overlaps(res.start_at, res.end_at) for c in sched.closures_for(online=False)):
        return "closure"
    return None


def conflict_payload(branch: Branch, res: Reservation, reason: str) -> dict:
    tz = branch_tz(branch)
    return {
        "id": str(res.public_id),
        "reference": res.reference,
        "customer_name": res.customer_name,
        "guest_count": res.guest_count,
        "service_date": res.service_date.isoformat(),
        "start_at": res.start_at.isoformat(),
        "end_at": res.end_at.isoformat(),
        "label": f"{res.start_at.astimezone(tz):%H:%M}-{res.end_at.astimezone(tz):%H:%M}",
        "status": res.status,
        "source": res.source,
        "tables": _table_codes(res),
        "reason": reason,
        "reason_text": REASON_TEXT[reason],
    }


def find_conflicts(
    branch: Branch, data: ScheduleData, reservations: list[Reservation]
) -> list[dict]:
    out = []
    for res in reservations:
        reason = reservation_conflict(data, res)
        if reason:
            out.append(conflict_payload(branch, res, reason))
    return out


@dataclass
class Impact:
    conflicts: list[dict]
    affected_dates: list[str]
    summary: str

    def as_dict(self) -> dict:
        return {
            "conflicts": self.conflicts,
            "conflict_count": len(self.conflicts),
            "affected_dates": self.affected_dates,
            "summary": self.summary,
        }


def _span(reservations: list[Reservation], extra: list[date] | None = None) -> tuple[date, date]:
    days = [r.service_date for r in reservations] + list(extra or [])
    today = now().date()
    if not days:
        return today, today
    return min(days), max(days)


def _guard(impact: Impact, dry_run: bool) -> None:
    if impact.conflicts and not dry_run:
        raise ConflictError(
            f"{len(impact.conflicts)} upcoming reservation(s) would no longer fit. Reschedule or "
            "cancel them first; reservations are never changed automatically.",
            code="schedule_conflicts",
            **impact.as_dict(),
        )


# ---------------------------------------------------------------------------------------
# Period validation helpers
# ---------------------------------------------------------------------------------------


def _minutes(t: time) -> int:
    return t.hour * 60 + t.minute


def _intervals(periods: list[tuple[time, time]]) -> list[tuple[int, int]]:
    out = []
    for opens, closes in periods:
        start, end = _minutes(opens), _minutes(closes)
        if end <= start:
            end += 24 * 60  # closes after midnight (next day)
        out.append((start, end))
    return sorted(out)


def validate_day_periods(periods: list[tuple[time, time]], label: str = "") -> None:
    where = f" on {label}" if label else ""
    if len(set(periods)) != len(periods):
        raise BusinessRuleViolation(f"Duplicate opening periods{where}.", code="duplicate_hours")
    for opens, closes in periods:
        if opens == closes:
            raise BusinessRuleViolation(
                f"An opening period{where} opens and closes at the same time.",
                code="invalid_hours",
            )
    spans = _intervals(periods)
    if any(a[1] > b[0] for a, b in itertools.pairwise(spans)):
        raise BusinessRuleViolation(f"Opening periods{where} overlap.", code="overlapping_hours")
    if spans and spans[-1][1] - spans[0][0] > 36 * 60:
        raise BusinessRuleViolation(
            f"Opening periods{where} span more than 36 hours.", code="invalid_hours"
        )


# ---------------------------------------------------------------------------------------
# Weekly schedule
# ---------------------------------------------------------------------------------------


@transaction.atomic
def save_weekly_hours(
    branch: Branch, actor, periods: list[dict], *, dry_run: bool = False
) -> tuple[list[OperatingPeriod], Impact]:
    """Replace the recurring weekly schedule (all weekdays at once)."""
    by_day: dict[int, list[tuple[time, time]]] = defaultdict(list)
    for p in periods:
        by_day[p["weekday"]].append((p["opens_at"], p["closes_at"]))
    for wd, day_periods in by_day.items():
        validate_day_periods(day_periods, WEEKDAY_NAMES[wd])

    lock_schedule(branch)
    reservations = upcoming_reservations(branch)
    first, last = _span(reservations)
    proposed = ScheduleData(
        branch,
        first,
        last,
        weekly=[(p["weekday"], p["opens_at"], p["closes_at"]) for p in periods],
    )
    old = {
        (p.weekday, p.opens_at, p.closes_at) for p in OperatingPeriod.objects.filter(branch=branch)
    }
    new = {(p["weekday"], p["opens_at"], p["closes_at"]) for p in periods}
    changed_days = sorted({wd for wd, *_ in old ^ new})
    impact = Impact(
        find_conflicts(branch, proposed, reservations),
        [],
        "No weekdays change."
        if not changed_days
        else "Changes " + ", ".join(WEEKDAY_NAMES[d] for d in changed_days) + " every week.",
    )
    _guard(impact, dry_run)
    if dry_run:
        return [], impact
    OperatingPeriod.objects.filter(branch=branch).delete()
    created = OperatingPeriod.objects.bulk_create(
        OperatingPeriod(branch=branch, **p) for p in periods
    )
    audit(
        actor,
        branch,
        "operating_hours.replaced",
        branch,
        {"periods": len(created), "weekdays_changed": changed_days},
    )
    return created, impact


# ---------------------------------------------------------------------------------------
# Date overrides
# ---------------------------------------------------------------------------------------

OVERRIDE_ACTIONS = ("special_hours", "close", "holiday", "restore")
SCOPES = ("date", "dates", "range", "weekday")


def target_dates(
    scope: str,
    *,
    dates: list[date] | None = None,
    start_date: date | None = None,
    end_date: date | None = None,
) -> list[date]:
    if scope == "date":
        if not dates or len(dates) != 1:
            raise BusinessRuleViolation("Choose one date.", code="invalid_scope")
        return list(dates)
    if scope == "dates":
        if not dates:
            raise BusinessRuleViolation("Choose at least one date.", code="invalid_scope")
        if len(dates) > MAX_RANGE_DAYS:
            raise BusinessRuleViolation("Too many dates selected.", code="invalid_scope")
        return sorted(set(dates))
    if scope == "range":
        if not start_date or not end_date or end_date < start_date:
            raise BusinessRuleViolation(
                "Choose a start date and an end date on or after it.", code="invalid_scope"
            )
        days = (end_date - start_date).days + 1
        if days > MAX_RANGE_DAYS:
            raise BusinessRuleViolation(
                f"A date range can cover at most {MAX_RANGE_DAYS} days.", code="invalid_scope"
            )
        return [start_date + timedelta(days=i) for i in range(days)]
    raise BusinessRuleViolation("Unknown scope.", code="invalid_scope")


@transaction.atomic
def apply_override(
    branch: Branch,
    actor,
    *,
    action: str,
    scope: str,
    dates: list[date] | None = None,
    start_date: date | None = None,
    end_date: date | None = None,
    weekday: int | None = None,
    periods: list[dict] | None = None,
    note: str = "",
    dry_run: bool = False,
) -> dict:
    """Calendar action. ``scope == "weekday"`` changes the recurring weekly schedule for
    that weekday (no per-date rows); other scopes write date overrides."""
    if action not in OVERRIDE_ACTIONS:
        raise BusinessRuleViolation("Unknown action.", code="invalid_action")
    hours = [(p["opens_at"], p["closes_at"]) for p in (periods or [])]
    if action == "special_hours":
        if not hours:
            raise BusinessRuleViolation(
                "Add at least one operating period.", code="invalid_special_day"
            )
        validate_day_periods(hours)

    if scope == "weekday":
        if weekday is None or not 0 <= weekday <= 6:
            raise BusinessRuleViolation("Choose a weekday.", code="invalid_scope")
        if action in ("holiday", "restore"):
            raise BusinessRuleViolation(
                "Holidays and restoring apply to specific dates, not every week.",
                code="invalid_scope",
            )
        others = [
            {"weekday": p.weekday, "opens_at": p.opens_at, "closes_at": p.closes_at}
            for p in OperatingPeriod.objects.filter(branch=branch).exclude(weekday=weekday)
        ]
        new_day = (
            [{"weekday": weekday, "opens_at": o, "closes_at": c} for o, c in hours]
            if action == "special_hours"
            else []
        )
        _, impact = save_weekly_hours(branch, actor, others + new_day, dry_run=dry_run)
        impact.summary = (
            f"Every {WEEKDAY_NAMES[weekday]}: "
            + (
                "closed"
                if action == "close"
                else ", ".join(f"{o:%H:%M}-{c:%H:%M}" for o, c in hours)
            )
            + " (weekly schedule)."
        )
        return {"applied": not dry_run, **impact.as_dict()}

    days = target_dates(scope, dates=dates, start_date=start_date, end_date=end_date)
    lock_schedule(branch)
    reservations = upcoming_reservations(branch, dates=set(days))
    existing: dict[date, list[SpecialOperatingDay]] = defaultdict(list)
    first, last = days[0] - timedelta(days=1), days[-1]
    for sd in SpecialOperatingDay.objects.filter(branch=branch, date__gte=first, date__lte=last):
        existing[sd.date].append(sd)

    def build(day: date) -> list[SpecialOperatingDay]:
        if action == "restore":
            return []
        if action == "special_hours":
            return [
                SpecialOperatingDay(
                    branch=branch,
                    date=day,
                    kind=SpecialDayKind.SPECIAL_HOURS,
                    is_closed=False,
                    opens_at=o,
                    closes_at=c,
                    note=note,
                )
                for o, c in hours
            ]
        return [
            SpecialOperatingDay(
                branch=branch,
                date=day,
                kind=SpecialDayKind.HOLIDAY if action == "holiday" else SpecialDayKind.CLOSED,
                is_closed=True,
                note=note,
            )
        ]

    proposed_special = dict(existing)
    new_rows: list[SpecialOperatingDay] = []
    for day in days:
        rows = build(day)
        proposed_special[day] = rows
        new_rows.extend(rows)
    proposed = ScheduleData(branch, first, last, special=proposed_special)
    impact = Impact(
        find_conflicts(branch, proposed, reservations),
        [d.isoformat() for d in days],
        {
            "special_hours": "Special hours",
            "close": "Closed",
            "holiday": "Holiday",
            "restore": "Regular weekly hours restored",
        }[action]
        + f" on {len(days)} date(s).",
    )
    _guard(impact, dry_run)
    if not dry_run:
        SpecialOperatingDay.objects.filter(branch=branch, date__in=days).delete()
        SpecialOperatingDay.objects.bulk_create(new_rows)
        audit(
            actor,
            branch,
            f"schedule_override.{action}",
            branch,
            {"dates": impact.affected_dates[:31], "count": len(days), "note": note},
        )
    return {"applied": not dry_run, **impact.as_dict()}


# ---------------------------------------------------------------------------------------
# Partial-day closures and online booking blocks
# ---------------------------------------------------------------------------------------


@transaction.atomic
def add_closures(
    branch: Branch,
    actor,
    *,
    kind: str,
    scope: str,
    start_time: time,
    end_time: time,
    reason: str = "",
    dates: list[date] | None = None,
    start_date: date | None = None,
    end_date: date | None = None,
    dry_run: bool = False,
) -> tuple[list[ScheduleClosure], dict]:
    if kind not in ClosureKind.values:
        raise BusinessRuleViolation("Unknown closure type.", code="invalid_closure")
    if start_time == end_time:
        raise BusinessRuleViolation("The closure must end after it starts.", code="invalid_time")
    days = target_dates(scope, dates=dates, start_date=start_date, end_date=end_date)
    lock_schedule(branch)
    rows = []
    for day in days:
        end_day = day + timedelta(days=1) if end_time <= start_time else day
        rows.append(
            ScheduleClosure(
                branch=branch,
                kind=kind,
                starts_at=local_datetime(branch, day, start_time),
                ends_at=local_datetime(branch, end_day, end_time),
                reason=reason,
                created_by=actor if getattr(actor, "is_authenticated", False) else None,
            )
        )
    reservations = upcoming_reservations(branch, dates=set(days) | {d + timedelta(1) for d in days})
    first, last = days[0] - timedelta(days=1), days[-1] + timedelta(days=1)
    current = list(
        ScheduleClosure.objects.filter(
            branch=branch,
            cancelled_at__isnull=True,
            starts_at__lt=local_datetime(branch, last + timedelta(days=1), time.min),
            ends_at__gt=local_datetime(branch, first, time.min),
        )
    )
    proposed = ScheduleData(branch, first, last, closures=current + rows)
    # An online booking block never invalidates existing bookings (it only stops new
    # online ones); a partial closure does.
    conflicts = (
        find_conflicts(branch, proposed, reservations)
        if kind == ClosureKind.PARTIAL_CLOSURE
        else []
    )
    impact = Impact(
        conflicts,
        [d.isoformat() for d in days],
        f"{ClosureKind(kind).label} {start_time:%H:%M}-{end_time:%H:%M} on {len(days)} date(s).",
    )
    _guard(impact, dry_run)
    if dry_run:
        return [], {"applied": False, **impact.as_dict()}
    created = ScheduleClosure.objects.bulk_create(rows)
    audit(
        actor,
        branch,
        "schedule_closure.created",
        branch,
        {"kind": kind, "dates": impact.affected_dates[:31], "reason": reason},
    )
    return created, {"applied": True, **impact.as_dict()}


@transaction.atomic
def cancel_closure(branch: Branch, actor, closure: ScheduleClosure) -> ScheduleClosure:
    if closure.cancelled_at is None:
        closure.cancelled_at = now()
        closure.save(update_fields=["cancelled_at", "updated_at"])
        audit(actor, branch, "schedule_closure.cancelled", closure, {"kind": closure.kind})
    return closure


# ---------------------------------------------------------------------------------------
# Booking rules
# ---------------------------------------------------------------------------------------

RULE_FIELDS = (
    "name",
    "weekdays",
    "specific_date",
    "start_time",
    "end_time",
    "slot_interval_minutes",
    "dining_duration_minutes",
    "flexible_duration_enabled",
    "allowed_durations",
    "min_duration_minutes",
    "max_duration_minutes",
    "cleaning_buffer_minutes",
    "restrict_to_period",
    "is_active",
)


def _rule_days(rule: BookingRule) -> set:
    if rule.specific_date:
        return {("date", rule.specific_date)}
    return {("wd", d) for d in (rule.weekdays or range(7))}


def validate_rule(branch: Branch, rule: BookingRule) -> None:
    settings = get_settings(branch)
    if not rule.name.strip():
        raise BusinessRuleViolation("Give the rule a name.", code="invalid_rule")
    if rule.end_time <= rule.start_time:
        raise BusinessRuleViolation(
            "The rule must end after it starts (same day).", code="invalid_rule"
        )
    if rule.specific_date and rule.weekdays:
        raise BusinessRuleViolation(
            "A rule applies either to a specific date or to weekdays, not both.",
            code="invalid_rule",
        )
    if len(set(rule.weekdays)) != len(rule.weekdays) or any(not 0 <= d <= 6 for d in rule.weekdays):
        raise BusinessRuleViolation("Choose valid weekdays.", code="invalid_rule")
    rule.weekdays = sorted(rule.weekdays)

    default = rule.dining_duration_minutes or settings.dining_duration_minutes
    lo = rule.min_duration_minutes or min(settings.min_duration_minutes, default)
    hi = rule.max_duration_minutes or max(settings.max_duration_minutes, default)
    if lo > hi:
        raise BusinessRuleViolation(
            "Minimum duration can't exceed maximum duration.", code="invalid_rule"
        )
    flexible = (
        settings.flexible_duration_enabled
        if rule.flexible_duration_enabled is None
        else rule.flexible_duration_enabled
    )
    allowed = rule.allowed_durations or settings.allowed_durations
    if rule.allowed_durations is not None:
        rule.allowed_durations = sorted(set(rule.allowed_durations)) or None
    if flexible:
        in_range = [d for d in allowed if lo <= d <= hi]
        if not in_range:
            raise BusinessRuleViolation(
                "At least one allowed duration must be between the minimum and maximum.",
                code="invalid_rule",
            )
        if default not in in_range:
            raise BusinessRuleViolation(
                f"The default duration ({default} min) must be one of the allowed durations.",
                code="invalid_rule",
            )

    if not rule.is_active:
        return
    level = rule_level(rule)
    mine = _rule_days(rule)
    others = BookingRule.objects.filter(branch=branch, is_active=True).exclude(pk=rule.pk)
    for other in others:
        if rule_level(other) != level or not (mine & _rule_days(other)):
            continue
        if other.start_time < rule.end_time and rule.start_time < other.end_time:
            raise BusinessRuleViolation(
                f"This rule overlaps “{other.name}” ({other.start_time:%H:%M}-"
                f"{other.end_time:%H:%M}) on the same day. Rules of the same kind can't "
                "overlap, so it is always clear which one applies.",
                code="conflicting_rules",
            )


@transaction.atomic
def save_rule(branch: Branch, actor, rule: BookingRule | None, **data) -> tuple[BookingRule, dict]:
    lock_schedule(branch)
    creating = rule is None
    rule = rule or BookingRule(branch=branch)
    for name, value in data.items():
        if name in RULE_FIELDS:
            setattr(rule, name, value)
    if rule.weekdays is None:
        rule.weekdays = []
    validate_rule(branch, rule)
    rule.save()
    affected = upcoming_reservations(branch).__len__()
    audit(
        actor,
        branch,
        "booking_rule.created" if creating else "booking_rule.updated",
        rule,
        {k: str(v) for k, v in data.items()},
    )
    return rule, {
        "summary": "Applies to new bookings only. Existing reservations keep their agreed "
        "times, durations and cleaning buffers.",
        "upcoming_reservations_unchanged": affected,
    }


@transaction.atomic
def delete_rule(branch: Branch, actor, rule: BookingRule) -> None:
    lock_schedule(branch)
    audit(actor, branch, "booking_rule.deleted", rule, {"name": rule.name})
    rule.delete()


# ---------------------------------------------------------------------------------------
# Booking settings
# ---------------------------------------------------------------------------------------

SETTING_CHECKS = (
    ("min_guests", "max_guests", "Minimum guests can't exceed maximum guests."),
    (
        "max_online_guests",
        "max_guests",
        "The online group limit can't exceed the maximum party size.",
    ),
    (
        "min_duration_minutes",
        "max_duration_minutes",
        "Minimum dining duration can't exceed the maximum.",
    ),
)


def validate_settings(settings: BranchBookingSettings) -> None:
    for lo, hi, message in SETTING_CHECKS:
        if getattr(settings, lo) > getattr(settings, hi):
            raise BusinessRuleViolation(message, code="invalid_settings", field=lo)
    allowed = sorted(set(settings.allowed_durations or []))
    settings.allowed_durations = allowed
    if settings.flexible_duration_enabled:
        if not allowed:
            raise BusinessRuleViolation(
                "Add at least one allowed dining duration.",
                code="invalid_settings",
                field="allowed_durations",
            )
        outside = [
            d
            for d in allowed
            if not settings.min_duration_minutes <= d <= settings.max_duration_minutes
        ]
        if outside:
            raise BusinessRuleViolation(
                "Allowed durations must be between the minimum and maximum duration "
                f"({', '.join(map(str, outside))} min is outside).",
                code="invalid_settings",
                field="allowed_durations",
            )
        if settings.dining_duration_minutes not in allowed:
            raise BusinessRuleViolation(
                "The default dining duration must be one of the allowed durations.",
                code="invalid_settings",
                field="dining_duration_minutes",
            )


@transaction.atomic
def update_settings(branch: Branch, actor, **data) -> BranchBookingSettings:
    settings = lock_schedule(branch)
    before = {k: getattr(settings, k) for k in data}
    for name, value in data.items():
        setattr(settings, name, value)
    validate_settings(settings)
    settings.save()
    changed = {k: {"from": str(before[k]), "to": str(v)} for k, v in data.items() if before[k] != v}
    if changed:
        audit(actor, branch, "booking_settings.updated", settings, changed)
    return settings


def draft_settings(branch: Branch, **data) -> BranchBookingSettings:
    """An UNSAVED copy of the branch settings with changes applied (for previews)."""
    settings = get_settings(branch)
    draft = BranchBookingSettings(
        **{
            f.attname: getattr(settings, f.attname)
            for f in BranchBookingSettings._meta.concrete_fields
        }
    )
    for name, value in data.items():
        setattr(draft, name, value)
    validate_settings(draft)
    return draft


# ---------------------------------------------------------------------------------------
# Calendar
# ---------------------------------------------------------------------------------------


def calendar(branch: Branch, first: date, last: date) -> dict:
    """Month/range view: effective schedule + reservation counts + conflicts per date."""
    if (last - first).days > 62:
        raise BusinessRuleViolation("Choose a range of at most 62 days.", code="invalid_range")
    data = ScheduleData(branch, first - timedelta(days=1), last)
    counts = {
        row["service_date"]: row
        for row in Reservation.objects.filter(
            branch=branch,
            service_date__gte=first,
            service_date__lte=last,
            status__in=[S.CONFIRMED, S.CHECKED_IN, S.COMPLETED, S.PENDING_APPROVAL, S.HELD],
        )
        .values("service_date")
        .annotate(n=Count("id"), covers=Sum("guest_count"))
    }
    upcoming = [r for r in upcoming_reservations(branch) if first <= r.service_date <= last]
    conflict_days = Counter(
        r.service_date for r in upcoming if reservation_conflict(data, r) is not None
    )
    window_start = local_datetime(branch, first, time.min)
    window_end = local_datetime(branch, last + timedelta(days=1), time.min)
    tz = branch_tz(branch)
    block_days: Counter = Counter()
    for block in TableBlock.objects.filter(
        branch=branch, cancelled_at__isnull=True, starts_at__lt=window_end, ends_at__gt=window_start
    ).only("starts_at", "ends_at"):
        day = max(block.starts_at, window_start).astimezone(tz).date()
        end_day = min(block.ends_at, window_end).astimezone(tz).date()
        while day <= end_day and day <= last:
            block_days[day] += 1
            day += timedelta(days=1)

    days = []
    day = first
    while day <= last:
        sched = data.resolve(day).as_dict()
        row = counts.get(day, {})
        days.append(
            {
                "date": sched["date"],
                "weekday": sched["weekday"],
                "source": sched["source"],
                "closed": sched["closed"],
                "note": sched["note"],
                "periods": sched["periods"],
                "closures": sched["closures"],
                "rules": sorted({s["rule_name"] for s in sched["segments"] if s["rule_name"]}),
                "reservations": row.get("n", 0),
                "covers": row.get("covers") or 0,
                "conflicts": conflict_days.get(day, 0),
                "table_blocks": block_days.get(day, 0),
            }
        )
        day += timedelta(days=1)
    return {
        "timezone": branch.timezone,
        "first": first.isoformat(),
        "last": last.isoformat(),
        "days": days,
    }


def calendar_day(branch: Branch, day: date) -> dict:
    data = ScheduleData(branch, day - timedelta(days=1), day)
    sched = data.resolve(day)
    reservations = list(
        Reservation.objects.filter(
            branch=branch,
            service_date=day,
            status__in=[S.CONFIRMED, S.CHECKED_IN, S.COMPLETED, S.PENDING_APPROVAL, S.HELD],
        )
        .prefetch_related("table_assignments__table")
        .order_by("start_at")
    )
    current = now()
    conflicts = [
        conflict_payload(branch, r, reason)
        for r in reservations
        if r.start_at >= current
        and r.status in UPCOMING
        and (reason := reservation_conflict(data, r))
    ]
    special = list(SpecialOperatingDay.objects.filter(branch=branch, date=day))
    rules = [
        {
            "id": r.id,
            "name": r.name,
            "level": "date" if rule_level(r) == LEVEL_DATE else "weekday",
            "start_time": r.start_time.strftime("%H:%M"),
            "end_time": r.end_time.strftime("%H:%M"),
        }
        for r in data.rules
        if (r.specific_date == day)
        or (not r.specific_date and (not r.weekdays or day.weekday() in r.weekdays))
    ]
    return {
        **sched.as_dict(),
        "reservation_count": len(reservations),
        "covers": sum(r.guest_count for r in reservations),
        "walk_ins": sum(1 for r in reservations if r.source == ReservationSource.WALK_IN),
        "conflicts": conflicts,
        "special_days": [
            {
                "id": s.id,
                "kind": s.kind,
                "is_closed": s.is_closed,
                "opens_at": s.opens_at.strftime("%H:%M") if s.opens_at else None,
                "closes_at": s.closes_at.strftime("%H:%M") if s.closes_at else None,
                "note": s.note,
            }
            for s in special
        ],
        "rules": rules,
        "is_past": day < current.astimezone(branch_tz(branch)).date(),
    }


__all__ = [
    "add_closures",
    "apply_override",
    "calendar",
    "calendar_day",
    "cancel_closure",
    "delete_rule",
    "draft_settings",
    "save_rule",
    "save_weekly_hours",
    "update_settings",
]
