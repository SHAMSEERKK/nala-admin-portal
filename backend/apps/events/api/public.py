"""Public events API for the customer website (no login, rate limited).

GET  branches/<branch>/events/                upcoming published events (the carousel)
GET  branches/<branch>/events/<slug>/         one event with what is left to book
POST branches/<branch>/events/<slug>/bookings/  book tickets or a table (Idempotency-Key)
"""

from zoneinfo import ZoneInfo

from django.shortcuts import get_object_or_404
from django.utils import timezone
from rest_framework import status
from rest_framework.exceptions import ValidationError
from rest_framework.response import Response

from apps.dining.api.public import PublicView, public_branch
from apps.events import services
from apps.events.api.serializers import BookingCreateSerializer
from apps.events.models import BookingSource, Event, EventStatus
from apps.events.notifications import queue_booking_confirmation, queue_staff_alert_for


def _money(value) -> str | None:
    return None if value is None else str(value)


def _visible(branch):
    """Published events that haven't finished (cancelled ones drop off the website)."""
    return (
        Event.objects.filter(
            branch=branch, status=EventStatus.PUBLISHED, ends_at__gt=timezone.now()
        )
        .select_related("branch")
        .prefetch_related("table_types", "menu_items")
        .order_by("starts_at")
    )


def event_data(request, event: Event, *, full: bool) -> dict:
    tz = ZoneInfo(event.branch.timezone)
    left = services.availability(event)
    prices = [event.ticket_price] if event.tickets_enabled else []
    prices += [t.price for t in event.table_types.all()]
    prices = [p for p in prices if p is not None]
    data = {
        "id": str(event.public_id),
        "slug": event.slug,
        "title": event.title,
        "summary": event.summary,
        "image_url": request.build_absolute_uri(event.image.url) if event.image else None,
        "starts_at": event.starts_at.astimezone(tz).isoformat(),
        "ends_at": event.ends_at.astimezone(tz).isoformat(),
        "pricing": event.pricing,
        "from_price": None if event.is_free or not prices else _money(min(prices)),
        "sold_out": left.sold_out,
        "currency": event.branch.currency,
    }
    if not full:
        return data
    data.update(
        {
            "description": event.description,
            "good_to_know": event.good_to_know,
            "tickets": (
                {
                    "price": None if event.is_free else _money(event.ticket_price),
                    "left": left.tickets_left,
                    "max_per_booking": event.max_tickets_per_booking,
                }
                if event.tickets_enabled
                else None
            ),
            "tables": [
                {
                    "id": str(t.public_id),
                    "name": t.name,
                    "seats": t.seats,
                    "price": None if event.is_free else _money(t.price),
                    "left": left.tables_left.get(t.id, 0),
                }
                for t in event.table_types.all()
            ],
            "slots": (
                [{"time": t.strftime("%H:%M"), "left": n} for t, n in left.slots_left.items()]
                if left.slots_left
                else None
            ),
            "menu": [
                {"name": m.name, "note": m.note, "price": _money(m.price)}
                for m in event.menu_items.all()
            ],
        }
    )
    return data


class PublicEventListView(PublicView):
    def get(self, request, branch):
        branch = public_branch(branch)
        return Response([event_data(request, e, full=False) for e in _visible(branch)])


class PublicEventDetailView(PublicView):
    def get(self, request, branch, slug):
        event = get_object_or_404(_visible(public_branch(branch)), slug=slug)
        return Response(event_data(request, event, full=True))


class PublicEventBookingView(PublicView):
    throttle_scope = "public_event_booking"

    def post(self, request, branch, slug):
        event = get_object_or_404(_visible(public_branch(branch)), slug=slug)
        ser = BookingCreateSerializer(data=request.data)
        ser.is_valid(raise_exception=True)
        data = ser.validated_data
        key = request.headers.get("Idempotency-Key") or None
        if key and len(key) > 80:
            raise ValidationError({"Idempotency-Key": "Too long."})
        booking, created = services.book_event(
            event,
            kind=data["kind"],
            table_type=ser.resolve_table_type(event),
            quantity=data["quantity"],
            guest_count=data.get("guest_count"),
            slot_time=data.get("slot_time"),
            customer_name=data["customer_name"],
            customer_phone=data["customer_phone"],
            customer_email=data.get("customer_email", ""),
            special_requests=data.get("special_requests", ""),
            source=BookingSource.ONLINE,
            idempotency_key=f"public:{key}" if key else None,
        )
        tz = ZoneInfo(event.branch.timezone)
        if created:
            queue_booking_confirmation(booking)
            queue_staff_alert_for(booking)
        return Response(
            {
                "reference": booking.reference,
                "event": {
                    "title": event.title,
                    "starts_at": event.starts_at.astimezone(tz).isoformat(),
                },
                "kind": booking.kind,
                "table": booking.table_type.name if booking.table_type else None,
                "quantity": booking.quantity,
                "guest_count": booking.guest_count,
                "slot_time": booking.slot_time.strftime("%H:%M") if booking.slot_time else None,
                "total": _money(booking.total),
                "customer_name": booking.customer_name,
            },
            status=status.HTTP_201_CREATED if created else status.HTTP_200_OK,
        )
