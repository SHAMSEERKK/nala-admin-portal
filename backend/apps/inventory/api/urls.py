from django.urls import path

from apps.inventory.api import views as v

app_name = "admin-inventory"

urlpatterns = [
    path("overview/", v.OverviewView.as_view(), name="overview"),
    path("alerts/", v.AlertsView.as_view(), name="alerts"),
    path("settings/", v.SettingsView.as_view(), name="settings"),
    path("categories/", v.CategoryListView.as_view(), name="categories"),
    path("categories/<uuid:pk>/", v.CategoryDetailView.as_view(), name="category"),
    path("suppliers/", v.SupplierListView.as_view(), name="suppliers"),
    path("suppliers/<uuid:pk>/", v.SupplierDetailView.as_view(), name="supplier"),
    path("items/", v.ItemListView.as_view(), name="items"),
    path("items/options/", v.ItemOptionsView.as_view(), name="item-options"),
    path("items/<uuid:pk>/", v.ItemDetailView.as_view(), name="item"),
    path("batches/", v.BatchListView.as_view(), name="batches"),
    path("batches/<uuid:pk>/", v.BatchDetailView.as_view(), name="batch"),
    path("batches/<uuid:pk>/<str:action>/", v.BatchActionView.as_view(), name="batch-action"),
    path("usage/", v.UsageView.as_view(), name="usage"),
    path("waste/", v.WasteView.as_view(), name="waste"),
    path("transactions/", v.TransactionListView.as_view(), name="transactions"),
    path("transactions/<uuid:pk>/void/", v.TransactionVoidView.as_view(), name="transaction-void"),
    path("movements/", v.MovementListView.as_view(), name="movements"),
    path("stocktakes/", v.StocktakeListView.as_view(), name="stocktakes"),
    path("stocktakes/<uuid:pk>/", v.StocktakeDetailView.as_view(), name="stocktake"),
    path(
        "stocktakes/<uuid:pk>/<str:action>/",
        v.StocktakeActionView.as_view(),
        name="stocktake-action",
    ),
    path("reports/summary/", v.ReportSummaryView.as_view(), name="report-summary"),
    path("reports/batches/", v.BatchReportView.as_view(), name="report-batches"),
]
