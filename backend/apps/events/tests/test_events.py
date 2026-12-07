from datetime import datetime
from io import StringIO
from zoneinfo import ZoneInfo

import pytest
import rest_framework.throttling  # noqa: F401  (import before freezegun patches time)
from django.core.management import call_command
from freezegun import freeze_time
from rest_framework_simplejwt.tokens import RefreshToken

from apps.branches.models import Branch
from apps.events.models import EventBooking

LONDON = ZoneInfo("Europe/London")
NOW = datetime(2026, 12, 1, 8, 0, tzinfo=LONDON)
ADMIN = "/api/v1/admin/events"
PUBLIC = "/api/v1/public/branches"


@pytest.fixture(autouse=True)
def frozen():
    with freeze_time(NOW) as f:
        yield f


@pytest.fixture
def branches(db):
    call_command("seed_branches", stdout=StringIO())
    return {b.code: b for b in Branch.objects.all()}


@pytest.fixture
def branch(branches):
    return branches["RED"]


def client_for(api_client, user, branch):
    token = RefreshToken.for_user(user).access_token
    api_client.credentials(
        HTTP_AUTHORIZATION=f"Bearer {token}", HTTP_X_BRANCH_ID=str(branch.public_id)
    )
    return api_client


@pytest.fixture
def admin(api_client, admin_user, branch):
    return client_for(api_client, admin_user, branch)


@pytest.fixture
def public(branch):
    from rest_framework.test import APIClient

    return APIClient(), f"{PUBLIC}/{branch.public_id}/events"


def make_event(admin, **overrides):
    body = {
        "title": "Bollywood Party Night",
        "summary": "DJ and dancing",
        "starts_at": "2026-12-20T21:00",
        "ends_at": "2026-12-21T01:00",
        "pricing": "paid",
        "tickets_enabled": True,
        "ticket_price": "10.00",
        "ticket_capacity": 5,
        "max_tickets_per_booking": 4,
        "table_types": [{"name": "Table for 4", "seats": 4, "quantity": 1, "price": "60.00"}],
        "menu_items": [{"name": "Pani Puri", "note": "", "price": "6.00"}],
        "good_to_know": ["Over 18s only", "  "],
        **overrides,
    }
    res = admin.post(f"{ADMIN}/", body, format="json")
    assert res.status_code == 201, res.data
    return res.data


def publish(admin, event):
    res = admin.post(f"{ADMIN}/{event['id']}/status/", {"status": "published"}, format="json")
    assert res.status_code == 200, res.data
    return res.data


def guest(**extra):
    return {"customer_name": "Sam Khan", "customer_phone": "07123 456789", **extra}


# --- admin -------------------------------------------------------------------------------


def test_create_event_in_london_time_with_slug_and_options(admin):
    event = make_event(admin)
    assert event["slug"] == "bollywood-party-night"
    assert event["status"] == "draft"
    assert event["starts_at"].startswith("2026-12-20T21:00:00")
    assert event["table_types"][0]["left"] == 1
    assert event["good_to_know"] == ["Over 18s only"]
    assert event["stats"]["tickets_left"] == 5
    # a second event with the same title gets its own address
    assert make_event(admin)["slug"] == "bollywood-party-night-2"


def test_end_must_be_after_start(admin):
    res = admin.post(
        f"{ADMIN}/",
        {"title": "X", "starts_at": "2026-12-20T21:00", "ends_at": "2026-12-20T20:00"},
        format="json",
    )
    assert res.status_code == 400
    assert "ends_at" in res.data


def test_paid_event_needs_prices_to_publish(admin):
    event = make_event(admin, ticket_price=None)
    res = admin.post(f"{ADMIN}/{event['id']}/status/", {"status": "published"}, format="json")
    assert res.status_code == 422
    assert res.data["code"] == "event_price_missing"


def test_free_event_publishes_without_prices(admin):
    event = make_event(
        admin,
        pricing="free",
        ticket_price=None,
        table_types=[{"name": "Table for 2", "seats": 2, "quantity": 3}],
    )
    assert publish(admin, event)["status"] == "published"


def test_event_needs_tickets_or_tables_to_publish(admin):
    event = make_event(admin, tickets_enabled=False, table_types=[])
    res = admin.post(f"{ADMIN}/{event['id']}/status/", {"status": "published"}, format="json")
    assert res.data["code"] == "event_not_bookable"


def test_event_with_bookings_cannot_be_deleted(admin):
    event = publish(admin, make_event(admin))
    admin.post(f"{ADMIN}/{event['id']}/bookings/", {"kind": "tickets", **guest()}, format="json")
    res = admin.delete(f"{ADMIN}/{event['id']}/")
    assert res.status_code == 409
    empty = make_event(admin)
    assert admin.delete(f"{ADMIN}/{empty['id']}/").status_code == 204


def test_other_branch_cannot_see_event(api_client, admin_user, branches, admin):
    event = make_event(admin)
    other = client_for(api_client, admin_user, branches["GLO"])
    assert other.get(f"{ADMIN}/{event['id']}/").status_code == 404


# --- public ------------------------------------------------------------------------------


def test_public_lists_only_published_events(admin, public):
    client, url = public
    draft = make_event(admin, title="Draft night")
    live = publish(admin, make_event(admin, title="Live night"))
    data = client.get(f"{url}/").json()
    assert [e["slug"] for e in data] == [live["slug"]]
    assert data[0]["from_price"] == "10.00"
    assert client.get(f"{url}/{draft['slug']}/").status_code == 404


def test_public_detail_shows_what_is_left(admin, public):
    client, url = public
    event = publish(admin, make_event(admin))
    data = client.get(f"{url}/{event['slug']}/").json()
    assert data["tickets"] == {"price": "10.00", "left": 5, "max_per_booking": 4}
    assert data["tables"][0]["left"] == 1
    assert data["slots"] is None
    assert data["menu"][0]["name"] == "Pani Puri"


def test_book_tickets_until_sold_out(admin, public):
    client, url = public
    event = publish(admin, make_event(admin))
    res = client.post(
        f"{url}/{event['slug']}/bookings/",
        {"kind": "tickets", "quantity": 4, **guest()},
        format="json",
    )
    assert res.status_code == 201, res.json()
    assert res.json()["total"] == "40.00"
    assert res.json()["reference"].startswith("EV")
    res = client.post(
        f"{url}/{event['slug']}/bookings/",
        {"kind": "tickets", "quantity": 2, **guest()},
        format="json",
    )
    assert res.status_code == 409
    assert res.json()["tickets_left"] == 1


def test_guest_cannot_book_more_than_the_limit(admin, public):
    client, url = public
    event = publish(admin, make_event(admin))
    res = client.post(
        f"{url}/{event['slug']}/bookings/",
        {"kind": "tickets", "quantity": 5, **guest()},
        format="json",
    )
    assert res.json()["code"] == "too_many_tickets"


def test_book_a_table_once(admin, public):
    client, url = public
    event = publish(admin, make_event(admin))
    table_id = event["table_types"][0]["id"]
    body = {"kind": "table", "table_type": table_id, "guest_count": 3, **guest()}
    first = client.post(f"{url}/{event['slug']}/bookings/", body, format="json")
    assert first.status_code == 201
    assert first.json()["total"] == "60.00"
    assert first.json()["guest_count"] == 3
    second = client.post(f"{url}/{event['slug']}/bookings/", body, format="json")
    assert second.status_code == 409


def test_free_event_bookings_have_no_price(admin, public):
    client, url = public
    event = publish(admin, make_event(admin, pricing="free", ticket_price=None))
    res = client.post(
        f"{url}/{event['slug']}/bookings/", {"kind": "tickets", **guest()}, format="json"
    )
    assert res.json()["total"] is None


def test_slots_must_be_chosen_and_fill_up(admin, public):
    client, url = public
    event = publish(
        admin,
        make_event(
            admin,
            slots_enabled=True,
            slot_first="21:00",
            slot_last="22:00",
            slot_interval_minutes=30,
            slot_capacity=3,
        ),
    )
    data = client.get(f"{url}/{event['slug']}/").json()
    assert [s["time"] for s in data["slots"]] == ["21:00", "21:30", "22:00"]

    book = f"{url}/{event['slug']}/bookings/"
    no_slot = client.post(book, {"kind": "tickets", "quantity": 2, **guest()}, format="json")
    assert no_slot.json()["code"] == "slot_required"
    ok = client.post(
        book, {"kind": "tickets", "quantity": 2, "slot_time": "21:30", **guest()}, format="json"
    )
    assert ok.status_code == 201
    full = client.post(
        book, {"kind": "tickets", "quantity": 2, "slot_time": "21:30", **guest()}, format="json"
    )
    assert full.json()["code"] == "slot_full"
    left = client.get(f"{url}/{event['slug']}/").json()["slots"]
    assert left[1] == {"time": "21:30", "left": 1}


def test_same_idempotency_key_books_once(admin, public):
    client, url = public
    event = publish(admin, make_event(admin))
    body = {"kind": "tickets", "quantity": 2, **guest()}
    a = client.post(
        f"{url}/{event['slug']}/bookings/", body, format="json", HTTP_IDEMPOTENCY_KEY="k1"
    )
    b = client.post(
        f"{url}/{event['slug']}/bookings/", body, format="json", HTTP_IDEMPOTENCY_KEY="k1"
    )
    assert a.status_code == 201
    assert b.status_code == 200
    assert a.json()["reference"] == b.json()["reference"]
    assert EventBooking.objects.count() == 1


# --- staff bookings ----------------------------------------------------------------------


def test_staff_book_check_in_and_cancel_frees_places(admin):
    event = publish(admin, make_event(admin))
    res = admin.post(
        f"{ADMIN}/{event['id']}/bookings/",
        {"kind": "tickets", "quantity": 5, "internal_notes": "Regulars", **guest()},
        format="json",
    )
    assert res.status_code == 201, res.data
    booking = res.data
    assert booking["source"] == "staff"
    assert admin.get(f"{ADMIN}/{event['id']}/").data["stats"]["tickets_left"] == 0

    checked = admin.patch(
        f"{ADMIN}/bookings/{booking['id']}/", {"status": "checked_in"}, format="json"
    )
    assert checked.data["status"] == "checked_in"
    back = admin.patch(f"{ADMIN}/bookings/{booking['id']}/", {"status": "confirmed"}, format="json")
    cancelled = admin.patch(
        f"{ADMIN}/bookings/{back.data['id']}/", {"status": "cancelled"}, format="json"
    )
    assert cancelled.data["status"] == "cancelled"
    assert admin.get(f"{ADMIN}/{event['id']}/").data["stats"]["tickets_left"] == 5
    again = admin.patch(
        f"{ADMIN}/bookings/{booking['id']}/", {"status": "confirmed"}, format="json"
    )
    assert again.status_code == 409


def test_staff_can_book_a_draft_event(admin):
    event = make_event(admin)
    res = admin.post(
        f"{ADMIN}/{event['id']}/bookings/", {"kind": "tickets", **guest()}, format="json"
    )
    assert res.status_code == 201


def test_day_list_shows_event_bookings(admin):
    event = publish(admin, make_event(admin))
    admin.post(f"{ADMIN}/{event['id']}/bookings/", {"kind": "tickets", **guest()}, format="json")
    assert len(admin.get(f"{ADMIN}/bookings/?date=2026-12-20").data) == 1
    assert admin.get(f"{ADMIN}/bookings/?date=2026-12-21").data == []


def test_table_type_with_bookings_cannot_be_removed(admin):
    event = publish(admin, make_event(admin))
    table_id = event["table_types"][0]["id"]
    admin.post(
        f"{ADMIN}/{event['id']}/bookings/",
        {"kind": "table", "table_type": table_id, **guest()},
        format="json",
    )
    res = admin.patch(f"{ADMIN}/{event['id']}/", {"table_types": []}, format="json")
    assert res.status_code == 400
    assert "table_types" in res.data


# --- emails ------------------------------------------------------------------------------


def test_online_booking_emails_the_guest_once(admin, public, django_capture_on_commit_callbacks):
    from django.core import mail

    client, url = public
    event = publish(admin, make_event(admin))
    body = {"kind": "tickets", "quantity": 2, **guest(customer_email="sam@example.com")}
    for _ in range(2):  # the same request twice: one booking, one email
        with django_capture_on_commit_callbacks(execute=True):
            res = client.post(
                f"{url}/{event['slug']}/bookings/", body, format="json", HTTP_IDEMPOTENCY_KEY="e1"
            )
    assert len(mail.outbox) == 1
    email = mail.outbox[0]
    reference = res.json()["reference"]
    assert email.to == ["sam@example.com"]
    assert "Bollywood Party Night" in email.subject and reference in email.subject
    assert "2 tickets" in email.body and "£20.00" in email.body
    assert "Sunday 20 December 2026" in email.body
    assert "pay at the venue" in email.alternatives[0][0]


def test_booking_without_email_sends_nothing(admin, public, django_capture_on_commit_callbacks):
    from django.core import mail

    client, url = public
    event = publish(admin, make_event(admin, pricing="free", ticket_price=None, table_types=[]))
    with django_capture_on_commit_callbacks(execute=True):
        res = client.post(
            f"{url}/{event['slug']}/bookings/", {"kind": "tickets", **guest()}, format="json"
        )
    assert res.status_code == 201
    assert mail.outbox == []


def test_restaurant_gets_an_alert_for_each_online_booking(
    admin, public, branch, django_capture_on_commit_callbacks
):
    from django.core import mail

    branch.email = "redhill@example.com"
    branch.save(update_fields=["email"])
    client, url = public
    event = publish(admin, make_event(admin))
    body = {"kind": "tickets", "quantity": 2, **guest(customer_email="sam@example.com")}
    with django_capture_on_commit_callbacks(execute=True):
        res = client.post(f"{url}/{event['slug']}/bookings/", body, format="json")
    reference = res.json()["reference"]
    alert = next(m for m in mail.outbox if m.to == ["redhill@example.com"])
    assert len(mail.outbox) == 2  # the guest's confirmation and the restaurant's alert
    assert "New event booking" in alert.subject and reference in alert.subject
    assert alert.reply_to == ["sam@example.com"]
    assert "07123 456789" in alert.body and "2 tickets" in alert.body


def test_alert_falls_back_to_the_configured_inbox(
    admin, public, settings, django_capture_on_commit_callbacks
):
    from django.core import mail

    settings.BOOKING_ALERT_EMAILS = ["owner@example.com"]
    client, url = public
    event = publish(admin, make_event(admin))
    with django_capture_on_commit_callbacks(execute=True):
        client.post(
            f"{url}/{event['slug']}/bookings/", {"kind": "tickets", **guest()}, format="json"
        )
    # No guest email: only the alert, which says so.
    assert [m.to for m in mail.outbox] == [["owner@example.com"]]
    assert "Not given" in mail.outbox[0].body and mail.outbox[0].reply_to == []
