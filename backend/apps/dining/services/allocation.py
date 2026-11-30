"""Table allocation engine (pure logic over a Snapshot; no database access).

Strategies
----------
single_table_priority (default)
    1. smallest single table whose capacity range fits the party (an exact match is the
       smallest possible), ties broken by display order then code;
    2. otherwise the best allowed combination: smallest capacity, then fewest tables,
       then combination priority, then id.

minimum_wasted_seats
    Single tables and allowed combinations ranked together by: unused seats, number of
    tables, priority (display order for tables), then a deterministic id/code tie-break.

Smart gap optimization (branch setting, on by default)
    A secondary key inside each strategy: among options that are equally good on
    capacity, prefer the one whose free gap the booking fills most tightly (least free
    time left around it on the table). A 30-minute booking therefore goes into a 30-minute
    gap on T01 rather than splitting T02's two free hours. It is a ranking heuristic only:
    existing bookings are never moved.

Only predefined combinations are evaluated (never arbitrary table sets), so the cost is
O(tables + combinations) per check.
"""

from dataclasses import dataclass
from datetime import datetime, timedelta

from apps.dining.models import AllocationStrategy, RestaurantTable, TableCombination
from apps.dining.services.availability import Snapshot


@dataclass(frozen=True)
class Allocation:
    table_ids: tuple[int, ...]
    capacity: int
    combination: TableCombination | None = None

    def describe(self, snap: Snapshot) -> str:
        codes = "+".join(snap.tables[i].code for i in self.table_ids if i in snap.tables)
        return f"{codes} ({self.capacity} seats)"


@dataclass(frozen=True)
class AllocationRequest:
    guests: int
    start: datetime
    end: datetime
    strategy: str = AllocationStrategy.SINGLE_TABLE_PRIORITY
    online: bool = False
    section_id: int | None = None
    combinations_enabled: bool = True
    exclude_reservation: int | None = None
    exclude_table_ids: frozenset[int] = frozenset()
    #: The new booking's cleaning buffer (None = the snapshot's).
    buffer: timedelta | None = None
    gap_optimization: bool = False


def _table_eligible(table: RestaurantTable, req: AllocationRequest) -> bool:
    if not table.is_active or table.archived_at is not None:
        return False
    if req.online and not table.online_booking_enabled:
        return False
    return not (req.section_id and table.section_id != req.section_id)


def single_options(snap: Snapshot, req: AllocationRequest) -> list[Allocation]:
    options = []
    for table in snap.tables.values():
        if table.id in req.exclude_table_ids or not _table_eligible(table, req):
            continue
        if not (table.min_capacity <= req.guests <= table.max_capacity):
            continue
        if snap.is_free(table.id, req.start, req.end, req.exclude_reservation, req.buffer):
            options.append(Allocation((table.id,), table.max_capacity))
    return options


def combination_options(snap: Snapshot, req: AllocationRequest) -> list[Allocation]:
    if not req.combinations_enabled:
        return []
    options = []
    for combo in snap.combinations:
        if not (combo.min_capacity <= req.guests <= combo.capacity):
            continue
        member_ids = snap.combination_members.get(combo.id, [])
        if len(member_ids) < 2:
            continue
        members = [snap.tables.get(i) for i in member_ids]
        if any(
            m is None
            or m.id in req.exclude_table_ids
            or not m.combinable
            or not _table_eligible(m, req)
            for m in members
        ):
            continue
        if all(
            snap.is_free(m.id, req.start, req.end, req.exclude_reservation, req.buffer)
            for m in members
        ):
            options.append(Allocation(tuple(member_ids), combo.capacity, combo))
    return options


def gap_score(snap: Snapshot, req: AllocationRequest, opt: Allocation) -> float:
    """Free minutes left around the booking on its tables (0 when gap optimization is
    off, so it never changes the ranking)."""
    if not req.gap_optimization:
        return 0
    total = sum(
        (snap.gap_around(i, req.start, req.end, req.exclude_reservation) for i in opt.table_ids),
        timedelta(0),
    )
    return total.total_seconds() / 60


def rank(snap: Snapshot, req: AllocationRequest) -> list[Allocation]:
    """All feasible allocations, best first, for the request's strategy."""
    singles = single_options(snap, req)
    combos = combination_options(snap, req)

    def single_key(opt: Allocation):
        table = snap.tables[opt.table_ids[0]]
        return (
            table.max_capacity,
            gap_score(snap, req, opt),
            table.display_order,
            table.code.upper(),
            table.id,
        )

    def combo_key(opt: Allocation):
        combo = opt.combination
        return (
            opt.capacity,
            len(opt.table_ids),
            gap_score(snap, req, opt),
            combo.priority,
            combo.id,
        )

    if req.strategy == AllocationStrategy.MINIMUM_WASTED_SEATS:

        def key(opt: Allocation):
            if opt.combination is None:
                table = snap.tables[opt.table_ids[0]]
                priority, tiebreak = table.display_order, f"t{table.id:010d}"
            else:
                priority, tiebreak = opt.combination.priority, f"c{opt.combination.id:010d}"
            return (
                opt.capacity - req.guests,
                len(opt.table_ids),
                gap_score(snap, req, opt),
                priority,
                tiebreak,
            )

        return sorted(singles + combos, key=key)

    return sorted(singles, key=single_key) + sorted(combos, key=combo_key)


def allocate(snap: Snapshot, req: AllocationRequest) -> Allocation | None:
    ranked = rank(snap, req)
    return ranked[0] if ranked else None


def validate_manual_tables(
    snap: Snapshot, table_ids: list[int], guests: int
) -> tuple[Allocation | None, str | None]:
    """Staff picked tables by hand: one table that fits, or an exact allowed combination.

    Returns (allocation, error message).
    """
    ids = sorted(set(table_ids))
    if not ids:
        return None, "Select at least one table."
    missing = [i for i in ids if i not in snap.tables]
    if missing:
        return None, "One or more selected tables are inactive, archived or not in this branch."
    if len(ids) == 1:
        table = snap.tables[ids[0]]
        if guests > table.max_capacity:
            return None, f"{table.code} seats up to {table.max_capacity}; this party has {guests}."
        if guests < table.min_capacity:
            return None, f"{table.code} needs at least {table.min_capacity} guests."
        return Allocation((table.id,), table.max_capacity), None
    for combo in snap.combinations:
        if snap.combination_members.get(combo.id) == ids:
            if any(not snap.tables[i].combinable for i in ids):
                return None, "A selected table no longer allows combining."
            if guests > combo.capacity:
                return None, f"{combo.name} seats up to {combo.capacity}; this party has {guests}."
            if guests < combo.min_capacity:
                return None, f"{combo.name} needs at least {combo.min_capacity} guests."
            return Allocation(tuple(ids), combo.capacity, combo), None
    return None, "These tables are not an allowed combination. Set one up in Table Combinations."
