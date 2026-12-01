"""Request validation and response shapes for the dining admin and public APIs.

Request serializers validate input only; business rules live in services. Related
objects are referenced by public UUID and always resolved within the request's branch,
so an id from another branch is simply "not found" (no IDOR).
"""

from rest_framework import serializers

from apps.dining.models import (
    AllocationStrategy,
    BlockReason,
    BookingRule,
    BranchBookingSettings,
    ClosingPolicy,
    ClosureKind,
    ConfirmationMode,
    OperatingPeriod,
    Reservation,
    ReservationEvent,
    ReservationSource,
    RestaurantTable,
    ScheduleClosure,
    SpecialOperatingDay,
    TableBlock,
    TableCombination,
    TableSection,
    TableShape,
)


class BranchScopedRelatedField(serializers.SlugRelatedField):
    """Resolves a public UUID to a model instance inside ``context['branch']``."""

    def __init__(self, model, **kwargs):
        self.model = model
        super().__init__(slug_field="public_id", **kwargs)

    def get_queryset(self):
        qs = self.model.objects.filter(branch=self.context["branch"])
        if hasattr(self.model, "archived_at"):
            qs = qs.filter(archived_at__isnull=True)
        return qs

    def to_internal_value(self, data):
        try:
            return super().to_internal_value(data)
        except serializers.ValidationError:
            raise serializers.ValidationError("Not found in this branch.") from None


# --- sections --------------------------------------------------------------------------


class SectionSerializer(serializers.ModelSerializer):
    id = serializers.UUIDField(source="public_id", read_only=True)
    table_count = serializers.IntegerField(read_only=True, default=0)

    class Meta:
        model = TableSection
        fields = ["id", "name", "description", "display_order", "is_active", "table_count"]


# --- tables ----------------------------------------------------------------------------


class TableWriteSerializer(serializers.Serializer):
    section = BranchScopedRelatedField(TableSection)
    code = serializers.CharField(max_length=20, trim_whitespace=True)
    name = serializers.CharField(max_length=80, allow_blank=True, required=False)
    min_capacity = serializers.IntegerField(min_value=1, max_value=100, required=False)
    max_capacity = serializers.IntegerField(min_value=1, max_value=100)
    shape = serializers.ChoiceField(choices=TableShape.choices, required=False)
    description = serializers.CharField(max_length=255, allow_blank=True, required=False)
    display_order = serializers.IntegerField(min_value=0, required=False)
    online_booking_enabled = serializers.BooleanField(required=False)
    combinable = serializers.BooleanField(required=False)

    def validate_code(self, value: str) -> str:
        return value.upper()

    def validate(self, attrs):
        lo = attrs.get("min_capacity", getattr(self.instance, "min_capacity", 1))
        hi = attrs.get("max_capacity", getattr(self.instance, "max_capacity", lo))
        if lo > hi:
            raise serializers.ValidationError(
                {"min_capacity": "Minimum capacity can't exceed maximum capacity."}
            )
        return attrs


class TableBriefSerializer(serializers.ModelSerializer):
    id = serializers.UUIDField(source="public_id", read_only=True)
    section = serializers.SerializerMethodField()

    class Meta:
        model = RestaurantTable
        fields = [
            "id",
            "code",
            "name",
            "min_capacity",
            "max_capacity",
            "shape",
            "description",
            "display_order",
            "online_booking_enabled",
            "combinable",
            "is_active",
            "section",
            "pos_x",
            "pos_y",
            "rotation",
        ]

    def get_section(self, obj):
        return {"id": str(obj.section.public_id), "name": obj.section.name}


class ReservationBriefSerializer(serializers.ModelSerializer):
    id = serializers.UUIDField(source="public_id", read_only=True)

    class Meta:
        model = Reservation
        fields = [
            "id",
            "reference",
            "customer_name",
            "guest_count",
            "start_at",
            "end_at",
            "status",
            "source",
        ]


class LayoutItemSerializer(serializers.Serializer):
    table = BranchScopedRelatedField(RestaurantTable)
    pos_x = serializers.IntegerField(min_value=0, max_value=1000)
    pos_y = serializers.IntegerField(min_value=0, max_value=1000)
    rotation = serializers.IntegerField(min_value=-180, max_value=180, required=False)


# --- combinations ----------------------------------------------------------------------


class CombinationWriteSerializer(serializers.Serializer):
    name = serializers.CharField(max_length=80)
    tables = serializers.ListField(child=serializers.UUIDField(), min_length=2, max_length=8)
    capacity = serializers.IntegerField(min_value=1, max_value=200)
    min_capacity = serializers.IntegerField(min_value=1, max_value=200, required=False)
    priority = serializers.IntegerField(min_value=0, required=False)
    is_active = serializers.BooleanField(required=False)

    def validate_tables(self, value):
        if len(set(value)) != len(value):
            raise serializers.ValidationError("A table can appear only once.")
        tables = list(
            RestaurantTable.objects.filter(
                branch=self.context["branch"], public_id__in=value, archived_at__isnull=True
            )
        )
        if len(tables) != len(value):
            raise serializers.ValidationError("One or more tables were not found in this branch.")
        return tables


class CombinationSerializer(serializers.ModelSerializer):
    id = serializers.UUIDField(source="public_id", read_only=True)
    tables = serializers.SerializerMethodField()
    seats_sum = serializers.SerializerMethodField()

    class Meta:
        model = TableCombination
        fields = [
            "id",
            "name",
            "capacity",
            "min_capacity",
            "priority",
            "is_active",
            "tables",
            "seats_sum",
        ]

    def get_tables(self, obj):
        return [
            {
                "id": str(i.table.public_id),
                "code": i.table.code,
                "max_capacity": i.table.max_capacity,
            }
            for i in obj.items.all()
        ]

    def get_seats_sum(self, obj):
        return sum(i.table.max_capacity for i in obj.items.all())


# --- settings & hours ------------------------------------------------------------------


class BookingSettingsSerializer(serializers.ModelSerializer):
    confirmation_mode = serializers.ChoiceField(choices=ConfirmationMode.choices, required=False)
    allocation_strategy = serializers.ChoiceField(
        choices=AllocationStrategy.choices, required=False
    )
    closing_policy = serializers.ChoiceField(choices=ClosingPolicy.choices, required=False)
    slot_interval_minutes = serializers.ChoiceField(
        choices=[5, 10, 15, 20, 30, 45, 60], required=False
    )
    allowed_durations = serializers.ListField(
        child=serializers.IntegerField(min_value=5, max_value=720),
        required=False,
        max_length=24,
    )
    #: Walk-in slot selection is always manual (never auto-selected); exposed read-only.
    walk_in_slot_selection = serializers.SerializerMethodField()

    class Meta:
        model = BranchBookingSettings
        fields = [
            "slot_interval_minutes",
            "dining_duration_minutes",
            "cleaning_buffer_minutes",
            "flexible_duration_enabled",
            "min_duration_minutes",
            "max_duration_minutes",
            "allowed_durations",
            "gap_optimization_enabled",
            "closing_policy",
            "alternative_search_days",
            "walk_in_slot_selection",
            "min_advance_minutes",
            "max_advance_days",
            "min_guests",
            "max_guests",
            "max_online_guests",
            "online_booking_enabled",
            "combinations_enabled",
            "confirmation_mode",
            "allocation_strategy",
            "hold_minutes",
            "pending_approval_hold_minutes",
            "late_arrival_grace_minutes",
            "no_show_grace_minutes",
            "cancellation_policy",
        ]

    def get_walk_in_slot_selection(self, obj) -> str:
        return "manual"


class OperatingPeriodSerializer(serializers.ModelSerializer):
    class Meta:
        model = OperatingPeriod
        fields = ["weekday", "opens_at", "closes_at"]

    def validate(self, attrs):
        if attrs["opens_at"] == attrs["closes_at"]:
            raise serializers.ValidationError("Opening and closing times must differ.")
        return attrs


class WeeklyHoursSerializer(serializers.Serializer):
    periods = OperatingPeriodSerializer(many=True)
    dry_run = serializers.BooleanField(required=False, default=False)


class SpecialDaySerializer(serializers.ModelSerializer):
    id = serializers.IntegerField(read_only=True)

    class Meta:
        model = SpecialOperatingDay
        fields = ["id", "date", "kind", "is_closed", "opens_at", "closes_at", "note"]


# --- blocks ----------------------------------------------------------------------------


class BlockWriteSerializer(serializers.Serializer):
    table = BranchScopedRelatedField(RestaurantTable)
    starts_at = serializers.DateTimeField()
    ends_at = serializers.DateTimeField()
    reason = serializers.ChoiceField(choices=BlockReason.choices)
    notes = serializers.CharField(allow_blank=True, required=False, max_length=2000)

    def validate(self, attrs):
        if attrs["ends_at"] <= attrs["starts_at"]:
            raise serializers.ValidationError({"ends_at": "The block must end after it starts."})
        return attrs


class BlockSerializer(serializers.ModelSerializer):
    id = serializers.UUIDField(source="public_id", read_only=True)
    table = serializers.SerializerMethodField()
    created_by = serializers.SerializerMethodField()
    is_active = serializers.SerializerMethodField()

    class Meta:
        model = TableBlock
        fields = [
            "id",
            "table",
            "starts_at",
            "ends_at",
            "reason",
            "notes",
            "created_by",
            "created_at",
            "cancelled_at",
            "is_active",
        ]

    def get_table(self, obj):
        return {"id": str(obj.table.public_id), "code": obj.table.code}

    def get_created_by(self, obj):
        return obj.created_by.get_full_name() if obj.created_by else None

    def get_is_active(self, obj):
        return obj.cancelled_at is None


# --- reservations ----------------------------------------------------------------------


PHONE_PATTERN = r"^\+?[0-9()\-\s]{7,20}$"
PHONE_MESSAGE = "Enter a valid phone number (digits, spaces, +, - or brackets; 7-20 characters)."


class GuestDetailsMixin(serializers.Serializer):
    """Optional guest details. Blank or null means "not given" (stored as NULL); the
    format is validated only when a value is provided."""

    customer_name = serializers.CharField(
        max_length=150, allow_blank=True, allow_null=True, required=False
    )
    customer_phone = serializers.RegexField(
        PHONE_PATTERN,
        max_length=30,
        allow_blank=True,
        allow_null=True,
        required=False,
        error_messages={"invalid": PHONE_MESSAGE},
    )
    customer_email = serializers.EmailField(allow_blank=True, allow_null=True, required=False)
    special_requests = serializers.CharField(max_length=1000, allow_blank=True, required=False)


class ReservationCreateSerializer(GuestDetailsMixin):
    source = serializers.ChoiceField(
        choices=[
            (ReservationSource.ADMIN, "Admin"),
            (ReservationSource.PHONE, "Phone"),
            (ReservationSource.WALK_IN, "Walk-in"),
        ]
    )
    guest_count = serializers.IntegerField(min_value=1, max_value=200)
    start_at = serializers.DateTimeField(required=False)
    duration_minutes = serializers.IntegerField(min_value=15, max_value=720, required=False)
    section = BranchScopedRelatedField(TableSection, required=False, allow_null=True)
    tables = serializers.ListField(child=serializers.UUIDField(), required=False, max_length=8)
    internal_notes = serializers.CharField(max_length=2000, allow_blank=True, required=False)
    allow_overbook = serializers.BooleanField(required=False, default=False)
    #: Walk-ins only: guests are present and sit down now (checked in) rather than a
    #: booking confirmed for the chosen slot.
    seat_now = serializers.BooleanField(required=False, default=False)

    def validate(self, attrs):
        walk_in = attrs["source"] == ReservationSource.WALK_IN
        if not attrs.get("start_at"):
            raise serializers.ValidationError(
                {"start_at": "Select a time slot." if walk_in else "Choose a date and time."}
            )
        if not walk_in and not (attrs.get("customer_name") or "").strip():
            raise serializers.ValidationError({"customer_name": "Enter the guest's name."})
        if attrs.get("seat_now") and not walk_in:
            raise serializers.ValidationError({"seat_now": "Only walk-ins can be seated now."})
        if walk_in and attrs.get("allow_overbook"):
            raise serializers.ValidationError(
                {"allow_overbook": "Walk-ins need a free table; overbooking isn't available."}
            )
        return attrs


class ExtendSerializer(serializers.Serializer):
    minutes = serializers.IntegerField(min_value=5, max_value=240)


class RescheduleSerializer(serializers.Serializer):
    start_at = serializers.DateTimeField()
    duration_minutes = serializers.IntegerField(min_value=5, max_value=720, required=False)
    end_at = serializers.DateTimeField(required=False)
    guest_count = serializers.IntegerField(min_value=1, max_value=200, required=False)
    section = BranchScopedRelatedField(TableSection, required=False, allow_null=True)
    tables = serializers.ListField(child=serializers.UUIDField(), required=False, max_length=8)


class ReassignSerializer(serializers.Serializer):
    tables = serializers.ListField(child=serializers.UUIDField(), min_length=1, max_length=8)


class ReasonSerializer(serializers.Serializer):
    reason = serializers.CharField(max_length=255, allow_blank=True, required=False, default="")


class ReservationUpdateSerializer(GuestDetailsMixin):
    internal_notes = serializers.CharField(max_length=2000, allow_blank=True, required=False)


class EventSerializer(serializers.ModelSerializer):
    actor = serializers.SerializerMethodField()

    class Meta:
        model = ReservationEvent
        fields = ["event_type", "from_status", "to_status", "actor", "data", "created_at"]

    def get_actor(self, obj):
        return obj.actor.get_full_name() if obj.actor else None


class ReservationSerializer(serializers.ModelSerializer):
    id = serializers.UUIDField(source="public_id", read_only=True)
    tables = serializers.SerializerMethodField()
    combination = serializers.SerializerMethodField()
    seating_preference = serializers.SerializerMethodField()
    created_by = serializers.SerializerMethodField()
    duration_minutes = serializers.SerializerMethodField()
    branch_name = serializers.CharField(source="branch.name", read_only=True)

    class Meta:
        model = Reservation
        fields = [
            "id",
            "reference",
            "customer_name",
            "customer_phone",
            "customer_email",
            "guest_count",
            "service_date",
            "start_at",
            "end_at",
            "source",
            "status",
            "tables",
            "combination",
            "seating_preference",
            "special_requests",
            "internal_notes",
            "overbooked",
            "duration_minutes",
            "cleaning_buffer_minutes",
            "booking_rule_name",
            "branch_name",
            "hold_expires_at",
            "created_by",
            "created_at",
            "updated_at",
            "confirmed_at",
            "checked_in_at",
            "completed_at",
            "cleaning_completed_at",
            "cancelled_at",
            "cancellation_reason",
        ]

    def get_tables(self, obj):
        assignments = getattr(obj, "active_assignments", None)
        if assignments is None:
            assignments = obj.table_assignments.filter(is_active=True).select_related("table")
        return [
            {
                "id": str(a.table.public_id),
                "code": a.table.code,
                "max_capacity": a.table.max_capacity,
            }
            for a in assignments
        ]

    def get_combination(self, obj):
        return obj.combination.name if obj.combination else None

    def get_duration_minutes(self, obj) -> int:
        return int((obj.end_at - obj.start_at).total_seconds() // 60)

    def get_seating_preference(self, obj):
        sp = obj.seating_preference
        return {"id": str(sp.public_id), "name": sp.name} if sp else None

    def get_created_by(self, obj):
        return obj.created_by.get_full_name() if obj.created_by else None


class ReservationDetailSerializer(ReservationSerializer):
    events = EventSerializer(many=True, read_only=True)

    class Meta(ReservationSerializer.Meta):
        fields = [*ReservationSerializer.Meta.fields, "events"]


# --- public (customer website) ---------------------------------------------------------


class PublicHoldSerializer(serializers.Serializer):
    start_at = serializers.DateTimeField()
    guest_count = serializers.IntegerField(min_value=1, max_value=200)
    duration_minutes = serializers.IntegerField(min_value=5, max_value=720, required=False)
    #: Fields a customer must never send: tables are allocated by the backend only.
    TABLE_FIELDS = ("table", "tables", "table_id", "table_ids", "combination", "combination_id")

    def validate(self, attrs):
        if any(field in self.initial_data for field in self.TABLE_FIELDS):
            raise serializers.ValidationError(
                {"tables": "Tables are assigned automatically; they can't be chosen online."}
            )
        return attrs


class PublicConfirmSerializer(serializers.Serializer):
    hold_token = serializers.CharField(max_length=200)
    customer_name = serializers.CharField(max_length=150)
    customer_phone = serializers.RegexField(r"^[0-9+()\-\s]{7,20}$", max_length=30)
    customer_email = serializers.EmailField()
    special_requests = serializers.CharField(max_length=500, allow_blank=True, required=False)


class PublicReservationSerializer(serializers.ModelSerializer):
    """What the customer sees: their own booking; never tables or internal notes."""

    branch = serializers.SerializerMethodField()

    class Meta:
        model = Reservation
        fields = [
            "reference",
            "status",
            "guest_count",
            "start_at",
            "end_at",
            "branch",
            "customer_name",
        ]

    def get_branch(self, obj):
        return {"name": obj.branch.name, "phone": obj.branch.phone, "timezone": obj.branch.timezone}


# --- schedule administration -------------------------------------------------------------


class PeriodInputSerializer(serializers.Serializer):
    opens_at = serializers.TimeField()
    closes_at = serializers.TimeField()


class ScopeMixin(serializers.Serializer):
    scope = serializers.ChoiceField(choices=["date", "dates", "range", "weekday"])
    dates = serializers.ListField(child=serializers.DateField(), required=False, max_length=366)
    start_date = serializers.DateField(required=False)
    end_date = serializers.DateField(required=False)
    dry_run = serializers.BooleanField(required=False, default=False)


class OverrideSerializer(ScopeMixin):
    action = serializers.ChoiceField(choices=["special_hours", "close", "holiday", "restore"])
    weekday = serializers.IntegerField(min_value=0, max_value=6, required=False)
    periods = PeriodInputSerializer(many=True, required=False)
    note = serializers.CharField(max_length=200, allow_blank=True, required=False, default="")


class ClosureWriteSerializer(ScopeMixin):
    kind = serializers.ChoiceField(choices=ClosureKind.choices)
    start_time = serializers.TimeField()
    end_time = serializers.TimeField()
    reason = serializers.CharField(max_length=200, allow_blank=True, required=False, default="")

    def validate_scope(self, value):
        if value == "weekday":
            raise serializers.ValidationError("Choose dates or a date range for a closure.")
        return value


class ClosureSerializer(serializers.ModelSerializer):
    id = serializers.UUIDField(source="public_id", read_only=True)
    online_only = serializers.BooleanField(read_only=True)

    class Meta:
        model = ScheduleClosure
        fields = [
            "id",
            "kind",
            "starts_at",
            "ends_at",
            "reason",
            "online_only",
            "cancelled_at",
            "created_at",
        ]


class BookingRuleSerializer(serializers.ModelSerializer):
    weekdays = serializers.ListField(
        child=serializers.IntegerField(min_value=0, max_value=6), required=False, max_length=7
    )
    allowed_durations = serializers.ListField(
        child=serializers.IntegerField(min_value=5, max_value=720),
        required=False,
        allow_null=True,
        max_length=24,
    )
    slot_interval_minutes = serializers.ChoiceField(
        choices=[5, 10, 15, 20, 30, 45, 60], required=False, allow_null=True
    )

    class Meta:
        model = BookingRule
        fields = [
            "id",
            "name",
            "weekdays",
            "specific_date",
            "start_time",
            "end_time",
            "slot_interval_minutes",
            "dining_duration_minutes",
            "flexible_duration_enabled",
            "allowed_durations",
            "min_duration_minutes",
            "max_duration_minutes",
            "cleaning_buffer_minutes",
            "restrict_to_period",
            "is_active",
            "created_at",
            "updated_at",
        ]
        read_only_fields = ["id", "created_at", "updated_at"]
