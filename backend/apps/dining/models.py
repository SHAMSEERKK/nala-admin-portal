"""Dining: tables, sections, combinations, booking settings, operating hours, blocks and
reservations. Every model belongs to exactly one branch.

Key integrity rules enforced by the database (not only by services):
- table code unique per branch (case-insensitive, among non-archived tables);
- a physical table can never hold two overlapping active reservations
  (GiST exclusion constraint on ReservationTable.blocked_range, which includes the
  cleaning buffer);
- min capacity <= max capacity, positive capacities, sane time ranges.

See docs/architecture/reservations.md for the full design.
"""

import secrets
import string

from django.conf import settings
from django.contrib.postgres.constraints import ExclusionConstraint
from django.contrib.postgres.fields import ArrayField, DateTimeRangeField, RangeOperators
from django.core.validators import MaxValueValidator, MinValueValidator
from django.db import models
from django.db.models import F, Q
from django.db.models.functions import Upper

from apps.branches.models import Branch
from apps.core.models import ArchivableModel, PublicIdModel, TimeStampedModel

# ---------------------------------------------------------------------------------------
# Choices
# ---------------------------------------------------------------------------------------


class ConfirmationMode(models.TextChoices):
    AUTOMATIC = "automatic", "Automatic"
    MANUAL = "manual", "Manual approval"
    HYBRID = "hybrid", "Hybrid"


class AllocationStrategy(models.TextChoices):
    SINGLE_TABLE_PRIORITY = "single_table_priority", "Single table priority"
    MINIMUM_WASTED_SEATS = "minimum_wasted_seats", "Minimum wasted seats"


class ClosingPolicy(models.TextChoices):
    DINING_WITHIN_HOURS = "dining_within_hours", "Dining must end by closing time"
    CLEANING_WITHIN_HOURS = "cleaning_within_hours", "Dining and cleaning must end by closing time"


class SpecialDayKind(models.TextChoices):
    SPECIAL_HOURS = "special_hours", "Special operating hours"
    HOLIDAY = "holiday", "Holiday"
    CLOSED = "closed", "Closed"


class ClosureKind(models.TextChoices):
    #: Restaurant closed for part of a day: no reservations from any source.
    PARTIAL_CLOSURE = "partial_closure", "Partial-day closure"
    #: Temporary stop on new *online* bookings; staff can still book and seat guests.
    BOOKING_BLOCK = "booking_block", "Online booking block"


#: Suggested defaults for NEW branch configurations only (existing rows are never changed).
DEFAULT_ALLOWED_DURATIONS = [30, 45, 60, 90, 120]


def default_allowed_durations() -> list[int]:
    return list(DEFAULT_ALLOWED_DURATIONS)


class TableShape(models.TextChoices):
    ROUND = "round", "Round"
    SQUARE = "square", "Square"
    RECTANGLE = "rectangle", "Rectangle"
    OVAL = "oval", "Oval"
    BOOTH = "booth", "Booth"


class ReservationStatus(models.TextChoices):
    PENDING_APPROVAL = "pending_approval", "Pending approval"
    HELD = "held", "Held"
    CONFIRMED = "confirmed", "Confirmed"
    CHECKED_IN = "checked_in", "Checked in"
    COMPLETED = "completed", "Completed"
    CANCELLED = "cancelled", "Cancelled"
    REJECTED = "rejected", "Rejected"
    NO_SHOW = "no_show", "No-show"
    EXPIRED = "expired", "Expired"


#: Statuses whose tables are (or may still be) occupying inventory.
INVENTORY_STATUSES = frozenset(
    {
        ReservationStatus.PENDING_APPROVAL,
        ReservationStatus.HELD,
        ReservationStatus.CONFIRMED,
        ReservationStatus.CHECKED_IN,
        ReservationStatus.COMPLETED,  # keeps its (shortened) range incl. cleaning buffer
    }
)
#: Statuses that hold inventory only until hold_expires_at.
EXPIRING_STATUSES = frozenset({ReservationStatus.PENDING_APPROVAL, ReservationStatus.HELD})


class ReservationSource(models.TextChoices):
    WEBSITE = "website", "Customer website"
    ADMIN = "admin", "Admin portal"
    PHONE = "phone", "Phone booking"
    WALK_IN = "walk_in", "Walk-in"


class BlockReason(models.TextChoices):
    MAINTENANCE = "maintenance", "Maintenance"
    CLEANING = "cleaning", "Cleaning"
    PRIVATE_EVENT = "private_event", "Private event"
    OPERATIONAL = "operational", "Operational"
    OTHER = "other", "Other"


# ---------------------------------------------------------------------------------------
# Branch configuration
# ---------------------------------------------------------------------------------------


class BranchBookingSettings(TimeStampedModel):
    branch = models.OneToOneField(Branch, on_delete=models.CASCADE, related_name="booking_settings")

    slot_interval_minutes = models.PositiveSmallIntegerField(
        default=15, validators=[MinValueValidator(5), MaxValueValidator(240)]
    )
    dining_duration_minutes = models.PositiveSmallIntegerField(
        default=60, validators=[MinValueValidator(15), MaxValueValidator(720)]
    )
    cleaning_buffer_minutes = models.PositiveSmallIntegerField(
        default=5, validators=[MaxValueValidator(240)]
    )
    #: Flexible dining duration: staff/customers choose one of ``allowed_durations``
    #: (all within min..max). Disabled: every booking lasts ``dining_duration_minutes``.
    flexible_duration_enabled = models.BooleanField(default=True)
    min_duration_minutes = models.PositiveSmallIntegerField(
        default=30, validators=[MinValueValidator(5), MaxValueValidator(720)]
    )
    max_duration_minutes = models.PositiveSmallIntegerField(
        default=120, validators=[MinValueValidator(5), MaxValueValidator(720)]
    )
    allowed_durations = ArrayField(
        models.PositiveSmallIntegerField(), default=default_allowed_durations, size=24
    )
    #: Prefer tables whose free gap fits the booking tightly (ranking tie-breaker only).
    gap_optimization_enabled = models.BooleanField(default=True)
    closing_policy = models.CharField(
        max_length=30, choices=ClosingPolicy.choices, default=ClosingPolicy.DINING_WITHIN_HOURS
    )
    #: How many days ahead "other dates" alternatives are searched.
    alternative_search_days = models.PositiveSmallIntegerField(
        default=7, validators=[MinValueValidator(1), MaxValueValidator(31)]
    )
    min_advance_minutes = models.PositiveIntegerField(default=60)
    max_advance_days = models.PositiveSmallIntegerField(
        default=30, validators=[MinValueValidator(1), MaxValueValidator(365)]
    )
    min_guests = models.PositiveSmallIntegerField(default=1, validators=[MinValueValidator(1)])
    max_guests = models.PositiveSmallIntegerField(default=20, validators=[MinValueValidator(1)])
    #: Online group threshold: larger parties are asked to phone the branch.
    max_online_guests = models.PositiveSmallIntegerField(
        default=6, validators=[MinValueValidator(1)]
    )
    online_booking_enabled = models.BooleanField(default=True)
    combinations_enabled = models.BooleanField(default=True)
    confirmation_mode = models.CharField(
        max_length=20, choices=ConfirmationMode.choices, default=ConfirmationMode.HYBRID
    )
    allocation_strategy = models.CharField(
        max_length=30,
        choices=AllocationStrategy.choices,
        default=AllocationStrategy.SINGLE_TABLE_PRIORITY,
    )
    #: How long a customer's checkout hold keeps the table.
    hold_minutes = models.PositiveSmallIntegerField(
        default=5, validators=[MinValueValidator(1), MaxValueValidator(60)]
    )
    #: How long a request awaiting manual approval keeps the table before expiring.
    pending_approval_hold_minutes = models.PositiveIntegerField(
        default=120, validators=[MinValueValidator(5), MaxValueValidator(10080)]
    )
    late_arrival_grace_minutes = models.PositiveSmallIntegerField(default=15)
    no_show_grace_minutes = models.PositiveSmallIntegerField(default=30)
    cancellation_policy = models.TextField(blank=True)

    class Meta:
        db_table = "dining_booking_settings"
        verbose_name_plural = "branch booking settings"
        constraints = [
            models.CheckConstraint(
                condition=Q(min_guests__lte=F("max_guests")), name="dining_settings_guest_range"
            ),
            models.CheckConstraint(
                condition=Q(max_online_guests__lte=F("max_guests")),
                name="dining_settings_online_within_max",
            ),
            models.CheckConstraint(
                condition=Q(min_duration_minutes__lte=F("max_duration_minutes")),
                name="dining_settings_duration_range",
            ),
        ]

    def __str__(self) -> str:
        return f"Booking settings for {self.branch}"


class OperatingPeriod(TimeStampedModel):
    """Regular weekly opening period. closes_at <= opens_at means it ends after midnight."""

    branch = models.ForeignKey(Branch, on_delete=models.CASCADE, related_name="operating_periods")
    weekday = models.PositiveSmallIntegerField(
        validators=[MaxValueValidator(6)], help_text="0 = Monday … 6 = Sunday"
    )
    opens_at = models.TimeField()
    closes_at = models.TimeField()

    class Meta:
        db_table = "dining_operating_period"
        ordering = ["weekday", "opens_at"]
        constraints = [
            models.CheckConstraint(condition=Q(weekday__lte=6), name="dining_period_weekday"),
            models.CheckConstraint(
                condition=~Q(opens_at=F("closes_at")), name="dining_period_nonzero"
            ),
        ]
        indexes = [models.Index(fields=["branch", "weekday"])]

    @property
    def is_overnight(self) -> bool:
        return self.closes_at <= self.opens_at


class SpecialOperatingDay(TimeStampedModel):
    """A date that overrides the weekly hours: either closed, or one or more periods."""

    branch = models.ForeignKey(Branch, on_delete=models.CASCADE, related_name="special_days")
    date = models.DateField()
    kind = models.CharField(
        max_length=20, choices=SpecialDayKind.choices, default=SpecialDayKind.SPECIAL_HOURS
    )
    is_closed = models.BooleanField(default=False)
    opens_at = models.TimeField(null=True, blank=True)
    closes_at = models.TimeField(null=True, blank=True)
    note = models.CharField(max_length=200, blank=True)

    class Meta:
        db_table = "dining_special_day"
        ordering = ["date", "opens_at"]
        constraints = [
            models.CheckConstraint(
                condition=Q(is_closed=True, opens_at__isnull=True, closes_at__isnull=True)
                | Q(is_closed=False, opens_at__isnull=False, closes_at__isnull=False),
                name="dining_special_day_closed_or_hours",
            ),
        ]
        indexes = [models.Index(fields=["branch", "date"])]


class ScheduleClosure(PublicIdModel, TimeStampedModel):
    """Part of a day taken out of availability for the whole branch (all tables).

    ``partial_closure``: nobody can book or be seated in [starts_at, ends_at).
    ``booking_block``: the customer website can't book it; staff still can.
    Stored as UTC instants; created from branch-local date + times.
    """

    branch = models.ForeignKey(Branch, on_delete=models.CASCADE, related_name="closures")
    kind = models.CharField(max_length=20, choices=ClosureKind.choices)
    starts_at = models.DateTimeField()
    ends_at = models.DateTimeField()
    reason = models.CharField(max_length=200, blank=True)
    created_by = models.ForeignKey(
        settings.AUTH_USER_MODEL, null=True, blank=True, on_delete=models.SET_NULL, related_name="+"
    )
    cancelled_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        db_table = "dining_schedule_closure"
        ordering = ["starts_at"]
        constraints = [
            models.CheckConstraint(
                condition=Q(ends_at__gt=F("starts_at")), name="dining_closure_time_range"
            )
        ]
        indexes = [models.Index(fields=["branch", "starts_at", "ends_at"])]

    @property
    def online_only(self) -> bool:
        return self.kind == ClosureKind.BOOKING_BLOCK


class BookingRule(TimeStampedModel):
    """Service-period booking rule (e.g. Dinner 16:00-22:00: 30 min interval, 120 min).

    Applies to bookings that START inside [start_time, end_time) local time on the
    rule's weekdays (empty list = every day) or on one specific date. Null fields inherit
    the branch default. Precedence: a date rule beats a weekday rule, which beats the
    branch defaults. Rules of the same level may not overlap in time (rejected on save),
    so resolution is always unambiguous.
    """

    branch = models.ForeignKey(Branch, on_delete=models.CASCADE, related_name="booking_rules")
    name = models.CharField(max_length=80)
    weekdays = ArrayField(
        models.PositiveSmallIntegerField(validators=[MaxValueValidator(6)]),
        default=list,
        blank=True,
        size=7,
        help_text="0 = Monday … 6 = Sunday; empty = every day.",
    )
    specific_date = models.DateField(null=True, blank=True)
    start_time = models.TimeField()
    end_time = models.TimeField()
    slot_interval_minutes = models.PositiveSmallIntegerField(
        null=True, blank=True, validators=[MinValueValidator(5), MaxValueValidator(240)]
    )
    dining_duration_minutes = models.PositiveSmallIntegerField(
        null=True, blank=True, validators=[MinValueValidator(5), MaxValueValidator(720)]
    )
    flexible_duration_enabled = models.BooleanField(null=True, blank=True)
    allowed_durations = ArrayField(models.PositiveSmallIntegerField(), null=True, blank=True)
    min_duration_minutes = models.PositiveSmallIntegerField(null=True, blank=True)
    max_duration_minutes = models.PositiveSmallIntegerField(null=True, blank=True)
    cleaning_buffer_minutes = models.PositiveSmallIntegerField(
        null=True, blank=True, validators=[MaxValueValidator(240)]
    )
    #: Bookings starting in this rule must also END inside it (e.g. lunch can't run
    #: into dinner service).
    restrict_to_period = models.BooleanField(default=False)
    is_active = models.BooleanField(default=True)

    class Meta:
        db_table = "dining_booking_rule"
        ordering = ["specific_date", "start_time", "id"]
        constraints = [
            models.CheckConstraint(
                condition=Q(end_time__gt=F("start_time")), name="dining_rule_time_range"
            )
        ]
        indexes = [models.Index(fields=["branch", "is_active"])]

    def __str__(self) -> str:
        return self.name


# ---------------------------------------------------------------------------------------
# Tables
# ---------------------------------------------------------------------------------------


class TableSection(PublicIdModel, TimeStampedModel, ArchivableModel):
    """Configurable seating area: Indoor, Outdoor, Family area, VIP, Rooftop, …"""

    branch = models.ForeignKey(Branch, on_delete=models.CASCADE, related_name="table_sections")
    name = models.CharField(max_length=80)
    description = models.CharField(max_length=255, blank=True)
    display_order = models.PositiveIntegerField(default=0)
    is_active = models.BooleanField(default=True)

    class Meta:
        db_table = "dining_table_section"
        ordering = ["display_order", "name"]
        constraints = [
            models.UniqueConstraint(
                F("branch"),
                Upper("name"),
                condition=Q(archived_at__isnull=True),
                name="dining_section_name_unique_per_branch",
            ),
        ]

    def __str__(self) -> str:
        return self.name


class RestaurantTable(PublicIdModel, TimeStampedModel, ArchivableModel):
    branch = models.ForeignKey(Branch, on_delete=models.CASCADE, related_name="tables")
    section = models.ForeignKey(TableSection, on_delete=models.PROTECT, related_name="tables")
    code = models.CharField(max_length=20, help_text="Table number / code, unique per branch.")
    name = models.CharField(max_length=80, blank=True)
    min_capacity = models.PositiveSmallIntegerField(default=1, validators=[MinValueValidator(1)])
    max_capacity = models.PositiveSmallIntegerField(validators=[MinValueValidator(1)])
    shape = models.CharField(max_length=20, choices=TableShape.choices, default=TableShape.SQUARE)
    description = models.CharField(max_length=255, blank=True)
    display_order = models.PositiveIntegerField(default=0)
    online_booking_enabled = models.BooleanField(default=True)
    combinable = models.BooleanField(default=True)
    is_active = models.BooleanField(default=True)

    # Floor plan (null until the table is placed in the floor editor). Units: 0-1000 grid.
    pos_x = models.PositiveSmallIntegerField(null=True, blank=True)
    pos_y = models.PositiveSmallIntegerField(null=True, blank=True)
    rotation = models.SmallIntegerField(default=0)

    class Meta:
        db_table = "dining_table"
        ordering = ["display_order", "code"]
        permissions = [
            ("view_tables", "Can view tables"),
            ("manage_tables", "Can create and edit tables and sections"),
            ("archive_tables", "Can archive and deactivate tables"),
            ("manage_combinations", "Can manage table combinations"),
            ("manage_booking_settings", "Can manage booking settings and hours"),
            ("manage_blocks", "Can block tables for maintenance"),
        ]
        constraints = [
            models.UniqueConstraint(
                F("branch"),
                Upper("code"),
                condition=Q(archived_at__isnull=True),
                name="dining_table_code_unique_per_branch",
            ),
            models.CheckConstraint(
                condition=Q(min_capacity__gte=1) & Q(min_capacity__lte=F("max_capacity")),
                name="dining_table_capacity_range",
            ),
        ]
        indexes = [models.Index(fields=["branch", "is_active", "archived_at"])]

    def __str__(self) -> str:
        return self.code

    @property
    def label(self) -> str:
        return f"{self.code} · {self.name}" if self.name else self.code


class TableCombination(PublicIdModel, TimeStampedModel):
    """A physically valid group of tables that can be booked together. Not inventory itself:
    booking it books every member table."""

    branch = models.ForeignKey(Branch, on_delete=models.CASCADE, related_name="table_combinations")
    name = models.CharField(max_length=80)
    min_capacity = models.PositiveSmallIntegerField(default=1, validators=[MinValueValidator(1)])
    capacity = models.PositiveSmallIntegerField(validators=[MinValueValidator(1)])
    priority = models.PositiveIntegerField(default=100, help_text="Lower is preferred.")
    is_active = models.BooleanField(default=True)
    #: Sorted member table ids ("3-7-9"); prevents duplicate combinations per branch.
    table_set_key = models.CharField(max_length=500, editable=False)
    tables = models.ManyToManyField(
        RestaurantTable, through="TableCombinationItem", related_name="combinations"
    )

    class Meta:
        db_table = "dining_table_combination"
        ordering = ["priority", "capacity", "name"]
        constraints = [
            models.UniqueConstraint(
                fields=["branch", "table_set_key"], name="dining_combination_unique_tables"
            ),
            models.CheckConstraint(
                condition=Q(min_capacity__lte=F("capacity")), name="dining_combination_capacity"
            ),
        ]

    def __str__(self) -> str:
        return self.name


class TableCombinationItem(models.Model):
    combination = models.ForeignKey(
        TableCombination, on_delete=models.CASCADE, related_name="items"
    )
    table = models.ForeignKey(RestaurantTable, on_delete=models.CASCADE, related_name="+")

    class Meta:
        db_table = "dining_table_combination_item"
        constraints = [
            models.UniqueConstraint(
                fields=["combination", "table"], name="dining_combination_item_unique"
            )
        ]

    def __str__(self) -> str:
        return f"{self.combination_id}:{self.table_id}"


class TableBlock(PublicIdModel, TimeStampedModel):
    """Takes one table out of availability for a period (maintenance, private event…)."""

    branch = models.ForeignKey(Branch, on_delete=models.CASCADE, related_name="table_blocks")
    table = models.ForeignKey(RestaurantTable, on_delete=models.CASCADE, related_name="blocks")
    starts_at = models.DateTimeField()
    ends_at = models.DateTimeField()
    reason = models.CharField(max_length=20, choices=BlockReason.choices)
    notes = models.TextField(blank=True)
    created_by = models.ForeignKey(
        settings.AUTH_USER_MODEL, null=True, on_delete=models.SET_NULL, related_name="+"
    )
    cancelled_at = models.DateTimeField(null=True, blank=True)
    cancelled_by = models.ForeignKey(
        settings.AUTH_USER_MODEL, null=True, blank=True, on_delete=models.SET_NULL, related_name="+"
    )

    class Meta:
        db_table = "dining_table_block"
        ordering = ["-starts_at"]
        constraints = [
            models.CheckConstraint(
                condition=Q(ends_at__gt=F("starts_at")), name="dining_block_time_range"
            )
        ]
        indexes = [models.Index(fields=["branch", "table", "starts_at", "ends_at"])]


# ---------------------------------------------------------------------------------------
# Reservations
# ---------------------------------------------------------------------------------------

_REF_ALPHABET = "".join(c for c in string.ascii_uppercase + string.digits if c not in "0O1IL")


def generate_reference() -> str:
    return "R-" + "".join(secrets.choice(_REF_ALPHABET) for _ in range(7))


class Reservation(PublicIdModel, TimeStampedModel):
    branch = models.ForeignKey(Branch, on_delete=models.PROTECT, related_name="reservations")
    reference = models.CharField(max_length=12, unique=True, default=generate_reference)

    # NULL when not collected (walk-ins may give no details); never placeholder values.
    customer_name = models.CharField(max_length=150, null=True, blank=True)  # noqa: DJ001
    customer_phone = models.CharField(max_length=30, null=True, blank=True)  # noqa: DJ001
    customer_email = models.EmailField(null=True, blank=True)  # noqa: DJ001
    guest_count = models.PositiveSmallIntegerField(validators=[MinValueValidator(1)])

    service_date = models.DateField(help_text="Branch-local business date.")
    start_at = models.DateTimeField()
    end_at = models.DateTimeField()

    source = models.CharField(max_length=20, choices=ReservationSource.choices)
    status = models.CharField(max_length=20, choices=ReservationStatus.choices)
    seating_preference = models.ForeignKey(
        TableSection, null=True, blank=True, on_delete=models.SET_NULL, related_name="+"
    )
    combination = models.ForeignKey(
        TableCombination, null=True, blank=True, on_delete=models.SET_NULL, related_name="+"
    )
    special_requests = models.TextField(blank=True)
    internal_notes = models.TextField(blank=True)
    #: Cleaning buffer agreed when the booking was made (snapshot): later settings or
    #: rule changes never move an existing booking's table release time.
    cleaning_buffer_minutes = models.PositiveSmallIntegerField(null=True, blank=True)
    #: Name of the booking rule that applied at creation (informational snapshot).
    booking_rule_name = models.CharField(max_length=80, blank=True)
    #: Manager override (Dining spec 6): booked into a full time with no table assigned
    #: yet. Never shares a physical table; staff assign tables when one frees up.
    overbooked = models.BooleanField(default=False)

    hold_expires_at = models.DateTimeField(null=True, blank=True)
    #: Hash of the secret the customer's browser uses to confirm its own hold.
    hold_token_hash = models.CharField(max_length=128, blank=True)
    # NULL (not "") so the unique constraint only applies when a key is sent.
    idempotency_key = models.CharField(max_length=80, null=True, blank=True)  # noqa: DJ001

    created_by = models.ForeignKey(
        settings.AUTH_USER_MODEL, null=True, blank=True, on_delete=models.SET_NULL, related_name="+"
    )
    confirmed_at = models.DateTimeField(null=True, blank=True)
    #: Actual seating time (may be before start_at for early seating).
    checked_in_at = models.DateTimeField(null=True, blank=True)
    #: Guests left (actual dining end). start_at/end_at stay the scheduled times.
    completed_at = models.DateTimeField(null=True, blank=True)
    #: Staff marked the table clean; releases the table before the cleaning buffer ends.
    cleaning_completed_at = models.DateTimeField(null=True, blank=True)
    cancelled_at = models.DateTimeField(null=True, blank=True)
    cancellation_reason = models.CharField(max_length=255, blank=True)

    tables = models.ManyToManyField(
        RestaurantTable, through="ReservationTable", related_name="reservations"
    )

    class Meta:
        db_table = "dining_reservation"
        ordering = ["start_at"]
        permissions = [
            ("view_reservations", "Can view reservations"),
            ("create_reservations", "Can create reservations and walk-ins"),
            ("confirm_reservations", "Can confirm, reject, check in and complete reservations"),
            ("cancel_reservations", "Can cancel reservations and mark no-shows"),
            ("reassign_reservations", "Can reassign reservation tables"),
            ("reschedule_reservations", "Can reschedule and extend reservations"),
            ("view_reservation_reports", "Can view reservation statistics"),
        ]
        constraints = [
            models.CheckConstraint(
                condition=Q(end_at__gt=F("start_at")), name="dining_reservation_time_range"
            ),
            models.UniqueConstraint(
                fields=["branch", "idempotency_key"],
                condition=Q(idempotency_key__isnull=False),
                name="dining_reservation_idempotency",
            ),
        ]
        indexes = [
            models.Index(fields=["branch", "service_date", "status"]),
            models.Index(fields=["branch", "start_at"]),
            models.Index(fields=["branch", "status", "start_at", "end_at"]),
            models.Index(
                fields=["hold_expires_at"],
                name="dining_res_hold_expiry",
                condition=Q(status__in=["held", "pending_approval"]),
            ),
        ]

    def __str__(self) -> str:
        return self.reference


class ReservationTable(models.Model):
    """One physical table assigned to a reservation. blocked_range = [start, end + buffer).

    The exclusion constraint makes double booking impossible at the database level,
    whatever code path writes here.
    """

    reservation = models.ForeignKey(
        Reservation, on_delete=models.CASCADE, related_name="table_assignments"
    )
    table = models.ForeignKey(RestaurantTable, on_delete=models.PROTECT, related_name="+")
    branch = models.ForeignKey(Branch, on_delete=models.PROTECT, related_name="+")
    blocked_range = DateTimeRangeField()
    is_active = models.BooleanField(default=True)

    class Meta:
        db_table = "dining_reservation_table"
        constraints = [
            ExclusionConstraint(
                name="dining_no_double_booking",
                expressions=[
                    ("table", RangeOperators.EQUAL),
                    ("blocked_range", RangeOperators.OVERLAPS),
                ],
                condition=Q(is_active=True),
            ),
        ]
        indexes = [models.Index(fields=["branch", "table", "is_active"])]

    def __str__(self) -> str:
        return f"{self.reservation_id} @ table {self.table_id}"


class ReservationEvent(models.Model):
    """Append-only history: status transitions and other changes (reassign, reschedule,
    notes). Serves as both the status log and the activity log."""

    reservation = models.ForeignKey(Reservation, on_delete=models.CASCADE, related_name="events")
    event_type = models.CharField(max_length=40)
    from_status = models.CharField(max_length=20, blank=True)
    to_status = models.CharField(max_length=20, blank=True)
    actor = models.ForeignKey(
        settings.AUTH_USER_MODEL, null=True, blank=True, on_delete=models.SET_NULL, related_name="+"
    )
    data = models.JSONField(default=dict, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        db_table = "dining_reservation_event"
        ordering = ["created_at", "id"]
        indexes = [models.Index(fields=["reservation", "created_at"])]

    def __str__(self) -> str:
        return f"{self.event_type} ({self.reservation_id})"
