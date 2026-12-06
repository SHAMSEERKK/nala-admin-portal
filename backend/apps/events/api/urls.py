from django.urls import path

from apps.events.api import public
from apps.events.api import views as v

app_name = "admin-events"

urlpatterns = [
    path("", v.EventListView.as_view(), name="events"),
    path("bookings/", v.BookingListView.as_view(), name="bookings"),
    path("bookings/<uuid:pk>/", v.BookingDetailView.as_view(), name="booking"),
    path("<uuid:pk>/", v.EventDetailView.as_view(), name="event"),
    path("<uuid:pk>/status/", v.EventStatusView.as_view(), name="event-status"),
    path("<uuid:pk>/image/", v.EventImageView.as_view(), name="event-image"),
    path("<uuid:pk>/bookings/", v.EventBookingListView.as_view(), name="event-bookings"),
]

public_urlpatterns = [
    path("branches/<str:branch>/events/", public.PublicEventListView.as_view(), name="events"),
    path(
        "branches/<str:branch>/events/<slug:slug>/",
        public.PublicEventDetailView.as_view(),
        name="event",
    ),
    path(
        "branches/<str:branch>/events/<slug:slug>/bookings/",
        public.PublicEventBookingView.as_view(),
        name="event-bookings",
    ),
]
