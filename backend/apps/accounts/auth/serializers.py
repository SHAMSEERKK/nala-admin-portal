from rest_framework import serializers

from apps.accounts.access import get_access
from apps.accounts.api.serializers import check_password_strength
from apps.accounts.models import User, normalize_email_address
from apps.accounts.staff import active_assignments
from apps.branches.models import Branch


class AdminLoginSerializer(serializers.Serializer):
    email = serializers.EmailField(max_length=254)
    password = serializers.CharField(max_length=128, trim_whitespace=False, write_only=True)

    def validate_email(self, value: str) -> str:
        return normalize_email_address(value)


class AdminUserSerializer(serializers.ModelSerializer):
    id = serializers.UUIDField(source="public_id", read_only=True)
    name = serializers.CharField(source="get_full_name", read_only=True)

    access = serializers.SerializerMethodField()

    class Meta:
        model = User
        fields = [
            "id",
            "name",
            "email",
            "is_active",
            "is_staff",
            "is_superuser",
            "must_change_password",
            "access",
        ]
        read_only_fields = fields

    def get_access(self, user: User) -> dict:
        """What the portal shows this person: permission codes held for every branch
        (``central``) and, per branch, the codes and role names that apply there."""
        access = get_access(user)
        assignments = active_assignments(user)
        return {
            "central": sorted(access.central),
            "branches": {
                str(b.public_id): {
                    "permissions": sorted(access.codes(b)),
                    "roles": [a.role.name for a in assignments if a.branch_id in (None, b.pk)],
                }
                for b in Branch.objects.accessible_to(user)
            },
        }


class ChangePasswordSerializer(serializers.Serializer):
    current_password = serializers.CharField(max_length=128, trim_whitespace=False)
    new_password = serializers.CharField(max_length=128, trim_whitespace=False)

    def validate_current_password(self, value: str) -> str:
        if not self.context["user"].check_password(value):
            raise serializers.ValidationError("This isn't your current password.")
        return value

    def validate_new_password(self, value: str) -> str:
        return check_password_strength(value, self.context["user"])

    def validate(self, attrs):
        if attrs["new_password"] == attrs["current_password"]:
            raise serializers.ValidationError({"new_password": "Choose a different password."})
        return attrs


class AccessTokenSerializer(serializers.Serializer):
    access = serializers.CharField()


class AdminLoginResponseSerializer(AccessTokenSerializer):
    user = AdminUserSerializer()


class CsrfTokenSerializer(serializers.Serializer):
    csrfToken = serializers.CharField()
