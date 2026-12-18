from zoneinfo import ZoneInfo

from django.db import transaction
from rest_framework import serializers

from apps.events import services
from apps.events.models import (
    BookingKind,
    BookingStatus,
    Event,
    EventBooking,
    EventMenuItem,
    EventStatus,
    EventTableType,
)

# --- events (admin) ----------------------------------------------------------------------


class TableTypeSerializer(serializers.Serializer):
    id = serializers.UUIDField(required=False, allow_null=True)
    name = serializers.CharField(max_length=60)
    seats = serializers.IntegerField(min_value=1, max_value=50)
    quantity = serializers.IntegerField(min_value=1, max_value=500)
    price = serializers.DecimalField(
        max_digits=10, decimal_places=2, min_value=0, required=False, allow_null=True
    )


class MenuItemSerializer(serializers.Serializer):
    name = serializers.CharField(max_length=120)
    note = serializers.CharField(max_length=200, allow_blank=True, required=False, default="")
    price = serializers.DecimalField(
        max_digits=10, decimal_places=2, min_value=0, required=False, allow_null=True
    )


def _money(value) -> str | None:
    return None if value is None else str(value)


class EventSerializer(serializers.ModelSerializer):
    id = serializers.UUIDField(source="public_id", read_only=True)
    image_url = serializers.SerializerMethodField()
    description = serializers.CharField(max_length=4000, allow_blank=True, required=False)
    good_to_know = serializers.ListField(
        child=serializers.CharField(max_length=60, allow_blank=True), max_length=8, required=False
    )
    table_types = TableTypeSerializer(many=True, required=False)
    menu_items = MenuItemSerializer(many=True, required=False)

    class Meta:
        model = Event
        fields = [
            "id",
            "slug",
            "title",
            "summary",
            "description",
            "image_url",
            "starts_at",
            "ends_at",
            "status",
            "pricing",
            "tickets_enabled",
            "ticket_price",
            "ticket_capacity",
            "max_tickets_per_booking",
            "slots_enabled",
            "slot_first",
            "slot_last",
            "slot_interval_minutes",
            "slot_capacity",
            "good_to_know",
            "table_types",
            "menu_items",
            "published_at",
            "updated_at",
        ]
        read_only_fields = ["slug", "status", "published_at", "updated_at"]

    def __init__(self, *args, **kwargs):
        super().__init__(*args, **kwargs)
        # Times are entered and shown in the branch's own time (Europe/London).
        branch = self.context.get("branch")
        if branch is not None:
            tz = ZoneInfo(branch.timezone)
            self.fields["starts_at"].timezone = tz
            self.fields["ends_at"].timezone = tz

    def get_image_url(self, obj: Event) -> str | None:
        return obj.image.url if obj.image else None

    def to_representation(self, instance: Event):
        data = super().to_representation(instance)
        left = services.availability(instance)
        bookings = [b for b in instance.bookings.all() if b.status in ("confirmed", "checked_in")]
        data["table_types"] = [
            {
                "id": str(t.public_id),
                "name": t.name,
                "seats": t.seats,
                "quantity": t.quantity,
                "price": _money(t.price),
                "left": left.tables_left.get(t.id, 0),
            }
            for t in instance.table_types.all()
        ]
        data["menu_items"] = [
            {"name": m.name, "note": m.note, "price": _money(m.price)}
            for m in instance.menu_items.all()
        ]
        data["slot_first"] = instance.slot_first.strftime("%H:%M") if instance.slot_first else None
        data["slot_last"] = instance.slot_last.strftime("%H:%M") if instance.slot_last else None
        data["stats"] = {
            "bookings": len(bookings),
            "guests": sum(b.guest_count for b in bookings),
            "tickets_sold": sum(b.quantity for b in bookings if b.kind == BookingKind.TICKETS),
            "tickets_left": left.tickets_left,
            "revenue": _money(sum((b.total for b in bookings if b.total is not None), start=0)),
            "sold_out": left.sold_out,
        }
        data["slots"] = [
            {"time": t.strftime("%H:%M"), "left": n} for t, n in left.slots_left.items()
        ]
        return data

    def validate_title(self, value: str) -> str:
        value = value.strip()
        if not value:
            raise serializers.ValidationError("Enter a title.")
        return value

    def validate_good_to_know(self, rows: list[str]) -> list[str]:
        return [r.strip() for r in rows if r.strip()]

    def validate(self, attrs):
        get = lambda name: attrs.get(name, getattr(self.instance, name, None))  # noqa: E731
        starts, ends = get("starts_at"), get("ends_at")
        if starts and ends and ends <= starts:
            raise serializers.ValidationError({"ends_at": "The end must be after the start."})
        if get("slots_enabled"):
            first, last = get("slot_first"), get("slot_last")
            if not first or not last:
                raise serializers.ValidationError(
                    {"slot_first": "Set the first and last arrival time."}
                )
            if last < first:
                raise serializers.ValidationError(
                    {"slot_last": "The last time must be after the first."}
                )
        rows = attrs.get("table_types")
        if rows is not None:
            names = [r["name"].strip().lower() for r in rows]
            if any(not n for n in names):
                raise serializers.ValidationError({"table_types": "Every table type needs a name."})
            if len(set(names)) != len(names):
                raise serializers.ValidationError(
                    {"table_types": "Table type names must be different."}
                )
        return attrs

    def create(self, validated_data):
        tables = validated_data.pop("table_types", [])
        menu = validated_data.pop("menu_items", [])
        with transaction.atomic():
            event = Event(branch=self.context["branch"], **validated_data)
            event.slug = services.unique_slug(event, event.title)
            event.created_by = self.context["request"].user
            event.save()
            save_table_types(event, tables)
            save_menu(event, menu)
        return event

    def update(self, instance, validated_data):
        tables = validated_data.pop("table_types", None)
        menu = validated_data.pop("menu_items", None)
        with transaction.atomic():
            for field, value in validated_data.items():
                setattr(instance, field, value)
            # The website address follows the title until the event is published.
            if "title" in validated_data and instance.status == EventStatus.DRAFT:
                instance.slug = services.unique_slug(instance, instance.title)
            instance.save()
            if tables is not None:
                save_table_types(instance, tables)
            if menu is not None:
                save_menu(instance, menu)
            if instance.status == EventStatus.PUBLISHED:
                services.check_ready_to_publish(instance)
        return instance


def save_table_types(event: Event, rows: list[dict]) -> None:
    """Replace the event's table types with ``rows`` (matching ids are updated). A type that
    already has bookings can't be removed, or sold below what is booked."""
    existing = {t.public_id: t for t in event.table_types.all()}
    keep = []
    for index, row in enumerate(rows):
        table = existing.get(row.get("id")) if row.get("id") else None
        fields = {
            "name": row["name"].strip(),
            "seats": row["seats"],
            "quantity": row["quantity"],
            "price": row.get("price"),
            "display_order": index,
        }
        if table is None:
            table = EventTableType.objects.create(event=event, **fields)
        else:
            for field, value in fields.items():
                setattr(table, field, value)
            table.save()
        keep.append(table.id)
    removed = event.table_types.exclude(id__in=keep)
    if EventBooking.objects.filter(table_type__in=removed).exists():
        raise serializers.ValidationError(
            {
                "table_types": "A table type with bookings can't be removed. "
                "Cancel its bookings first."
            }
        )
    removed.delete()


def save_menu(event: Event, rows: list[dict]) -> None:
    event.menu_items.all().delete()
    EventMenuItem.objects.bulk_create(
        EventMenuItem(
            event=event,
            name=row["name"].strip(),
            note=row.get("note", "").strip(),
            price=row.get("price"),
            display_order=index,
        )
        for index, row in enumerate(rows)
    )


class EventStatusSerializer(serializers.Serializer):
    status = serializers.ChoiceField(choices=EventStatus.choices)


# --- bookings ----------------------------------------------------------------------------


class BookingCreateSerializer(serializers.Serializer):
    kind = serializers.ChoiceField(choices=BookingKind.choices)
    table_type = serializers.UUIDField(required=False, allow_null=True)
    quantity = serializers.IntegerField(min_value=1, max_value=500, default=1)
    guest_count = serializers.IntegerField(
        min_value=1, max_value=500, required=False, allow_null=True
    )
    slot_time = serializers.TimeField(required=False, allow_null=True, input_formats=["%H:%M"])
    customer_name = serializers.CharField(max_length=150)
    customer_phone = serializers.CharField(max_length=30)
    customer_email = serializers.EmailField(required=False, allow_blank=True, default="")
    special_requests = serializers.CharField(
        max_length=1000, required=False, allow_blank=True, default=""
    )

    def validate_customer_name(self, value: str) -> str:
        value = value.strip()
        if not value:
            raise serializers.ValidationError("Enter a name.")
        return value

    def validate_customer_phone(self, value: str) -> str:
        value = value.strip()
        if sum(c.isdigit() for c in value) < 7:
            raise serializers.ValidationError("Enter a phone number.")
        return value

    def resolve_table_type(self, event: Event) -> EventTableType | None:
        table_id = self.validated_data.get("table_type")
        if not table_id:
            return None
        table = event.table_types.filter(public_id=table_id).first()
        if table is None:
            raise serializers.ValidationError({"table_type": "Not found for this event."})
        return table


class StaffBookingCreateSerializer(BookingCreateSerializer):
    internal_notes = serializers.CharField(
        max_length=1000, required=False, allow_blank=True, default=""
    )


class BookingSerializer(serializers.ModelSerializer):
    id = serializers.UUIDField(source="public_id", read_only=True)

    class Meta:
        model = EventBooking
        fields = [
            "id",
            "reference",
            "kind",
            "quantity",
            "guest_count",
            "customer_name",
            "customer_phone",
            "customer_email",
            "special_requests",
            "internal_notes",
            "unit_price",
            "total",
            "status",
            "source",
            "created_at",
            "checked_in_at",
            "cancelled_at",
        ]

    def to_representation(self, instance: EventBooking):
        data = super().to_representation(instance)
        event = instance.event
        tz = ZoneInfo(event.branch.timezone)
        data["event"] = {
            "id": str(event.public_id),
            "title": event.title,
            "starts_at": event.starts_at.astimezone(tz).isoformat(),
        }
        data["table_type"] = (
            {"id": str(instance.table_type.public_id), "name": instance.table_type.name}
            if instance.table_type
            else None
        )
        data["slot_time"] = instance.slot_time.strftime("%H:%M") if instance.slot_time else None
        return data


class BookingUpdateSerializer(serializers.Serializer):
    status = serializers.ChoiceField(choices=BookingStatus.choices, required=False)
    internal_notes = serializers.CharField(max_length=1000, required=False, allow_blank=True)
