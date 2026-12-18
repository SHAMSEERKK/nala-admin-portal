"""Admin events API (branch-scoped: every view requires X-Branch-ID).

Layers: JWT -> admin portal user -> events.* permission -> branch access.
"""

from datetime import date, datetime, time, timedelta
from zoneinfo import ZoneInfo

from django.db.models import Q
from django.shortcuts import get_object_or_404
from django.utils import timezone
from rest_framework import status
from rest_framework.exceptions import ValidationError
from rest_framework.response import Response
from rest_framework.views import APIView

from apps.accounts.permissions import HasActionPermission
from apps.branches.context import BranchScopedMixin
from apps.core.exceptions import ConflictError
from apps.core.models import audit
from apps.events import services
from apps.events.api import serializers as s
from apps.events.models import BookingSource, BookingStatus, Event, EventBooking, EventStatus
from apps.menu.api.serializers import validate_image

P = "events."


class EventsView(BranchScopedMixin, APIView):
    permission_classes = [HasActionPermission]
    required_permissions = {"GET": P + "view_events", "*": P + "manage_events"}

    def ctx(self) -> dict:
        return {"branch": self.request.branch, "request": self.request}


def events(branch):
    return (
        Event.objects.filter(branch=branch)
        .select_related("branch")
        .prefetch_related("table_types", "menu_items", "bookings")
    )


class EventListView(EventsView):
    """GET ?when=upcoming (default) | past | all; POST creates a draft."""

    def get(self, request):
        qs = events(request.branch)
        now = timezone.now()
        when = request.query_params.get("when", "upcoming")
        if when == "upcoming":
            qs = qs.filter(ends_at__gt=now).order_by("starts_at")
        elif when == "past":
            qs = qs.filter(ends_at__lte=now).order_by("-starts_at")
        if search := request.query_params.get("search", "").strip():
            qs = qs.filter(title__icontains=search)
        if (st := request.query_params.get("status")) in EventStatus.values:
            qs = qs.filter(status=st)
        return Response(s.EventSerializer(qs, many=True, context=self.ctx()).data)

    def post(self, request):
        ser = s.EventSerializer(data=request.data, context=self.ctx())
        ser.is_valid(raise_exception=True)
        event = ser.save()
        audit(request.user, request.branch, "events.event_created", event)
        return Response(
            s.EventSerializer(events(request.branch).get(pk=event.pk), context=self.ctx()).data,
            status=status.HTTP_201_CREATED,
        )


class EventDetailView(EventsView):
    def get_object(self, pk) -> Event:
        return get_object_or_404(events(self.request.branch), public_id=pk)

    def get(self, request, pk):
        return Response(s.EventSerializer(self.get_object(pk), context=self.ctx()).data)

    def patch(self, request, pk):
        event = self.get_object(pk)
        if event.status == EventStatus.CANCELLED:
            raise ConflictError("A cancelled event can't be edited.", code="event_cancelled")
        ser = s.EventSerializer(event, data=request.data, partial=True, context=self.ctx())
        ser.is_valid(raise_exception=True)
        ser.save()
        audit(request.user, request.branch, "events.event_updated", event)
        return Response(s.EventSerializer(self.get_object(pk), context=self.ctx()).data)

    def delete(self, request, pk):
        """Only an event nobody has booked can be deleted; otherwise cancel it."""
        event = self.get_object(pk)
        if event.bookings.exists():
            raise ConflictError(
                "This event has bookings. Cancel the event instead.", code="event_has_bookings"
            )
        if event.image:
            event.image.delete(save=False)
        audit(request.user, request.branch, "events.event_deleted", event)
        event.delete()
        return Response(status=status.HTTP_204_NO_CONTENT)


class EventStatusView(EventsView):
    """POST {status: published | draft | cancelled}."""

    def post(self, request, pk):
        event = get_object_or_404(events(request.branch), public_id=pk)
        ser = s.EventStatusSerializer(data=request.data)
        ser.is_valid(raise_exception=True)
        services.set_event_status(event, ser.validated_data["status"])
        audit(request.user, request.branch, f"events.event_{event.status}", event)
        return Response(
            s.EventSerializer(events(request.branch).get(pk=event.pk), context=self.ctx()).data
        )


class EventImageView(EventsView):
    """Upload (multipart field ``image``) or remove the event's poster photo."""

    def post(self, request, pk):
        event = get_object_or_404(events(request.branch), public_id=pk)
        upload = request.FILES.get("image")
        if upload is None:
            raise ValidationError({"image": "Choose an image to upload."})
        validate_image(upload)
        old = event.image.name if event.image else None
        event.image = upload
        event.save(update_fields=["image", "updated_at"])
        if old:
            event.image.storage.delete(old)
        audit(request.user, request.branch, "events.event_image_updated", event)
        return Response(s.EventSerializer(event, context=self.ctx()).data)

    def delete(self, request, pk):
        event = get_object_or_404(events(request.branch), public_id=pk)
        if event.image:
            event.image.delete(save=False)
            event.image = ""
            event.save(update_fields=["image", "updated_at"])
            audit(request.user, request.branch, "events.event_image_removed", event)
        return Response(s.EventSerializer(event, context=self.ctx()).data)


# --- bookings ----------------------------------------------------------------------------


class BookingsView(EventsView):
    required_permissions = {"GET": P + "view_events", "*": P + "manage_event_bookings"}


def bookings(branch):
    return EventBooking.objects.filter(branch=branch).select_related(
        "event", "event__branch", "table_type"
    )


class EventBookingListView(BookingsView):
    """GET the event's bookings; POST books on behalf of a guest (staff)."""

    def get(self, request, pk):
        event = get_object_or_404(Event, branch=request.branch, public_id=pk)
        qs = bookings(request.branch).filter(event=event).order_by("slot_time", "created_at")
        if (st := request.query_params.get("status")) in BookingStatus.values:
            qs = qs.filter(status=st)
        if search := request.query_params.get("search", "").strip():
            qs = qs.filter(
                Q(customer_name__icontains=search)
                | Q(customer_phone__icontains=search)
                | Q(reference__iexact=search)
            )
        return Response(s.BookingSerializer(qs, many=True).data)

    def post(self, request, pk):
        event = get_object_or_404(
            Event.objects.select_related("branch"), branch=request.branch, public_id=pk
        )
        ser = s.StaffBookingCreateSerializer(data=request.data)
        ser.is_valid(raise_exception=True)
        data = ser.validated_data
        booking, _ = services.book_event(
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
            internal_notes=data.get("internal_notes", ""),
            source=BookingSource.STAFF,
            created_by=request.user,
        )
        audit(request.user, request.branch, "events.booking_created", booking)
        return Response(
            s.BookingSerializer(bookings(request.branch).get(pk=booking.pk)).data,
            status=status.HTTP_201_CREATED,
        )


class BookingListView(BookingsView):
    """All event bookings for events on a day (?date=YYYY-MM-DD, branch-local), for the
    reservations list beside normal table bookings."""

    def get(self, request):
        try:
            day = date.fromisoformat(request.query_params.get("date", ""))
        except ValueError:
            day = timezone.now().astimezone(ZoneInfo(request.branch.timezone)).date()
        tz = ZoneInfo(request.branch.timezone)
        start = datetime.combine(day, time.min, tzinfo=tz)
        qs = (
            bookings(request.branch)
            .filter(event__starts_at__gte=start, event__starts_at__lt=start + timedelta(days=1))
            .order_by("event__starts_at", "slot_time", "created_at")
        )
        return Response(s.BookingSerializer(qs, many=True).data)


class BookingDetailView(BookingsView):
    """PATCH {status?, internal_notes?}: check in, cancel, no-show, or notes."""

    def get(self, request, pk):
        return Response(
            s.BookingSerializer(get_object_or_404(bookings(request.branch), public_id=pk)).data
        )

    def patch(self, request, pk):
        booking = get_object_or_404(bookings(request.branch), public_id=pk)
        ser = s.BookingUpdateSerializer(data=request.data)
        ser.is_valid(raise_exception=True)
        data = ser.validated_data
        if "internal_notes" in data:
            booking.internal_notes = data["internal_notes"]
            booking.save(update_fields=["internal_notes", "updated_at"])
        if "status" in data:
            services.set_booking_status(booking, data["status"])
            audit(request.user, request.branch, f"events.booking_{booking.status}", booking)
        return Response(s.BookingSerializer(booking).data)
