"""Whole-order offers (OrderOffer): which apply, and how much they take off.

Applied automatically when the order is placed, on the server's own prices: the guest gets the
single offer that saves them the most (offers never stack). The websites show the same offers
to explain the price, but only this decides it.
"""

from dataclasses import dataclass
from decimal import ROUND_HALF_UP, Decimal
from zoneinfo import ZoneInfo

from django.db.models import Q
from django.utils import timezone

from apps.orders.models import OfferKind, OrderOffer

CENT = Decimal("0.01")
ZERO = Decimal("0.00")


@dataclass(frozen=True)
class Saving:
    offer: OrderOffer
    amount: Decimal


def live_offers(branch, now=None):
    """The branch's offers switched on and within their dates today (branch time)."""
    today = (now or timezone.now()).astimezone(ZoneInfo(branch.timezone)).date()
    return OrderOffer.objects.filter(branch=branch, active=True).filter(
        Q(starts_on__isnull=True) | Q(starts_on__lte=today),
        Q(ends_on__isnull=True) | Q(ends_on__gte=today),
    )


def saving(offer: OrderOffer, subtotal: Decimal, delivery_fee: Decimal) -> Decimal:
    """What the offer takes off this order (0 if the order is below its minimum)."""
    if subtotal < offer.min_subtotal:
        return ZERO
    if offer.kind == OfferKind.FREE_DELIVERY:
        amount = delivery_fee
    elif offer.kind == OfferKind.PERCENT_OFF:
        amount = (subtotal * offer.value / 100).quantize(CENT, rounding=ROUND_HALF_UP)
    else:
        amount = offer.value
    # never more than the order itself
    return max(ZERO, min(amount, subtotal + delivery_fee)).quantize(CENT)


def best_saving(branch, subtotal: Decimal, delivery_fee: Decimal, now=None) -> Saving | None:
    best = None
    for offer in live_offers(branch, now):
        amount = saving(offer, subtotal, delivery_fee)
        if amount > 0 and (best is None or amount > best.amount):
            best = Saving(offer, amount)
    return best
