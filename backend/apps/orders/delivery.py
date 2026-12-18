"""The delivery radius: is the guest's postcode close enough to the restaurant?

Distances are straight lines between postcode centres (looked up with postcodes.io, the free
UK postcode service, and cached). If the lookup service can't be reached the order is
allowed, so an outage never stops orders coming in; an unknown postcode is refused.
"""

import json
import logging
import math
import re
import urllib.error
import urllib.parse
import urllib.request
from decimal import Decimal

from django.core.cache import cache

from apps.core.exceptions import BusinessRuleViolation

logger = logging.getLogger(__name__)

LOOKUP_URL = "https://api.postcodes.io/postcodes/"
LOOKUP_TIMEOUT = 5
CACHE_SECONDS = 60 * 60 * 24 * 30
#: A full UK postcode anywhere in a string ("GL1 3AJ", "gl13aj").
POSTCODE = re.compile(r"\b([A-Z]{1,2}\d[A-Z\d]?)\s*(\d[A-Z]{2})\b", re.IGNORECASE)


class LookupUnavailable(Exception):
    """The postcode service couldn't be reached or answered oddly."""


def find_postcode(text: str) -> str | None:
    """The last full UK postcode in ``text``, written the usual way ("GL1 3AJ")."""
    matches = POSTCODE.findall(text or "")
    if not matches:
        return None
    outward, inward = matches[-1]
    return f"{outward} {inward}".upper()


def locate(postcode: str) -> tuple[float, float] | None:
    """(latitude, longitude) of a postcode, or None if no such postcode exists."""
    key = "postcode:" + postcode.replace(" ", "").upper()
    cached = cache.get(key)
    if cached is not None:
        return tuple(cached) if cached else None
    url = LOOKUP_URL + urllib.parse.quote(postcode.replace(" ", ""))
    request = urllib.request.Request(url, headers={"User-Agent": "nala-rms"})  # noqa: S310
    try:
        with urllib.request.urlopen(request, timeout=LOOKUP_TIMEOUT) as response:  # noqa: S310
            body = json.load(response)
    except urllib.error.HTTPError as exc:
        if exc.code == 404:
            cache.set(key, [], CACHE_SECONDS)
            return None
        raise LookupUnavailable(str(exc)) from exc
    except (OSError, ValueError) as exc:
        raise LookupUnavailable(str(exc)) from exc
    result = body.get("result") or {}
    lat, lng = result.get("latitude"), result.get("longitude")
    if lat is None or lng is None:
        # A real postcode with no position (rare: some new or PO box postcodes).
        raise LookupUnavailable(f"No position for {postcode}")
    cache.set(key, [lat, lng], CACHE_SECONDS)
    return lat, lng


def miles_between(a: tuple[float, float], b: tuple[float, float]) -> float:
    lat1, lng1, lat2, lng2 = map(math.radians, (*a, *b))
    h = (
        math.sin((lat2 - lat1) / 2) ** 2
        + math.cos(lat1) * math.cos(lat2) * math.sin((lng2 - lng1) / 2) ** 2
    )
    return 2 * 3958.8 * math.asin(math.sqrt(h))


def set_origin(settings, branch) -> bool:
    """Look up where the branch is, from its postcode. Returns whether it was found."""
    postcode = find_postcode(branch.postal_code or "")
    if not postcode:
        return False
    try:
        position = locate(postcode)
    except LookupUnavailable:
        logger.warning("Could not look up the position of branch %s (%s)", branch.code, postcode)
        return False
    if position is None:
        return False
    settings.origin_postcode = postcode
    settings.origin_latitude, settings.origin_longitude = position
    return True


def _refuse(message: str, code: str, **extra) -> BusinessRuleViolation:
    # delivery_address: the website shows the message on the address field.
    return BusinessRuleViolation(message, code=code, delivery_address=[message], **extra)


def check_delivery_area(settings, branch, address: str) -> bool:
    """Raise if a delivery radius is set and the address is outside it (or has no postcode).

    Returns True if the address was measured and is inside; False if the order is allowed
    without measuring (no radius, or the postcode lookup is down)."""
    radius = settings.delivery_radius_miles
    if radius is None:
        return False
    postcode = find_postcode(address)
    if postcode is None:
        raise _refuse(
            "Please add your full postcode to the address, so we can check we deliver to you.",
            "postcode_required",
        )
    if settings.origin_latitude is None or settings.origin_longitude is None:
        if not set_origin(settings, branch):
            logger.warning("Delivery radius not checked: no position for branch %s", branch.code)
            return False
        settings.save(update_fields=["origin_postcode", "origin_latitude", "origin_longitude"])
    try:
        position = locate(postcode)
    except LookupUnavailable:
        logger.warning("Delivery radius not checked: postcode lookup unavailable (%s)", postcode)
        return False
    if position is None:
        raise _refuse(
            f"We couldn't find the postcode {postcode}. Please check it.", "postcode_not_found"
        )
    distance = miles_between((settings.origin_latitude, settings.origin_longitude), position)
    if Decimal(str(round(distance, 1))) > radius:
        raise _refuse(
            f"Sorry, we only deliver within {radius.normalize():f} miles of the restaurant, and "
            f"{postcode} is about {distance:.1f} miles away. Please call us to order.",
            "out_of_area",
            radius_miles=str(radius),
            distance_miles=f"{distance:.1f}",
        )
    return True
