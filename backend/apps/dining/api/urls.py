from django.urls import path

from apps.dining.api import public
from apps.dining.api import views as v

app_name = "admin-dining"

urlpatterns = [
    path("stats/", v.StatsView.as_view(), name="stats"),
    path("timeline/", v.TimelineView.as_view(), name="timeline"),
    path("slots/", v.SlotsView.as_view(), name="slots"),
    path("slot-overview/", v.SlotOverviewView.as_view(), name="slot-overview"),
    path("availability/", v.AvailabilityView.as_view(), name="availability"),
    path("availability/tables/", v.TableAvailabilityView.as_view(), name="table-availability"),
    path("schedule/day/", v.ScheduleDayView.as_view(), name="schedule-day"),
    path("calendar/", v.CalendarView.as_view(), name="calendar"),
    path("calendar/day/", v.CalendarDayView.as_view(), name="calendar-day"),
    path("calendar/overrides/", v.OverrideView.as_view(), name="calendar-overrides"),
    path("closures/", v.ClosureListView.as_view(), name="closures"),
    path("closures/<uuid:pk>/cancel/", v.ClosureCancelView.as_view(), name="closure-cancel"),
    path("booking-rules/", v.BookingRuleListView.as_view(), name="booking-rules"),
    path("booking-rules/<int:pk>/", v.BookingRuleDetailView.as_view(), name="booking-rule"),
    path("settings/preview/", v.SettingsPreviewView.as_view(), name="settings-preview"),
    path("sections/", v.SectionListView.as_view(), name="sections"),
    path("sections/<uuid:pk>/", v.SectionDetailView.as_view(), name="section"),
    path("tables/", v.TableListView.as_view(), name="tables"),
    path("tables/layout/", v.TableLayoutView.as_view(), name="table-layout"),
    path("tables/<uuid:pk>/", v.TableDetailView.as_view(), name="table"),
    path("tables/<uuid:pk>/<str:action>/", v.TableActionView.as_view(), name="table-action"),
    path("combinations/", v.CombinationListView.as_view(), name="combinations"),
    path("combinations/<uuid:pk>/", v.CombinationDetailView.as_view(), name="combination"),
    path("settings/", v.BookingSettingsView.as_view(), name="settings"),
    path("hours/", v.WeeklyHoursView.as_view(), name="hours"),
    path("special-days/", v.SpecialDayListView.as_view(), name="special-days"),
    path("special-days/<int:pk>/", v.SpecialDayDetailView.as_view(), name="special-day"),
    path("blocks/", v.BlockListView.as_view(), name="blocks"),
    path("blocks/<uuid:pk>/cancel/", v.BlockCancelView.as_view(), name="block-cancel"),
    path("reservations/", v.ReservationListView.as_view(), name="reservations"),
    path("reservations/<uuid:pk>/", v.ReservationDetailView.as_view(), name="reservation"),
    path(
        "reservations/<uuid:pk>/<str:action>/",
        v.ReservationActionView.as_view(),
        name="reservation-action",
    ),
]

public_urlpatterns = [
    path("branches/", public.PublicBranchListView.as_view(), name="branches"),
    path("branches/<str:branch>/", public.PublicBranchDetailView.as_view(), name="branch"),
    path(
        "branches/<str:branch>/availability/",
        public.PublicAvailabilityView.as_view(),
        name="availability",
    ),
    path("branches/<str:branch>/holds/", public.PublicHoldCreateView.as_view(), name="holds"),
    path(
        "holds/<uuid:hold_id>/confirm/", public.PublicHoldConfirmView.as_view(), name="hold-confirm"
    ),
    path(
        "holds/<uuid:hold_id>/release/", public.PublicHoldReleaseView.as_view(), name="hold-release"
    ),
]
