"""Public online-ordering API for the customer website (no login, rate limited).

Flow: the branch's menu (with its delivery fee and minimum) -> place an order with an
Idempotency-Key (the response carries the order's private tracking token, once) -> track it
with POST track/ {token}. The token is the guest's access credential (orders.tracking); it
travels in a request body, never in a URL the server would log.
Each branch's website addresses its own branch by id, as for table booking.
"""

from rest_framework import status
from rest_framework.exceptions import ValidationError
from rest_framework.response import Response

from apps.core.exceptions import BusinessRuleViolation
from apps.dining.api.public import PublicView, public_branch
from apps.menu.models import MenuCategory
from apps.orders import payments
from apps.orders.api import serializers as s
from apps.orders.availability import closed_message, ordering_status
from apps.orders.delivery import check_delivery_area
from apps.orders.models import Order, OrderStatus
from apps.orders.offers import live_offers
from apps.orders.services import (
    LineRequest,
    get_settings,
    mark_abandoned,
    mark_paid,
    place_order,
)
from apps.orders.tracking import order_for_token


def _image(request, item) -> str | None:
    return request.build_absolute_uri(item.image.url) if item.image else None


class PublicMenuView(PublicView):
    """The menu to order from: visible categories with their products. Products that are
    switched off for the day are included with ``is_available: false`` (shown as
    unavailable); deleted ones and hidden categories are not."""

    def get(self, request, branch):
        branch = public_branch(branch)
        settings = get_settings(branch)
        categories = (
            MenuCategory.objects.filter(branch=branch, archived_at__isnull=True, is_active=True)
            .prefetch_related("items__variants")
            .order_by("display_order", "name")
        )
        data = []
        for category in categories:
            products = [
                p
                for p in sorted(category.items.all(), key=lambda p: (p.display_order, p.name))
                if p.archived_at is None
            ]
            if not products:
                continue
            data.append(
                {
                    "id": str(category.public_id),
                    "name": category.name,
                    "description": category.description,
                    "items": [
                        {
                            "id": str(p.public_id),
                            "name": p.name,
                            "description": p.description,
                            "price": str(p.price),
                            "image_url": _image(request, p),
                            "diet": p.diet,
                            "spice": p.spice,
                            "is_available": p.is_available,
                            "variants": [
                                {"id": str(v.public_id), "name": v.name, "price": str(v.price)}
                                for v in p.variants.all()
                                if v.is_active
                            ],
                        }
                        for p in products
                    ],
                }
            )
        hours = ordering_status(settings, branch)
        accepting = settings.accepting_orders and hours["open"]
        if not settings.accepting_orders:
            closed = "We're not taking online orders right now. Please call us to order."
        elif not hours["open"]:
            closed = closed_message(hours["next_open"], branch)
        else:
            closed = ""
        return Response(
            {
                "currency": branch.currency,
                # false outside the order hours too: the website shows closed_message
                "accepting_orders": accepting,
                "closed_message": closed,
                "next_open": hours["next_open"].isoformat() if hours["next_open"] else None,
                "order_hours": settings.order_hours,
                "delivery_radius_miles": (
                    str(settings.delivery_radius_miles)
                    if settings.delivery_radius_miles is not None
                    else None
                ),
                "delivery_fee": str(settings.delivery_fee),
                "minimum_order": str(settings.minimum_order),
                "max_quantity_per_item": settings.max_quantity_per_item,
                "payment_note": settings.payment_note,
                # how the guest may pay: "card_online" (Stripe) and/or "pay_on_delivery"
                "payment_options": [
                    *(
                        ["card_online"]
                        if settings.pay_online and payments.stripe_ready(branch)
                        else []
                    ),
                    *(["pay_on_delivery"] if settings.pay_on_delivery else []),
                ],
                # whole-order deals on today; the best one is applied when the order is placed
                "offers": [
                    {
                        "name": o.name,
                        "kind": o.kind,
                        "value": str(o.value),
                        "min_subtotal": str(o.min_subtotal),
                    }
                    for o in live_offers(branch)
                ],
                "categories": data,
            }
        )


class PublicDeliveryCheckView(PublicView):
    """POST {postcode}: whether the branch delivers there, for the checkout to say so early.

    ``status``: "delivers", "refused" (too far or no such postcode; ``message`` says why) or
    "unknown" (no radius set, or the lookup is down: the order would be accepted). Placing the
    order checks again. The postcode travels in the body, so it isn't logged in a URL."""

    throttle_scope = "public_delivery_check"

    def post(self, request, branch):
        branch = public_branch(branch)
        postcode = request.data.get("postcode") if isinstance(request.data, dict) else None
        if not isinstance(postcode, str) or not postcode.strip() or len(postcode) > 10:
            raise ValidationError({"postcode": ["Enter a full UK postcode."]})
        try:
            measured = check_delivery_area(get_settings(branch), branch, postcode)
        except BusinessRuleViolation as exc:
            return Response({"status": "refused", "message": str(exc.detail)})
        return Response({"status": "delivers" if measured else "unknown", "message": ""})


class PublicOrderCreateView(PublicView):
    throttle_scope = "public_order"

    def post(self, request, branch):
        branch = public_branch(branch)
        ser = s.PublicOrderCreateSerializer(data=request.data)
        ser.is_valid(raise_exception=True)
        data = ser.validated_data
        key = request.headers.get("Idempotency-Key") or None
        if key and len(key) > 80:
            raise ValidationError({"Idempotency-Key": "Too long."})
        order, created, token = place_order(
            branch,
            lines=[
                LineRequest(
                    item_id=line["item_id"],
                    variant_id=line.get("variant_id"),
                    quantity=line["quantity"],
                    notes=line.get("notes", ""),
                )
                for line in data["items"]
            ],
            customer_name=data["customer_name"],
            customer_email=data["customer_email"],
            customer_phone=data["customer_phone"],
            delivery_address=data["delivery_address"],
            customer_notes=data.get("customer_notes", ""),
            idempotency_key=f"public:{key}" if key else None,
            payment_method=data.get("payment_method"),
        )
        order = Order.objects.prefetch_related("items").select_related("branch").get(pk=order.pk)
        payment_url = None
        if order.status == OrderStatus.AWAITING_PAYMENT:
            try:
                # A repeat of the same request reuses the page already opened.
                payment_url = order.stripe_checkout_url or payments.create_checkout(order)
            except Exception:
                mark_abandoned(order)
                raise
        data = s.PublicOrderSerializer(order).data
        # Returned once, to the browser that placed the order (it's also in the email).
        data["tracking_token"] = token
        # Paying online: send the guest here to pay (the order reaches the restaurant once paid).
        data["payment_url"] = payment_url
        return Response(data, status=status.HTTP_201_CREATED if created else status.HTTP_200_OK)


class PublicOrderTrackView(PublicView):
    """POST {token}: the one order a valid tracking token opens, with its live status.

    Invalid, modified, expired and revoked tokens all get the same 404, so the endpoint never
    reveals whether a token existed. Rate limited per IP (public_tracking)."""

    throttle_scope = "public_tracking"

    def post(self, request):
        token = request.data.get("token") if isinstance(request.data, dict) else None
        order = order_for_token(token) if isinstance(token, str) else None
        if order is None:
            return Response(
                {
                    "detail": "This tracking link isn't valid or has expired.",
                    "code": "invalid_tracking_link",
                },
                status=status.HTTP_404_NOT_FOUND,
            )
        return Response(s.PublicOrderSerializer(order).data)


class StripeWebhookView(PublicView):
    """Stripe's payment results (signed with the branch's own webhook secret; anything
    unsigned or wrongly signed is refused). Set it up in each branch's Stripe account for
    checkout.session.completed and checkout.session.expired, at
    /api/v1/public/payments/stripe/webhook/."""

    throttle_classes: list = []

    def post(self, request):
        verified = payments.verify_event(request.body, request.headers.get("Stripe-Signature"))
        if verified is None:
            return Response({"detail": "Invalid signature."}, status=status.HTTP_400_BAD_REQUEST)
        event, branches = verified
        session = event["data"]["object"]
        order = (
            Order.objects.filter(
                stripe_session_id=session.get("id"), branch__code__in=branches
            ).first()
            if event["type"].startswith("checkout.session.")
            else None
        )
        if order is not None:
            if (
                event["type"] == "checkout.session.completed"
                and session.get("payment_status") == "paid"
            ):
                mark_paid(order, payment_intent=session.get("payment_intent") or "")
            elif event["type"] == "checkout.session.expired":
                mark_abandoned(order)
        # Everything else (and sessions that aren't ours) is acknowledged and ignored.
        return Response({"received": True})
