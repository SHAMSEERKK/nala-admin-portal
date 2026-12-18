from django.conf import settings
from django.contrib import admin
from django.urls import include, path, re_path
from django.views.static import serve
from drf_spectacular.views import SpectacularAPIView, SpectacularSwaggerView

from apps.core.audit_views import AuditLogView
from apps.core.views import HealthView
from apps.dining.api.urls import public_urlpatterns as dining_public
from apps.events.api.urls import public_urlpatterns as events_public
from apps.orders.api.urls import public_urlpatterns as orders_public

# API layout:
#   /api/v1/admin/...   Admin Portal (staff only; see apps.accounts.permissions)
#   /api/v1/public/...  customer web app (anonymous + customers)   - later phases
admin_api_v1 = [
    path("auth/", include("apps.accounts.auth.urls")),
    path("branches/", include("apps.branches.urls")),
    path("", include("apps.accounts.api.urls")),  # permissions/, roles/, staff/
    # Branch-scoped endpoints (require X-Branch-ID; see apps.branches.context):
    path("dashboard/", include("apps.dashboard.urls")),
    path("dining/", include("apps.dining.api.urls")),
    path("menu/", include("apps.menu.api.urls")),
    path("orders/", include("apps.orders.api.urls")),
    path("inventory/", include("apps.inventory.api.urls")),
    path("events/", include("apps.events.api.urls")),
    path("audit-logs/", AuditLogView.as_view(), name="audit-logs"),
]

public_api_v1 = [
    path("", include((dining_public, "public-dining"))),
    path("", include((orders_public, "public-orders"))),
    path("", include((events_public, "public-events"))),
]

urlpatterns = [
    path("api/health/", HealthView.as_view(), name="health"),
    path("api/v1/admin/", include(admin_api_v1)),
    path("api/v1/public/", include(public_api_v1)),
    path("api/schema/", SpectacularAPIView.as_view(api_version="v1"), name="schema"),
    path("api/docs/", SpectacularSwaggerView.as_view(url_name="schema"), name="swagger-ui"),
    path(f"{settings.DJANGO_ADMIN_URL}", admin.site.urls),
]

# Uploaded menu photos. Served by Django in development only; in production put MEDIA_ROOT
# behind the web server or object storage (S3 etc.).
if settings.DEBUG:
    urlpatterns += [
        re_path(r"^media/(?P<path>.*)$", serve, {"document_root": settings.MEDIA_ROOT}),
    ]
