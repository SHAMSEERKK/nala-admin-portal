"""The food menu, per branch: categories, products and their options.

Products managed here are what the customer website offers for online ordering. Each
branch keeps its own menu and prices (branches are separate sites). Nothing is
hard-deleted once it may be on an order: products and categories are archived, and
orders keep their own snapshot of names and prices.
"""

import uuid
from decimal import Decimal

from django.core.validators import MaxValueValidator, MinValueValidator
from django.db import models
from django.db.models import F, Q
from django.db.models.functions import Lower

from apps.branches.models import Branch
from apps.core.models import ArchivableModel, PublicIdModel, TimeStampedModel

ZERO = Decimal("0.00")


class Diet(models.TextChoices):
    NONE = "", "Not marked"
    VEG = "veg", "Vegetarian"
    VEGAN = "vegan", "Vegan"


class MenuCategory(PublicIdModel, TimeStampedModel, ArchivableModel):
    branch = models.ForeignKey(Branch, on_delete=models.CASCADE, related_name="menu_categories")
    name = models.CharField(max_length=80)
    description = models.CharField(max_length=255, blank=True)
    display_order = models.PositiveIntegerField(default=0)
    #: Hidden from the website when off (products keep their own availability).
    is_active = models.BooleanField(default=True)

    class Meta:
        ordering = ["display_order", "name"]
        verbose_name_plural = "menu categories"
        constraints = [
            models.UniqueConstraint(
                F("branch"),
                Lower("name"),
                condition=Q(archived_at__isnull=True),
                name="menu_category_unique_name_per_branch",
            )
        ]

    def __str__(self) -> str:
        return self.name


def menu_image_path(instance: "MenuItem", filename: str) -> str:
    """Random file names: an upload never overwrites another or reveals the original name."""
    ext = filename.rsplit(".", 1)[-1].lower() if "." in filename else "jpg"
    return f"menu/{instance.branch_id}/{uuid.uuid4().hex}.{ext}"


class MenuItem(PublicIdModel, TimeStampedModel, ArchivableModel):
    """A food product. With active options (e.g. Chicken / Mutton), the customer must pick
    one and its price applies; otherwise ``price`` is the product's price."""

    branch = models.ForeignKey(Branch, on_delete=models.CASCADE, related_name="menu_items")
    category = models.ForeignKey(MenuCategory, on_delete=models.PROTECT, related_name="items")
    name = models.CharField(max_length=120)
    description = models.TextField(blank=True)
    price = models.DecimalField(
        max_digits=10, decimal_places=2, validators=[MinValueValidator(ZERO)]
    )
    image = models.FileField(upload_to=menu_image_path, blank=True)
    diet = models.CharField(max_length=10, choices=Diet.choices, blank=True, default=Diet.NONE)
    #: Chillies on the printed menu: 0 none, 1 spiced, 2 hot.
    spice = models.PositiveSmallIntegerField(default=0, validators=[MaxValueValidator(2)])
    #: Day-to-day availability (sold out / back on): off = shown as unavailable, not orderable.
    is_available = models.BooleanField(default=True)
    display_order = models.PositiveIntegerField(default=0)

    class Meta:
        ordering = ["display_order", "name"]
        permissions = [
            ("view_menu", "Can view the menu"),
            ("manage_menu", "Can manage menu categories and products"),
        ]
        constraints = [
            models.CheckConstraint(condition=Q(price__gte=0), name="menu_item_price_not_negative"),
            models.CheckConstraint(condition=Q(spice__lte=2), name="menu_item_spice_0_to_2"),
        ]
        indexes = [models.Index(fields=["branch", "category", "display_order"])]

    def __str__(self) -> str:
        return self.name


class MenuItemVariant(PublicIdModel, TimeStampedModel):
    """One option of a product with its own price, e.g. Biryani (Chicken) / (Mutton)."""

    item = models.ForeignKey(MenuItem, on_delete=models.CASCADE, related_name="variants")
    name = models.CharField(max_length=80)
    price = models.DecimalField(
        max_digits=10, decimal_places=2, validators=[MinValueValidator(ZERO)]
    )
    display_order = models.PositiveIntegerField(default=0)
    is_active = models.BooleanField(default=True)

    class Meta:
        ordering = ["display_order", "id"]
        constraints = [
            models.CheckConstraint(
                condition=Q(price__gte=0), name="menu_variant_price_not_negative"
            )
        ]

    def __str__(self) -> str:
        return f"{self.item.name} ({self.name})"
