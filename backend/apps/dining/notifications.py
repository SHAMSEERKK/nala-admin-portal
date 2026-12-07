"""The guest's email when they book a table on the website: booked, or request received."""

from zoneinfo import ZoneInfo

from apps.core.mail import queue_guest_email, queue_staff_alert
from apps.dining.models import Reservation, ReservationStatus


def reservation_summary(res: Reservation) -> dict:
    start = res.start_at.astimezone(ZoneInfo(res.branch.timezone))
    return {
        "res": res,
        "pending": res.status == ReservationStatus.PENDING_APPROVAL,
        "first_name": (res.customer_name or "").split()[0] if res.customer_name else "",
        "when": f"{start:%A} {start.day} {start:%B %Y}",
        "time": f"{start:%H:%M}",
    }


def queue_reservation_email(res: Reservation) -> bool:
    pending = res.status == ReservationStatus.PENDING_APPROVAL
    subject = (
        f"Table request received ({res.reference})"
        if pending
        else f"Your table is booked: {res.branch.name} ({res.reference})"
    )
    return queue_guest_email(
        to=res.customer_email,
        subject=subject,
        template="reservation",
        context=reservation_summary(res),
        branch=res.branch,
    )


def queue_staff_alert_for(res: Reservation) -> bool:
    summary = reservation_summary(res)
    pending = summary["pending"]
    rows = [
        ("Reference", res.reference),
        ("Date", summary["when"]),
        ("Time", summary["time"]),
        ("Guests", str(res.guest_count)),
        ("Status", "Waiting for your approval" if pending else "Confirmed"),
        ("Guest", res.customer_name or ""),
        ("Phone", res.customer_phone or ""),
        ("Email", res.customer_email or "Not given"),
    ]
    return queue_staff_alert(
        subject=(
            f"{'Table request to approve' if pending else 'New table booking'}: "
            f"{summary['when']} {summary['time']}, {res.guest_count} guests ({res.reference})"
        ),
        template="staff_alert",
        context={
            "eyebrow": "Table request" if pending else "New table booking",
            "headline": f"{res.customer_name} booked a table for {res.guest_count}",
            "intro": (
                "This request needs approval in the admin before it's confirmed."
                if pending
                else f"A confirmed booking for {summary['when']} at {summary['time']} "
                "came in from the website."
            ),
            "rows": rows,
            "requests": res.special_requests,
            "guest_email": res.customer_email,
            "admin_path": "/reservations/pending" if pending else "/reservations/all",
        },
        branch=res.branch,
        reply_to=res.customer_email,
    )
