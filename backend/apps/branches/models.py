"""Restaurant branches: the unit every branch-owned record will belong to.

Only the identity, contact and locale fields needed now are implemented. Operating
hours, tax rates, delivery zones and reservation overrides from
docs/architecture/database.md (section 3.1) are added with Branch Management.
"""

import zoneinfo

from django.core.exceptions import ValidationError
from django.db import models
from django.db.models.functions import Upper

from apps.core.models import ArchivableModel, PublicIdModel, TimeStampedModel


def validate_timezone(value: str) -> None:
    if value not in zoneinfo.available_timezones():
        raise ValidationError(f"{value!r} is not a valid IANA time zone.")


class BranchQuerySet(models.QuerySet):
    def active(self):
        return self.filter(archived_at__isnull=True)

    def accessible_to(self, user):
        """Branches the user may work in.

        Current policy (until roles & branch assignments exist): Super Admins can access
        every active branch; any other user can access none. Missing assignments never
        mean unrestricted access.
        """
        if not (user and user.is_authenticated and user.is_active):
            return self.none()
        if user.is_superuser:
            return self.active()
        return self.none()


class Branch(PublicIdModel, TimeStampedModel, ArchivableModel):
    code = models.CharField(max_length=20, unique=True, help_text="Short code, e.g. RED.")
    name = models.CharField(max_length=120)
    slug = models.SlugField(max_length=80, unique=True)

    address_line1 = models.CharField(max_length=200, blank=True)
    address_line2 = models.CharField(max_length=200, blank=True)
    city = models.CharField(max_length=100, blank=True)
    region = models.CharField(max_length=100, blank=True, help_text="County / state.")
    postal_code = models.CharField(max_length=20, blank=True)
    country = models.CharField(max_length=2, default="GB", help_text="ISO 3166-1 alpha-2.")

    phone = models.CharField(max_length=30, blank=True)
    email = models.EmailField(blank=True)
    #: This branch's customer website (its own subdomain), e.g. https://redhill.nala.restaurant.
    #: Links in emails (order tracking) point here; blank falls back to CUSTOMER_SITE_URL.
    website_url = models.URLField(blank=True)

    timezone = models.CharField(
        max_length=64, default="Europe/London", validators=[validate_timezone]
    )
    currency = models.CharField(max_length=3, default="GBP", help_text="ISO 4217 code.")

    objects = BranchQuerySet.as_manager()

    class Meta:
        db_table = "branches_branch"
        ordering = ["name"]
        verbose_name_plural = "branches"
        constraints = [
            models.UniqueConstraint(Upper("code"), name="branches_branch_code_ci_unique"),
            models.CheckConstraint(
                condition=models.Q(currency__regex=r"^[A-Z]{3}$"),
                name="branches_branch_currency_iso",
            ),
            models.CheckConstraint(
                condition=models.Q(country__regex=r"^[A-Z]{2}$"),
                name="branches_branch_country_iso",
            ),
        ]

    def __str__(self) -> str:
        return self.name
