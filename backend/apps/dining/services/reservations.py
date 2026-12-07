"""Reservation service: creation, holds, lifecycle transitions, reassignment and
rescheduling. Every path that changes table inventory follows ONE protocol:

1. choose candidate tables from an unlocked snapshot (cheap, may be stale);
2. in a transaction, ``SELECT … FOR UPDATE`` the candidate table rows **ordered by id**
   (deterministic order → no lock-order deadlocks between concurrent bookings);
3. expire stale holds on those tables, rebuild the snapshot for just those tables and
   re-check availability (the authoritative check, made while holding the locks);
4. write reservation + ReservationTable rows. The GiST exclusion constraint is the final
   safety net: even a buggy path cannot store an overlapping booking.

Lost races (another request took the table between 1 and 2), exclusion violations and
deadlocks are retried with a fresh allocation, up to MAX_ATTEMPTS, then reported as a
409 "slot no longer available". No transaction is held open while waiting on anything
external.
"""

import hashlib
import hmac
import logging
import secrets
from collections.abc import Callable
from datetime import datetime, timedelta

from django.db import IntegrityError, OperationalError, transaction
from psycopg import errors as pg_errors

from apps.branches.models import Branch
from apps.core.exceptions import BusinessRuleViolation, ConflictError, NotFoundError
from apps.dining.models import (
    EXPIRING_STATUSES,
    ConfirmationMode,
    Reservation,
    ReservationEvent,
    ReservationSource,
    ReservationStatus,
    ReservationTable,
    RestaurantTable,
    TableSection,
)
from apps.dining.services.allocation import (
    Allocation,
    AllocationRequest,
    allocate,
    validate_manual_tables,
)
from apps.dining.services.availability import build_snapshot
from apps.dining.services.schedule import (
    Window,
    get_settings,
    lock_schedule_shared,
    now,
    seat_now_allowed,
    validate_booking_window,
)
from apps.dining.services.slots import nearest_alternatives

logger = logging.getLogger(__name__)

MAX_ATTEMPTS = 5
S = ReservationStatus

TRANSITIONS: dict[str, set[str]] = {
    S.HELD: {S.CONFIRMED, S.PENDING_APPROVAL, S.EXPIRED, S.CANCELLED},
    S.PENDING_APPROVAL: {S.CONFIRMED, S.REJECTED, S.EXPIRED, S.CANCELLED},
    S.CONFIRMED: {S.CHECKED_IN, S.CANCELLED, S.NO_SHOW},
    S.CHECKED_IN: {S.COMPLETED},
}
RELEASING = {S.CANCELLED, S.REJECTED, S.NO_SHOW, S.EXPIRED}
MOVABLE = {S.PENDING_APPROVAL, S.HELD, S.CONFIRMED, S.CHECKED_IN}

SLOT_TAKEN = (
    "The selected table or time slot is no longer available. "
    "Please select another available option."
)
GUEST_FIELDS = ("customer_name", "customer_phone", "customer_email")


def clean_optional(value: str | None) -> str | None:
    """Optional guest details: blank means "not collected" and is stored as NULL."""
    if value is None:
        return None
    return value.strip() or None


class _Retry(Exception):
    pass


# ---------------------------------------------------------------------------------------
# Helpers
# ---------------------------------------------------------------------------------------


def lock_tables(table_ids) -> list[RestaurantTable]:
    """Row-lock tables in ascending id order (the one lock order used everywhere)."""
    return list(
        RestaurantTable.objects.select_for_update().filter(id__in=set(table_ids)).order_by("id")
    )


def _is_retryable(exc: Exception) -> bool:
    cause = exc.__cause__
    return isinstance(cause, pg_errors.ExclusionViolation | pg_errors.DeadlockDetected)


def _hash_token(token: str) -> str:
    return hashlib.sha256(token.encode()).hexdigest()


def _event(res: Reservation, event_type: str, actor=None, *, frm="", to="", **data) -> None:
    ReservationEvent.objects.create(
        reservation=res,
        event_type=event_type,
        from_status=frm,
        to_status=to,
        actor=actor if getattr(actor, "is_authenticated", False) else None,
        data=data,
    )


def occupancy_start(res: Reservation) -> datetime:
    """When the party starts using its tables: the scheduled start, or the actual seating
    time if they were seated early. start_at itself always stays the scheduled time."""
    if res.checked_in_at and res.status in (S.CHECKED_IN, S.COMPLETED):
        return min(res.start_at, res.checked_in_at)
    return res.start_at


def reservation_buffer(res: Reservation) -> timedelta:
    """The cleaning buffer agreed for this booking (snapshot; falls back to the branch
    setting for rows created before snapshots existed)."""
    if res.cleaning_buffer_minutes is not None:
        return timedelta(minutes=res.cleaning_buffer_minutes)
    return timedelta(minutes=get_settings(res.branch).cleaning_buffer_minutes)


def _write_tables(res: Reservation, alloc: Allocation, buffer: timedelta) -> None:
    ReservationTable.objects.bulk_create(
        ReservationTable(
            reservation=res,
            table_id=table_id,
            branch_id=res.branch_id,
            blocked_range=(occupancy_start(res), res.end_at + buffer),
        )
        for table_id in alloc.table_ids
    )


def _release_tables(res: Reservation) -> None:
    ReservationTable.objects.filter(reservation=res, is_active=True).update(is_active=False)


def active_table_ids(res: Reservation) -> list[int]:
    return sorted(
        ReservationTable.objects.filter(reservation=res, is_active=True).values_list(
            "table_id", flat=True
        )
    )


def _no_availability(
    branch: Branch,
    req: AllocationRequest,
    service_date,
    online: bool,
    duration_minutes: int | None = None,
    exclude_reservation: int | None = None,
):
    from apps.dining.services.alternatives import suggest

    alternatives = nearest_alternatives(
        branch,
        service_date,
        req.guests,
        req.start,
        online=online,
        duration_minutes=duration_minutes,
    )
    suggestions = suggest(
        branch,
        service_date,
        req.guests,
        around=req.start,
        duration_minutes=duration_minutes,
        online=online,
        include_internal=not online,
        exclude_reservation=exclude_reservation,
    )
    has_any = alternatives or any(
        suggestions[k] for k in ("earlier", "later", "shorter_durations", "other_dates")
    )
    return ConflictError(
        "No table is available for this time and party size."
        + (" Here are other available options." if has_any else ""),
        code="no_availability",
        alternatives=alternatives,
        suggestions=suggestions,
    )


# ---------------------------------------------------------------------------------------
# Status transitions
# ---------------------------------------------------------------------------------------


def set_status(res: Reservation, to: str, actor=None, *, reason: str = "") -> Reservation:
    """The single place a reservation's status changes. Caller holds the row lock."""
    frm = res.status
    if to not in TRANSITIONS.get(frm, set()):
        raise ConflictError(
            f"A {res.get_status_display().lower()} reservation can't be changed to "
            f"{S(to).label.lower()}.",
            code="invalid_transition",
        )
    current = now()
    res.status = to
    if to == S.CONFIRMED:
        res.confirmed_at = current
        res.hold_expires_at = None
    elif to == S.CHECKED_IN:
        res.checked_in_at = current
    elif to == S.COMPLETED:
        res.completed_at = current
    elif to in (S.CANCELLED, S.REJECTED):
        res.cancelled_at = current
        res.cancellation_reason = reason[:255]
    if to in RELEASING:
        res.hold_expires_at = None
        _release_tables(res)
    res.save()
    _event(res, "status_changed", actor, frm=frm, to=to, reason=reason)
    return res


def expire_stale_holds(branch: Branch | None = None, table_ids=None) -> int:
    """Mark held / pending-approval reservations past their expiry as expired.

    Availability already ignores them; this frees their rows so the exclusion constraint
    and history agree. Called inside booking transactions and by a Celery beat job.
    """
    current = now()
    qs = Reservation.objects.filter(status__in=EXPIRING_STATUSES, hold_expires_at__lte=current)
    if branch is not None:
        qs = qs.filter(branch=branch)
    if table_ids:
        qs = qs.filter(table_assignments__table_id__in=table_ids, table_assignments__is_active=True)
    ids = list(qs.values_list("id", flat=True).distinct())
    if not ids:
        return 0
    count = 0
    with transaction.atomic():
        for res in Reservation.objects.select_for_update().filter(
            id__in=ids, status__in=EXPIRING_STATUSES, hold_expires_at__lte=current
        ):
            set_status(res, S.EXPIRED, reason="Hold expired")
            count += 1
    return count


# ---------------------------------------------------------------------------------------
# Booking (shared by every source)
# ---------------------------------------------------------------------------------------


def _book(
    branch: Branch,
    req: AllocationRequest,
    window: Window,
    build: Callable[[Allocation], Reservation],
    *,
    revalidate: Callable[[], object],
    manual_table_ids: list[int] | None = None,
) -> Reservation:
    """Allocate + write a booking under the shared protocol (see module docstring).

    ``revalidate`` re-checks the schedule (hours, closures, rules) while holding the
    branch schedule SHARE lock, so a concurrent closure can't slip in between.
    The snapshot spans the whole service day so gap optimization can see free gaps.
    """
    buffer = window.buffer
    periods = window.schedule.periods
    span_start = min([req.start, *(p.starts_at for p in periods[:1])])
    span_end = max([req.end, *(p.ends_at for p in periods[-1:])])

    for attempt in range(1, MAX_ATTEMPTS + 1):
        snap = build_snapshot(branch, span_start, span_end, buffer=buffer)
        if manual_table_ids is not None:
            alloc, error = validate_manual_tables(snap, manual_table_ids, req.guests)
            if error:
                raise BusinessRuleViolation(error, code="invalid_tables")
            busy = [
                snap.tables[i].code
                for i in alloc.table_ids
                if not snap.is_free(i, req.start, req.end)
            ]
            if busy:
                raise ConflictError(
                    f"{', '.join(busy)} is not available for the whole requested time.",
                    code="table_unavailable",
                )
        else:
            alloc = allocate(snap, req)
            if alloc is None:
                raise _no_availability(
                    branch, req, window.service_date, req.online, window.duration
                )
        try:
            with transaction.atomic():
                lock_schedule_shared(branch)
                revalidate()
                lock_tables(alloc.table_ids)
                expire_stale_holds(branch, list(alloc.table_ids))
                fresh = build_snapshot(
                    branch, req.start, req.end, buffer=buffer, table_ids=list(alloc.table_ids)
                )
                if any(
                    i not in fresh.tables or not fresh.is_free(i, req.start, req.end)
                    for i in alloc.table_ids
                ):
                    raise _Retry()
                res = build(alloc)
                _write_tables(res, alloc, buffer)
                return res
        except _Retry:
            logger.info("Allocation race lost on attempt %s for %s; retrying", attempt, branch.code)
        except (IntegrityError, OperationalError) as exc:
            if not _is_retryable(exc):
                raise
            logger.warning("Retryable DB conflict on attempt %s: %s", attempt, exc.__cause__)
        if manual_table_ids is not None:
            raise ConflictError(SLOT_TAKEN, code="slot_taken")
    raise ConflictError(SLOT_TAKEN, code="slot_taken")


def _new_reservation(branch: Branch, alloc: Allocation, **fields) -> Reservation:
    res = Reservation.objects.create(branch=branch, combination=alloc.combination, **fields)
    _event(
        res,
        "created",
        fields.get("created_by"),
        to=res.status,
        source=res.source,
        tables=list(alloc.table_ids),
        combination=alloc.combination.name if alloc.combination else None,
    )
    return res


def _replay(branch: Branch, key: str | None) -> Reservation | None:
    if not key:
        return None
    return Reservation.objects.filter(branch=branch, idempotency_key=key).first()


def create_reservation(
    branch: Branch,
    *,
    guests: int,
    start: datetime | None,
    source: str,
    actor=None,
    duration_minutes: int | None = None,
    customer_name: str | None = None,
    customer_phone: str | None = None,
    customer_email: str | None = None,
    special_requests: str = "",
    internal_notes: str = "",
    section: TableSection | None = None,
    table_ids: list[int] | None = None,
    idempotency_key: str | None = None,
    allow_overbook: bool = False,
    seat_now: bool = False,
) -> tuple[Reservation, bool]:
    """Create a reservation from any source. Returns (reservation, created).

    Walk-ins use a slot the staff member chose explicitly (never "now"):
    ``seat_now`` = guests are at the door and sit down immediately (checked in, tables
    occupied from now if that is before the slot); otherwise the walk-in is confirmed for
    the chosen slot and checked in later. Guest details are optional for walk-ins.

    ``allow_overbook`` (staff only): when no table is free, create the reservation
    without tables, flagged ``overbooked``, instead of failing (Dining spec manager
    override). It never shares a physical table with another booking.
    """
    existing = _replay(branch, idempotency_key)
    if existing:
        return existing, False

    settings = get_settings(branch)
    walk_in = source == ReservationSource.WALK_IN
    online = source == ReservationSource.WEBSITE
    if start is None:
        raise BusinessRuleViolation(
            "Select a time slot." if walk_in else "A start time is required.",
            code="start_required",
        )
    if seat_now and not walk_in:
        raise BusinessRuleViolation(
            "Only walk-ins can be seated on creation.", code="seat_now_not_allowed"
        )

    def validate(grace: timedelta) -> Window:
        return validate_booking_window(
            branch,
            settings,
            start,
            None,
            guests,
            online=online,
            started_grace=grace,
            duration_minutes=duration_minutes,
            # Customers and walk-ins pick from the generated slot list; staff phone/admin
            # bookings may use a custom start time (authorised custom-time policy).
            check_grid=online or walk_in,
        )

    # First pass learns the interval that applies at this time (it may come from a rule).
    window = validate(timedelta(days=1) if walk_in else timedelta(0))
    interval = window.interval
    if walk_in:
        window = validate(interval)
    grace = interval if walk_in else timedelta(0)
    period, end = window.period, window.end
    current = now()
    if seat_now and not seat_now_allowed(start, interval, current):
        raise BusinessRuleViolation(
            "Guests can only be seated now for the current time slot. "
            "Use “Confirm booking” for a later slot and check them in when they arrive.",
            code="seat_now_not_current",
        )

    if seat_now:
        status, hold_expires = S.CHECKED_IN, None
    elif online and settings.confirmation_mode == ConfirmationMode.MANUAL:
        status = S.PENDING_APPROVAL
        hold_expires = now() + timedelta(minutes=settings.pending_approval_hold_minutes)
    else:
        status, hold_expires = S.CONFIRMED, None

    # Seated early: the tables must be free from now, not just from the slot start.
    occupy_from = min(start, current) if seat_now else start
    req = AllocationRequest(
        guests=guests,
        start=occupy_from,
        end=end,
        strategy=settings.allocation_strategy,
        online=online,
        section_id=section.id if section else None,
        combinations_enabled=settings.combinations_enabled,
        buffer=window.buffer,
        gap_optimization=settings.gap_optimization_enabled,
    )
    fields = {
        "cleaning_buffer_minutes": window.config.buffer,
        "booking_rule_name": window.config.rule_name,
        "guest_count": guests,
        "service_date": period.service_date,
        "start_at": start,
        "end_at": end,
        "source": source,
        "status": status,
        "hold_expires_at": hold_expires,
        "seating_preference": section,
        "customer_name": clean_optional(customer_name),
        "customer_phone": clean_optional(customer_phone),
        "customer_email": clean_optional(customer_email),
        "special_requests": special_requests,
        "internal_notes": internal_notes,
        "idempotency_key": idempotency_key,
        "created_by": actor if getattr(actor, "is_authenticated", False) else None,
        "confirmed_at": current if status in (S.CONFIRMED, S.CHECKED_IN) else None,
        "checked_in_at": current if seat_now else None,
    }

    def build(alloc: Allocation) -> Reservation:
        return _new_reservation(branch, alloc, **fields)

    try:
        return (
            _book(
                branch,
                req,
                window,
                build,
                revalidate=lambda: validate(grace),
                manual_table_ids=table_ids,
            ),
            True,
        )
    except ConflictError as exc:
        if not (allow_overbook and not online and exc.code in ("no_availability", "slot_taken")):
            raise
        with transaction.atomic():
            res = _new_reservation(branch, Allocation((), 0), **fields, overbooked=True)
            _event(res, "overbooked", actor, reason="Manager override: no table free")
        return res, True
    except IntegrityError as exc:
        # Same idempotency key submitted concurrently: return the winner.
        if isinstance(exc.__cause__, pg_errors.UniqueViolation) and idempotency_key:
            existing = _replay(branch, idempotency_key)
            if existing:
                return existing, False
        raise


# ---------------------------------------------------------------------------------------
# Customer checkout holds
# ---------------------------------------------------------------------------------------


def create_hold(
    branch: Branch,
    *,
    guests: int,
    start: datetime,
    idempotency_key: str | None = None,
    duration_minutes: int | None = None,
) -> tuple[Reservation, str | None]:
    """Reserve a table for a few minutes while the customer enters their details.

    The table is always allocated here, by the branch's strategy (customers never choose).

    Returns (held reservation, hold token). The token is returned only when the hold is
    created; replays of the same idempotency key return token None.
    """
    existing = _replay(branch, idempotency_key)
    if existing:
        return existing, None

    settings = get_settings(branch)

    def validate() -> Window:
        return validate_booking_window(
            branch,
            settings,
            start,
            None,
            guests,
            online=True,
            duration_minutes=duration_minutes,
            check_grid=True,
        )

    window = validate()
    period, end = window.period, window.end
    token = secrets.token_urlsafe(32)
    req = AllocationRequest(
        guests=guests,
        start=start,
        end=end,
        strategy=settings.allocation_strategy,
        online=True,
        combinations_enabled=settings.combinations_enabled,
        buffer=window.buffer,
        gap_optimization=settings.gap_optimization_enabled,
    )

    def build(alloc: Allocation) -> Reservation:
        return _new_reservation(
            branch,
            alloc,
            guest_count=guests,
            service_date=period.service_date,
            start_at=start,
            end_at=end,
            cleaning_buffer_minutes=window.config.buffer,
            booking_rule_name=window.config.rule_name,
            source=ReservationSource.WEBSITE,
            status=S.HELD,
            hold_expires_at=now() + timedelta(minutes=settings.hold_minutes),
            hold_token_hash=_hash_token(token),
            idempotency_key=idempotency_key,
        )

    try:
        return (
            _book(branch, req, window, build, revalidate=validate),
            token,
        )
    except IntegrityError as exc:
        if isinstance(exc.__cause__, pg_errors.UniqueViolation) and idempotency_key:
            existing = _replay(branch, idempotency_key)
            if existing:
                return existing, None
        raise


def _get_hold(public_id, token: str) -> Reservation:
    res = Reservation.objects.select_for_update().filter(public_id=public_id).first()
    if (
        res is None
        or not res.hold_token_hash
        or not hmac.compare_digest(res.hold_token_hash, _hash_token(token or ""))
    ):
        raise NotFoundError("This booking session could not be found.", code="hold_not_found")
    return res


def confirm_hold(
    public_id,
    token: str,
    *,
    customer_name: str,
    customer_phone: str,
    customer_email: str,
    special_requests: str = "",
) -> Reservation:
    with transaction.atomic():
        res = _get_hold(public_id, token)
        if res.status in (S.CONFIRMED, S.PENDING_APPROVAL):
            return res  # duplicate submission: same result, nothing changes
        usable = res.status == S.HELD and not (res.hold_expires_at and res.hold_expires_at <= now())
        if usable:
            return _confirm_hold_locked(
                res, customer_name, customer_phone, customer_email, special_requests
            )
        if res.status == S.HELD:
            set_status(res, S.EXPIRED, reason="Hold expired before confirmation")
    raise ConflictError(
        "Your time slot hold has expired. Please choose a time again.", code="hold_expired"
    )


def _confirm_hold_locked(
    res: Reservation, customer_name, customer_phone, customer_email, special_requests
) -> Reservation:

    settings = get_settings(res.branch)
    res.customer_name = customer_name
    res.customer_phone = customer_phone
    res.customer_email = customer_email
    res.special_requests = special_requests
    res.save()
    if settings.confirmation_mode == ConfirmationMode.MANUAL:
        set_status(res, S.PENDING_APPROVAL, reason="Awaiting staff approval")
        res.hold_expires_at = now() + timedelta(minutes=settings.pending_approval_hold_minutes)
        res.save(update_fields=["hold_expires_at", "updated_at"])
    else:
        set_status(res, S.CONFIRMED, reason="Confirmed online")
    # Only here, the first confirmation: a repeated submit returns early and sends nothing.
    from apps.dining.notifications import queue_reservation_email, queue_staff_alert_for

    queue_reservation_email(res)
    queue_staff_alert_for(res)
    return res


@transaction.atomic
def release_hold(public_id, token: str) -> None:
    res = _get_hold(public_id, token)
    if res.status == S.HELD:
        set_status(res, S.CANCELLED, reason="Released by customer")


# ---------------------------------------------------------------------------------------
# Staff actions
# ---------------------------------------------------------------------------------------


def _locked(res: Reservation) -> Reservation:
    return Reservation.objects.select_for_update().select_related("branch").get(pk=res.pk)


def confirm(res: Reservation, actor) -> Reservation:
    with transaction.atomic():
        res = _locked(res)
        expired = (
            res.status in EXPIRING_STATUSES
            and res.hold_expires_at is not None
            and res.hold_expires_at <= now()
        )
        if not expired:
            return set_status(res, S.CONFIRMED, actor, reason="Confirmed by staff")
        set_status(res, S.EXPIRED, actor, reason="Hold expired before approval")
    # Raised after commit so the expiry (and released tables) is kept.
    raise ConflictError(
        "This request expired before it was approved; its table was released.",
        code="hold_expired",
    )


@transaction.atomic
def reject(res: Reservation, actor, reason: str = "") -> Reservation:
    return set_status(_locked(res), S.REJECTED, actor, reason=reason or "Rejected by staff")


@transaction.atomic
def cancel(res: Reservation, actor, reason: str = "") -> Reservation:
    return set_status(_locked(res), S.CANCELLED, actor, reason=reason or "Cancelled by staff")


@transaction.atomic
def mark_no_show(res: Reservation, actor) -> Reservation:
    res = _locked(res)
    settings = get_settings(res.branch)
    allowed_from = res.start_at + timedelta(minutes=settings.no_show_grace_minutes)
    if res.status == S.CONFIRMED and now() < allowed_from:
        raise BusinessRuleViolation(
            "A no-show can be recorded once the guest is "
            f"{settings.no_show_grace_minutes} minutes late.",
            code="no_show_too_early",
            allowed_from=allowed_from.isoformat(),
        )
    return set_status(res, S.NO_SHOW, actor, reason="Guest did not arrive")


@transaction.atomic
def check_in(res: Reservation, actor) -> Reservation:
    """Seat the party and record the actual check-in time.

    Early arrivals keep their scheduled start; their tables are additionally occupied
    from now, which is only allowed if those tables are free until the booking starts.
    """
    res = _locked(res)
    current = now()
    if res.status == S.CONFIRMED and current < res.start_at:
        _occupy_early(res, actor, current)
    return set_status(res, S.CHECKED_IN, actor, reason="Guest arrived")


def _occupy_early(res: Reservation, actor, current: datetime) -> None:
    ids = active_table_ids(res)
    if not ids:
        return
    lock_tables(ids)
    buffer = reservation_buffer(res)
    snap = build_snapshot(res.branch, current, res.end_at, buffer=buffer, table_ids=ids)
    busy = [
        snap.tables[i].code if i in snap.tables else str(i)
        for i in ids
        if i not in snap.tables or not snap.is_free(i, current, res.end_at, res.id)
    ]
    if busy:
        raise ConflictError(
            f"{', '.join(busy)} isn't free yet for an early check-in. "
            "Reassign the party to a free table or seat them at the booked time.",
            code="table_unavailable",
        )
    try:
        with transaction.atomic():
            for row in ReservationTable.objects.filter(reservation=res, is_active=True):
                row.blocked_range = (current, row.blocked_range.upper)
                row.save(update_fields=["blocked_range"])
    except IntegrityError as exc:
        if _is_retryable(exc):
            raise ConflictError(SLOT_TAKEN, code="slot_taken") from exc
        raise
    _event(res, "early_check_in", actor, scheduled_start=res.start_at.isoformat())


@transaction.atomic
def complete(res: Reservation, actor) -> Reservation:
    """Party left. Tables free up after the cleaning buffer, counted from now (works for
    both early finishes and overruns)."""
    res = _locked(res)
    set_status(res, S.COMPLETED, actor, reason="Guests left")
    buffer = reservation_buffer(res)
    new_upper = res.completed_at + buffer
    for row in ReservationTable.objects.filter(reservation=res, is_active=True):
        lower = row.blocked_range.lower
        if new_upper <= lower:
            continue
        try:
            with transaction.atomic():
                row.blocked_range = (lower, new_upper)
                row.save(update_fields=["blocked_range"])
        except IntegrityError:
            # Overran into the next booking's time: keep the scheduled range; staff are
            # already handling that table.
            logger.warning("Could not extend range for %s on completion", res.reference)
    return res


@transaction.atomic
def mark_cleaned(res: Reservation, actor) -> Reservation:
    """Staff finished cleaning: release the tables now instead of at the end of the
    configured cleaning buffer."""
    res = _locked(res)
    if res.status != S.COMPLETED:
        raise ConflictError(
            "Cleaning can be marked done once the guests have left (reservation completed).",
            code="invalid_transition",
        )
    if res.cleaning_completed_at:
        return res
    current = now()
    res.cleaning_completed_at = current
    res.save(update_fields=["cleaning_completed_at", "updated_at"])
    for row in ReservationTable.objects.filter(reservation=res, is_active=True):
        lower, upper = row.blocked_range.lower, row.blocked_range.upper
        if lower < current < upper:
            row.blocked_range = (lower, current)
            row.save(update_fields=["blocked_range"])
    _event(res, "cleaning_completed", actor)
    return res


def extend(res: Reservation, actor, minutes: int) -> Reservation:
    """Lengthen a booking on its current tables. Fails (409, nothing changes) if another
    reservation or block needs one of those tables during the extra time."""
    return reschedule(
        res,
        actor,
        start=res.start_at,
        end=res.end_at + timedelta(minutes=minutes),
        keep_tables=True,
        event_type="extended",
    )


def reschedule(
    res: Reservation,
    actor,
    *,
    start: datetime,
    end: datetime,
    guests: int | None = None,
    table_ids: list[int] | None = None,
    section: TableSection | None = None,
    keep_tables: bool = False,
    event_type: str = "rescheduled",
) -> Reservation:
    """Change time, duration, party size and/or tables atomically.

    Table choice: explicit ``table_ids`` (validated), else the current tables if they
    still fit and are free, else a fresh allocation. On any failure nothing changes.
    """
    with transaction.atomic():
        res = _locked(res)
        if res.status not in MOVABLE:
            raise ConflictError(
                f"A {res.get_status_display().lower()} reservation can't be changed.",
                code="not_modifiable",
            )
        branch = res.branch
        lock_schedule_shared(branch)
        settings = get_settings(branch)
        buffer = reservation_buffer(res)
        guests = guests or res.guest_count
        seated = res.status == S.CHECKED_IN
        start_unchanged = start == res.start_at
        same_length = (end - start) == (res.end_at - res.start_at)
        rule_name = res.booking_rule_name
        span: tuple[datetime, datetime] = (start, end)
        if end <= start:
            raise BusinessRuleViolation(
                "The end time must be after the start time.", code="invalid_time"
            )

        if seated:
            period_date = res.service_date
            if guests < settings.min_guests or guests > settings.max_guests:
                raise BusinessRuleViolation(
                    f"Party size must be between {settings.min_guests} and {settings.max_guests}.",
                    code="invalid_guest_count",
                )
        else:
            window = validate_booking_window(
                branch,
                settings,
                start,
                end,
                guests,
                online=False,
                walk_in=start_unchanged or keep_tables,
                # Extensions and reassignments keep the agreed booking; a new time or
                # duration must follow the current booking policy.
                check_duration=not (keep_tables or same_length),
                check_grid=not (start_unchanged or keep_tables),
            )
            period_date = window.service_date
            if not (keep_tables or start_unchanged):
                buffer = window.buffer
                rule_name = window.config.rule_name
            if window.schedule.periods:
                span = (
                    min(start, window.schedule.periods[0].starts_at),
                    max(end, window.schedule.periods[-1].ends_at),
                )

        current_ids = active_table_ids(res)
        snap = build_snapshot(branch, span[0], span[1], buffer=buffer)
        if table_ids is not None:
            alloc, error = validate_manual_tables(snap, table_ids, guests)
            if error:
                raise BusinessRuleViolation(error, code="invalid_tables")
        else:
            alloc = None
            kept, _ = validate_manual_tables(snap, current_ids, guests)
            if kept and all(snap.is_free(i, start, end, res.id) for i in kept.table_ids):
                alloc = kept
            elif keep_tables:
                raise ConflictError(
                    "The current table isn't free for the whole new time: another booking "
                    "or block needs it. Reassign one of the parties first.",
                    code="table_unavailable",
                )
            else:
                alloc = allocate(
                    snap,
                    AllocationRequest(
                        guests=guests,
                        start=start,
                        end=end,
                        strategy=settings.allocation_strategy,
                        section_id=section.id if section else None,
                        combinations_enabled=settings.combinations_enabled,
                        exclude_reservation=res.id,
                        gap_optimization=settings.gap_optimization_enabled,
                    ),
                )
                if alloc is None:
                    exc = _no_availability(
                        branch,
                        AllocationRequest(guests=guests, start=start, end=end),
                        period_date,
                        False,
                        int((end - start).total_seconds() // 60),
                        exclude_reservation=res.id,
                    )
                    exc.detail = "No table is available for the new time and party size."
                    raise exc

        lock_tables(set(current_ids) | set(alloc.table_ids))
        expire_stale_holds(branch, list(alloc.table_ids))
        fresh = build_snapshot(branch, start, end, buffer=buffer, table_ids=list(alloc.table_ids))
        busy = [
            snap.tables[i].code
            for i in alloc.table_ids
            if i not in fresh.tables or not fresh.is_free(i, start, end, res.id)
        ]
        if busy:
            raise ConflictError(
                f"{', '.join(busy)} is not available for the whole requested time.",
                code="table_unavailable",
            )

        before = {
            "start_at": res.start_at.isoformat(),
            "end_at": res.end_at.isoformat(),
            "guest_count": res.guest_count,
            "tables": current_ids,
        }
        _release_tables(res)
        res.start_at, res.end_at, res.guest_count = start, end, guests
        res.service_date = period_date
        res.cleaning_buffer_minutes = int(buffer.total_seconds() // 60)
        res.booking_rule_name = rule_name
        res.combination = alloc.combination
        res.overbooked = False
        if section is not None:
            res.seating_preference = section
        res.save()
        try:
            with transaction.atomic():
                _write_tables(res, alloc, buffer)
        except IntegrityError as exc:
            if _is_retryable(exc):
                raise ConflictError(SLOT_TAKEN, code="slot_taken") from exc
            raise
        _event(
            res,
            event_type,
            actor,
            before=before,
            after={
                "start_at": start.isoformat(),
                "end_at": end.isoformat(),
                "guest_count": guests,
                "tables": list(alloc.table_ids),
            },
        )
        return res


def reassign(res: Reservation, actor, table_ids: list[int]) -> Reservation:
    return reschedule(
        res, actor, start=res.start_at, end=res.end_at, table_ids=table_ids, event_type="reassigned"
    )


@transaction.atomic
def update_details(res: Reservation, actor, **fields) -> Reservation:
    res = _locked(res)
    for name in GUEST_FIELDS:
        if name in fields:
            fields[name] = clean_optional(fields[name])
    changed = {}
    for name, value in fields.items():
        if getattr(res, name) != value:
            changed[name] = {"from": getattr(res, name), "to": value}
            setattr(res, name, value)
    if changed:
        res.save()
        _event(res, "details_updated", actor, changes=list(changed))
    return res
