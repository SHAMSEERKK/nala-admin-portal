"""Tables, sections, combinations, blocks and booking settings.

Changes that affect inventory take the same table row locks as bookings (ascending id),
so a deactivation, block or capacity change can't race a reservation for that table.
Nothing here ever cancels or moves a customer reservation silently: conflicts are
returned to staff (409 with the affected reservations) to resolve first.
"""

from datetime import datetime

from django.db import IntegrityError, transaction
from django.db.models import Q

from apps.branches.models import Branch
from apps.core.exceptions import BusinessRuleViolation, ConflictError
from apps.core.models import audit
from apps.dining.models import (
    BranchBookingSettings,
    OperatingPeriod,
    Reservation,
    ReservationStatus,
    ReservationTable,
    RestaurantTable,
    SpecialOperatingDay,
    TableBlock,
    TableCombination,
    TableCombinationItem,
    TableSection,
)
from apps.dining.services.reservations import lock_tables
from apps.dining.services.schedule import now

FUTURE_ACTIVE = [
    ReservationStatus.PENDING_APPROVAL,
    ReservationStatus.HELD,
    ReservationStatus.CONFIRMED,
    ReservationStatus.CHECKED_IN,
]


def _conflict_payload(reservations) -> list[dict]:
    return [
        {
            "id": str(r.public_id),
            "reference": r.reference,
            "customer_name": r.customer_name,
            "guest_count": r.guest_count,
            "start_at": r.start_at.isoformat(),
            "end_at": r.end_at.isoformat(),
            "status": r.status,
        }
        for r in reservations
    ]


def upcoming_reservations_for_tables(table_ids, *, since: datetime | None = None):
    """Active reservations on these tables that haven't finished yet."""
    since = since or now()
    return (
        Reservation.objects.filter(
            status__in=FUTURE_ACTIVE,
            table_assignments__table_id__in=list(table_ids),
            table_assignments__is_active=True,
        )
        .filter(Q(end_at__gt=since) | Q(status=ReservationStatus.CHECKED_IN))
        .exclude(
            Q(status__in=[ReservationStatus.HELD, ReservationStatus.PENDING_APPROVAL])
            & Q(hold_expires_at__lte=since)
        )
        .distinct()
        .order_by("start_at")
    )


# --- sections --------------------------------------------------------------------------


def save_section(branch: Branch, actor, section: TableSection | None, **data) -> TableSection:
    creating = section is None
    section = section or TableSection(branch=branch)
    for name, value in data.items():
        setattr(section, name, value)
    try:
        with transaction.atomic():
            section.save()
    except IntegrityError as exc:
        raise BusinessRuleViolation(
            "A seating area with this name already exists in this branch.", code="duplicate_section"
        ) from exc
    audit(actor, branch, "section.created" if creating else "section.updated", section, data)
    return section


@transaction.atomic
def archive_section(branch: Branch, actor, section: TableSection) -> None:
    if section.tables.filter(archived_at__isnull=True).exists():
        raise ConflictError(
            "Move or archive the tables in this seating area first.", code="section_in_use"
        )
    section.archived_at = now()
    section.is_active = False
    section.save()
    audit(actor, branch, "section.archived", section)


# --- tables ----------------------------------------------------------------------------


def _check_capacity_change(table: RestaurantTable, new_max: int, new_min: int) -> None:
    """Reject capacity changes that would no longer fit an upcoming reservation that has
    this table on its own."""
    offenders = [
        r
        for r in upcoming_reservations_for_tables([table.id]).filter(combination__isnull=True)
        if r.guest_count > new_max or r.guest_count < new_min
    ]
    if offenders:
        raise ConflictError(
            "This capacity change doesn't fit upcoming reservations on this table. "
            "Reassign them first.",
            code="capacity_conflict",
            conflicts=_conflict_payload(offenders),
        )


def save_table(branch: Branch, actor, table: RestaurantTable | None, **data) -> RestaurantTable:
    section = data.get("section")
    if section is not None and (section.branch_id != branch.id or section.archived_at):
        raise BusinessRuleViolation(
            "Choose a seating area from this branch.", code="invalid_section"
        )
    creating = table is None
    with transaction.atomic():
        if not creating:
            table = lock_tables([table.id])[0]
            new_max = data.get("max_capacity", table.max_capacity)
            new_min = data.get("min_capacity", table.min_capacity)
            if (new_max, new_min) != (table.max_capacity, table.min_capacity):
                _check_capacity_change(table, new_max, new_min)
            if data.get("combinable") is False and table.combinable:
                combo_res = upcoming_reservations_for_tables([table.id]).filter(
                    combination__isnull=False
                )
                if combo_res:
                    raise ConflictError(
                        "This table is part of upcoming combined reservations.",
                        code="combination_in_use",
                        conflicts=_conflict_payload(combo_res),
                    )
        table = table or RestaurantTable(branch=branch)
        for name, value in data.items():
            setattr(table, name, value)
        if table.min_capacity > table.max_capacity:
            raise BusinessRuleViolation(
                "Minimum capacity can't exceed maximum capacity.", code="invalid_capacity"
            )
        try:
            with transaction.atomic():
                table.save()
        except IntegrityError as exc:
            raise BusinessRuleViolation(
                f"Table {table.code} already exists in this branch.", code="duplicate_table_code"
            ) from exc
    audit(
        actor,
        branch,
        "table.created" if creating else "table.updated",
        table,
        {k: (v.name if isinstance(v, TableSection) else v) for k, v in data.items()},
    )
    return table


def _guard_upcoming(table: RestaurantTable, action: str) -> None:
    upcoming = list(upcoming_reservations_for_tables([table.id]))
    if upcoming:
        raise ConflictError(
            f"{table.code} has {len(upcoming)} upcoming reservation(s). Reassign or cancel "
            f"them before you {action} it.",
            code="table_has_reservations",
            conflicts=_conflict_payload(upcoming),
        )


@transaction.atomic
def set_table_active(
    branch: Branch, actor, table: RestaurantTable, active: bool
) -> RestaurantTable:
    table = lock_tables([table.id])[0]
    if table.archived_at:
        raise ConflictError("Archived tables can't be reactivated.", code="table_archived")
    if not active:
        _guard_upcoming(table, "deactivate")
    table.is_active = active
    table.save(update_fields=["is_active", "updated_at"])
    audit(actor, branch, "table.activated" if active else "table.deactivated", table)
    return table


@transaction.atomic
def archive_table(branch: Branch, actor, table: RestaurantTable) -> RestaurantTable:
    table = lock_tables([table.id])[0]
    _guard_upcoming(table, "archive")
    table.archived_at = now()
    table.is_active = False
    table.save(update_fields=["archived_at", "is_active", "updated_at"])
    TableCombination.objects.filter(items__table=table, is_active=True).update(is_active=False)
    audit(actor, branch, "table.archived", table)
    return table


@transaction.atomic
def save_layout(branch: Branch, actor, positions: list[dict]) -> None:
    ids = [p["table"].id for p in positions]
    lock_tables(ids)
    for p in positions:
        RestaurantTable.objects.filter(id=p["table"].id, branch=branch).update(
            pos_x=p["pos_x"], pos_y=p["pos_y"], rotation=p.get("rotation", 0)
        )
    audit(actor, branch, "tables.layout_saved", branch, {"tables": len(ids)})


# --- combinations ----------------------------------------------------------------------


def _validate_combination_tables(branch: Branch, tables: list[RestaurantTable]) -> str:
    if len(tables) < 2:
        raise BusinessRuleViolation(
            "A combination needs at least two tables.", code="invalid_combination"
        )
    if len({t.id for t in tables}) != len(tables):
        raise BusinessRuleViolation("A table can appear only once.", code="invalid_combination")
    for t in tables:
        if t.branch_id != branch.id:
            raise BusinessRuleViolation(
                "All tables must belong to this branch.", code="invalid_combination"
            )
        if t.archived_at or not t.combinable:
            raise BusinessRuleViolation(
                f"{t.code} can't be combined (archived or combining disabled).",
                code="invalid_combination",
            )
    return "-".join(str(i) for i in sorted(t.id for t in tables))


def save_combination(
    branch: Branch,
    actor,
    combination: TableCombination | None,
    *,
    tables: list[RestaurantTable] | None = None,
    **data,
) -> TableCombination:
    creating = combination is None
    with transaction.atomic():
        combination = combination or TableCombination(branch=branch)
        if tables is not None:
            key = _validate_combination_tables(branch, tables)
            if not creating and key != combination.table_set_key:
                in_use = upcoming_reservations_for_tables(
                    [i.table_id for i in combination.items.all()]
                ).filter(combination=combination)
                if in_use:
                    raise ConflictError(
                        "This combination has upcoming reservations; its tables can't change.",
                        code="combination_in_use",
                        conflicts=_conflict_payload(in_use),
                    )
            combination.table_set_key = key
        new_capacity = data.get("capacity", combination.capacity)
        if not creating and new_capacity < combination.capacity:
            too_big = [
                r
                for r in Reservation.objects.filter(
                    combination=combination, status__in=FUTURE_ACTIVE, end_at__gt=now()
                )
                if r.guest_count > new_capacity
            ]
            if too_big:
                raise ConflictError(
                    "Upcoming reservations on this combination exceed the new capacity.",
                    code="capacity_conflict",
                    conflicts=_conflict_payload(too_big),
                )
        for name, value in data.items():
            setattr(combination, name, value)
        if combination.min_capacity > combination.capacity:
            raise BusinessRuleViolation(
                "Minimum guests can't exceed the combined capacity.", code="invalid_capacity"
            )
        try:
            with transaction.atomic():
                combination.save()
                if tables is not None:
                    combination.items.all().delete()
                    TableCombinationItem.objects.bulk_create(
                        TableCombinationItem(combination=combination, table=t) for t in tables
                    )
        except IntegrityError as exc:
            raise BusinessRuleViolation(
                "A combination with exactly these tables already exists.",
                code="duplicate_combination",
            ) from exc
    audit(
        actor,
        branch,
        "combination.created" if creating else "combination.updated",
        combination,
        {**data, **({"tables": [t.code for t in tables]} if tables else {})},
    )
    return combination


@transaction.atomic
def delete_combination(branch: Branch, actor, combination: TableCombination) -> None:
    in_use = Reservation.objects.filter(
        combination=combination, status__in=FUTURE_ACTIVE, end_at__gt=now()
    )
    if in_use.exists():
        raise ConflictError(
            "This combination has upcoming reservations. Deactivate it instead, or reassign them.",
            code="combination_in_use",
            conflicts=_conflict_payload(in_use),
        )
    audit(actor, branch, "combination.deleted", combination)
    combination.delete()


# --- blocks ----------------------------------------------------------------------------


@transaction.atomic
def create_block(
    branch: Branch,
    actor,
    *,
    table: RestaurantTable,
    starts_at: datetime,
    ends_at: datetime,
    reason: str,
    notes: str = "",
) -> TableBlock:
    if ends_at <= starts_at:
        raise BusinessRuleViolation("The block must end after it starts.", code="invalid_time")
    if table.branch_id != branch.id:
        raise BusinessRuleViolation("Choose a table from this branch.", code="invalid_table")
    lock_tables([table.id])
    rows = ReservationTable.objects.filter(
        table=table,
        is_active=True,
        blocked_range__overlap=(starts_at, ends_at),
        reservation__status__in=FUTURE_ACTIVE,
    ).select_related("reservation")
    current = now()
    conflicts = [
        row.reservation
        for row in rows
        if not (
            row.reservation.status in (ReservationStatus.HELD, ReservationStatus.PENDING_APPROVAL)
            and row.reservation.hold_expires_at
            and row.reservation.hold_expires_at <= current
        )
    ]
    if conflicts:
        raise ConflictError(
            f"{table.code} has reservations during this period. Reassign or cancel them first; "
            "customer reservations are never cancelled automatically.",
            code="block_conflicts",
            conflicts=_conflict_payload(conflicts),
        )
    block = TableBlock.objects.create(
        branch=branch,
        table=table,
        starts_at=starts_at,
        ends_at=ends_at,
        reason=reason,
        notes=notes,
        created_by=actor if getattr(actor, "is_authenticated", False) else None,
    )
    audit(
        actor,
        branch,
        "block.created",
        block,
        {
            "table": table.code,
            "starts_at": starts_at.isoformat(),
            "ends_at": ends_at.isoformat(),
            "reason": reason,
        },
    )
    return block


@transaction.atomic
def cancel_block(branch: Branch, actor, block: TableBlock) -> TableBlock:
    if block.cancelled_at:
        return block
    block.cancelled_at = now()
    block.cancelled_by = actor if getattr(actor, "is_authenticated", False) else None
    block.save(update_fields=["cancelled_at", "cancelled_by", "updated_at"])
    audit(actor, branch, "block.cancelled", block)
    return block


# --- settings & hours ------------------------------------------------------------------


def update_settings(branch: Branch, actor, **data) -> BranchBookingSettings:
    from apps.dining.services.schedule_admin import update_settings as _update

    return _update(branch, actor, **data)


def replace_weekly_hours(branch: Branch, actor, periods: list[dict]) -> list[OperatingPeriod]:
    """Replace the weekly schedule (refused with 409 if upcoming bookings no longer fit)."""
    from apps.dining.services.schedule_admin import save_weekly_hours

    created, _ = save_weekly_hours(branch, actor, periods)
    return created


@transaction.atomic
def add_special_day(branch: Branch, actor, **data) -> SpecialOperatingDay:
    if not data.get("is_closed") and (not data.get("opens_at") or not data.get("closes_at")):
        raise BusinessRuleViolation(
            "Give opening and closing times, or mark the day as closed.", code="invalid_special_day"
        )
    if data.get("is_closed"):
        data["opens_at"] = data["closes_at"] = None
    day = SpecialOperatingDay.objects.create(branch=branch, **data)
    upcoming = Reservation.objects.filter(
        branch=branch, service_date=day.date, status__in=FUTURE_ACTIVE
    ).count()
    audit(actor, branch, "special_day.added", day, {"date": str(day.date), "closed": day.is_closed})
    day.affected_reservations = upcoming  # surfaced to staff; reservations are not touched
    return day
