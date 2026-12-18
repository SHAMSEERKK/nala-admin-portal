from django.urls import path

from apps.orders.api import public
from apps.orders.api import views as v

app_name = "admin-orders"

urlpatterns = [
    path("", v.OrderListView.as_view(), name="list"),
    path("settings/", v.OrderSettingsView.as_view(), name="settings"),
    path("summary/", v.OrderSummaryView.as_view(), name="summary"),
    path("offers/", v.OfferListView.as_view(), name="offers"),
    path("offers/<uuid:pk>/", v.OfferDetailView.as_view(), name="offer"),
    path("<uuid:pk>/", v.OrderDetailView.as_view(), name="detail"),
    path("<uuid:pk>/status/", v.OrderStatusView.as_view(), name="status"),
    path("<uuid:pk>/resend-confirmation/", v.ResendConfirmationView.as_view(), name="resend"),
    path("<uuid:pk>/revoke-tracking/", v.RevokeTrackingView.as_view(), name="revoke-tracking"),
]

#: Mounted under /api/v1/public/ (see config/urls.py).
public_urlpatterns = [
    path("branches/<str:branch>/menu/", public.PublicMenuView.as_view(), name="menu"),
    path("branches/<str:branch>/orders/", public.PublicOrderCreateView.as_view(), name="orders"),
    path(
        "branches/<str:branch>/delivery-check/",
        public.PublicDeliveryCheckView.as_view(),
        name="delivery-check",
    ),
    path("track/", public.PublicOrderTrackView.as_view(), name="track"),
    path("payments/stripe/webhook/", public.StripeWebhookView.as_view(), name="stripe-webhook"),
]
