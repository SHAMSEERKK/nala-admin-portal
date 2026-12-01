from django.urls import path

from apps.menu.api import views as v

app_name = "admin-menu"

urlpatterns = [
    path("categories/", v.CategoryListView.as_view(), name="categories"),
    path("categories/<uuid:pk>/", v.CategoryDetailView.as_view(), name="category"),
    path("items/", v.ItemListView.as_view(), name="items"),
    path("items/<uuid:pk>/", v.ItemDetailView.as_view(), name="item"),
    path("items/<uuid:pk>/image/", v.ItemImageView.as_view(), name="item-image"),
]
