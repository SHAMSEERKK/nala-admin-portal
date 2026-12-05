"""Public booking API for the customer website (no login, rate limited).

Flow: list branches -> availability for a date & party size (each time with the seats still
free) -> hold a slot (5 minutes) -> confirm with contact details.

Customers choose only the date, time, stay and party size. Tables are allocated entirely by
the backend (the branch's allocation strategy, under the booking lock protocol) and are never
shown to or chosen by customers: a request naming a table is refused. Staff see and change
allocations in the admin portal. Holds are addressed by an unguessable UUID plus a secret
token returned only to the browser that created the hold.
"""

import uuid

from django.conf import settings
from django.shortcuts import get_object_or_404
from rest_framework import status
from rest_framework.exceptions import ValidationError
from rest_framework.permissions import AllowAny
from rest_framework.response import Response
from rest_framework.throttling import ScopedRateThrottle
from rest_framework.views import APIView

from apps.branches.models import Branch
from apps.dining.api import serializers as s
from apps.dining.api.views import q_date, q_int
from apps.dining.services import reservations as res_svc
from apps.dining.services.alternatives import suggest
from apps.dining.services.schedule import get_settings
from apps.dining.services.slots import generate_slots


class PublicView(APIView):
    authentication_classes: list = []
    permission_classes = [AllowAny]
    throttle_classes = [ScopedRateThrottle]
    throttle_scope = "public_availability"


#: URL key meaning "the branch this website serves" (settings.WEBSITE_BRANCH_CODE).
DEFAULT_BRANCH_KEY = "default"


def public_branch(key: str) -> Branch:
    """The active branch a public URL names. Unknown or archived -> 404.

    - ``default``: the website's branch, chosen in one place by settings.WEBSITE_BRANCH_CODE
      (currently single-branch: Redhill). The website needs no branch id of its own.
    - a branch id (the public UUID the admin portal sends as X-Branch-ID) or a slug: still
      accepted, so per-branch websites can address their branch directly again later.
    """
    if key == DEFAULT_BRANCH_KEY:
        return get_object_or_404(Branch.objects.active(), code__iexact=settings.WEBSITE_BRANCH_CODE)
    try:
        return get_object_or_404(Branch.objects.active(), public_id=uuid.UUID(key))
    except ValueError:
        return get_object_or_404(Branch.objects.active(), slug=key)


def branch_payload(branch: Branch) -> dict:
    settings = get_settings(branch)
    return {
        "id": str(branch.public_id),
        "slug": branch.slug,
        "name": branch.name,
        "address_line1": branch.address_line1,
        "address_line2": branch.address_line2,
        "city": branch.city,
        "region": branch.region,
        "postal_code": branch.postal_code,
        "phone": branch.phone,
        "email": branch.email,
        "timezone": branch.timezone,
        "online_booking_enabled": settings.online_booking_enabled,
        "min_guests": settings.min_guests,
        "max_online_guests": settings.max_online_guests,
        "max_advance_days": settings.max_advance_days,
        "cancellation_policy": settings.cancellation_policy,
    }


class PublicBranchListView(PublicView):
    def get(self, request):
        return Response([branch_payload(branch) for branch in Branch.objects.active()])


class PublicBranchDetailView(PublicView):
    """One branch's booking settings, for that branch's own website."""

    def get(self, request, branch):
        return Response(branch_payload(public_branch(branch)))


class PublicAvailabilityView(PublicView):
    def get(self, request, branch):
        branch = public_branch(branch)
        settings = get_settings(branch)
        guests = q_int(request, "guests", lo=1, hi=200)
        if guests is None:
            raise ValidationError({"guests": "Choose the number of guests."})
        if guests < settings.min_guests:
            raise ValidationError({"guests": f"Minimum party size is {settings.min_guests}."})
        if not settings.online_booking_enabled:
            return Response(
                {
                    "detail": "Online booking is currently unavailable.",
                    "code": "online_booking_disabled",
                },
                status=status.HTTP_422_UNPROCESSABLE_ENTITY,
            )
        day = q_date(request, "date")
        duration = q_int(request, "duration_minutes", lo=5, hi=720)
        data = generate_slots(branch, day, guests, online=True, duration_minutes=duration)
        # Public shape: no rule names / internal details.
        for slot in data["slots"]:
            slot.pop("rule_name", None)
        for seg in data.get("segments", []):
            seg.pop("rule_id", None)
            seg.pop("rule_name", None)
        if not data["group_booking_required"] and not any(x["available"] for x in data["slots"]):
            data["alternatives"] = suggest(
                branch,
                day,
                guests,
                duration_minutes=duration,
                online=True,
                include_internal=False,
            )
        return Response(data)


class PublicHoldCreateView(PublicView):
    throttle_scope = "public_booking"

    def post(self, request, branch):
        branch = public_branch(branch)
        ser = s.PublicHoldSerializer(data=request.data)
        ser.is_valid(raise_exception=True)
        key = request.headers.get("Idempotency-Key") or None
        if key and len(key) > 80:
            raise ValidationError({"Idempotency-Key": "Too long."})
        res, token = res_svc.create_hold(
            branch,
            guests=ser.validated_data["guest_count"],
            start=ser.validated_data["start_at"],
            duration_minutes=ser.validated_data.get("duration_minutes"),
            idempotency_key=f"public:{key}" if key else None,
        )
        if token is None:
            # Replay of an earlier request: the token was already issued to that browser.
            return Response(
                {"detail": "This request was already processed.", "code": "duplicate_request"},
                status=status.HTTP_409_CONFLICT,
            )
        return Response(
            {
                "hold_id": str(res.public_id),
                "hold_token": token,
                "expires_at": res.hold_expires_at.isoformat(),
                "start_at": res.start_at.isoformat(),
                "end_at": res.end_at.isoformat(),
                "guest_count": res.guest_count,
            },
            status=status.HTTP_201_CREATED,
        )


class PublicHoldConfirmView(PublicView):
    throttle_scope = "public_booking"

    def post(self, request, hold_id):
        ser = s.PublicConfirmSerializer(data=request.data)
        ser.is_valid(raise_exception=True)
        data = ser.validated_data
        res = res_svc.confirm_hold(
            hold_id,
            data["hold_token"],
            customer_name=data["customer_name"].strip(),
            customer_phone=data["customer_phone"].strip(),
            customer_email=data["customer_email"],
            special_requests=data.get("special_requests", "").strip(),
        )
        return Response(s.PublicReservationSerializer(res).data)


class PublicHoldReleaseView(PublicView):
    throttle_scope = "public_booking"

    def post(self, request, hold_id):
        token = request.data.get("hold_token") or ""
        res_svc.release_hold(hold_id, token)
        return Response(status=status.HTTP_204_NO_CONTENT)
