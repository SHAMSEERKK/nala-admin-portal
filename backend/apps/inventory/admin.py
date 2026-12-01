"""Read-mostly maintenance views. Stock changes go through the admin portal API so the
ledger stays consistent; the ledger itself is read-only here."""

from django.contrib import admin

from apps.inventory.models import (
    InventoryCategory,
    InventoryItem,
    StockBatch,
    StockMovement,
    Stocktake,
    StockTransaction,
    Supplier,
)


@admin.register(InventoryCategory)
class InventoryCategoryAdmin(admin.ModelAdmin):
    list_display = ("name", "display_order", "archived_at")
    search_fields = ("name",)


@admin.register(Supplier)
class SupplierAdmin(admin.ModelAdmin):
    list_display = ("name", "contact_name", "phone", "email", "archived_at")
    search_fields = ("name", "contact_name", "email")


@admin.register(InventoryItem)
class InventoryItemAdmin(admin.ModelAdmin):
    list_display = ("name", "sku", "category", "unit", "default_validity_days", "archived_at")
    list_filter = ("category", "unit")
    search_fields = ("name", "sku")


class ReadOnlyAdmin(admin.ModelAdmin):
    def has_add_permission(self, request):
        return False

    def has_change_permission(self, request, obj=None):
        return False

    def has_delete_permission(self, request, obj=None):
        return False


@admin.register(StockBatch)
class StockBatchAdmin(ReadOnlyAdmin):
    list_display = (
        "batch_code",
        "branch",
        "item",
        "received_on",
        "expires_on",
        "quantity_remaining",
        "status",
    )
    list_filter = ("branch", "status")
    search_fields = ("batch_code", "item__name", "invoice_number")


@admin.register(StockTransaction)
class StockTransactionAdmin(ReadOnlyAdmin):
    list_display = ("business_date", "branch", "kind", "item", "quantity", "value", "reason")
    list_filter = ("branch", "kind", "source")


@admin.register(StockMovement)
class StockMovementAdmin(ReadOnlyAdmin):
    list_display = ("business_date", "branch", "kind", "item", "batch", "quantity", "value")
    list_filter = ("branch", "kind")


@admin.register(Stocktake)
class StocktakeAdmin(ReadOnlyAdmin):
    list_display = ("reference", "branch", "count_date", "shift", "status")
    list_filter = ("branch", "status")
