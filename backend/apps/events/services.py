"""Event rules: what is left to book, booking under a lock, and status changes."""

from dataclasses import dataclass
from datetime import time
from decimal import Decimal

from django.db import IntegrityError, transaction
from django.db.models import Sum
from django.utils import timezone
from django.utils.text import slugify

from apps.core.exceptions import BusinessRuleViolation, ConflictError
from apps.events.models import (
    ACTIVE_STATUSES,
    BookingKind,
    BookingSource,
    BookingStatus,
    Event,
    EventBooking,
    EventStatus,
    EventTableType,
)

# --- slugs -------------------------------------------------------------------------------


def unique_slug(event: Event, title: str) -> str:
    base = slugify(title)[:80] or "event"
    slug, n = base, 2
    taken = Event.objects.filter(branch=event.branch).exclude(pk=event.pk)
    while taken.filter(slug=slug).exists():
        slug = f"{base}-{n}"
        n += 1
    return slug


# --- availability ------------------------------------------------------------------------


@dataclass
class Availability:
    tickets_left: int
    #: table type id -> tables left
    tables_left: dict[int, int]
    #: slot time -> guests who can still arrive then
    slots_left: dict[time, int]

    @property
    def sold_out(self) -> bool:
        return self.tickets_left <= 0 and all(left <= 0 for left in self.tables_left.values())


def availability(event: Event) -> Availability:
    active = EventBooking.objects.filter(event=event, status__in=ACTIVE_STATUSES)
    tickets_taken = active.filter(kind=BookingKind.TICKETS).aggregate(n=Sum("quantity"))["n"] or 0
    tickets_left = max(event.ticket_capacity - tickets_taken, 0) if event.tickets_enabled else 0

    taken_by_type = dict(
        active.filter(kind=BookingKind.TABLE)
        .values_list("table_type")
        .annotate(n=Sum("quantity"))
        .values_list("table_type", "n")
    )
    tables_left = {
        t.id: max(t.quantity - (taken_by_type.get(t.id) or 0), 0) for t in event.table_types.all()
    }

    slots_left: dict[time, int] = {}
    times = event.slot_times()
    if times:
        taken_by_slot = dict(
            active.exclude(slot_time__isnull=True)
            .values("slot_time")
            .annotate(n=Sum("guest_count"))
            .values_list("slot_time", "n")
        )
        slots_left = {t: max(event.slot_capacity - (taken_by_slot.get(t) or 0), 0) for t in times}
    return Availability(tickets_left, tables_left, slots_left)


# --- publishing --------------------------------------------------------------------------


def check_ready_to_publish(event: Event) -> None:
    """A published event must be bookable and, when paid, priced."""
    has_tables = event.table_types.exists()
    if not event.tickets_enabled and not has_tables:
        raise BusinessRuleViolation(
            "Turn on individual tickets or add a table type before publishing.",
            code="event_not_bookable",
        )
    if event.tickets_enabled and event.ticket_capacity < 1:
        raise BusinessRuleViolation(
            "Set how many tickets are available.", code="event_no_ticket_capacity"
        )
    if event.slots_enabled and (not event.slot_times() or event.slot_capacity < 1):
        raise BusinessRuleViolation(
            "Set the first and last arrival time and how many guests can arrive at each.",
            code="event_slots_incomplete",
        )
    if not event.is_free:
        if event.tickets_enabled and event.ticket_price is None:
            raise BusinessRuleViolation("Set the ticket price.", code="event_price_missing")
        if event.table_types.filter(price__isnull=True).exists():
            raise BusinessRuleViolation(
                "Set a price for every table type.", code="event_price_missing"
            )


def set_event_status(event: Event, status: str) -> Event:
    if status == event.status:
        return event
    if event.status == EventStatus.CANCELLED:
        raise ConflictError("This event was cancelled.", code="event_cancelled")
    now = timezone.now()
    if status == EventStatus.PUBLISHED:
        check_ready_to_publish(event)
        event.published_at = now
    elif status == EventStatus.CANCELLED:
        event.cancelled_at = now
    event.status = status
    event.save(update_fields=["status", "published_at", "cancelled_at", "updated_at"])
    return event


# --- booking -----------------------------------------------------------------------------


def book_event(
    event: Event,
    *,
    kind: str,
    table_type: EventTableType | None = None,
    quantity: int = 1,
    guest_count: int | None = None,
    slot_time: time | None = None,
    customer_name: str,
    customer_phone: str,
    customer_email: str = "",
    special_requests: str = "",
    internal_notes: str = "",
    source: str = BookingSource.ONLINE,
    created_by=None,
    idempotency_key: str | None = None,
) -> tuple[EventBooking, bool]:
    """Book places, or return the booking already made with this idempotency key.

    Returns (booking, created). Locks the event row, so concurrent bookings are checked
    one after another against what is left.
    """
    if idempotency_key:
        existing = EventBooking.objects.filter(event=event, idempotency_key=idempotency_key).first()
        if existing:
            return existing, False

    try:
        with transaction.atomic():
            event = Event.objects.select_for_update().select_related("branch").get(pk=event.pk)
            booking = _book_locked(
                event,
                kind=kind,
                table_type=table_type,
                quantity=quantity,
                guest_count=guest_count,
                slot_time=slot_time,
                customer_name=customer_name,
                customer_phone=customer_phone,
                customer_email=customer_email,
                special_requests=special_requests,
                internal_notes=internal_notes,
                source=source,
                created_by=created_by,
                idempotency_key=idempotency_key,
            )
    except IntegrityError:
        if idempotency_key:
            existing = EventBooking.objects.filter(
                event=event, idempotency_key=idempotency_key
            ).first()
            if existing:
                return existing, False
        raise
    return booking, True


def _book_locked(
    event: Event, *, kind, table_type, quantity, guest_count, slot_time, source, **fields
):
    staff = source == BookingSource.STAFF
    if event.status != EventStatus.PUBLISHED and not (staff and event.status == EventStatus.DRAFT):
        raise BusinessRuleViolation("This event isn't taking bookings.", code="event_not_open")
    if event.ends_at <= timezone.now():
        raise BusinessRuleViolation("This event has finished.", code="event_finished")
    if quantity < 1:
        raise BusinessRuleViolation("Book at least one place.", code="invalid_quantity")

    left = availability(event)

    if kind == BookingKind.TICKETS:
        if not event.tickets_enabled:
            raise BusinessRuleViolation(
                "This event doesn't sell individual tickets.", code="tickets_not_offered"
            )
        if table_type is not None:
            raise BusinessRuleViolation("Tickets don't take a table.", code="invalid_table")
        if not staff and quantity > event.max_tickets_per_booking:
            raise BusinessRuleViolation(
                f"You can book up to {event.max_tickets_per_booking} tickets at a time.",
                code="too_many_tickets",
            )
        if quantity > left.tickets_left:
            raise ConflictError(
                _left_message(left.tickets_left, "ticket"),
                code="sold_out",
                tickets_left=left.tickets_left,
            )
        guest_count = quantity
        unit_price = event.ticket_price
    elif kind == BookingKind.TABLE:
        if table_type is None or table_type.event_id != event.id:
            raise BusinessRuleViolation("Choose a table.", code="invalid_table")
        if not staff and quantity != 1:
            raise BusinessRuleViolation("Book one table at a time.", code="invalid_quantity")
        tables_left = left.tables_left.get(table_type.id, 0)
        if quantity > tables_left:
            raise ConflictError(
                _left_message(tables_left, table_type.name.lower()),
                code="sold_out",
                tables_left=tables_left,
            )
        max_guests = table_type.seats * quantity
        guest_count = guest_count or max_guests
        if guest_count > max_guests:
            raise BusinessRuleViolation(
                f"{table_type.name} seats up to {max_guests}.", code="too_many_guests"
            )
        unit_price = table_type.price
    else:
        raise BusinessRuleViolation("Choose tickets or a table.", code="invalid_kind")

    if left.slots_left:
        if slot_time is None:
            raise BusinessRuleViolation("Choose a time.", code="slot_required")
        if slot_time not in left.slots_left:
            raise BusinessRuleViolation("That time isn't available.", code="invalid_slot")
        if guest_count > left.slots_left[slot_time]:
            raise ConflictError(
                f"Only {left.slots_left[slot_time]} places left at {slot_time:%H:%M}.",
                code="slot_full",
                slot_left=left.slots_left[slot_time],
            )
    else:
        slot_time = None

    if event.is_free:
        unit_price = None
    total = unit_price * quantity if unit_price is not None else None

    return EventBooking.objects.create(
        event=event,
        branch=event.branch,
        kind=kind,
        table_type=table_type if kind == BookingKind.TABLE else None,
        quantity=quantity,
        guest_count=guest_count,
        slot_time=slot_time,
        unit_price=unit_price,
        total=Decimal(total) if total is not None else None,
        source=source,
        **fields,
    )


def _left_message(left: int, noun: str) -> str:
    if left <= 0:
        return f"Sorry, there are no {noun}s left."
    return f"Only {left} {noun}{'' if left == 1 else 's'} left."


_ALLOWED = {
    BookingStatus.CONFIRMED: {
        BookingStatus.CHECKED_IN,
        BookingStatus.CANCELLED,
        BookingStatus.NO_SHOW,
    },
    BookingStatus.CHECKED_IN: {BookingStatus.CONFIRMED},
    BookingStatus.NO_SHOW: {BookingStatus.CONFIRMED},
    BookingStatus.CANCELLED: set(),
}


def set_booking_status(booking: EventBooking, status: str) -> EventBooking:
    if status == booking.status:
        return booking
    if status not in _ALLOWED.get(booking.status, set()):
        raise ConflictError(
            f"A {booking.get_status_display().lower()} booking can't be changed to that.",
            code="invalid_transition",
        )
    now = timezone.now()
    booking.status = status
    booking.checked_in_at = now if status == BookingStatus.CHECKED_IN else None
    if status == BookingStatus.CANCELLED:
        booking.cancelled_at = now
    booking.save(update_fields=["status", "checked_in_at", "cancelled_at", "updated_at"])
    return booking
