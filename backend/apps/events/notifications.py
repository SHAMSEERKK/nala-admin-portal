"""The guest's confirmation email for an online event booking."""

from zoneinfo import ZoneInfo

from apps.core.mail import CURRENCY_SYMBOLS, queue_guest_email, queue_staff_alert
from apps.events.models import BookingKind, EventBooking


def booking_summary(booking: EventBooking) -> dict:
    event = booking.event
    branch = event.branch
    starts = event.starts_at.astimezone(ZoneInfo(branch.timezone))
    symbol = CURRENCY_SYMBOLS.get(branch.currency, "")
    if booking.kind == BookingKind.TICKETS:
        what = f"{booking.quantity} ticket{'' if booking.quantity == 1 else 's'}"
    else:
        what = f"{booking.table_type.name}, {booking.guest_count} guests"
    return {
        "booking": booking,
        "event": event,
        "first_name": (booking.customer_name or "").split()[0] if booking.customer_name else "",
        "when": f"{starts:%A} {starts.day} {starts:%B %Y}",
        "arrive": booking.slot_time.strftime("%H:%M") if booking.slot_time else "",
        "what": what,
        "paid": booking.total is not None and booking.total > 0,
        "total": f"{symbol}{booking.total}" if booking.total else "Free",
    }


def queue_booking_confirmation(booking: EventBooking) -> bool:
    return queue_guest_email(
        to=booking.customer_email,
        subject=f"You're booked: {booking.event.title} ({booking.reference})",
        template="event_booking",
        context=booking_summary(booking),
        branch=booking.event.branch,
    )


def queue_staff_alert_for(booking: EventBooking) -> bool:
    summary = booking_summary(booking)
    event = booking.event
    rows = [
        ("Reference", booking.reference),
        ("Event", event.title),
        ("Date", summary["when"]),
        *([("Arrive at", summary["arrive"])] if summary["arrive"] else []),
        ("Booking", summary["what"]),
        ("Total", summary["total"]),
        ("Guest", booking.customer_name),
        ("Phone", booking.customer_phone),
        ("Email", booking.customer_email or "Not given"),
    ]
    return queue_staff_alert(
        subject=f"New event booking: {event.title}, {summary['what']} ({booking.reference})",
        template="staff_alert",
        context={
            "eyebrow": "New event booking",
            "headline": f"{booking.customer_name} booked {event.title}",
            "intro": (
                f"A new booking for {event.title} on {summary['when']} came in from the website."
            ),
            "rows": rows,
            "requests": booking.special_requests,
            "guest_email": booking.customer_email,
            "admin_path": "/events/bookings",
        },
        branch=event.branch,
        reply_to=booking.customer_email,
    )
