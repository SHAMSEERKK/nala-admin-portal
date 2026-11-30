from rest_framework import serializers

from apps.accounts.models import User, normalize_email_address


class AdminLoginSerializer(serializers.Serializer):
    email = serializers.EmailField(max_length=254)
    password = serializers.CharField(max_length=128, trim_whitespace=False, write_only=True)

    def validate_email(self, value: str) -> str:
        return normalize_email_address(value)


class AdminUserSerializer(serializers.ModelSerializer):
    id = serializers.UUIDField(source="public_id", read_only=True)
    name = serializers.CharField(source="get_full_name", read_only=True)

    class Meta:
        model = User
        fields = ["id", "name", "email", "is_active", "is_staff", "is_superuser"]
        read_only_fields = fields


class AccessTokenSerializer(serializers.Serializer):
    access = serializers.CharField()


class AdminLoginResponseSerializer(AccessTokenSerializer):
    user = AdminUserSerializer()


class CsrfTokenSerializer(serializers.Serializer):
    csrfToken = serializers.CharField()
