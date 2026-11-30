"""Admin dining API (branch-scoped: every view requires X-Branch-ID).

Layers on every request: authentication (JWT) -> admin portal access -> action
permission (dining.*) -> branch access (BranchScopedMixin). Views stay thin: validate,
call a service, serialize.
"""

from datetime import date, datetime, time, timedelta

from django.db.models import Count, Prefetch, Q, TimeField
from django.db.models.functions import Cast, Trunc
from django.shortcuts import get_object_or_404
from django.utils.dateparse import parse_date, parse_datetime
from rest_framework import status
from rest_framework.exceptions import ValidationError
from rest_framework.pagination import PageNumberPagination
from rest_framework.response import Response
from rest_framework.views import APIView

from apps.accounts.permissions import HasActionPermission
from apps.branches.context import BranchScopedMixin
from apps.core.models import AuditLog
from apps.dining.api import serializers as s
from apps.dining.models import (
    EXPIRING_STATUSES,
    BookingRule,
    Reservation,
    ReservationStatus,
    ReservationTable,
    RestaurantTable,
    ScheduleClosure,
    SpecialOperatingDay,
    TableBlock,
    TableCombination,
    TableCombinationItem,
    TableSection,
)
from apps.dining.services import management as mgmt
from apps.dining.services import overview
from apps.dining.services import reservations as res_svc
from apps.dining.services import schedule_admin as sched_admin
from apps.dining.services.allocation import AllocationRequest, allocate, validate_manual_tables
from apps.dining.services.alternatives import suggest
from apps.dining.services.availability import build_snapshot
from apps.dining.services.schedule import (
    branch_tz,
    get_settings,
    local_datetime,
    locate,
    now,
    periods_for,
    resolve_day,
)
from apps.dining.services.slots import generate_slots, preview_candidates

P = "dining."


class Pagination(PageNumberPagination):
    page_size = 25
    page_size_query_param = "page_size"
    max_page_size = 100


class DiningView(BranchScopedMixin, APIView):
    permission_classes = [HasActionPermission]
    required_permissions: dict = {}

    @property
    def branch(self):
        return self.request.branch

    def ctx(self) -> dict:
        return {"branch": self.branch, "request": self.request}

    def validated(self, serializer_class, data=None, **kwargs):
        payload = self.request.data if data is None else data
        ser = serializer_class(data=payload, context=self.ctx(), **kwargs)
        ser.is_valid(raise_exception=True)
        return ser.validated_data

    def paginate(self, items, serialize):
        paginator = Pagination()
        page = paginator.paginate_queryset(items, self.request, view=self)
        return paginator.get_paginated_response(serialize(page))


# --- query param helpers -------------------------------------------------------------------


def q_date(request, name: str, default: date | None = None) -> date:
    raw = request.query_params.get(name)
    if not raw:
        if default is None:
            raise ValidationError({name: "This parameter is required (YYYY-MM-DD)."})
        return default
    value = parse_date(raw)
    if value is None:
        raise ValidationError({name: "Use the format YYYY-MM-DD."})
    return value


def q_datetime(request, name: str) -> datetime | None:
    raw = request.query_params.get(name)
    if not raw:
        return None
    value = parse_datetime(raw.replace(" ", "+"))
    if value is None or value.tzinfo is None:
        raise ValidationError({name: "Use an ISO 8601 date-time with a UTC offset."})
    return value


def q_time(request, name: str) -> time | None:
    raw = request.query_params.get(name)
    if not raw:
        return None
    try:
        return time.fromisoformat(raw)
    except ValueError as exc:
        raise ValidationError({name: "Use HH:MM."}) from exc


def q_int(request, name: str, default: int | None = None, lo: int = 0, hi: int = 1000):
    raw = request.query_params.get(name)
    if raw in (None, ""):
        return default
    try:
        value = int(raw)
    except ValueError:
        raise ValidationError({name: "Must be a whole number."}) from None
    if not lo <= value <= hi:
        raise ValidationError({name: f"Must be between {lo} and {hi}."})
    return value


def q_bool(request, name: str) -> bool | None:
    raw = request.query_params.get(name)
    if raw is None or raw == "":
        return None
    return raw.lower() in ("1", "true", "yes")


def branch_today(branch) -> date:
    return now().astimezone(branch_tz(branch)).date()


def resolve_tables(branch, ids) -> list[int]:
    found = dict(
        RestaurantTable.objects.filter(
            branch=branch, public_id__in=ids, archived_at__isnull=True
        ).values_list("public_id", "id")
    )
    if len(found) != len(set(ids)):
        raise ValidationError({"tables": "One or more tables were not found in this branch."})
    return [found[i] for i in ids]


def section_id_param(request, branch) -> int | None:
    if section := request.query_params.get("section"):
        return get_object_or_404(TableSection, branch=branch, public_id=section).id
    return None


# --- sections --------------------------------------------------------------------------


class SectionListView(DiningView):
    required_permissions = {"GET": P + "view_tables", "POST": P + "manage_tables"}

    def get(self, request):
        sections = TableSection.objects.filter(
            branch=self.branch, archived_at__isnull=True
        ).annotate(table_count=Count("tables", filter=Q(tables__archived_at__isnull=True)))
        return Response(s.SectionSerializer(sections, many=True).data)

    def post(self, request):
        data = self.validated(s.SectionSerializer)
        section = mgmt.save_section(self.branch, request.user, None, **data)
        return Response(s.SectionSerializer(section).data, status=status.HTTP_201_CREATED)


class SectionDetailView(DiningView):
    required_permissions = {"PATCH": P + "manage_tables", "DELETE": P + "manage_tables"}

    def section(self, pk):
        return get_object_or_404(
            TableSection, branch=self.branch, public_id=pk, archived_at__isnull=True
        )

    def patch(self, request, pk):
        section = self.section(pk)
        data = self.validated(s.SectionSerializer, partial=True)
        section = mgmt.save_section(self.branch, request.user, section, **data)
        return Response(s.SectionSerializer(section).data)

    def delete(self, request, pk):
        mgmt.archive_section(self.branch, request.user, self.section(pk))
        return Response(status=status.HTTP_204_NO_CONTENT)


# --- tables ----------------------------------------------------------------------------


def _state_payload(st: overview.TableState) -> dict:
    block = st.block
    return {
        "state": st.state,
        "overrun": st.overrun,
        "release_at": st.release_at.isoformat() if st.release_at else None,
        "free_until": st.free_until.isoformat() if st.free_until else None,
        "next_conflict": st.next_conflict,
        "cleaning_reservation": (
            s.ReservationBriefSerializer(st.cleaning).data if st.cleaning else None
        ),
        "current_reservation": (
            s.ReservationBriefSerializer(st.current).data if st.current else None
        ),
        "next_reservation": s.ReservationBriefSerializer(st.next).data if st.next else None,
        "block": (
            {
                "id": str(block.public_id),
                "reason": block.reason,
                "ends_at": block.ends_at.isoformat(),
            }
            if block
            else None
        ),
    }


TABLE_ORDERING = {
    "code": ("code",),
    "-code": ("-code",),
    "capacity": ("max_capacity", "code"),
    "-capacity": ("-max_capacity", "code"),
    "display_order": ("section__display_order", "display_order", "code"),
}


class TableListView(DiningView):
    required_permissions = {"GET": P + "view_tables", "POST": P + "manage_tables"}

    def get(self, request):
        at = q_datetime(request, "at") or now()
        qs = RestaurantTable.objects.filter(
            branch=self.branch, archived_at__isnull=True
        ).select_related("section")
        if search := request.query_params.get("search", "").strip():
            qs = qs.filter(Q(code__icontains=search) | Q(name__icontains=search))
        if section := request.query_params.get("section"):
            qs = qs.filter(section__public_id=section)
        if (cap := q_int(request, "min_capacity", lo=1, hi=200)) is not None:
            qs = qs.filter(max_capacity__gte=cap)
        if (active := q_bool(request, "active")) is not None:
            qs = qs.filter(is_active=active)
        if (online := q_bool(request, "online")) is not None:
            qs = qs.filter(online_booking_enabled=online)
        ordering = TABLE_ORDERING.get(request.query_params.get("ordering", "display_order"))
        if ordering is None:
            raise ValidationError({"ordering": f"Use one of: {', '.join(TABLE_ORDERING)}."})
        tables = list(qs.order_by(*ordering))

        states = overview.table_states(self.branch, at, tables=tables)
        wanted = request.query_params.get("state")
        rows = [t for t in tables if not wanted or states[t.id].state == wanted]
        return self.paginate(
            rows,
            lambda page: [
                {**s.TableBriefSerializer(t).data, **_state_payload(states[t.id])} for t in page
            ],
        )

    def post(self, request):
        data = self.validated(s.TableWriteSerializer)
        table = mgmt.save_table(self.branch, request.user, None, **data)
        return Response(s.TableBriefSerializer(table).data, status=status.HTTP_201_CREATED)


class TableDetailView(DiningView):
    required_permissions = {"GET": P + "view_tables", "PATCH": P + "manage_tables"}

    def table(self, pk):
        return get_object_or_404(
            RestaurantTable.objects.select_related("section"),
            branch=self.branch,
            public_id=pk,
            archived_at__isnull=True,
        )

    def get(self, request, pk):
        table = self.table(pk)
        at = q_datetime(request, "at") or now()
        st = overview.table_states(self.branch, at, tables=[table])[table.id]
        day = q_date(request, "date", branch_today(self.branch))
        history = (
            Reservation.objects.filter(table_assignments__table=table)
            .distinct()
            .order_by("-start_at")[:50]
        )
        upcoming = mgmt.upcoming_reservations_for_tables([table.id])[:20]
        combos = TableCombination.objects.filter(
            branch=self.branch, items__table=table
        ).prefetch_related(
            Prefetch("items", queryset=TableCombinationItem.objects.select_related("table"))
        )
        blocks = TableBlock.objects.filter(table=table).select_related("table", "created_by")[:30]
        activity = AuditLog.objects.filter(
            object_type="dining.restauranttable", object_id=str(table.public_id)
        ).select_related("actor")[:30]
        timeline = overview.timeline(self.branch, day)
        row = next((r for r in timeline["tables"] if r["id"] == str(table.public_id)), None)
        return Response(
            {
                **s.TableBriefSerializer(table).data,
                **_state_payload(st),
                "upcoming": s.ReservationBriefSerializer(upcoming, many=True).data,
                "history": s.ReservationBriefSerializer(history, many=True).data,
                "combinations": s.CombinationSerializer(combos, many=True).data,
                "blocks": s.BlockSerializer(blocks, many=True).data,
                "activity": [
                    {
                        "action": a.action,
                        "actor": a.actor.get_full_name() if a.actor else None,
                        "changes": a.changes,
                        "created_at": a.created_at.isoformat(),
                    }
                    for a in activity
                ],
                "day": {
                    "date": timeline["date"],
                    "window_start": timeline["window_start"],
                    "window_end": timeline["window_end"],
                    "now": timeline["now"],
                    "items": row["items"] if row else [],
                },
            }
        )

    def patch(self, request, pk):
        table = self.table(pk)
        data = self.validated(s.TableWriteSerializer, partial=True, instance=table)
        table = mgmt.save_table(self.branch, request.user, table, **data)
        return Response(s.TableBriefSerializer(table).data)


class TableActionView(DiningView):
    required_permissions = {"POST": P + "archive_tables"}

    def post(self, request, pk, action):
        table = get_object_or_404(
            RestaurantTable, branch=self.branch, public_id=pk, archived_at__isnull=True
        )
        if action == "activate":
            table = mgmt.set_table_active(self.branch, request.user, table, True)
        elif action == "deactivate":
            table = mgmt.set_table_active(self.branch, request.user, table, False)
        elif action == "archive":
            table = mgmt.archive_table(self.branch, request.user, table)
        else:
            raise ValidationError({"action": "Unknown action."})
        return Response(s.TableBriefSerializer(table).data)


class TableLayoutView(DiningView):
    required_permissions = {"PUT": P + "manage_tables"}

    def put(self, request):
        items = self.validated(
            s.LayoutItemSerializer, data=request.data.get("tables", []), many=True
        )
        mgmt.save_layout(self.branch, request.user, items)
        return Response(status=status.HTTP_204_NO_CONTENT)


# --- combinations ----------------------------------------------------------------------


def _combination_qs(branch):
    return TableCombination.objects.filter(branch=branch).prefetch_related(
        Prefetch("items", queryset=TableCombinationItem.objects.select_related("table"))
    )


class CombinationListView(DiningView):
    required_permissions = {"GET": P + "view_tables", "POST": P + "manage_combinations"}

    def get(self, request):
        return Response(s.CombinationSerializer(_combination_qs(self.branch), many=True).data)

    def post(self, request):
        data = dict(self.validated(s.CombinationWriteSerializer))
        tables = data.pop("tables")
        combo = mgmt.save_combination(self.branch, request.user, None, tables=tables, **data)
        return Response(
            s.CombinationSerializer(_combination_qs(self.branch).get(pk=combo.pk)).data,
            status=status.HTTP_201_CREATED,
        )


class CombinationDetailView(DiningView):
    required_permissions = {
        "PATCH": P + "manage_combinations",
        "DELETE": P + "manage_combinations",
    }

    def patch(self, request, pk):
        combo = get_object_or_404(TableCombination, branch=self.branch, public_id=pk)
        data = dict(self.validated(s.CombinationWriteSerializer, partial=True))
        tables = data.pop("tables", None)
        mgmt.save_combination(self.branch, request.user, combo, tables=tables, **data)
        return Response(s.CombinationSerializer(_combination_qs(self.branch).get(pk=combo.pk)).data)

    def delete(self, request, pk):
        combo = get_object_or_404(TableCombination, branch=self.branch, public_id=pk)
        mgmt.delete_combination(self.branch, request.user, combo)
        return Response(status=status.HTTP_204_NO_CONTENT)


# --- settings & hours ------------------------------------------------------------------


class BookingSettingsView(DiningView):
    required_permissions = {"GET": P + "view_tables", "PATCH": P + "manage_booking_settings"}

    def get(self, request):
        return Response(s.BookingSettingsSerializer(get_settings(self.branch)).data)

    def patch(self, request):
        data = self.validated(s.BookingSettingsSerializer, partial=True)
        settings = mgmt.update_settings(self.branch, request.user, **data)
        return Response(s.BookingSettingsSerializer(settings).data)


class WeeklyHoursView(DiningView):
    required_permissions = {"GET": P + "view_tables", "PUT": P + "manage_booking_settings"}

    def get(self, request):
        periods = self.branch.operating_periods.all()
        return Response({"periods": s.OperatingPeriodSerializer(periods, many=True).data})

    def put(self, request):
        data = self.validated(s.WeeklyHoursSerializer)
        periods, impact = sched_admin.save_weekly_hours(
            self.branch, request.user, data["periods"], dry_run=data["dry_run"]
        )
        if data["dry_run"]:
            return Response({"applied": False, **impact.as_dict()})
        return Response(
            {
                "applied": True,
                "periods": s.OperatingPeriodSerializer(periods, many=True).data,
                **impact.as_dict(),
            }
        )


class SpecialDayListView(DiningView):
    required_permissions = {"GET": P + "view_tables", "POST": P + "manage_booking_settings"}

    def get(self, request):
        days = SpecialOperatingDay.objects.filter(
            branch=self.branch, date__gte=branch_today(self.branch)
        )
        return Response(s.SpecialDaySerializer(days, many=True).data)

    def post(self, request):
        """Legacy single-date endpoint; goes through the same conflict-checked override
        service as the calendar (an extra period is added to the date's periods)."""
        data = self.validated(s.SpecialDaySerializer)
        day = data["date"]
        if data.get("is_closed"):
            action, periods = ("holiday" if data.get("kind") == "holiday" else "close"), []
        else:
            if not data.get("opens_at") or not data.get("closes_at"):
                raise ValidationError(
                    {"opens_at": "Give opening and closing times, or mark the day as closed."}
                )
            existing = SpecialOperatingDay.objects.filter(
                branch=self.branch, date=day, is_closed=False
            )
            periods = [{"opens_at": e.opens_at, "closes_at": e.closes_at} for e in existing]
            periods.append({"opens_at": data["opens_at"], "closes_at": data["closes_at"]})
            action = "special_hours"
        result = sched_admin.apply_override(
            self.branch,
            request.user,
            action=action,
            scope="date",
            dates=[day],
            periods=periods,
            note=data.get("note", ""),
        )
        created = SpecialOperatingDay.objects.filter(branch=self.branch, date=day).last()
        return Response(
            {**s.SpecialDaySerializer(created).data, "affected_reservations": 0, **result},
            status=status.HTTP_201_CREATED,
        )


class SpecialDayDetailView(DiningView):
    required_permissions = {"DELETE": P + "manage_booking_settings"}

    def delete(self, request, pk):
        get_object_or_404(SpecialOperatingDay, branch=self.branch, pk=pk).delete()
        return Response(status=status.HTTP_204_NO_CONTENT)


# --- blocks ----------------------------------------------------------------------------


class BlockListView(DiningView):
    required_permissions = {"GET": P + "view_tables", "POST": P + "manage_blocks"}

    def get(self, request):
        qs = TableBlock.objects.filter(branch=self.branch).select_related("table", "created_by")
        if table := request.query_params.get("table"):
            qs = qs.filter(table__public_id=table)
        if q_bool(request, "active"):
            qs = qs.filter(cancelled_at__isnull=True, ends_at__gt=now())
        return self.paginate(
            qs.order_by("-starts_at"), lambda page: s.BlockSerializer(page, many=True).data
        )

    def post(self, request):
        data = self.validated(s.BlockWriteSerializer)
        block = mgmt.create_block(self.branch, request.user, **data)
        return Response(s.BlockSerializer(block).data, status=status.HTTP_201_CREATED)


class BlockCancelView(DiningView):
    required_permissions = {"POST": P + "manage_blocks"}

    def post(self, request, pk):
        block = get_object_or_404(TableBlock, branch=self.branch, public_id=pk)
        return Response(s.BlockSerializer(mgmt.cancel_block(self.branch, request.user, block)).data)


# --- availability ------------------------------------------------------------------------


class SlotsView(DiningView):
    required_permissions = {"GET": P + "view_reservations"}

    def get(self, request):
        day = q_date(request, "date")
        guests = q_int(request, "guests", lo=1, hi=200)
        if guests is None:
            raise ValidationError({"guests": "This parameter is required."})
        return Response(
            generate_slots(
                self.branch,
                day,
                guests,
                online=False,
                section_id=section_id_param(request, self.branch),
                duration_minutes=q_int(request, "duration_minutes", lo=5, hi=720),
                walk_in=bool(q_bool(request, "walk_in")),
                exclude_reservation=(
                    get_object_or_404(
                        Reservation,
                        branch=self.branch,
                        public_id=request.query_params["exclude_reservation"],
                    ).id
                    if request.query_params.get("exclude_reservation")
                    else None
                ),
            )
        )


LIVE_STATUSES = [
    ReservationStatus.CONFIRMED,
    ReservationStatus.CHECKED_IN,
    ReservationStatus.PENDING_APPROVAL,
    ReservationStatus.HELD,
    ReservationStatus.COMPLETED,
]


class SlotOverviewView(DiningView):
    """Dining spec dashboard: per slot booked / total seats, status OPEN / FULL / OVERBOOKED."""

    required_permissions = {"GET": P + "view_reservations"}

    def get(self, request):
        day = q_date(request, "date", branch_today(self.branch))
        settings = get_settings(self.branch)
        interval = timedelta(minutes=settings.slot_interval_minutes)
        duration = timedelta(minutes=settings.dining_duration_minutes)
        total_seats = sum(
            RestaurantTable.objects.filter(
                branch=self.branch, archived_at__isnull=True, is_active=True
            ).values_list("max_capacity", flat=True)
        )
        periods = periods_for(self.branch, day)
        current = now()
        live = [
            r
            for r in Reservation.objects.filter(
                branch=self.branch, service_date=day, status__in=LIVE_STATUSES
            )
            if not (
                r.status in EXPIRING_STATUSES and r.hold_expires_at and r.hold_expires_at <= current
            )
        ]
        slots = []
        for period in periods:
            t = period.starts_at
            while t + duration <= period.ends_at:
                covering = [r for r in live if r.start_at <= t < r.end_at]
                booked = sum(r.guest_count for r in covering)
                if any(r.overbooked for r in covering) or booked > total_seats:
                    slot_status = "overbooked"
                elif total_seats and booked >= total_seats:
                    slot_status = "full"
                else:
                    slot_status = "open"
                slots.append(
                    {
                        "start_at": t.isoformat(),
                        "end_at": (t + interval).isoformat(),
                        "booked_guests": booked,
                        "total_seats": total_seats,
                        "reservations": len(covering),
                        "status": slot_status,
                        "passed": t + interval <= current,
                    }
                )
                t += interval
        return Response(
            {
                "date": day.isoformat(),
                "closed": not periods,
                "total_seats": total_seats,
                "slot_interval_minutes": settings.slot_interval_minutes,
                "slots": slots,
            }
        )


class TableAvailabilityView(DiningView):
    """Which tables / combinations are free for a time (feeds manual table selection),
    why the others can't be used, and what automatic allocation would pick."""

    required_permissions = {"GET": P + "view_reservations"}
    #: How far past the requested end to look for each table's next booking.
    UPCOMING_LOOKAHEAD = timedelta(hours=6)

    def get(self, request):
        start = q_datetime(request, "start_at")
        if start is None:
            raise ValidationError({"start_at": "This parameter is required."})
        branch = self.branch
        settings = get_settings(branch)
        tz = branch_tz(branch)
        found = locate(branch, start)
        config = found[1].config if found else None
        default_duration = config.default_duration if config else settings.dining_duration_minutes
        buffer_minutes = config.buffer if config else settings.cleaning_buffer_minutes
        duration = q_int(request, "duration_minutes", default_duration, 5, 720)
        end = start + timedelta(minutes=duration)
        guests = q_int(request, "guests", 1, 1, 200)
        exclude = None
        if res_id := request.query_params.get("exclude_reservation"):
            exclude = get_object_or_404(Reservation, branch=branch, public_id=res_id).id
        snap = build_snapshot(
            branch,
            start,
            end + self.UPCOMING_LOOKAHEAD,
            buffer=timedelta(minutes=buffer_minutes),
        )
        busy_res_ids = {b.reservation_id for v in snap.busy.values() for b in v if b.reservation_id}
        refs = dict(Reservation.objects.filter(id__in=busy_res_ids).values_list("id", "reference"))
        block_ids = {b.block_id for v in snap.busy.values() for b in v if b.block_id}
        block_reasons = {
            b.id: b.get_reason_display() for b in TableBlock.objects.filter(id__in=block_ids)
        }

        def hhmm(dt):
            return f"{dt.astimezone(tz):%H:%M}"

        def table_info(t):
            fits = t.min_capacity <= guests <= t.max_capacity
            conflicts = snap.conflicts(t.id, start, end, exclude)
            reason = None
            if conflicts:
                c = min(conflicts, key=lambda b: b.starts_at)
                if c.kind == "block":
                    reason = f"Blocked: {block_reasons.get(c.block_id, 'unavailable')}"
                else:
                    reason = (
                        f"Booked {hhmm(c.starts_at)}-{hhmm(c.ends_at)} "
                        f"({refs.get(c.reservation_id, 'reservation')}, incl. cleaning)"
                    )
            elif guests > t.max_capacity:
                reason = f"Too small: seats up to {t.max_capacity}"
            elif guests < t.min_capacity:
                reason = f"Needs at least {t.min_capacity} guests"
            nxt = min(
                (
                    b
                    for b in snap.busy.get(t.id, [])
                    if b.kind == "reservation"
                    and b.starts_at >= end
                    and b.reservation_id != exclude
                ),
                key=lambda b: b.starts_at,
                default=None,
            )
            return {
                "id": str(t.public_id),
                "code": t.code,
                "name": t.name,
                "section": t.section.name,
                "min_capacity": t.min_capacity,
                "max_capacity": t.max_capacity,
                "fits": fits,
                "free": not conflicts,
                "reason": reason,
                "next_booking": (
                    {
                        "reference": refs.get(nxt.reservation_id),
                        "start_at": nxt.starts_at.isoformat(),
                    }
                    if nxt
                    else None
                ),
            }

        tables = sorted(
            snap.tables.values(), key=lambda t: (t.section.display_order, t.display_order, t.code)
        )
        combos = []
        for combo in snap.combinations:
            ids = snap.combination_members.get(combo.id, [])
            if not ids or any(i not in snap.tables for i in ids):
                continue
            _, error = validate_manual_tables(snap, ids, guests)
            busy = [snap.tables[i].code for i in ids if not snap.is_free(i, start, end, exclude)]
            combos.append(
                {
                    "id": str(combo.public_id),
                    "name": combo.name,
                    "capacity": combo.capacity,
                    "tables": [str(snap.tables[i].public_id) for i in ids],
                    "fits": error is None,
                    "free": not busy,
                    "reason": (f"{', '.join(busy)} not free" if busy else error),
                }
            )
        suggestion = allocate(
            snap,
            AllocationRequest(
                guests=guests,
                start=start,
                end=end,
                strategy=settings.allocation_strategy,
                combinations_enabled=settings.combinations_enabled,
                exclude_reservation=exclude,
            ),
        )
        return Response(
            {
                "start_at": start.isoformat(),
                "end_at": end.isoformat(),
                "release_at": (
                    end + timedelta(minutes=settings.cleaning_buffer_minutes)
                ).isoformat(),
                "allocation_strategy": settings.allocation_strategy,
                "suggested": (
                    {
                        "tables": [str(snap.tables[i].public_id) for i in suggestion.table_ids],
                        "codes": [snap.tables[i].code for i in suggestion.table_ids],
                        "capacity": suggestion.capacity,
                        "combination": (
                            suggestion.combination.name if suggestion.combination else None
                        ),
                    }
                    if suggestion
                    else None
                ),
                "tables": [table_info(t) for t in tables],
                "combinations": combos,
            }
        )


# --- reservations ------------------------------------------------------------------------


def reservation_qs(branch):
    return (
        Reservation.objects.filter(branch=branch)
        .select_related("combination", "seating_preference", "created_by")
        .prefetch_related(
            Prefetch(
                "table_assignments",
                queryset=ReservationTable.objects.filter(is_active=True).select_related("table"),
                to_attr="active_assignments",
            )
        )
    )


RES_ORDERING = {
    "start_at": ("start_at",),
    "-start_at": ("-start_at",),
    "-created_at": ("-created_at",),
}


class ReservationListView(DiningView):
    def get_required_permissions(self, request):
        if request.method == "POST":
            perms = [P + "create_reservations"]
            if request.data.get("allow_overbook"):
                perms.append(P + "confirm_reservations")
            return perms
        return [P + "view_reservations"]

    def get(self, request):
        qs = reservation_qs(self.branch)
        if request.query_params.get("date_from"):
            qs = qs.filter(service_date__gte=q_date(request, "date_from"))
        if request.query_params.get("date_to"):
            qs = qs.filter(service_date__lte=q_date(request, "date_to"))
        if statuses := request.query_params.get("status"):
            wanted = [x for x in statuses.split(",") if x]
            unknown = set(wanted) - set(ReservationStatus.values)
            if unknown:
                raise ValidationError({"status": f"Unknown status: {', '.join(sorted(unknown))}."})
            qs = qs.filter(status__in=wanted)
        if source := request.query_params.get("source"):
            qs = qs.filter(source__in=source.split(","))
        if (gmin := q_int(request, "guests_min", lo=1, hi=200)) is not None:
            qs = qs.filter(guest_count__gte=gmin)
        if (gmax := q_int(request, "guests_max", lo=1, hi=200)) is not None:
            qs = qs.filter(guest_count__lte=gmax)
        time_from = q_time(request, "time_from")
        time_to = q_time(request, "time_to")
        if time_from or time_to:
            # Local (branch) time-of-day window, e.g. dinner 18:00-22:00.
            local_start = Trunc("start_at", "minute", tzinfo=branch_tz(self.branch))
            qs = qs.annotate(local_start_time=Cast(local_start, TimeField()))
            if time_from:
                qs = qs.filter(local_start_time__gte=time_from)
            if time_to:
                qs = qs.filter(local_start_time__lt=time_to)
        if q_bool(request, "overbooked"):
            qs = qs.filter(overbooked=True)
        if table := request.query_params.get("table"):
            qs = qs.filter(
                table_assignments__table__public_id=table, table_assignments__is_active=True
            )
        if search := request.query_params.get("search", "").strip():
            qs = qs.filter(
                Q(reference__icontains=search)
                | Q(customer_name__icontains=search)
                | Q(customer_phone__icontains=search)
                | Q(customer_email__icontains=search)
            )
        ordering = RES_ORDERING.get(request.query_params.get("ordering", "start_at"))
        if ordering is None:
            raise ValidationError({"ordering": f"Use one of: {', '.join(RES_ORDERING)}."})
        return self.paginate(
            qs.distinct().order_by(*ordering),
            lambda page: s.ReservationSerializer(page, many=True).data,
        )

    def post(self, request):
        data = self.validated(s.ReservationCreateSerializer)
        table_ids = resolve_tables(self.branch, data["tables"]) if data.get("tables") else None
        res, created = res_svc.create_reservation(
            self.branch,
            guests=data["guest_count"],
            start=data.get("start_at"),
            source=data["source"],
            actor=request.user,
            duration_minutes=data.get("duration_minutes"),
            customer_name=data.get("customer_name"),
            customer_phone=data.get("customer_phone"),
            customer_email=data.get("customer_email"),
            special_requests=data.get("special_requests", ""),
            internal_notes=data.get("internal_notes", ""),
            section=data.get("section"),
            table_ids=table_ids,
            idempotency_key=request.headers.get("Idempotency-Key") or None,
            allow_overbook=data.get("allow_overbook", False),
            seat_now=data.get("seat_now", False),
        )
        return Response(
            s.ReservationDetailSerializer(reservation_qs(self.branch).get(pk=res.pk)).data,
            status=status.HTTP_201_CREATED if created else status.HTTP_200_OK,
        )


class ReservationDetailView(DiningView):
    required_permissions = {"GET": P + "view_reservations", "PATCH": P + "create_reservations"}

    def get(self, request, pk):
        res = get_object_or_404(
            reservation_qs(self.branch).prefetch_related("events__actor"), public_id=pk
        )
        return Response(s.ReservationDetailSerializer(res).data)

    def patch(self, request, pk):
        res = get_object_or_404(Reservation, branch=self.branch, public_id=pk)
        data = self.validated(s.ReservationUpdateSerializer, partial=True)
        res_svc.update_details(res, request.user, **data)
        return Response(
            s.ReservationDetailSerializer(reservation_qs(self.branch).get(pk=res.pk)).data
        )


ACTION_PERMS = {
    "confirm": "confirm_reservations",
    "reject": "confirm_reservations",
    "check-in": "confirm_reservations",
    "complete": "confirm_reservations",
    "cleaning-done": "confirm_reservations",
    "extend": "reschedule_reservations",
    "cancel": "cancel_reservations",
    "no-show": "cancel_reservations",
    "reassign": "reassign_reservations",
    "reschedule": "reschedule_reservations",
}


class ReservationActionView(DiningView):
    def get_required_permissions(self, request):
        perm = ACTION_PERMS.get(self.kwargs.get("action"))
        return [P + perm] if perm else [P + "unknown_action"]

    def post(self, request, pk, action):
        res = get_object_or_404(Reservation, branch=self.branch, public_id=pk)
        user = request.user
        if action == "confirm":
            res_svc.confirm(res, user)
        elif action == "reject":
            res_svc.reject(res, user, self.validated(s.ReasonSerializer)["reason"])
        elif action == "cancel":
            res_svc.cancel(res, user, self.validated(s.ReasonSerializer)["reason"])
        elif action == "check-in":
            res_svc.check_in(res, user)
        elif action == "complete":
            res_svc.complete(res, user)
        elif action == "cleaning-done":
            res_svc.mark_cleaned(res, user)
        elif action == "extend":
            res_svc.extend(res, user, self.validated(s.ExtendSerializer)["minutes"])
        elif action == "no-show":
            res_svc.mark_no_show(res, user)
        elif action == "reassign":
            data = self.validated(s.ReassignSerializer)
            res_svc.reassign(res, user, resolve_tables(self.branch, data["tables"]))
        elif action == "reschedule":
            data = self.validated(s.RescheduleSerializer)
            start = data["start_at"]
            if data.get("end_at"):
                end = data["end_at"]
            else:
                current_minutes = int((res.end_at - res.start_at).total_seconds() // 60)
                end = start + timedelta(minutes=data.get("duration_minutes") or current_minutes)
            tables = data.get("tables")
            res_svc.reschedule(
                res,
                user,
                start=start,
                end=end,
                guests=data.get("guest_count"),
                section=data.get("section"),
                table_ids=resolve_tables(self.branch, tables) if tables else None,
            )
        else:
            raise ValidationError({"action": "Unknown action."})
        return Response(
            s.ReservationDetailSerializer(reservation_qs(self.branch).get(pk=res.pk)).data
        )


# --- timeline & stats ----------------------------------------------------------------------


class TimelineView(DiningView):
    required_permissions = {"GET": P + "view_reservations"}

    def get(self, request):
        day = q_date(request, "date", branch_today(self.branch))
        data = overview.timeline(
            self.branch,
            day,
            section_id=section_id_param(request, self.branch),
            min_capacity=q_int(request, "min_capacity", lo=1, hi=200),
        )
        unassigned = reservation_qs(self.branch).filter(
            service_date=day,
            overbooked=True,
            status__in=[ReservationStatus.CONFIRMED, ReservationStatus.CHECKED_IN],
        )
        data["unassigned"] = s.ReservationSerializer(unassigned, many=True).data
        return Response(data)


class StatsView(DiningView):
    required_permissions = {"GET": P + "view_tables"}

    def get(self, request):
        return Response(overview.summary(self.branch, q_datetime(request, "at")))


# --- schedule administration ----------------------------------------------------------------

SCHEDULE_READ = P + "view_tables"
SCHEDULE_WRITE = P + "manage_booking_settings"


def _periods_input(items) -> list[dict]:
    return [{"opens_at": p["opens_at"], "closes_at": p["closes_at"]} for p in items or []]


class ScheduleDayView(DiningView):
    """Effective schedule for one date (resolver output: periods, closures, rules)."""

    required_permissions = {"GET": P + "view_reservations"}

    def get(self, request):
        day = q_date(request, "date", branch_today(self.branch))
        return Response(resolve_day(self.branch, day).as_dict())


class CalendarView(DiningView):
    required_permissions = {"GET": SCHEDULE_READ}

    def get(self, request):
        today = branch_today(self.branch)
        first = q_date(request, "from", today.replace(day=1))
        last = q_date(request, "to", first + timedelta(days=41))
        if last < first:
            raise ValidationError({"to": "Must be on or after 'from'."})
        return Response(sched_admin.calendar(self.branch, first, last))


class CalendarDayView(DiningView):
    required_permissions = {"GET": SCHEDULE_READ}

    def get(self, request):
        day = q_date(request, "date", branch_today(self.branch))
        return Response(sched_admin.calendar_day(self.branch, day))


class OverrideView(DiningView):
    required_permissions = {"POST": SCHEDULE_WRITE}

    def post(self, request):
        data = self.validated(s.OverrideSerializer)
        result = sched_admin.apply_override(
            self.branch,
            request.user,
            action=data["action"],
            scope=data["scope"],
            dates=data.get("dates"),
            start_date=data.get("start_date"),
            end_date=data.get("end_date"),
            weekday=data.get("weekday"),
            periods=_periods_input(data.get("periods")),
            note=data.get("note", ""),
            dry_run=data["dry_run"],
        )
        return Response(result)


class ClosureListView(DiningView):
    required_permissions = {"GET": SCHEDULE_READ, "POST": SCHEDULE_WRITE}

    def get(self, request):
        today = branch_today(self.branch)
        first = q_date(request, "from", today)
        last = q_date(request, "to", first + timedelta(days=90))
        qs = ScheduleClosure.objects.filter(
            branch=self.branch,
            cancelled_at__isnull=True,
            ends_at__gt=local_datetime(self.branch, first, time.min),
            starts_at__lt=local_datetime(self.branch, last + timedelta(days=1), time.min),
        ).order_by("starts_at")
        return Response(s.ClosureSerializer(qs[:500], many=True).data)

    def post(self, request):
        data = self.validated(s.ClosureWriteSerializer)
        created, impact = sched_admin.add_closures(
            self.branch,
            request.user,
            kind=data["kind"],
            scope=data["scope"],
            start_time=data["start_time"],
            end_time=data["end_time"],
            reason=data.get("reason", ""),
            dates=data.get("dates"),
            start_date=data.get("start_date"),
            end_date=data.get("end_date"),
            dry_run=data["dry_run"],
        )
        return Response(
            {**impact, "closures": s.ClosureSerializer(created, many=True).data},
            status=status.HTTP_201_CREATED if created else status.HTTP_200_OK,
        )


class ClosureCancelView(DiningView):
    required_permissions = {"POST": SCHEDULE_WRITE}

    def post(self, request, pk):
        closure = get_object_or_404(ScheduleClosure, branch=self.branch, public_id=pk)
        closure = sched_admin.cancel_closure(self.branch, request.user, closure)
        return Response(s.ClosureSerializer(closure).data)


class BookingRuleListView(DiningView):
    required_permissions = {"GET": SCHEDULE_READ, "POST": SCHEDULE_WRITE}

    def get(self, request):
        rules = BookingRule.objects.filter(branch=self.branch).order_by(
            "specific_date", "start_time", "id"
        )
        return Response(s.BookingRuleSerializer(rules, many=True).data)

    def post(self, request):
        data = self.validated(s.BookingRuleSerializer)
        rule, impact = sched_admin.save_rule(self.branch, request.user, None, **data)
        return Response(
            {**s.BookingRuleSerializer(rule).data, "impact": impact},
            status=status.HTTP_201_CREATED,
        )


class BookingRuleDetailView(DiningView):
    required_permissions = {"PATCH": SCHEDULE_WRITE, "DELETE": SCHEDULE_WRITE}

    def rule(self, pk) -> BookingRule:
        return get_object_or_404(BookingRule, branch=self.branch, pk=pk)

    def patch(self, request, pk):
        rule = self.rule(pk)
        data = self.validated(s.BookingRuleSerializer, partial=True, instance=rule)
        rule, impact = sched_admin.save_rule(self.branch, request.user, rule, **data)
        return Response({**s.BookingRuleSerializer(rule).data, "impact": impact})

    def delete(self, request, pk):
        sched_admin.delete_rule(self.branch, request.user, self.rule(pk))
        return Response(status=status.HTTP_204_NO_CONTENT)


class SettingsPreviewView(DiningView):
    """Slot preview for UNSAVED settings, generated by the real slot generator."""

    required_permissions = {"POST": SCHEDULE_READ}

    def post(self, request):
        payload = dict(request.data)
        day = payload.pop("date", None)
        duration = payload.pop("duration_minutes", None)
        ser = s.BookingSettingsSerializer(
            get_settings(self.branch), data=payload, partial=True, context=self.ctx()
        )
        ser.is_valid(raise_exception=True)
        draft = sched_admin.draft_settings(self.branch, **ser.validated_data)
        try:
            target = date.fromisoformat(day) if day else branch_today(self.branch)
            minutes = int(duration) if duration not in (None, "") else None
        except (TypeError, ValueError) as exc:
            raise ValidationError({"date": "Use YYYY-MM-DD and whole minutes."}) from exc
        return Response(
            preview_candidates(self.branch, target, settings=draft, duration_minutes=minutes)
        )


class AvailabilityView(DiningView):
    """Authoritative admin availability for a date / party / duration (+ alternatives).

    Same engine as the public endpoint and every booking path; admin responses add
    internal details (rule names, release times)."""

    required_permissions = {"GET": P + "view_reservations"}

    def get(self, request):
        day = q_date(request, "date", branch_today(self.branch))
        guests = q_int(request, "guests", lo=1, hi=200)
        if guests is None:
            raise ValidationError({"guests": "This parameter is required."})
        duration = q_int(request, "duration_minutes", lo=5, hi=720)
        exclude = None
        if ex := request.query_params.get("exclude_reservation"):
            exclude = get_object_or_404(Reservation, branch=self.branch, public_id=ex).id
        data = generate_slots(
            self.branch,
            day,
            guests,
            online=False,
            section_id=section_id_param(request, self.branch),
            duration_minutes=duration,
            walk_in=bool(q_bool(request, "walk_in")),
            exclude_reservation=exclude,
        )
        if q_bool(request, "alternatives") or not any(sl["available"] for sl in data["slots"]):
            around = q_datetime(request, "around")
            data["alternatives"] = suggest(
                self.branch,
                day,
                guests,
                around=around,
                duration_minutes=duration,
                exclude_reservation=exclude,
            )
        return Response(data)
