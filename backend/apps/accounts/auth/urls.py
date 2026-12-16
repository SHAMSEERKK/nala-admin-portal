from django.urls import path

from apps.accounts.auth import views

app_name = "admin-auth"

urlpatterns = [
    path("csrf/", views.AdminCsrfView.as_view(), name="csrf"),
    path("login/", views.AdminLoginView.as_view(), name="login"),
    path("refresh/", views.AdminRefreshView.as_view(), name="refresh"),
    path("logout/", views.AdminLogoutView.as_view(), name="logout"),
    path("me/", views.AdminMeView.as_view(), name="me"),
    path("password/", views.AdminPasswordView.as_view(), name="password"),
]
