from django.conf import settings
from django.contrib import admin
from django.urls import include, path
from drf_spectacular.views import SpectacularAPIView, SpectacularSwaggerView

from apps.core.views import HealthView
from apps.dining.api.urls import public_urlpatterns as dining_public

# API layout:
#   /api/v1/admin/...   Admin Portal (staff only; see apps.accounts.permissions)
#   /api/v1/public/...  customer web app (anonymous + customers)   - later phases
admin_api_v1 = [
    path("auth/", include("apps.accounts.auth.urls")),
    path("branches/", include("apps.branches.urls")),
    # Branch-scoped endpoints (require X-Branch-ID; see apps.branches.context):
    path("dashboard/", include("apps.dashboard.urls")),
    path("dining/", include("apps.dining.api.urls")),
    path("inventory/", include("apps.inventory.api.urls")),
]

public_api_v1 = [
    path("", include((dining_public, "public-dining"))),
]

urlpatterns = [
    path("api/health/", HealthView.as_view(), name="health"),
    path("api/v1/admin/", include(admin_api_v1)),
    path("api/v1/public/", include(public_api_v1)),
    path("api/schema/", SpectacularAPIView.as_view(api_version="v1"), name="schema"),
    path("api/docs/", SpectacularSwaggerView.as_view(url_name="schema"), name="swagger-ui"),
    path(f"{settings.DJANGO_ADMIN_URL}", admin.site.urls),
]
