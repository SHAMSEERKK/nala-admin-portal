from django.urls import path

from apps.branches import views

app_name = "admin-branches"

urlpatterns = [
    path("", views.AccessibleBranchListView.as_view(), name="list"),
]
