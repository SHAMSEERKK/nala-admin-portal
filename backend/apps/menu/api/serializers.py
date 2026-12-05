from django.db import transaction
from rest_framework import serializers

from apps.dining.api.serializers import BranchScopedRelatedField
from apps.menu.models import MenuCategory, MenuItem, MenuItemVariant

#: Accepted image types and the bytes their files start with.
IMAGE_SIGNATURES = {
    "jpg": b"\xff\xd8\xff",
    "jpeg": b"\xff\xd8\xff",
    "png": b"\x89PNG\r\n\x1a\n",
    "webp": b"RIFF",
}
MAX_IMAGE_BYTES = 5 * 1024 * 1024


def validate_image(upload) -> None:
    """JPG, PNG or WebP up to 5 MB, checked by content, not just the file name."""
    ext = upload.name.rsplit(".", 1)[-1].lower() if "." in upload.name else ""
    if ext not in IMAGE_SIGNATURES:
        raise serializers.ValidationError({"image": "Upload a JPG, PNG or WebP image."})
    if upload.size > MAX_IMAGE_BYTES:
        raise serializers.ValidationError({"image": "Images must be 5 MB or smaller."})
    head = upload.read(12)
    upload.seek(0)
    valid = head.startswith(IMAGE_SIGNATURES[ext]) and (ext != "webp" or head[8:12] == b"WEBP")
    if not valid:
        raise serializers.ValidationError({"image": "This file isn't a valid image."})


class CategorySerializer(serializers.ModelSerializer):
    id = serializers.UUIDField(source="public_id", read_only=True)
    item_count = serializers.IntegerField(read_only=True, default=0)

    class Meta:
        model = MenuCategory
        fields = ["id", "name", "description", "display_order", "is_active", "item_count"]

    def validate_name(self, value: str) -> str:
        value = value.strip()
        if not value:
            raise serializers.ValidationError("Enter a category name.")
        clash = MenuCategory.objects.filter(
            branch=self.context["branch"], archived_at__isnull=True, name__iexact=value
        )
        if self.instance is not None:
            clash = clash.exclude(pk=self.instance.pk)
        if clash.exists():
            raise serializers.ValidationError("A category with this name already exists.")
        return value

    def create(self, validated_data):
        return MenuCategory.objects.create(branch=self.context["branch"], **validated_data)


class VariantSerializer(serializers.Serializer):
    id = serializers.UUIDField(required=False, allow_null=True)
    name = serializers.CharField(max_length=80)
    price = serializers.DecimalField(max_digits=10, decimal_places=2, min_value=0)
    is_active = serializers.BooleanField(default=True)


def variant_data(item: MenuItem) -> list[dict]:
    return [
        {"id": str(v.public_id), "name": v.name, "price": str(v.price), "is_active": v.is_active}
        for v in item.variants.all()
    ]


class ItemSerializer(serializers.ModelSerializer):
    id = serializers.UUIDField(source="public_id", read_only=True)
    category = BranchScopedRelatedField(MenuCategory)
    category_name = serializers.CharField(source="category.name", read_only=True)
    image_url = serializers.SerializerMethodField()
    variants = VariantSerializer(many=True, required=False)
    description = serializers.CharField(max_length=1000, allow_blank=True, required=False)

    class Meta:
        model = MenuItem
        fields = [
            "id",
            "category",
            "category_name",
            "name",
            "description",
            "price",
            "image_url",
            "diet",
            "spice",
            "is_available",
            "display_order",
            "variants",
            "updated_at",
        ]
        read_only_fields = ["updated_at"]

    def get_image_url(self, obj: MenuItem) -> str | None:
        # Relative (/media/...): the admin portal serves it through its own origin.
        return obj.image.url if obj.image else None

    def to_representation(self, instance):
        data = super().to_representation(instance)
        data["category"] = str(instance.category.public_id)
        data["variants"] = variant_data(instance)
        return data

    def validate_name(self, value: str) -> str:
        value = value.strip()
        if not value:
            raise serializers.ValidationError("Enter a product name.")
        return value

    def validate_variants(self, rows: list[dict]) -> list[dict]:
        names = [row["name"].strip().lower() for row in rows]
        if any(not n for n in names):
            raise serializers.ValidationError("Every option needs a name.")
        if len(set(names)) != len(names):
            raise serializers.ValidationError("Option names must be different.")
        return rows

    def create(self, validated_data):
        rows = validated_data.pop("variants", [])
        with transaction.atomic():
            item = MenuItem.objects.create(branch=self.context["branch"], **validated_data)
            save_variants(item, rows)
        return item

    def update(self, instance, validated_data):
        rows = validated_data.pop("variants", None)
        with transaction.atomic():
            for field, value in validated_data.items():
                setattr(instance, field, value)
            instance.save()
            if rows is not None:
                save_variants(instance, rows)
        return instance


def save_variants(item: MenuItem, rows: list[dict]) -> None:
    """Replace the product's options with ``rows``: matching ids are updated, new rows are
    added and missing ones removed (past orders keep their own copy of the option name)."""
    existing = {v.public_id: v for v in item.variants.all()}
    keep = []
    for index, row in enumerate(rows):
        variant = existing.get(row.get("id")) if row.get("id") else None
        fields = {
            "name": row["name"].strip(),
            "price": row["price"],
            "is_active": row.get("is_active", True),
            "display_order": index,
        }
        if variant is None:
            variant = MenuItemVariant.objects.create(item=item, **fields)
        else:
            for field, value in fields.items():
                setattr(variant, field, value)
            variant.save()
        keep.append(variant.id)
    item.variants.exclude(id__in=keep).delete()
