"""Order hours, the delivery radius and the restaurant's new-order email."""

from datetime import datetime
from zoneinfo import ZoneInfo

import pytest
from django.core import mail
from freezegun import freeze_time

from apps.orders import delivery
from apps.orders.availability import ordering_status
from apps.orders.models import BranchOrderSettings
from apps.orders.tests.test_orders import ADMIN, PUBLIC, order_payload, place, product

LONDON = ZoneInfo("Europe/London")
NOON_TO_1030 = {"opens": "12:00", "closes": "22:30"}
EVERY_DAY = [NOON_TO_1030] * 7
#: Positions the fake postcode service knows (anything else is "no such postcode").
POSITIONS = {
    "RH1 6PH": (51.2310, -0.1680),  # the restaurant
    "RH1 1AA": (51.2400, -0.1700),  # under a mile away
    "SW3 4RP": (51.4900, -0.1650),  # about 18 miles away
}


@pytest.fixture
def postcodes(monkeypatch):
    def locate(postcode):
        if postcode == "XX9 9XX":
            raise delivery.LookupUnavailable("down")
        return POSITIONS.get(postcode)

    monkeypatch.setattr(delivery, "locate", locate)


@pytest.fixture
def curry(red):
    return product(red, "Jhinga Til-Tala")  # 11.00


def settings_for(branch) -> BranchOrderSettings:
    return BranchOrderSettings.objects.get_or_create(branch=branch)[0]


def at(hour, minute=0, day=17):
    """17 December 2026 is a Thursday."""
    return datetime(2026, 12, day, hour, minute, tzinfo=LONDON)


# --- order hours ---------------------------------------------------------------------------


def test_no_hours_means_always_open(red):
    assert ordering_status(settings_for(red), red, at(3))["open"] is True


def test_hours_open_and_close_with_overnight_windows(red):
    settings = settings_for(red)
    settings.order_hours = [None, *EVERY_DAY[1:5], {"opens": "18:00", "closes": "01:00"}, None]
    assert ordering_status(settings, red, at(12))["open"] is True
    assert ordering_status(settings, red, at(22, 30))["open"] is False
    before = ordering_status(settings, red, at(11, 59))
    assert before["open"] is False and before["next_open"] == at(12)
    # Saturday 18:00 to Sunday 01:00 runs past midnight
    assert ordering_status(settings, red, at(0, 30, day=20))["open"] is True
    assert ordering_status(settings, red, at(1, 0, day=20))["open"] is False
    # no orders on Sunday (after 01:00) or Monday: next opening is Tuesday noon
    assert ordering_status(settings, red, at(9, day=20))["next_open"] == at(12, day=22)


def test_orders_are_refused_outside_the_hours(api_client, admin, red, curry):
    saved = admin.patch(f"{ADMIN}/orders/settings/", {"order_hours": EVERY_DAY}, format="json")
    assert saved.status_code == 200, saved.json()
    assert saved.json()["order_hours"] == EVERY_DAY

    with freeze_time(at(23)):
        menu = api_client.get(f"{PUBLIC}/branches/{red.public_id}/menu/").json()
        assert menu["accepting_orders"] is False
        assert menu["closed_message"].endswith("We take orders again tomorrow at 12:00.")
        refused = place(api_client, red, order_payload((curry, 2, None)))
        assert refused.status_code == 422 and refused.json()["code"] == "ordering_closed"

    with freeze_time(at(13)):
        menu = api_client.get(f"{PUBLIC}/branches/{red.public_id}/menu/").json()
        assert menu["accepting_orders"] is True and menu["closed_message"] == ""
        assert place(api_client, red, order_payload((curry, 2, None))).status_code == 201


def test_bad_hours_are_refused(admin):
    for bad in (EVERY_DAY[:6], [{"opens": "12", "closes": "22:30"}] * 7, [NOON_TO_1030, 5] * 3):
        response = admin.patch(f"{ADMIN}/orders/settings/", {"order_hours": bad}, format="json")
        assert response.status_code == 400, bad
    cleared = admin.patch(f"{ADMIN}/orders/settings/", {"order_hours": []}, format="json")
    assert cleared.status_code == 200 and cleared.json()["open_now"] is True


# --- delivery radius -----------------------------------------------------------------------


@pytest.fixture
def three_miles(admin, red, postcodes):
    red.postal_code = "RH1 6PH"
    red.save()
    response = admin.patch(
        f"{ADMIN}/orders/settings/", {"delivery_radius_miles": "3"}, format="json"
    )
    assert response.status_code == 200, response.json()
    assert response.json()["origin_postcode"] == "RH1 6PH"
    return response


def test_radius_allows_near_and_refuses_far_addresses(api_client, red, curry, three_miles):
    near = place(
        api_client, red, order_payload((curry, 2, None), delivery_address="1 High St, rh11aa")
    )
    assert near.status_code == 201, near.json()

    far = place(api_client, red, order_payload((curry, 2, None)))  # SW3 4RP
    body = far.json()
    assert far.status_code == 422 and body["code"] == "out_of_area"
    assert body["delivery_address"][0].startswith("Sorry, we only deliver within 3 miles")


def test_radius_needs_a_real_postcode(api_client, red, curry, three_miles):
    none = place(
        api_client, red, order_payload((curry, 2, None), delivery_address="1 High Street, Redhill")
    )
    assert none.json()["code"] == "postcode_required"
    unknown = place(
        api_client, red, order_payload((curry, 2, None), delivery_address="1 High St, ZZ1 1ZZ")
    )
    assert unknown.json()["code"] == "postcode_not_found"
    # The lookup service being down never stops an order.
    down = place(
        api_client, red, order_payload((curry, 2, None), delivery_address="1 High St, XX9 9XX")
    )
    assert down.status_code == 201


def test_checkout_can_ask_whether_a_postcode_is_delivered_to(
    api_client, red, branches, three_miles
):
    def ask(postcode, branch=red):
        url = f"{PUBLIC}/branches/{branch.public_id}/delivery-check/"
        return api_client.post(url, {"postcode": postcode}, format="json")

    assert ask("rh11aa").json() == {"status": "delivers", "message": ""}
    far = ask("SW3 4RP").json()
    assert far["status"] == "refused" and "within 3 miles" in far["message"]
    unknown = ask("ZZ1 1ZZ").json()
    assert unknown["status"] == "refused" and "couldn't find" in unknown["message"]
    assert ask("XX9 9XX").json()["status"] == "unknown"  # lookup down: never promise
    assert ask("SW3 4RP", branches["GLO"]).json()["status"] == "unknown"  # no radius there
    for bad in ("", "x" * 11, 5, None):
        assert ask(bad).status_code == 400


def test_radius_needs_the_restaurant_postcode(admin, red, postcodes):
    red.postal_code = "ZZ1 1ZZ"
    red.save()
    response = admin.patch(
        f"{ADMIN}/orders/settings/", {"delivery_radius_miles": "3"}, format="json"
    )
    assert response.status_code == 400 and "delivery_radius_miles" in response.json()
    assert settings_for(red).delivery_radius_miles is None  # nothing saved


def test_no_radius_means_any_address(api_client, red, curry):
    response = place(
        api_client, red, order_payload((curry, 2, None), delivery_address="1 High Street, Leeds")
    )
    assert response.status_code == 201


# --- emails --------------------------------------------------------------------------------


def test_guest_and_restaurant_are_emailed_about_a_new_order(
    api_client, red, curry, settings, django_capture_on_commit_callbacks
):
    settings.CELERY_TASK_ALWAYS_EAGER = True
    red.email = "kitchen@example.com"
    red.save()
    with django_capture_on_commit_callbacks(execute=True):
        response = place(
            api_client,
            red,
            order_payload((curry, 2, None), customer_notes="Ring the side door"),
        )
    assert response.status_code == 201
    reference = response.json()["reference"]
    to = {m.to[0]: m for m in mail.outbox}
    assert set(to) == {"priya@example.com", "kitchen@example.com"}
    alert = to["kitchen@example.com"]
    assert alert.subject == f"New online order {reference}: £25.50, Priya Shah"
    assert alert.reply_to == ["priya@example.com"]
    assert "2 x Jhinga Til-Tala" in alert.body and "Order notes: Ring the side door" in alert.body
    assert "07700 900123" in alert.body and "SW3 4RP" in alert.body


def test_no_restaurant_email_without_an_inbox(
    api_client, red, curry, settings, django_capture_on_commit_callbacks
):
    settings.CELERY_TASK_ALWAYS_EAGER = True
    settings.BOOKING_ALERT_EMAILS = []
    red.email = ""
    red.save()
    with django_capture_on_commit_callbacks(execute=True):
        assert place(api_client, red, order_payload((curry, 2, None))).status_code == 201
    assert [m.to for m in mail.outbox] == [["priya@example.com"]]
