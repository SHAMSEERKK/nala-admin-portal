"""In-memory availability snapshot for one branch and time window.

Built from two queries (active reservation-table ranges and table blocks), then answers
"is table X free for [start, end + buffer)?" without further queries, so generating
dozens of slots costs the same as checking one.

Overlap semantics (half-open ranges): two ranges overlap when
``a.start < b.end and a.end > b.start``. Every reservation range already includes the
cleaning buffer after it, and requested ranges are extended by the buffer too, so:

    existing 09:00-10:00, buffer 15 → occupies [09:00, 10:15)
    request  10:00-11:00            → needs    [10:00, 11:15)  → overlaps → unavailable
    request  10:15-11:15            → needs    [10:15, 11:30)  → free

Special cases:
- held / pending-approval reservations stop counting once hold_expires_at has passed;
- a checked-in party still at the table past its end time keeps the table busy until
  now + OVERRUN_ALLOWANCE + buffer, until staff complete the reservation (a table is
  never "free" just because the scheduled end passed);
- cancelled / rejected / no-show / expired reservations never count (rows inactive).
"""

from collections import defaultdict
from dataclasses import dataclass, field
from datetime import datetime, timedelta

from django.db.models import Prefetch, Q

from apps.branches.models import Branch
from apps.dining.models import (
    EXPIRING_STATUSES,
    ReservationStatus,
    ReservationTable,
    RestaurantTable,
    TableBlock,
    TableCombination,
    TableCombinationItem,
)
from apps.dining.services.schedule import now

#: How much longer an over-running seated party is assumed to need.
OVERRUN_ALLOWANCE = timedelta(minutes=15)


@dataclass(frozen=True)
class Busy:
    starts_at: datetime
    ends_at: datetime  # includes cleaning buffer for reservations
    kind: str  # "reservation" | "block"
    reservation_id: int | None = None
    block_id: int | None = None


@dataclass
class Snapshot:
    branch: Branch
    buffer: timedelta
    tables: dict[int, RestaurantTable]
    combinations: list[TableCombination]
    combination_members: dict[int, list[int]]
    busy: dict[int, list[Busy]] = field(default_factory=lambda: defaultdict(list))
    window_start: datetime | None = None
    window_end: datetime | None = None

    def conflicts(
        self,
        table_id: int,
        start: datetime,
        end: datetime,
        exclude_reservation: int | None = None,
        buffer: timedelta | None = None,
    ) -> list[Busy]:
        """Busy entries overlapping the requested [start, end + buffer). ``buffer`` is the
        NEW booking's cleaning buffer (defaults to the snapshot's); existing bookings
        carry their own agreed buffer inside their stored ranges."""
        needed_end = end + (self.buffer if buffer is None else buffer)
        return [
            b
            for b in self.busy.get(table_id, [])
            if b.starts_at < needed_end
            and b.ends_at > start
            and not (exclude_reservation and b.reservation_id == exclude_reservation)
        ]

    def is_free(
        self,
        table_id: int,
        start: datetime,
        end: datetime,
        exclude_reservation: int | None = None,
        buffer: timedelta | None = None,
    ) -> bool:
        return not self.conflicts(table_id, start, end, exclude_reservation, buffer)

    def gap_around(
        self,
        table_id: int,
        start: datetime,
        end: datetime,
        exclude_reservation: int | None = None,
    ) -> timedelta:
        """Free time left on the table around a booking [start, end): from the previous
        busy entry's end to start, plus from end to the next busy entry's start. Bounded
        by the snapshot window. Smaller = the booking fills a gap more tightly."""
        lo = self.window_start or start
        hi = self.window_end or end
        prev_end, next_start = min(lo, start), max(hi, end)
        for b in self.busy.get(table_id, []):
            if exclude_reservation and b.reservation_id == exclude_reservation:
                continue
            if b.ends_at <= start:
                prev_end = max(prev_end, b.ends_at)
            elif b.starts_at >= end:
                next_start = min(next_start, b.starts_at)
        return (start - prev_end) + (next_start - end)


def effective_range(
    lower: datetime, upper: datetime, status: str, hold_expires_at, buffer: timedelta, at: datetime
) -> tuple[datetime, datetime] | None:
    """The range a reservation actually occupies right now (None = no longer occupying)."""
    if status in EXPIRING_STATUSES and hold_expires_at is not None and hold_expires_at <= at:
        return None
    if status == ReservationStatus.CHECKED_IN and upper <= at + buffer + OVERRUN_ALLOWANCE:
        # Still seated past (or near) the scheduled end: the table is not free until staff
        # complete the reservation; assume at least OVERRUN_ALLOWANCE more, plus cleaning.
        upper = max(upper, at + OVERRUN_ALLOWANCE + buffer)
    return lower, upper


def build_snapshot(
    branch: Branch,
    window_start: datetime,
    window_end: datetime,
    *,
    buffer: timedelta,
    table_ids: list[int] | None = None,
    include_inactive_tables: bool = False,
) -> Snapshot:
    at = now()
    table_qs = RestaurantTable.objects.filter(branch=branch, archived_at__isnull=True)
    if not include_inactive_tables:
        table_qs = table_qs.filter(is_active=True)
    if table_ids is not None:
        table_qs = table_qs.filter(id__in=table_ids)
    tables = {t.id: t for t in table_qs.select_related("section")}

    combos = list(
        TableCombination.objects.filter(branch=branch, is_active=True).prefetch_related(
            Prefetch(
                "items", queryset=TableCombinationItem.objects.only("combination_id", "table_id")
            )
        )
    )
    members = {c.id: sorted(i.table_id for i in c.items.all()) for c in combos}

    snap = Snapshot(
        branch, buffer, tables, combos, members, window_start=window_start, window_end=window_end
    )

    # Widen the lookup by the buffer so ranges ending inside it are seen.
    lookup_start = window_start - buffer
    lookup_end = window_end + buffer
    rows = (
        ReservationTable.objects.filter(
            branch=branch,
            is_active=True,
            blocked_range__overlap=(lookup_start, lookup_end),
        )
        .filter(Q(table_id__in=list(tables)) if table_ids is not None else Q())
        .select_related("reservation")
        .only(
            "table_id",
            "blocked_range",
            "reservation__id",
            "reservation__status",
            "reservation__hold_expires_at",
        )
    )
    # Checked-in parties that overran: their stored range may end before the window.
    overrun = (
        ReservationTable.objects.filter(
            branch=branch,
            is_active=True,
            reservation__status=ReservationStatus.CHECKED_IN,
        )
        .exclude(blocked_range__overlap=(lookup_start, lookup_end))
        .select_related("reservation")
    )
    for row in [*rows, *overrun]:
        res = row.reservation
        rng = effective_range(
            row.blocked_range.lower,
            row.blocked_range.upper,
            res.status,
            res.hold_expires_at,
            buffer,
            at,
        )
        if rng:
            snap.busy[row.table_id].append(
                Busy(rng[0], rng[1], "reservation", reservation_id=res.id)
            )

    blocks = TableBlock.objects.filter(
        branch=branch,
        cancelled_at__isnull=True,
        starts_at__lt=lookup_end,
        ends_at__gt=lookup_start,
    )
    if table_ids is not None:
        blocks = blocks.filter(table_id__in=table_ids)
    for block in blocks.only("id", "table_id", "starts_at", "ends_at"):
        snap.busy[block.table_id].append(
            Busy(block.starts_at, block.ends_at, "block", block_id=block.id)
        )
    return snap
