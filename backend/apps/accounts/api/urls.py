from django.urls import path

from apps.accounts.api import views as v

app_name = "admin-staff"

urlpatterns = [
    path("permissions/", v.PermissionCatalogueView.as_view(), name="permissions"),
    path("roles/", v.RoleListView.as_view(), name="roles"),
    path("roles/<uuid:pk>/", v.RoleDetailView.as_view(), name="role"),
    path("staff/", v.StaffListView.as_view(), name="staff"),
    path("staff/options/", v.StaffOptionsView.as_view(), name="staff-options"),
    path("staff/<uuid:pk>/", v.StaffDetailView.as_view(), name="staff-member"),
    path("staff/<uuid:pk>/access/", v.StaffAccessView.as_view(), name="staff-access"),
    path("staff/<uuid:pk>/activate/", v.StaffActiveView.as_view(), name="staff-activate"),
    path(
        "staff/<uuid:pk>/deactivate/",
        v.StaffActiveView.as_view(active=False),
        name="staff-deactivate",
    ),
    path(
        "staff/<uuid:pk>/reset-password/",
        v.StaffResetPasswordView.as_view(),
        name="staff-reset-password",
    ),
]
