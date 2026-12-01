from django.urls import path

from apps.branches import views

app_name = "admin-branches"

urlpatterns = [
    path("", views.AccessibleBranchListView.as_view(), name="list"),
    # the selected branch (X-Branch-ID): its contact profile
    path("current/profile/", views.BranchProfileView.as_view(), name="profile"),
]
