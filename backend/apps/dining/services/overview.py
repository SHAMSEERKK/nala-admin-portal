"""Read models for the admin UI: table status at a moment, summary statistics, timeline.

A table's *operational* state (active / inactive / archived) is stored on the table.
Its *time-dependent* state is always derived from reservations and blocks at the
requested moment, never stored:

    inactive > blocked > occupied (checked in, incl. overrun) > pending (held / awaiting
    approval) > reserved (confirmed, guests not yet seated) > cleaning (buffer after a
    booking) > available
"""

from collections import defaultdict
from dataclasses import dataclass, field
from datetime import date, datetime, time, timedelta

from django.db.models import Prefetch, Q

from apps.branches.models import Branch
from apps.dining.models import (
    EXPIRING_STATUSES,
    Reservation,
    ReservationStatus,
    ReservationTable,
    RestaurantTable,
    TableBlock,
)
from apps.dining.services.availability import OVERRUN_ALLOWANCE
from apps.dining.services.reservations import occupancy_start
from apps.dining.services.schedule import (
    branch_tz,
    get_settings,
    local_datetime,
    now,
    periods_for,
    resolve_day,
)

S = ReservationStatus
STATE_ORDER = ["available", "reserved", "occupied", "pending", "cleaning", "blocked", "inactive"]


@dataclass
class TableState:
    table: RestaurantTable
    state: str = "available"
    current: Reservation | None = None
    next: Reservation | None = None
    block: TableBlock | None = None
    overrun: bool = False
    #: The completed reservation whose cleaning time the table is in (state "cleaning").
    cleaning: Reservation | None = None
    #: Seated party overran and the table's next booking is due before it can be free.
    next_conflict: bool = False
    upcoming: list[Reservation] = field(default_factory=list)
    #: When the table is expected to be free again (occupied / reserved / cleaning /
    #: blocked), including the cleaning buffer.
    release_at: datetime | None = None
    #: Available now: free until this moment (next booking or block), None = all day.
    free_until: datetime | None = None


def res_buffer(res: Reservation, default: timedelta) -> timedelta:
    """The booking's own (snapshotted) cleaning buffer."""
    if res.cleaning_buffer_minutes is None:
        return default
    return timedelta(minutes=res.cleaning_buffer_minutes)


def _dining_end(res: Reservation, current: datetime) -> datetime:
    if res.status == S.COMPLETED and res.completed_at:
        return res.completed_at
    if res.status == S.CHECKED_IN:
        # Still seated: never "finished" until staff complete it. Same assumption as the
        # availability engine (at least OVERRUN_ALLOWANCE more).
        return max(res.end_at, current + OVERRUN_ALLOWANCE) if current > res.end_at else res.end_at
    return res.end_at


def _cleaning_end(res: Reservation, end: datetime, buffer: timedelta) -> datetime:
    """End of the cleaning time after dining: the buffer, cut short when staff marked the
    table clean."""
    if res.cleaning_completed_at:
        return max(end, min(end + buffer, res.cleaning_completed_at))
    return end + buffer


def _occupies(res: Reservation, current: datetime) -> bool:
    return not (
        res.status in EXPIRING_STATUSES and res.hold_expires_at and res.hold_expires_at <= current
    )


def table_states(branch: Branch, at: datetime, *, tables=None) -> dict[int, TableState]:
    current = now()
    default_buffer = timedelta(minutes=get_settings(branch).cleaning_buffer_minutes)
    buffer = default_buffer
    if tables is None:
        tables = list(
            RestaurantTable.objects.filter(branch=branch, archived_at__isnull=True).select_related(
                "section"
            )
        )
    states = {t.id: TableState(t) for t in tables}
    ids = list(states)

    rows = (
        ReservationTable.objects.filter(table_id__in=ids, is_active=True)
        .filter(
            Q(blocked_range__overlap=(at - timedelta(hours=4), at + timedelta(days=60)))
            | Q(reservation__status=S.CHECKED_IN)
        )
        .select_related("reservation")
        .order_by("reservation__start_at")
    )
    for row in rows:
        res = row.reservation
        st = states[row.table_id]
        if not _occupies(res, current):
            continue
        buffer = res_buffer(res, default_buffer)
        end = _dining_end(res, current)
        if occupancy_start(res) <= at < end:
            waiting = None
            if st.current is None or (
                res.status == S.CHECKED_IN and st.current.status != S.CHECKED_IN
            ):
                waiting, st.current = st.current, res
            else:
                waiting = res
            if waiting is not None:
                # A seated party overran into this booking's time: it is waiting.
                st.upcoming.insert(0, waiting)
                st.next = waiting
        elif end <= at < _cleaning_end(res, end, buffer) and st.current is None:
            st.state = "cleaning"
            st.cleaning = res
        elif res.start_at > at and res.status in (S.CONFIRMED, S.PENDING_APPROVAL, S.HELD):
            st.upcoming.append(res)
            if st.next is None:
                st.next = res

    next_block: dict[int, datetime] = {}
    for block in TableBlock.objects.filter(
        table_id__in=ids,
        cancelled_at__isnull=True,
        ends_at__gt=at,
        starts_at__lt=at + timedelta(days=2),
    ).order_by("starts_at"):
        if block.starts_at <= at:
            states[block.table_id].block = block
        else:
            next_block.setdefault(block.table_id, block.starts_at)

    for st in states.values():
        if not st.table.is_active:
            st.state = "inactive"
        elif st.block:
            st.state = "blocked"
        elif st.current:
            status = st.current.status
            if status == S.CHECKED_IN:
                st.state = "occupied"
                st.overrun = current > st.current.end_at
                st.next_conflict = bool(
                    st.overrun
                    and st.next
                    and st.next.start_at
                    < current + OVERRUN_ALLOWANCE + res_buffer(st.current, default_buffer)
                )
            elif status in EXPIRING_STATUSES:
                st.state = "pending"
            elif status == S.CONFIRMED:
                st.state = "reserved"
            elif status == S.COMPLETED:
                st.state = "available"
        elif st.state != "cleaning":
            st.state = "available"

        if st.state == "blocked" and st.block:
            st.release_at = st.block.ends_at
        elif st.current is not None and st.state in ("occupied", "reserved", "pending"):
            b = res_buffer(st.current, default_buffer)
            st.release_at = _cleaning_end(st.current, _dining_end(st.current, current), b)
        elif st.state == "cleaning" and st.cleaning is not None:
            b = res_buffer(st.cleaning, default_buffer)
            st.release_at = _cleaning_end(st.cleaning, _dining_end(st.cleaning, current), b)
        if st.state in ("available", "cleaning"):
            candidates = [d for d in (next_block.get(st.table.id),) if d]
            if st.next is not None:
                candidates.append(st.next.start_at)
            st.free_until = min(candidates) if candidates else None
    return states


def service_day_bounds(branch: Branch, day: date) -> tuple[datetime, datetime]:
    """Timeline window: the day's opening periods, or the whole local day if closed."""
    periods = periods_for(branch, day)
    if periods:
        return periods[0].starts_at, periods[-1].ends_at
    # Local midnight to local midnight (23 or 25 hours on DST change days).
    return local_datetime(branch, day, time.min), local_datetime(
        branch, day + timedelta(days=1), time.min
    )


def summary(branch: Branch, at: datetime | None = None) -> dict:
    current = now()
    at = at or current
    states = table_states(branch, at)
    counts = dict.fromkeys(STATE_ORDER, 0)
    for st in states.values():
        counts[st.state] += 1

    tz = branch_tz(branch)
    today = current.astimezone(tz).date()
    active_tables = [st.table for st in states.values() if st.table.is_active]
    todays = Reservation.objects.filter(branch=branch, service_date=today)
    live = todays.filter(status__in=[S.CONFIRMED, S.CHECKED_IN, S.COMPLETED, S.PENDING_APPROVAL])
    return {
        "at": at.isoformat(),
        "is_now": abs((at - current).total_seconds()) < 60,
        "tables": {
            "total": len(states),
            "active": len(active_tables),
            "seating_capacity": sum(t.max_capacity for t in active_tables),
            "by_state": counts,
        },
        "today": {
            "date": today.isoformat(),
            "reservations": live.count(),
            "covers": sum(live.values_list("guest_count", flat=True)),
            "upcoming": todays.filter(
                status__in=[S.CONFIRMED, S.PENDING_APPROVAL], start_at__gte=current
            ).count(),
            "pending_approval": Reservation.objects.filter(
                branch=branch, status=S.PENDING_APPROVAL, hold_expires_at__gt=current
            ).count(),
            "checked_in": todays.filter(status=S.CHECKED_IN).count(),
            "no_shows": todays.filter(status=S.NO_SHOW).count(),
            "walk_ins": live.filter(source="walk_in").count(),
            **_utilization(branch, today, active_tables, current),
        },
        # Future reservations, kept separate from current occupancy: a table that is
        # free now but booked later is still "available" in by_state.
        "upcoming_window": {
            "hours": 2,
            "free_now_reserved_soon": sum(
                1
                for st in states.values()
                if st.state == "available"
                and st.next is not None
                and st.next.start_at <= at + timedelta(hours=2)
            ),
            "reservations": Reservation.objects.filter(
                branch=branch,
                status__in=[S.CONFIRMED, S.PENDING_APPROVAL],
                start_at__gte=current,
                start_at__lt=current + timedelta(hours=2),
            ).count(),
        },
    }


def timeline(
    branch: Branch, day: date, *, section_id: int | None = None, min_capacity: int | None = None
) -> dict:
    current = now()
    buffer = timedelta(minutes=get_settings(branch).cleaning_buffer_minutes)
    window_start, window_end = service_day_bounds(branch, day)

    tables = RestaurantTable.objects.filter(branch=branch, archived_at__isnull=True).select_related(
        "section"
    )
    if section_id:
        tables = tables.filter(section_id=section_id)
    if min_capacity:
        tables = tables.filter(max_capacity__gte=min_capacity)
    tables = list(tables.order_by("section__display_order", "display_order", "code"))
    ids = [t.id for t in tables]

    rows = (
        ReservationTable.objects.filter(table_id__in=ids, is_active=True)
        .filter(
            Q(blocked_range__overlap=(window_start, window_end))
            | Q(reservation__status=S.CHECKED_IN, reservation__service_date=day)
        )
        .select_related("reservation", "reservation__combination")
        .prefetch_related(
            Prefetch(
                "reservation__table_assignments",
                queryset=ReservationTable.objects.filter(is_active=True).select_related("table"),
                to_attr="active_assignments",
            )
        )
    )
    items: dict[int, list[dict]] = defaultdict(list)
    for row in rows:
        res = row.reservation
        if not _occupies(res, current):
            continue
        end = _dining_end(res, current)
        seated_at = occupancy_start(res)
        items[row.table_id].append(
            {
                "kind": "reservation",
                "id": str(res.public_id),
                "reference": res.reference,
                "customer_name": res.customer_name,
                "guest_count": res.guest_count,
                "status": res.status,
                "source": res.source,
                "start_at": seated_at.isoformat(),
                "scheduled_start_at": res.start_at.isoformat(),
                "scheduled_end_at": res.end_at.isoformat(),
                "end_at": end.isoformat(),
                "buffer_end_at": _cleaning_end(res, end, res_buffer(res, buffer)).isoformat(),
                "overrun": res.status == S.CHECKED_IN and current > res.end_at,
                "combination": res.combination.name if res.combination else None,
                "tables": [a.table.code for a in res.active_assignments],
            }
        )
    for block in TableBlock.objects.filter(
        table_id__in=ids,
        cancelled_at__isnull=True,
        starts_at__lt=window_end,
        ends_at__gt=window_start,
    ):
        items[block.table_id].append(
            {
                "kind": "block",
                "id": str(block.public_id),
                "reason": block.reason,
                "notes": block.notes,
                "start_at": block.starts_at.isoformat(),
                "end_at": block.ends_at.isoformat(),
            }
        )

    sched = resolve_day(branch, day)
    staff_closures = sched.closures_for(online=False)
    sched_dict = sched.as_dict()
    return {
        "date": day.isoformat(),
        "timezone": branch.timezone,
        "window_start": window_start.isoformat(),
        "window_end": window_end.isoformat(),
        "now": current.isoformat(),
        "buffer_minutes": int(buffer.total_seconds() // 60),
        "closed": sched.closed,
        "closed_reason": (sched.note or "Closed") if sched.closed else "",
        "periods": sched_dict["periods"],
        "closures": sched_dict["closures"],
        "tables": [
            {
                "id": str(t.public_id),
                "code": t.code,
                "name": t.name,
                "max_capacity": t.max_capacity,
                "section": t.section.name,
                "is_active": t.is_active,
                "items": sorted(items.get(t.id, []), key=lambda i: i["start_at"]),
                "gaps": (
                    free_gaps(sched, items.get(t.id, []), staff_closures, current)
                    if t.is_active
                    else []
                ),
            }
            for t in tables
        ],
    }


def free_gaps(sched, items: list[dict], closures, current: datetime) -> list[dict]:
    """Free periods of one table within the day's opening periods (closures removed).

    ``usable`` = at least one generated start time inside the gap can take the shortest
    allowed duration plus its cleaning buffer before the gap ends. ``first_start_at`` is
    that start (used to prefill the reservation form from the timeline).
    """
    busy = []
    for it in items:
        start = datetime.fromisoformat(it["start_at"])
        end = datetime.fromisoformat(it.get("buffer_end_at") or it["end_at"])
        busy.append((start, end))
    busy.extend((c.starts_at, c.ends_at) for c in closures)
    busy.sort()
    gaps = []
    for seg in sched.segments:
        cursor = max(seg.starts_at, current)
        for b_start, b_end in [*busy, (seg.ends_at, seg.ends_at)]:
            if b_end <= cursor:
                continue
            gap_end = min(b_start, seg.ends_at)
            if gap_end > cursor:
                gaps.append((seg, cursor, gap_end))
            cursor = max(cursor, b_end)
            if cursor >= seg.ends_at:
                break
    # Merge gaps split only by segment boundaries.
    out: list[dict] = []
    for seg, start, end in gaps:
        cfg = seg.config
        step = timedelta(minutes=cfg.interval)
        offset = (start - seg.starts_at) % step
        first = start if offset == timedelta(0) else start + (step - offset)
        need = timedelta(minutes=min(cfg.durations) + cfg.buffer)
        usable = first + need <= end and first + timedelta(minutes=min(cfg.durations)) <= (
            seg.period.ends_at
        )
        if out and out[-1]["end_at"] == start.isoformat():
            prev = out[-1]
            prev["end_at"] = end.isoformat()
            prev["minutes"] = int(
                (end - datetime.fromisoformat(prev["start_at"])).total_seconds() // 60
            )
            if not prev["usable"] and usable:
                prev.update(usable=True, first_start_at=first.isoformat())
            continue
        out.append(
            {
                "start_at": start.isoformat(),
                "end_at": end.isoformat(),
                "minutes": int((end - start).total_seconds() // 60),
                "usable": usable,
                "first_start_at": first.isoformat() if usable else None,
            }
        )
    return out


def _utilization(branch: Branch, day: date, active_tables, current: datetime) -> dict:
    """Booked table-minutes / open table-minutes for the day, and how many start times
    are still bookable today for a party of two (booking opportunities)."""
    from apps.dining.services.slots import generate_slots

    sched = resolve_day(branch, day)
    open_minutes = sum((p.ends_at - p.starts_at).total_seconds() / 60 for p in sched.periods)
    capacity = open_minutes * len(active_tables)
    booked = 0.0
    if sched.periods:
        rows = ReservationTable.objects.filter(
            branch=branch,
            is_active=True,
            table_id__in=[t.id for t in active_tables],
            blocked_range__overlap=(sched.periods[0].starts_at, sched.periods[-1].ends_at),
        ).select_related("reservation")
        for row in rows:
            res = row.reservation
            if res.status in EXPIRING_STATUSES:
                continue
            start = max(occupancy_start(res), sched.periods[0].starts_at)
            end = min(_dining_end(res, current), sched.periods[-1].ends_at)
            booked += max(0.0, (end - start).total_seconds() / 60)
    opportunities = 0
    if sched.periods and sched.periods[-1].ends_at > current:
        data = generate_slots(branch, day, 2, online=False, schedule=sched)
        opportunities = sum(1 for slot in data["slots"] if slot["available"])
    return {
        "utilization_percent": round(100 * booked / capacity, 1) if capacity else 0.0,
        "open_minutes": int(open_minutes),
        "booking_opportunities": opportunities,
        "schedule_source": sched.source,
        "closed": sched.closed,
    }
