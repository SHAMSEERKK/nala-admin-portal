"""Custom user model.

Email is the login identifier. It is stored fully lower-cased and is unique
case-insensitively at the database level. Admin Portal access requires is_active +
is_staff; what staff can do, and where, comes from roles assigned per branch
(UserBranchRole). See docs/architecture/rbac.md.
"""

from django.contrib.auth.models import AbstractBaseUser, PermissionsMixin, UserManager
from django.db import models
from django.db.models.functions import Lower
from django.utils import timezone

from apps.core.models import ArchivableModel, PublicIdModel, TimeStampedModel


def normalize_email_address(email: str) -> str:
    return email.strip().lower()


class EmailUserManager(UserManager):
    use_in_migrations = True

    def get_by_natural_key(self, username):
        # Emails are unique case-insensitively (see the Lower(email) constraint).
        return self.get(email__iexact=username)

    def _create_user(self, email, password, **extra_fields):
        if not email:
            raise ValueError("An email address is required.")
        user = self.model(email=normalize_email_address(email), **extra_fields)
        user.set_password(password)
        user.save(using=self._db)
        return user

    def create_user(self, email, password=None, **extra_fields):
        extra_fields.setdefault("is_staff", False)
        extra_fields.setdefault("is_superuser", False)
        return self._create_user(email, password, **extra_fields)

    def create_superuser(self, email, password=None, **extra_fields):
        extra_fields.setdefault("is_staff", True)
        extra_fields.setdefault("is_superuser", True)
        if not extra_fields["is_staff"] or not extra_fields["is_superuser"]:
            raise ValueError("Superuser must have is_staff=True and is_superuser=True.")
        return self._create_user(email, password, **extra_fields)


class User(PublicIdModel, AbstractBaseUser, PermissionsMixin):
    email = models.EmailField(max_length=254, unique=True)
    full_name = models.CharField(max_length=150, blank=True)
    phone = models.CharField(max_length=20, blank=True)
    is_active = models.BooleanField(default=True)
    is_staff = models.BooleanField(
        default=False,
        help_text="Can sign in to the Admin Portal and the Django maintenance admin.",
    )
    #: Set with a temporary password (new account, reset); cleared when they choose their own.
    must_change_password = models.BooleanField(default=False)
    date_joined = models.DateTimeField(default=timezone.now)

    objects = EmailUserManager()

    USERNAME_FIELD = "email"
    EMAIL_FIELD = "email"
    REQUIRED_FIELDS: list[str] = []

    class Meta:
        db_table = "accounts_user"
        ordering = ["email"]
        constraints = [
            models.UniqueConstraint(Lower("email"), name="accounts_user_email_ci_unique"),
        ]

    def __str__(self) -> str:
        return self.email

    def save(self, *args, **kwargs):
        self.email = normalize_email_address(self.email)
        super().save(*args, **kwargs)

    def get_full_name(self) -> str:
        return self.full_name or self.email

    def get_short_name(self) -> str:
        return self.full_name.split(" ")[0] if self.full_name else self.email


class RoleScope(models.TextChoices):
    BRANCH = "branch", "Chosen branches"
    ALL = "all", "All branches"


class Role(PublicIdModel, TimeStampedModel, ArchivableModel):
    """A named set of permissions, shared by all branches. It gives access only through a
    ``UserBranchRole``."""

    #: Stable key of a default role (apps.accounts.rbac.DEFAULT_ROLES); NULL for custom ones.
    code = models.SlugField(max_length=60, unique=True, null=True, blank=True)
    name = models.CharField(max_length=80)
    description = models.CharField(max_length=255, blank=True)
    scope = models.CharField(max_length=10, choices=RoleScope.choices, default=RoleScope.BRANCH)
    #: Default role: can't be deleted.
    is_system = models.BooleanField(default=False)
    #: Holds every permission, including future ones, and can't be edited (Owner).
    grants_all = models.BooleanField(default=False)

    class Meta:
        db_table = "accounts_role"
        ordering = ["-grants_all", "-is_system", "id"]
        constraints = [
            models.UniqueConstraint(
                Lower("name"),
                condition=models.Q(archived_at__isnull=True),
                name="accounts_role_name_ci_unique",
            ),
        ]

    def __str__(self) -> str:
        return self.name

    def codes(self) -> frozenset[str]:
        from apps.accounts.rbac import ALL_CODES

        if self.grants_all:
            return ALL_CODES
        return ALL_CODES & {p.code for p in self.permissions.all()}


class RolePermission(models.Model):
    role = models.ForeignKey(Role, on_delete=models.CASCADE, related_name="permissions")
    #: A code from apps.accounts.rbac.CATALOGUE.
    code = models.CharField(max_length=80)

    class Meta:
        db_table = "accounts_role_permission"
        ordering = ["code"]
        constraints = [
            models.UniqueConstraint(fields=["role", "code"], name="accounts_role_permission_once"),
        ]

    def __str__(self) -> str:
        return f"{self.role}: {self.code}"


class UserBranchRole(models.Model):
    """One role of one person at one branch (``branch`` NULL = every branch, only for
    all-branch roles). Revoked, never deleted."""

    user = models.ForeignKey(User, on_delete=models.CASCADE, related_name="branch_roles")
    role = models.ForeignKey(Role, on_delete=models.PROTECT, related_name="assignments")
    branch = models.ForeignKey(
        "branches.Branch", null=True, blank=True, on_delete=models.CASCADE, related_name="+"
    )
    granted_by = models.ForeignKey(
        User, null=True, blank=True, on_delete=models.SET_NULL, related_name="+"
    )
    granted_at = models.DateTimeField(auto_now_add=True)
    revoked_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        db_table = "accounts_user_branch_role"
        ordering = ["id"]
        constraints = [
            models.UniqueConstraint(
                fields=["user", "role", "branch"],
                condition=models.Q(revoked_at__isnull=True),
                nulls_distinct=False,
                name="accounts_user_branch_role_active_once",
            ),
        ]

    def __str__(self) -> str:
        return f"{self.user}: {self.role} @ {self.branch or 'all branches'}"
