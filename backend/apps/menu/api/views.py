"""Admin menu API (branch-scoped: every view requires X-Branch-ID).

Layers: JWT -> admin portal user -> branch -> menu.* permission at that branch.
Categories and products are archived, never hard-deleted (orders keep snapshots).
"""

from django.db.models import Count, Q
from django.shortcuts import get_object_or_404
from django.utils import timezone
from rest_framework import status
from rest_framework.exceptions import ValidationError
from rest_framework.response import Response
from rest_framework.views import APIView

from apps.accounts.permissions import HasActionPermission
from apps.branches.context import BranchScopedMixin
from apps.core.exceptions import ConflictError
from apps.core.models import audit
from apps.menu.api.serializers import CategorySerializer, ItemSerializer, validate_image
from apps.menu.models import MenuCategory, MenuItem

P = "menu."


class MenuView(BranchScopedMixin, APIView):
    permission_classes = [HasActionPermission]
    required_permissions = {
        "GET": P + "view_menu",
        "DELETE": P + "delete_menu",
        "*": P + "manage_menu",
    }

    def ctx(self) -> dict:
        return {"branch": self.request.branch, "request": self.request}


def categories(branch):
    return MenuCategory.objects.filter(branch=branch, archived_at__isnull=True).annotate(
        item_count=Count("items", filter=Q(items__archived_at__isnull=True))
    )


def items(branch):
    return (
        MenuItem.objects.filter(branch=branch, archived_at__isnull=True)
        .select_related("category")
        .prefetch_related("variants")
        .order_by("category__display_order", "category__name", "display_order", "name")
    )


class CategoryListView(MenuView):
    def get(self, request):
        return Response(CategorySerializer(categories(request.branch), many=True).data)

    def post(self, request):
        ser = CategorySerializer(data=request.data, context=self.ctx())
        ser.is_valid(raise_exception=True)
        category = ser.save()
        audit(request.user, request.branch, "menu.category_created", category)
        return Response(
            CategorySerializer(categories(request.branch).get(pk=category.pk)).data,
            status=status.HTTP_201_CREATED,
        )


class CategoryDetailView(MenuView):
    def get_object(self, pk) -> MenuCategory:
        return get_object_or_404(categories(self.request.branch), public_id=pk)

    def patch(self, request, pk):
        category = self.get_object(pk)
        ser = CategorySerializer(category, data=request.data, partial=True, context=self.ctx())
        ser.is_valid(raise_exception=True)
        ser.save()
        audit(request.user, request.branch, "menu.category_updated", category, request.data)
        return Response(CategorySerializer(self.get_object(pk)).data)

    def delete(self, request, pk):
        category = self.get_object(pk)
        if category.items.filter(archived_at__isnull=True).exists():
            raise ConflictError(
                "This category still has products. Move or delete them first.",
                code="category_not_empty",
            )
        category.archived_at = timezone.now()
        category.save(update_fields=["archived_at", "updated_at"])
        audit(request.user, request.branch, "menu.category_deleted", category)
        return Response(status=status.HTTP_204_NO_CONTENT)


class ItemListView(MenuView):
    def get(self, request):
        qs = items(request.branch)
        if category := request.query_params.get("category"):
            qs = qs.filter(category__public_id=category)
        if search := request.query_params.get("search", "").strip():
            qs = qs.filter(Q(name__icontains=search) | Q(description__icontains=search))
        available = request.query_params.get("available")
        if available in ("true", "false"):
            qs = qs.filter(is_available=available == "true")
        return Response(ItemSerializer(qs, many=True, context=self.ctx()).data)

    def post(self, request):
        ser = ItemSerializer(data=request.data, context=self.ctx())
        ser.is_valid(raise_exception=True)
        item = ser.save()
        audit(request.user, request.branch, "menu.item_created", item)
        return Response(
            ItemSerializer(items(request.branch).get(pk=item.pk), context=self.ctx()).data,
            status=status.HTTP_201_CREATED,
        )


class ItemDetailView(MenuView):
    def get_required_permissions(self, request):
        # Marking a dish sold out / available is everyday kitchen work; the rest is editing.
        data = request.data
        if request.method == "PATCH" and isinstance(data, dict) and set(data) == {"is_available"}:
            return P + "update_availability"
        return self.required_permissions.get(request.method, P + "manage_menu")

    def get_object(self, pk) -> MenuItem:
        return get_object_or_404(items(self.request.branch), public_id=pk)

    def get(self, request, pk):
        return Response(ItemSerializer(self.get_object(pk), context=self.ctx()).data)

    def patch(self, request, pk):
        item = self.get_object(pk)
        ser = ItemSerializer(item, data=request.data, partial=True, context=self.ctx())
        ser.is_valid(raise_exception=True)
        ser.save()
        audit(request.user, request.branch, "menu.item_updated", item, dict(request.data))
        return Response(ItemSerializer(self.get_object(pk), context=self.ctx()).data)

    def delete(self, request, pk):
        """Removes the product from the menu (archived: past orders still show it)."""
        item = self.get_object(pk)
        item.archived_at = timezone.now()
        item.is_available = False
        item.save(update_fields=["archived_at", "is_available", "updated_at"])
        audit(request.user, request.branch, "menu.item_deleted", item)
        return Response(status=status.HTTP_204_NO_CONTENT)


class ItemImageView(MenuView):
    """Upload (multipart field ``image``) or remove a product photo."""

    required_permissions = {"*": P + "manage_menu"}

    def post(self, request, pk):
        item = get_object_or_404(items(request.branch), public_id=pk)
        upload = request.FILES.get("image")
        if upload is None:
            raise ValidationError({"image": "Choose an image to upload."})
        validate_image(upload)
        old = item.image.name if item.image else None
        item.image = upload
        item.save(update_fields=["image", "updated_at"])
        if old:
            item.image.storage.delete(old)
        audit(request.user, request.branch, "menu.item_image_updated", item)
        return Response(ItemSerializer(item, context=self.ctx()).data)

    def delete(self, request, pk):
        item = get_object_or_404(items(request.branch), public_id=pk)
        if item.image:
            item.image.delete(save=False)
            item.image = ""
            item.save(update_fields=["image", "updated_at"])
            audit(request.user, request.branch, "menu.item_image_removed", item)
        return Response(ItemSerializer(item, context=self.ctx()).data)
