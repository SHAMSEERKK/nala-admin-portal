from django.contrib import admin

from apps.branches.models import Branch


@admin.register(Branch)
class BranchAdmin(admin.ModelAdmin):
    list_display = ["name", "code", "city", "region", "timezone", "currency", "archived_at"]
    search_fields = ["name", "code", "city", "region"]
    readonly_fields = ["public_id", "created_at", "updated_at"]
    prepopulated_fields = {"slug": ["name"]}
