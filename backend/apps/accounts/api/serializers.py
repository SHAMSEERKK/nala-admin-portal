from django.contrib.auth.password_validation import validate_password
from django.core.exceptions import ValidationError as DjangoValidationError
from rest_framework import serializers

from apps.accounts import staff as svc
from apps.accounts.models import Role, RoleScope, User, normalize_email_address
from apps.accounts.rbac import ALL_CODES
from apps.branches.models import Branch


def check_password_strength(value: str, user: User | None = None) -> str:
    try:
        validate_password(value, user)
    except DjangoValidationError as exc:
        raise serializers.ValidationError(list(exc.messages)) from exc
    return value


class RoleSerializer(serializers.ModelSerializer):
    id = serializers.UUIDField(source="public_id", read_only=True)
    permissions = serializers.SerializerMethodField()
    people = serializers.IntegerField(read_only=True, default=0)
    editable = serializers.SerializerMethodField()

    class Meta:
        model = Role
        fields = [
            "id",
            "name",
            "description",
            "scope",
            "is_system",
            "grants_all",
            "permissions",
            "people",
            "editable",
        ]

    def get_permissions(self, role: Role) -> list[str]:
        return sorted(role.codes())

    def get_editable(self, role: Role) -> bool:
        return svc.can_edit_role(self.context["request"].user, role)


class RoleWriteSerializer(serializers.Serializer):
    name = serializers.CharField(max_length=80)
    description = serializers.CharField(max_length=255, allow_blank=True, required=False)
    scope = serializers.ChoiceField(choices=RoleScope.choices, required=False)
    permissions = serializers.ListField(child=serializers.ChoiceField(choices=sorted(ALL_CODES)))


class GrantSerializer(serializers.Serializer):
    """One role at one branch; ``branch`` null = all branches."""

    role = serializers.SlugRelatedField(
        slug_field="public_id", queryset=Role.objects.filter(archived_at__isnull=True)
    )
    branch = serializers.SlugRelatedField(
        slug_field="public_id", queryset=Branch.objects.active(), allow_null=True
    )


def to_grants(rows) -> list[svc.Grant]:
    return [svc.Grant(role=r["role"], branch=r["branch"]) for r in rows]


class StaffAccessSerializer(serializers.Serializer):
    access = GrantSerializer(many=True)


class StaffWriteSerializer(serializers.Serializer):
    full_name = serializers.CharField(min_length=2, max_length=150)
    email = serializers.EmailField(max_length=254)
    phone = serializers.CharField(max_length=20, allow_blank=True, required=False)

    def validate_email(self, value: str) -> str:
        return normalize_email_address(value)


class StaffCreateSerializer(StaffWriteSerializer):
    password = serializers.CharField(max_length=128, trim_whitespace=False, write_only=True)
    access = GrantSerializer(many=True)

    def validate(self, attrs):
        person = User(email=attrs["email"], full_name=attrs["full_name"])
        try:
            check_password_strength(attrs["password"], person)
        except serializers.ValidationError as exc:
            raise serializers.ValidationError({"password": exc.detail}) from exc
        return attrs


class TemporaryPasswordSerializer(serializers.Serializer):
    password = serializers.CharField(max_length=128, trim_whitespace=False, write_only=True)

    def validate_password(self, value: str) -> str:
        return check_password_strength(value, self.context["target"])


class StaffSerializer(serializers.ModelSerializer):
    """A staff member as the caller may see them: only assignments at branches where the
    caller can view staff, and what the caller may change."""

    id = serializers.UUIDField(source="public_id", read_only=True)
    access = serializers.SerializerMethodField()
    has_other_access = serializers.SerializerMethodField()
    is_self = serializers.SerializerMethodField()
    manageable = serializers.SerializerMethodField()

    class Meta:
        model = User
        fields = [
            "id",
            "full_name",
            "email",
            "phone",
            "is_active",
            "is_superuser",
            "must_change_password",
            "last_login",
            "access",
            "has_other_access",
            "is_self",
            "manageable",
        ]

    @property
    def actor(self) -> User:
        return self.context["request"].user

    def get_access(self, user: User) -> list[dict]:
        own = user.pk == self.actor.pk
        return [
            {
                "role": {"id": str(a.role.public_id), "name": a.role.name},
                "branch": {"id": str(a.branch.public_id), "name": a.branch.name}
                if a.branch
                else None,
                "revocable": not own and svc.can_grant(self.actor, a.role, a.branch),
            }
            for a in svc.active_assignments(user)
            if svc.sees_assignment(self.actor, a)
        ]

    def get_has_other_access(self, user: User) -> bool:
        return any(not svc.sees_assignment(self.actor, a) for a in svc.active_assignments(user))

    def get_is_self(self, user: User) -> bool:
        return user.pk == self.actor.pk

    def get_manageable(self, user: User) -> bool:
        return svc.can_manage_person(self.actor, user)
