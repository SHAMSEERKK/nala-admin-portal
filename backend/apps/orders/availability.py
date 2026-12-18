"""When the website takes online orders: each branch's weekly order hours.

``BranchOrderSettings.order_hours`` holds 7 entries, Monday first, each ``None`` (no orders
that day) or ``{"opens": "HH:MM", "closes": "HH:MM"}`` in the branch's own timezone. A close
at or before the opening time runs past midnight (18:00 to 01:00). An empty list means no
limit, so ordering follows only the "accepting orders" switch.
"""

import re
from datetime import date, datetime, time, timedelta
from zoneinfo import ZoneInfo

from django.utils import timezone

DAYS = ("Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday")
_HHMM = re.compile(r"^([01]\d|2[0-3]):([0-5]\d)$")


def parse_hhmm(value) -> time | None:
    match = _HHMM.match(value) if isinstance(value, str) else None
    return time(int(match[1]), int(match[2])) if match else None


def validate_order_hours(value) -> list:
    """Clean ``order_hours`` from the admin, or raise ValueError with a message for staff."""
    if value in (None, []):
        return []
    if not isinstance(value, list) or len(value) != 7:
        raise ValueError("Give the order hours for all seven days, Monday first.")
    cleaned = []
    for day, entry in zip(DAYS, value, strict=True):
        if entry is None:
            cleaned.append(None)
            continue
        if not isinstance(entry, dict):
            raise ValueError(f"{day}: give an opening and a closing time.")
        opens, closes = parse_hhmm(entry.get("opens")), parse_hhmm(entry.get("closes"))
        if opens is None or closes is None:
            raise ValueError(f"{day}: times must be like 12:00.")
        if opens == closes:
            raise ValueError(f"{day}: the closing time must differ from the opening time.")
        cleaned.append({"opens": opens.strftime("%H:%M"), "closes": closes.strftime("%H:%M")})
    return cleaned


def _windows(hours: list, tz: ZoneInfo, around: date):
    """(start, end) of each order window starting from the day before ``around`` to a week
    after it, as aware datetimes."""
    for offset in range(-1, 8):
        day = around + timedelta(days=offset)
        entry = hours[day.weekday()]
        if not entry:
            continue
        opens, closes = parse_hhmm(entry["opens"]), parse_hhmm(entry["closes"])
        start = datetime.combine(day, opens, tzinfo=tz)
        end_day = day + timedelta(days=1) if closes <= opens else day
        yield start, datetime.combine(end_day, closes, tzinfo=tz)


def ordering_status(settings, branch, now: datetime | None = None) -> dict:
    """``{"open": bool, "next_open": datetime | None, "closes": datetime | None}``.

    ``open`` covers the hours only (not the accepting-orders switch). With no hours set,
    ordering is always open."""
    now = now or timezone.now()
    hours = settings.order_hours or []
    if len(hours) != 7:
        return {"open": True, "next_open": None, "closes": None}
    tz = ZoneInfo(branch.timezone)
    local = now.astimezone(tz)
    windows = sorted(_windows(hours, tz, local.date()))
    for start, end in windows:
        if start <= local < end:
            return {"open": True, "next_open": None, "closes": end}
    upcoming = [start for start, _ in windows if start > local]
    return {"open": False, "next_open": upcoming[0] if upcoming else None, "closes": None}


def closed_message(next_open: datetime | None, branch, now: datetime | None = None) -> str:
    """What the guest is told when ordering is closed for the hours."""
    if next_open is None:
        return "We're not taking online orders at the moment. Please call us to order."
    tz = ZoneInfo(branch.timezone)
    today = (now or timezone.now()).astimezone(tz).date()
    local = next_open.astimezone(tz)
    clock = local.strftime("%H:%M")
    if local.date() == today:
        when = f"today at {clock}"
    elif local.date() == today + timedelta(days=1):
        when = f"tomorrow at {clock}"
    else:
        when = f"on {DAYS[local.weekday()]} at {clock}"
    return f"We're closed for online orders right now. We take orders again {when}."
