from django.urls import path

from apps.dashboard import views

app_name = "admin-dashboard"

urlpatterns = [
    path("summary/", views.DashboardSummaryView.as_view(), name="summary"),
]
