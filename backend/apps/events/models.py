"""Events at a branch (live music, party nights, Christmas Day...) and their bookings.

Event bookings are their own system, separate from table reservations (apps.dining):
an event sells individual tickets and/or whole tables of a given type, optionally at
guest-chosen arrival times (slots). Free events book the same way, without prices.

Capacity (tickets, tables per type, guests per slot) is enforced in services.book_event
under a row lock on the event, so two guests can never take the last place.
"""

import secrets
import string
import uuid
from datetime import date, datetime, time, timedelta
from decimal import Decimal

from django.conf import settings
from django.contrib.postgres.fields import ArrayField
from django.core.validators import MaxValueValidator, MinValueValidator
from django.db import models
from django.db.models import F, Q

from apps.branches.models import Branch
from apps.core.models import PublicIdModel, TimeStampedModel

ZERO = Decimal("0.00")


class EventStatus(models.TextChoices):
    DRAFT = "draft", "Draft"
    PUBLISHED = "published", "Published"
    CANCELLED = "cancelled", "Cancelled"


class Pricing(models.TextChoices):
    FREE = "free", "Free"
    PAID = "paid", "Paid"


class BookingKind(models.TextChoices):
    TICKETS = "tickets", "Individual tickets"
    TABLE = "table", "Table"


class BookingStatus(models.TextChoices):
    CONFIRMED = "confirmed", "Confirmed"
    CHECKED_IN = "checked_in", "Checked in"
    CANCELLED = "cancelled", "Cancelled"
    NO_SHOW = "no_show", "No-show"


#: Bookings that hold places.
ACTIVE_STATUSES = (BookingStatus.CONFIRMED, BookingStatus.CHECKED_IN)


class BookingSource(models.TextChoices):
    ONLINE = "online", "Website"
    STAFF = "staff", "Staff"


def event_image_path(instance: "Event", filename: str) -> str:
    """Random file names: an upload never overwrites another or reveals the original name."""
    ext = filename.rsplit(".", 1)[-1].lower() if "." in filename else "jpg"
    return f"events/{instance.branch_id}/{uuid.uuid4().hex}.{ext}"


class Event(PublicIdModel, TimeStampedModel):
    branch = models.ForeignKey(Branch, on_delete=models.CASCADE, related_name="events")
    #: The website address: /events/<slug>. Unique per branch.
    slug = models.SlugField(max_length=90)
    title = models.CharField(max_length=120)
    summary = models.CharField(max_length=200, blank=True, help_text="One line, on the card.")
    description = models.TextField(blank=True)
    image = models.FileField(upload_to=event_image_path, blank=True)
    starts_at = models.DateTimeField()
    ends_at = models.DateTimeField()
    status = models.CharField(max_length=12, choices=EventStatus.choices, default=EventStatus.DRAFT)
    pricing = models.CharField(max_length=6, choices=Pricing.choices, default=Pricing.FREE)

    # Individual tickets.
    tickets_enabled = models.BooleanField(default=False)
    ticket_price = models.DecimalField(
        max_digits=10, decimal_places=2, null=True, blank=True, validators=[MinValueValidator(ZERO)]
    )
    ticket_capacity = models.PositiveIntegerField(default=0)
    max_tickets_per_booking = models.PositiveSmallIntegerField(
        default=8, validators=[MinValueValidator(1), MaxValueValidator(50)]
    )

    # Guest-chosen arrival times, like a dining booking: first..last every interval minutes,
    # at most slot_capacity guests arriving at each time.
    slots_enabled = models.BooleanField(default=False)
    slot_first = models.TimeField(null=True, blank=True)
    slot_last = models.TimeField(null=True, blank=True)
    slot_interval_minutes = models.PositiveSmallIntegerField(
        default=30, validators=[MinValueValidator(5), MaxValueValidator(240)]
    )
    slot_capacity = models.PositiveIntegerField(default=0)

    #: Short notes shown as tags: "Over 18s only", "Smart casual".
    good_to_know = ArrayField(models.CharField(max_length=60), default=list, blank=True)

    created_by = models.ForeignKey(
        settings.AUTH_USER_MODEL, null=True, blank=True, on_delete=models.SET_NULL, related_name="+"
    )
    published_at = models.DateTimeField(null=True, blank=True)
    cancelled_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        ordering = ["starts_at"]
        permissions = [
            ("view_events", "Can view events and their bookings"),
            ("manage_events", "Can create, edit, publish and cancel events"),
            ("manage_event_bookings", "Can book, check in and cancel event bookings"),
        ]
        constraints = [
            models.UniqueConstraint(fields=["branch", "slug"], name="events_event_slug_per_branch"),
            models.CheckConstraint(
                condition=Q(ends_at__gt=F("starts_at")), name="events_event_time_range"
            ),
            models.CheckConstraint(
                condition=Q(ticket_price__isnull=True) | Q(ticket_price__gte=0),
                name="events_event_ticket_price_not_negative",
            ),
        ]
        indexes = [models.Index(fields=["branch", "status", "starts_at"])]

    def __str__(self) -> str:
        return self.title

    @property
    def is_free(self) -> bool:
        return self.pricing == Pricing.FREE

    def local_date(self) -> date:
        from zoneinfo import ZoneInfo

        return self.starts_at.astimezone(ZoneInfo(self.branch.timezone)).date()

    def slot_times(self) -> list[time]:
        """The arrival times guests can choose, in order (empty when slots are off)."""
        if not (self.slots_enabled and self.slot_first and self.slot_last):
            return []
        day = date(2000, 1, 1)
        current = datetime.combine(day, self.slot_first)
        last = datetime.combine(day, self.slot_last)
        step = timedelta(minutes=self.slot_interval_minutes)
        times = []
        while current <= last and current.date() == day:
            times.append(current.time())
            current += step
        return times


class EventTableType(PublicIdModel, TimeStampedModel):
    """A kind of table sold for the event, e.g. "Table for 4": seats, how many, price."""

    event = models.ForeignKey(Event, on_delete=models.CASCADE, related_name="table_types")
    name = models.CharField(max_length=60)
    seats = models.PositiveSmallIntegerField(
        validators=[MinValueValidator(1), MaxValueValidator(50)]
    )
    quantity = models.PositiveSmallIntegerField(help_text="How many of these tables are sold.")
    price = models.DecimalField(
        max_digits=10, decimal_places=2, null=True, blank=True, validators=[MinValueValidator(ZERO)]
    )
    display_order = models.PositiveSmallIntegerField(default=0)

    class Meta:
        ordering = ["display_order", "id"]

    def __str__(self) -> str:
        return f"{self.event.title}: {self.name}"


class EventMenuItem(models.Model):
    """A dish or drink on the event's own menu (optional; price may be left out)."""

    event = models.ForeignKey(Event, on_delete=models.CASCADE, related_name="menu_items")
    name = models.CharField(max_length=120)
    note = models.CharField(max_length=200, blank=True)
    price = models.DecimalField(
        max_digits=10, decimal_places=2, null=True, blank=True, validators=[MinValueValidator(ZERO)]
    )
    display_order = models.PositiveSmallIntegerField(default=0)

    class Meta:
        ordering = ["display_order", "id"]

    def __str__(self) -> str:
        return self.name


_REF_ALPHABET = string.ascii_uppercase.replace("O", "").replace("I", "") + "23456789"


def generate_reference() -> str:
    """EV + 6 characters, without look-alikes (O/0, I/1)."""
    return "EV" + "".join(secrets.choice(_REF_ALPHABET) for _ in range(6))


class EventBooking(PublicIdModel, TimeStampedModel):
    event = models.ForeignKey(Event, on_delete=models.PROTECT, related_name="bookings")
    #: Denormalised from the event for branch-scoped queries.
    branch = models.ForeignKey(Branch, on_delete=models.PROTECT, related_name="event_bookings")
    reference = models.CharField(max_length=10, unique=True, default=generate_reference)
    kind = models.CharField(max_length=10, choices=BookingKind.choices)
    table_type = models.ForeignKey(
        EventTableType, null=True, blank=True, on_delete=models.PROTECT, related_name="bookings"
    )
    #: Tickets: number of tickets. Table: number of tables of that type.
    quantity = models.PositiveSmallIntegerField(validators=[MinValueValidator(1)])
    #: People coming (tickets: = quantity; table: up to seats x quantity).
    guest_count = models.PositiveSmallIntegerField(validators=[MinValueValidator(1)])
    slot_time = models.TimeField(null=True, blank=True)

    customer_name = models.CharField(max_length=150)
    customer_phone = models.CharField(max_length=30)
    customer_email = models.EmailField(blank=True)
    special_requests = models.TextField(blank=True)
    internal_notes = models.TextField(blank=True)

    #: Snapshots at booking time; NULL for free events.
    unit_price = models.DecimalField(max_digits=10, decimal_places=2, null=True, blank=True)
    total = models.DecimalField(max_digits=10, decimal_places=2, null=True, blank=True)

    status = models.CharField(
        max_length=12, choices=BookingStatus.choices, default=BookingStatus.CONFIRMED
    )
    source = models.CharField(max_length=10, choices=BookingSource.choices)
    created_by = models.ForeignKey(
        settings.AUTH_USER_MODEL, null=True, blank=True, on_delete=models.SET_NULL, related_name="+"
    )
    checked_in_at = models.DateTimeField(null=True, blank=True)
    cancelled_at = models.DateTimeField(null=True, blank=True)
    # NULL (not "") so the unique constraint only applies when a key is sent.
    idempotency_key = models.CharField(max_length=90, null=True, blank=True)  # noqa: DJ001

    class Meta:
        ordering = ["-created_at"]
        constraints = [
            models.CheckConstraint(
                condition=(Q(kind=BookingKind.TABLE) & Q(table_type__isnull=False))
                | (Q(kind=BookingKind.TICKETS) & Q(table_type__isnull=True)),
                name="events_booking_kind_matches_table",
            ),
            models.UniqueConstraint(
                fields=["event", "idempotency_key"],
                condition=Q(idempotency_key__isnull=False),
                name="events_booking_idempotency",
            ),
        ]
        indexes = [
            models.Index(fields=["event", "status"]),
            models.Index(fields=["branch", "created_at"]),
        ]

    def __str__(self) -> str:
        return self.reference
