from rest_framework import serializers

from apps.branches.models import Branch


class BranchSerializer(serializers.ModelSerializer):
    id = serializers.UUIDField(source="public_id", read_only=True)

    class Meta:
        model = Branch
        fields = [
            "id",
            "code",
            "name",
            "slug",
            "address_line1",
            "address_line2",
            "city",
            "region",
            "postal_code",
            "country",
            "phone",
            "email",
            "timezone",
            "currency",
        ]
        read_only_fields = fields


class BranchProfileSerializer(serializers.ModelSerializer):
    """The branch's public contact profile, edited in Settings -> General Settings and shown on
    the customer website (phone, email, address). Identity, locale and code stay read-only."""

    id = serializers.UUIDField(source="public_id", read_only=True)

    class Meta:
        model = Branch
        fields = [
            "id",
            "code",
            "name",
            "timezone",
            "currency",
            "phone",
            "email",
            "address_line1",
            "address_line2",
            "city",
            "region",
            "postal_code",
            "website_url",
        ]
        read_only_fields = ["id", "code", "name", "timezone", "currency"]
        extra_kwargs = {"phone": {"max_length": 30}}

    def validate_phone(self, value: str) -> str:
        value = value.strip()
        if value and (
            not all(c.isdigit() or c in " +()-" for c in value)
            or sum(c.isdigit() for c in value) < 7
        ):
            raise serializers.ValidationError("Enter a phone number, e.g. 020 7946 0321.")
        return value

    def validate_website_url(self, value: str) -> str:
        return value.rstrip("/")
