"""Schedule resolution: branch time zones, operating hours, overrides, closures and
booking rules. This module is the ONE place that decides when a branch is open and
which booking configuration applies; slots, availability, reservations, the timeline,
the calendar and the public API all go through it.

Resolution for a branch + service date (``ScheduleData.resolve``):

1. branch IANA time zone;
2. weekly recurring periods for the weekday;
3. a date-specific override (``SpecialOperatingDay``) replaces the weekly periods;
4. holidays / full-day closures win over everything (no periods);
5. partial-day closures and online booking blocks (``ScheduleClosure``) are listed
   separately and removed from availability by the slot generator;
6. booking rules: date rule > weekday rule > every-day rule > branch defaults, evaluated
   at the booking's START time. Rules of the same level never overlap (validated on save).

All datetimes are timezone-aware. Wall-clock values are interpreted in the branch's zone
and immediately converted to UTC; arithmetic is done in UTC because Python adds
timedeltas to same-zone aware datetimes in wall-clock time (a "60 minute" slot across a
DST change would last 0 or 120 minutes).

DST (UK: 01:00 GMT -> 02:00 BST in March, 02:00 BST -> 01:00 GMT in October):
- a nonexistent local time (01:30 on the spring-forward night) resolves with fold=0 to
  02:30 BST, one wall-clock hour later;
- an ambiguous local time (01:30 on the fall-back night) resolves to its first
  occurrence (BST).

A *service date* is the business day a period belongs to: a Friday 18:00-02:00 period
is Friday's, including the hours after midnight (``closes_at <= opens_at`` = overnight).
"""

from __future__ import annotations

import itertools
from dataclasses import dataclass, field
from datetime import UTC, date, datetime, time, timedelta
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from django.db import connection
from django.utils import timezone

from apps.branches.models import Branch
from apps.core.exceptions import BusinessRuleViolation
from apps.dining.models import (
    BookingRule,
    BranchBookingSettings,
    ClosingPolicy,
    OperatingPeriod,
    ScheduleClosure,
    SpecialDayKind,
    SpecialOperatingDay,
)

# ---------------------------------------------------------------------------------------
# Basics
# ---------------------------------------------------------------------------------------


def branch_tz(branch: Branch) -> ZoneInfo:
    try:
        return ZoneInfo(branch.timezone)
    except (ZoneInfoNotFoundError, ValueError) as exc:
        raise BusinessRuleViolation(
            "This branch's time zone is not configured correctly. Ask an administrator to "
            "set a valid time zone (for example Europe/London) in the branch settings.",
            code="invalid_branch_timezone",
        ) from exc


def now() -> datetime:
    return timezone.now()


def get_settings(branch: Branch) -> BranchBookingSettings:
    settings, _ = BranchBookingSettings.objects.get_or_create(branch=branch)
    return settings


def local_datetime(branch: Branch, day: date, at: time) -> datetime:
    """A branch-local wall-clock time as a UTC instant (see module notes on DST)."""
    return datetime.combine(day, at, tzinfo=branch_tz(branch)).astimezone(UTC)


def parse_local(branch: Branch, day: date, at: time) -> datetime:
    """Staff entered a local date + time: interpret in the branch time zone."""
    return local_datetime(branch, day, at)


def local_label(branch: Branch, start: datetime, end: datetime) -> str:
    tz = branch_tz(branch)
    return f"{start.astimezone(tz):%H:%M}-{end.astimezone(tz):%H:%M}"


def lock_schedule_shared(branch: Branch) -> None:
    """Bookings take a SHARE lock on the branch's settings row (they run concurrently
    with each other); schedule changes take an exclusive lock (``lock_schedule``). So a
    reservation can never be confirmed against hours that are being closed at the same
    moment: whichever commits second re-validates against the other's result."""
    get_settings(branch)
    with connection.cursor() as cur:
        cur.execute(
            "SELECT id FROM dining_booking_settings WHERE branch_id = %s FOR SHARE", [branch.id]
        )


def lock_schedule(branch: Branch) -> BranchBookingSettings:
    get_settings(branch)
    return BranchBookingSettings.objects.select_for_update().get(branch=branch)


# ---------------------------------------------------------------------------------------
# Value objects
# ---------------------------------------------------------------------------------------


@dataclass(frozen=True)
class Period:
    service_date: date
    starts_at: datetime
    ends_at: datetime

    def contains(self, start: datetime, end: datetime) -> bool:
        return self.starts_at <= start and end <= self.ends_at


@dataclass(frozen=True)
class Closure:
    id: int
    public_id: str
    kind: str
    starts_at: datetime
    ends_at: datetime
    reason: str
    online_only: bool

    def applies(self, *, online: bool) -> bool:
        return online or not self.online_only

    def overlaps(self, start: datetime, end: datetime) -> bool:
        return self.starts_at < end and self.ends_at > start


@dataclass(frozen=True)
class SlotConfig:
    """Effective booking configuration at a start time (branch defaults + rule)."""

    interval: int
    default_duration: int
    flexible: bool
    allowed_durations: tuple[int, ...]
    min_duration: int
    max_duration: int
    buffer: int
    closing_policy: str
    rule_id: int | None = None
    rule_name: str = ""
    restrict_to_period: bool = False
    #: The rule's own window on this date (UTC); bookings must end inside it when
    #: ``restrict_to_period`` is set.
    rule_window: tuple[datetime, datetime] | None = None

    @property
    def durations(self) -> tuple[int, ...]:
        """Durations a booking starting here may have, ascending."""
        if not self.flexible:
            return (self.default_duration,)
        return tuple(
            sorted(
                d
                for d in set(self.allowed_durations)
                if self.min_duration <= d <= self.max_duration
            )
        ) or (self.default_duration,)

    def resolve_duration(self, minutes: int | None) -> int:
        """Validate a requested duration (None = default). Never silently changes it."""
        if minutes is None:
            return self.default_duration
        if minutes in self.durations:
            return minutes
        if not self.flexible:
            raise BusinessRuleViolation(
                f"Bookings at this time last {self.default_duration} minutes.",
                code="invalid_duration",
                allowed_durations=list(self.durations),
            )
        listed = ", ".join(str(d) for d in self.durations)
        raise BusinessRuleViolation(
            f"Choose one of the allowed dining durations: {listed} minutes.",
            code="invalid_duration",
            allowed_durations=list(self.durations),
        )

    def as_dict(self) -> dict:
        return {
            "slot_interval_minutes": self.interval,
            "default_duration_minutes": self.default_duration,
            "flexible_duration_enabled": self.flexible,
            "allowed_durations": list(self.durations),
            "min_duration_minutes": self.min_duration,
            "max_duration_minutes": self.max_duration,
            "cleaning_buffer_minutes": self.buffer,
            "closing_policy": self.closing_policy,
            "rule_id": self.rule_id,
            "rule_name": self.rule_name,
            "restrict_to_period": self.restrict_to_period,
        }


@dataclass(frozen=True)
class Segment:
    """Part of an operating period governed by one configuration. Start times are
    generated from ``starts_at`` (the anchor) every ``config.interval`` minutes."""

    period: Period
    starts_at: datetime
    ends_at: datetime
    config: SlotConfig


@dataclass
class DaySchedule:
    branch: Branch
    service_date: date
    source: str  # weekly | special_hours | holiday | closed | none
    note: str
    periods: list[Period]
    closures: list[Closure]
    segments: list[Segment]
    defaults: SlotConfig
    special_day_ids: list[int] = field(default_factory=list)

    @property
    def closed(self) -> bool:
        return not self.periods

    def closures_for(self, *, online: bool) -> list[Closure]:
        return [c for c in self.closures if c.applies(online=online)]

    def segment_at(self, start: datetime) -> Segment | None:
        for seg in self.segments:
            if seg.starts_at <= start < seg.ends_at:
                return seg
        return None

    def config_at(self, start: datetime) -> SlotConfig:
        seg = self.segment_at(start)
        return seg.config if seg else self.defaults

    def as_dict(self) -> dict:
        tz = branch_tz(self.branch)

        def iso_local(dt: datetime) -> str:
            return dt.astimezone(tz).strftime("%H:%M")

        return {
            "date": self.service_date.isoformat(),
            "weekday": self.service_date.weekday(),
            "timezone": self.branch.timezone,
            "source": self.source,
            "closed": self.closed,
            "note": self.note,
            "periods": [
                {
                    "starts_at": p.starts_at.isoformat(),
                    "ends_at": p.ends_at.isoformat(),
                    "label": f"{iso_local(p.starts_at)}-{iso_local(p.ends_at)}",
                    "ends_next_day": p.ends_at.astimezone(tz).date() > self.service_date,
                }
                for p in self.periods
            ],
            "closures": [
                {
                    "id": c.public_id,
                    "kind": c.kind,
                    "starts_at": c.starts_at.isoformat(),
                    "ends_at": c.ends_at.isoformat(),
                    "label": f"{iso_local(c.starts_at)}-{iso_local(c.ends_at)}",
                    "reason": c.reason,
                    "online_only": c.online_only,
                }
                for c in self.closures
            ],
            "segments": [
                {
                    "starts_at": s.starts_at.isoformat(),
                    "ends_at": s.ends_at.isoformat(),
                    "label": f"{iso_local(s.starts_at)}-{iso_local(s.ends_at)}",
                    **s.config.as_dict(),
                }
                for s in self.segments
            ],
            "defaults": self.defaults.as_dict(),
            "special_day_ids": self.special_day_ids,
        }


# ---------------------------------------------------------------------------------------
# Loading + resolution
# ---------------------------------------------------------------------------------------

#: Rule precedence levels (higher wins).
LEVEL_EVERY_DAY, LEVEL_WEEKDAY, LEVEL_DATE = 1, 2, 3


def rule_level(rule: BookingRule) -> int:
    if rule.specific_date:
        return LEVEL_DATE
    return LEVEL_WEEKDAY if rule.weekdays else LEVEL_EVERY_DAY


def rule_applies_on(rule: BookingRule, day: date) -> bool:
    if not rule.is_active:
        return False
    if rule.specific_date:
        return rule.specific_date == day
    return not rule.weekdays or day.weekday() in rule.weekdays


def defaults_config(settings: BranchBookingSettings) -> SlotConfig:
    return SlotConfig(
        interval=settings.slot_interval_minutes,
        default_duration=settings.dining_duration_minutes,
        flexible=settings.flexible_duration_enabled,
        allowed_durations=tuple(settings.allowed_durations or ()),
        min_duration=settings.min_duration_minutes,
        max_duration=settings.max_duration_minutes,
        buffer=settings.cleaning_buffer_minutes,
        closing_policy=settings.closing_policy,
    )


def rule_config(base: SlotConfig, rule: BookingRule, window) -> SlotConfig:
    def pick(value, fallback):
        return fallback if value is None else value

    default = pick(rule.dining_duration_minutes, base.default_duration)
    allowed = tuple(rule.allowed_durations) if rule.allowed_durations else base.allowed_durations
    return SlotConfig(
        interval=pick(rule.slot_interval_minutes, base.interval),
        default_duration=default,
        flexible=pick(rule.flexible_duration_enabled, base.flexible),
        allowed_durations=allowed,
        min_duration=pick(rule.min_duration_minutes, min(base.min_duration, default)),
        max_duration=pick(rule.max_duration_minutes, max(base.max_duration, default)),
        buffer=pick(rule.cleaning_buffer_minutes, base.buffer),
        closing_policy=base.closing_policy,
        rule_id=rule.id,
        rule_name=rule.name,
        restrict_to_period=rule.restrict_to_period,
        rule_window=window,
    )


class ScheduleData:
    """Everything needed to resolve a range of service dates, loaded with four queries.

    ``weekly`` / ``special`` / ``rules`` / ``settings`` may be supplied to resolve a
    *proposed* schedule (impact previews) without touching the database.
    """

    def __init__(
        self,
        branch: Branch,
        first_day: date,
        last_day: date,
        *,
        settings: BranchBookingSettings | None = None,
        weekly: list[tuple[int, time, time]] | None = None,
        special: dict[date, list[SpecialOperatingDay]] | None = None,
        rules: list[BookingRule] | None = None,
        closures: list[ScheduleClosure] | None = None,
    ):
        self.branch = branch
        self.tz = branch_tz(branch)
        self.settings = settings or get_settings(branch)
        self.defaults = defaults_config(self.settings)
        if weekly is None:
            weekly = [
                (p.weekday, p.opens_at, p.closes_at)
                for p in OperatingPeriod.objects.filter(branch=branch)
            ]
        self.weekly: dict[int, list[tuple[time, time]]] = {}
        for wd, opens, closes in weekly:
            self.weekly.setdefault(wd, []).append((opens, closes))
        if special is None:
            special = {}
            for sd in SpecialOperatingDay.objects.filter(
                branch=branch, date__gte=first_day, date__lte=last_day
            ):
                special.setdefault(sd.date, []).append(sd)
        self.special = special
        self.rules = (
            rules
            if rules is not None
            else list(BookingRule.objects.filter(branch=branch, is_active=True))
        )
        if closures is None:
            window_start = local_datetime(branch, first_day, time.min)
            window_end = local_datetime(branch, last_day + timedelta(days=2), time.min)
            closures = list(
                ScheduleClosure.objects.filter(
                    branch=branch,
                    cancelled_at__isnull=True,
                    starts_at__lt=window_end,
                    ends_at__gt=window_start,
                )
            )
        self.closures = [
            Closure(c.id, str(c.public_id), c.kind, c.starts_at, c.ends_at, c.reason, c.online_only)
            for c in sorted(closures, key=lambda c: c.starts_at)
        ]
        self._cache: dict[date, DaySchedule] = {}

    def _local(self, day: date, at: time) -> datetime:
        return datetime.combine(day, at, tzinfo=self.tz).astimezone(UTC)

    def _period(self, day: date, opens: time, closes: time) -> Period:
        end_day = day + timedelta(days=1) if closes <= opens else day
        return Period(day, self._local(day, opens), self._local(end_day, closes))

    def resolve(self, day: date) -> DaySchedule:
        if day in self._cache:
            return self._cache[day]
        special = self.special.get(day, [])
        ids = [s.id for s in special]
        if any(s.is_closed for s in special):
            closed = next(s for s in special if s.is_closed)
            source = SpecialDayKind.HOLIDAY if closed.kind == SpecialDayKind.HOLIDAY else "closed"
            note = closed.note or ("Holiday" if source == SpecialDayKind.HOLIDAY else "Closed")
            periods: list[Period] = []
        elif special:
            source, note = SpecialDayKind.SPECIAL_HOURS, special[0].note
            periods = [self._period(day, s.opens_at, s.closes_at) for s in special]
        else:
            hours = self.weekly.get(day.weekday(), [])
            source, note = ("weekly", "") if hours else ("none", "Closed (no weekly hours)")
            periods = [self._period(day, o, c) for o, c in hours]
        periods.sort(key=lambda p: p.starts_at)
        if periods:
            lo, hi = periods[0].starts_at, periods[-1].ends_at
        else:
            lo, hi = self._local(day, time.min), self._local(day + timedelta(days=1), time.min)
        closures = [c for c in self.closures if c.overlaps(lo, hi)]
        result = DaySchedule(
            branch=self.branch,
            service_date=day,
            source=source,
            note=note,
            periods=periods,
            closures=closures,
            segments=self._segments(day, periods),
            defaults=self.defaults,
            special_day_ids=ids,
        )
        self._cache[day] = result
        return result

    def _segments(self, day: date, periods: list[Period]) -> list[Segment]:
        rules = [
            (rule_level(r), r, (self._local(day, r.start_time), self._local(day, r.end_time)))
            for r in self.rules
            if rule_applies_on(r, day)
        ]
        segments: list[Segment] = []
        for period in periods:
            cuts = {period.starts_at, period.ends_at}
            for _, _, (ws, we) in rules:
                for point in (ws, we):
                    if period.starts_at < point < period.ends_at:
                        cuts.add(point)
            points = sorted(cuts)
            for a, b in itertools.pairwise(points):
                covering = [(lvl, r, w) for lvl, r, w in rules if w[0] <= a < w[1]]
                if covering:
                    _, rule, window = max(covering, key=lambda x: x[0])
                    clipped = (max(window[0], period.starts_at), min(window[1], period.ends_at))
                    config = rule_config(self.defaults, rule, clipped)
                else:
                    config = self.defaults
                last = segments[-1] if segments else None
                if (
                    last
                    and last.period == period
                    and last.ends_at == a
                    and last.config.rule_id == config.rule_id
                ):
                    segments[-1] = Segment(period, last.starts_at, b, config)
                else:
                    segments.append(Segment(period, a, b, config))
        return segments


def resolve_day(branch: Branch, day: date) -> DaySchedule:
    return ScheduleData(branch, day, day).resolve(day)


def resolve_range(branch: Branch, first_day: date, last_day: date) -> list[DaySchedule]:
    data = ScheduleData(branch, first_day, last_day)
    out, day = [], first_day
    while day <= last_day:
        out.append(data.resolve(day))
        day += timedelta(days=1)
    return out


# ---------------------------------------------------------------------------------------
# Backwards-compatible helpers
# ---------------------------------------------------------------------------------------


def periods_for(branch: Branch, day: date) -> list[Period]:
    """Opening periods of a service date (overrides and closures applied)."""
    return resolve_day(branch, day).periods


def closure_note(branch: Branch, day: date) -> str | None:
    """Why a date is closed by an override (holiday / closure), else None."""
    sched = resolve_day(branch, day)
    if sched.source in (SpecialDayKind.HOLIDAY, "closed"):
        return sched.note or "Closed"
    return None


def locate(branch: Branch, start: datetime) -> tuple[DaySchedule, Segment] | None:
    """The service date + segment a booking start belongs to (the local date, or the
    previous date for overnight periods)."""
    local_day = start.astimezone(branch_tz(branch)).date()
    data = ScheduleData(branch, local_day - timedelta(days=1), local_day)
    for day in (local_day, local_day - timedelta(days=1)):
        sched = data.resolve(day)
        seg = sched.segment_at(start)
        if seg:
            return sched, seg
    return None


def find_period(branch: Branch, start: datetime, end: datetime) -> Period | None:
    found = locate(branch, start)
    if found and found[1].period.contains(start, end):
        return found[1].period
    return None


def fits(
    sched: DaySchedule,
    seg: Segment,
    start: datetime,
    duration: int,
    *,
    online: bool,
    buffer: int | None = None,
) -> str | None:
    """Why a booking of ``duration`` minutes starting at ``start`` can't be made in this
    segment (None = it fits the schedule). Table availability is checked elsewhere."""
    cfg = seg.config
    end = start + timedelta(minutes=duration)
    buf = timedelta(minutes=cfg.buffer if buffer is None else buffer)
    must_end = end + buf if cfg.closing_policy == ClosingPolicy.CLEANING_WITHIN_HOURS else end
    if must_end > seg.period.ends_at:
        return "past_closing"
    if cfg.restrict_to_period and cfg.rule_window and end > cfg.rule_window[1]:
        return "outside_service_period"
    for closure in sched.closures_for(online=online):
        if closure.overlaps(start, must_end):
            return "closed_period"
    return None


@dataclass(frozen=True)
class Window:
    """Result of validating a requested booking against the schedule."""

    period: Period
    config: SlotConfig
    duration: int
    end: datetime
    schedule: DaySchedule

    @property
    def service_date(self) -> date:
        return self.period.service_date

    @property
    def buffer(self) -> timedelta:
        return timedelta(minutes=self.config.buffer)

    @property
    def interval(self) -> timedelta:
        return timedelta(minutes=self.config.interval)


FIT_MESSAGES = {
    "past_closing": "The booking would run past closing time. Choose an earlier time or a "
    "shorter duration.",
    "outside_service_period": "Bookings in this service period must finish before it ends. "
    "Choose an earlier time or a shorter duration.",
    "closed_period": "The restaurant is closed for part of this time.",
}


def validate_booking_window(
    branch: Branch,
    settings: BranchBookingSettings,
    start: datetime,
    end: datetime | None,
    guests: int,
    *,
    online: bool,
    walk_in: bool = False,
    started_grace: timedelta = timedelta(0),
    duration_minutes: int | None = None,
    check_duration: bool = True,
    check_grid: bool = False,
) -> Window:
    """Validate guest count, advance limits, opening hours, closures, booking rules and the
    dining duration. ``end`` (if given) wins over ``duration_minutes``.

    ``walk_in`` skips the advance-time checks (parties already seated / being extended).
    ``started_grace`` lets a booking start up to that long ago (walk-in in-progress slot).
    ``check_duration``: enforce the allowed-duration policy (off for staff extensions).
    ``check_grid``: the start must be one of the generated start times.
    """
    current = now()

    if guests < settings.min_guests or guests > settings.max_guests:
        raise BusinessRuleViolation(
            f"Party size must be between {settings.min_guests} and {settings.max_guests}.",
            code="invalid_guest_count",
        )
    if online and guests > settings.max_online_guests:
        raise BusinessRuleViolation(
            f"For parties larger than {settings.max_online_guests}, please call the branch "
            "so we can arrange your seating.",
            code="group_booking_required",
            phone=branch.phone,
            max_online_guests=settings.max_online_guests,
        )
    if online and not settings.online_booking_enabled:
        raise BusinessRuleViolation(
            "Online booking is currently unavailable for this branch.",
            code="online_booking_disabled",
        )

    if not walk_in:
        earliest = current + timedelta(minutes=settings.min_advance_minutes if online else 0)
        if start < earliest - started_grace - timedelta(minutes=1):
            raise BusinessRuleViolation(
                "This time has already passed or is too soon to book. Please choose a later time."
                if online
                else "Reservations can't start in the past.",
                code="too_soon",
            )
        latest = current + timedelta(days=settings.max_advance_days)
        if start > latest:
            raise BusinessRuleViolation(
                f"Bookings open up to {settings.max_advance_days} days in advance.",
                code="too_far_ahead",
            )

    found = locate(branch, start)
    if found is None:
        local_day = start.astimezone(branch_tz(branch)).date()
        note = closure_note(branch, local_day)
        if note:
            raise BusinessRuleViolation(
                f"The branch is closed on this date ({note}).", code="branch_closed"
            )
        raise BusinessRuleViolation(
            "The requested time is outside the branch's opening hours.", code="outside_hours"
        )
    sched, seg = found
    cfg = seg.config
    if end is not None:
        duration = int((end - start).total_seconds() // 60)
        if check_duration:
            cfg.resolve_duration(duration)
    else:
        duration = (
            cfg.resolve_duration(duration_minutes)
            if check_duration
            else (duration_minutes or cfg.default_duration)
        )
        end = start + timedelta(minutes=duration)
    reason = fits(sched, seg, start, duration, online=online)
    if reason:
        code = "outside_hours" if reason == "past_closing" else reason
        raise BusinessRuleViolation(FIT_MESSAGES[reason], code=code)
    if check_grid and not on_segment_grid(seg, start):
        raise BusinessRuleViolation(
            "That time isn't one of the branch's booking times. Select a time slot from the list.",
            code="invalid_slot",
        )
    return Window(seg.period, cfg, duration, end, sched)


def on_segment_grid(seg: Segment, start: datetime) -> bool:
    return (start - seg.starts_at) % timedelta(minutes=seg.config.interval) == timedelta(0)


def on_slot_grid(period: Period, start: datetime, interval: timedelta) -> bool:
    return (start - period.starts_at) % interval == timedelta(0)


def seat_now_allowed(start: datetime, interval: timedelta, current: datetime) -> bool:
    """Whether guests standing at the host desk may be seated now for a slot starting at
    ``start``: from one slot interval before it (early seating) until one interval after
    it started. Judged on the server clock; never the browser's."""
    return start - interval <= current < start + interval
