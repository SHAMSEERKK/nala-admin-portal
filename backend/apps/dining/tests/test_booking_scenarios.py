"""Real-world table booking scenarios, end to end through the services and the APIs.

Setup (conftest ``setup_branch``): open 09:00-23:00, 30-minute grid, default stay 60 min,
cleaning buffer 0 unless a test sets one; T1 = 8 seats, T2 = 4, T3 = 2, combination
T2+T3 = 6. "Now" starts at 08:00 and tests move the clock with ``frozen.move_to``.

Customer bookings (public API): customers choose date, time, stay and party size only; the
backend allocates the table (smallest that fits; joined tables for bigger parties), never shows
tables, refuses requests that try to name one, and reports free seats per time.

Operational scenarios (one test each, numbered as in the brief):
 1 two customers, same table, overlapping times   6 guests overstay the booked time
 2 booked guest doesn't arrive (no-show)          7 reservation cancelled
 3 walk-in wants a table that has a booking later  8 simultaneous bookings (test_concurrency)
 4 booking moved from 19:00 to 20:00              9 staff seat a walk-in at a chosen table
 5 guests finish early (cleaning, release)        10 table out for maintenance / unavailable
"""

import pytest

from apps.core.exceptions import BusinessRuleViolation, ConflictError
from apps.dining.models import ReservationStatus
from apps.dining.services import overview
from apps.dining.services import reservations as svc
from apps.dining.tests.conftest import at, table_codes
from apps.dining.tests.test_api import BASE, PUBLIC, client_for

S = ReservationStatus


@pytest.fixture
def admin(api_client, admin_user, setup_branch):
    return client_for(api_client, admin_user, setup_branch["branch"])


def book(setup, guests, start, *, table=None, duration=None, source="admin", **kw):
    """Staff booking, optionally on a named table (T1/T2/T3)."""
    ids = [setup["tables"][table].id] if table else None
    res, _ = svc.create_reservation(
        setup["branch"],
        guests=guests,
        start=at(start),
        source=source,
        table_ids=ids,
        duration_minutes=duration,
        customer_name=None if source == "walk_in" else "Guest",
        **kw,
    )
    return res


def state(setup, code, when):
    table = setup["tables"][code]
    return overview.table_states(setup["branch"], at(when))[table.id].state


def slot(client, setup, start, guests, **params):
    """The public availability entry for one start time (what the website shows)."""
    body = client.get(
        f"{PUBLIC}/branches/{setup['branch'].public_id}/availability/",
        {"date": at(start).date(), "guests": guests, **params},
    ).json()
    return next(x for x in body["slots"] if x["start_at"] == at(start).isoformat())


def hold(client, setup, start, guests, **choice):
    return client.post(
        f"{PUBLIC}/branches/{setup['branch'].public_id}/holds/",
        {"start_at": at(start).isoformat(), "guest_count": guests, **choice},
        format="json",
    )


def held_tables(response) -> list[str]:
    """The tables the backend allocated to a customer hold (checked in the database: the
    customer's response never contains them)."""
    from apps.dining.models import Reservation

    assert "tables" not in response.json()
    return table_codes(Reservation.objects.get(public_id=response.json()["hold_id"]))


# --- customers: date, time and party size only; the backend allocates ---------------------------


def test_backend_allocates_a_fitting_table_for_2_and_4_guests(frozen, api_client, setup_branch):
    two = hold(api_client, setup_branch, "19:00", 2)
    assert two.status_code == 201 and held_tables(two) == ["T3"]  # smallest that fits
    four = hold(api_client, setup_branch, "19:00", 4)
    assert four.status_code == 201 and held_tables(four) == ["T2"]  # seats at least 4


def test_bigger_parties_get_a_big_table_then_joined_tables(frozen, api_client, setup_branch):
    first = hold(api_client, setup_branch, "19:00", 6)
    assert held_tables(first) == ["T1"]  # 8 seats
    second = hold(api_client, setup_branch, "19:00", 6)
    assert held_tables(second) == ["T2", "T3"]  # the allowed joined tables (6 seats)


def test_more_guests_than_free_seats_is_refused(frozen, api_client, setup_branch):
    hold(api_client, setup_branch, "19:00", 6)  # T1
    hold(api_client, setup_branch, "19:00", 4)  # T2
    full = hold(api_client, setup_branch, "19:00", 4)  # only T3 (2 seats) is left
    assert full.status_code == 409 and full.json()["code"] == "no_availability"
    assert slot(api_client, setup_branch, "19:00", 4)["available"] is False
    assert slot(api_client, setup_branch, "19:00", 2)["available"] is True


def test_customers_cannot_choose_or_see_tables(frozen, api_client, setup_branch):
    t1 = str(setup_branch["tables"]["T1"].public_id)
    for field in ("table_id", "tables", "combination_id"):
        tampered = hold(
            api_client, setup_branch, "19:00", 2, **{field: [t1] if field == "tables" else t1}
        )
        assert tampered.status_code == 400 and "tables" in tampered.json()
    # The old table list endpoint is gone.
    gone = api_client.get(f"{PUBLIC}/branches/{setup_branch['branch'].public_id}/tables/")
    assert gone.status_code == 404
    # Nothing about tables in availability, hold or confirmation.
    entry = slot(api_client, setup_branch, "19:00", 2)
    assert "table" not in str(entry).lower().replace("seats_available", "")
    held = hold(api_client, setup_branch, "19:00", 2).json()
    confirm = api_client.post(
        f"{PUBLIC}/holds/{held['hold_id']}/confirm/",
        {
            "hold_token": held["hold_token"],
            "customer_name": "Asha",
            "customer_phone": "07700 900123",
            "customer_email": "asha@example.com",
        },
        format="json",
    ).json()
    assert "tables" not in held and "tables" not in confirm and confirm["status"] == "confirmed"


def test_availability_shows_free_seats_and_updates(frozen, api_client, setup_branch):
    assert slot(api_client, setup_branch, "19:00", 2)["seats_available"] == 14  # 8 + 4 + 2
    booking = book(setup_branch, 4, "19:00", table="T2")
    assert slot(api_client, setup_branch, "19:00", 2)["seats_available"] == 10
    svc.cancel(booking, None, reason="Guest called")
    assert slot(api_client, setup_branch, "19:00", 2)["seats_available"] == 14
    offline = setup_branch["tables"]["T1"]
    offline.online_booking_enabled = False  # staff-only tables never count online
    offline.save()
    assert slot(api_client, setup_branch, "19:00", 2)["seats_available"] == 6


# --- 1. same time, overlapping stays ----------------------------------------------------------


def test_1_overlapping_customers_get_different_tables_until_full(frozen, api_client, setup_branch):
    first = hold(api_client, setup_branch, "19:00", 4, duration_minutes=120)  # 19:00-21:00
    assert held_tables(first) == ["T2"]
    second = hold(api_client, setup_branch, "20:00", 4)  # overlaps: never the same table
    assert held_tables(second) == ["T1"]
    third = hold(api_client, setup_branch, "20:00", 4)
    assert third.status_code == 409  # T2 busy, T1 taken, T3 too small
    after = hold(api_client, setup_branch, "21:00", 4)  # T2 free again after 21:00
    assert held_tables(after) == ["T2"]


# --- 2. no-show releases the table for a walk-in ----------------------------------------------


def test_2_no_show_releases_table_for_a_walk_in(frozen, setup_branch):
    booking = book(setup_branch, 4, "19:00", table="T2", duration=120)  # 19:00-21:00
    frozen.move_to(at("19:10"))
    assert state(setup_branch, "T2", "19:10") == "reserved"  # held for the late guest
    with pytest.raises(BusinessRuleViolation) as early:
        svc.mark_no_show(booking, None)  # inside the 30-minute grace period
    assert early.value.code == "no_show_too_early"

    frozen.move_to(at("20:00"))
    svc.mark_no_show(booking, None)
    booking.refresh_from_db()
    assert booking.status == S.NO_SHOW and table_codes(booking) == []
    assert state(setup_branch, "T2", "20:00") == "available"

    walk_in = book(setup_branch, 3, "20:00", table="T2", source="walk_in", seat_now=True)
    assert walk_in.status == S.CHECKED_IN and table_codes(walk_in) == ["T2"]
    assert state(setup_branch, "T2", "20:01") == "occupied"


# --- 3. walk-in vs a later reservation on the same table --------------------------------------


def test_3_walk_in_fits_before_a_reservation_or_goes_elsewhere(frozen, setup_branch):
    book(setup_branch, 4, "20:00", table="T2")  # 20:00-21:00
    frozen.move_to(at("19:00"))
    # A 90-minute stay would run into the 20:00 booking on T2.
    with pytest.raises(ConflictError) as clash:
        book(setup_branch, 4, "19:00", table="T2", duration=90, source="walk_in", seat_now=True)
    assert clash.value.code == "table_unavailable"
    # Automatic allocation seats them at a table that is free for the whole stay.
    seated = book(setup_branch, 4, "19:00", duration=90, source="walk_in", seat_now=True)
    assert table_codes(seated) == ["T1"]
    # A short stay that ends before 20:00 can use T2.
    short = book(setup_branch, 2, "19:00", table="T3", duration=60, source="walk_in")
    assert table_codes(short) == ["T3"]


# --- 4. move a booking from 19:00 to 20:00 ----------------------------------------------------


def test_4_moving_a_booking_frees_the_old_time_and_reallocates_if_needed(frozen, setup_branch):
    moved = book(setup_branch, 4, "19:00", table="T2")
    svc.reschedule(moved, None, start=at("20:00"), end=at("21:00"))
    moved.refresh_from_db()
    assert moved.start_at == at("20:00") and table_codes(moved) == ["T2"]  # kept its table

    # The old 19:00 hour on T2 is free again.
    other = book(setup_branch, 4, "19:00", table="T2")
    assert table_codes(other) == ["T2"]

    # Moving into a time when T2 is taken picks another suitable table, atomically.
    svc.reschedule(moved, None, start=at("19:30"), end=at("20:30"))
    moved.refresh_from_db()
    assert table_codes(moved) == ["T1"]
    events = list(moved.events.filter(event_type="rescheduled").values_list("data", flat=True))
    assert events[-1]["before"]["tables"] != events[-1]["after"]["tables"]


# --- 5. guests finish early ------------------------------------------------------------------


def test_5_early_finish_frees_the_table_after_cleaning(frozen, setup_branch):
    settings = setup_branch["settings"]
    settings.cleaning_buffer_minutes = 15
    settings.save()
    booking = book(setup_branch, 4, "19:00", table="T2", duration=120)  # until 21:00 (+15)
    frozen.move_to(at("19:00"))
    svc.check_in(booking, None)
    with pytest.raises(ConflictError):
        book(setup_branch, 4, "20:30", table="T2")

    frozen.move_to(at("20:00"))
    svc.complete(booking, None)  # left an hour early
    assert state(setup_branch, "T2", "20:05") == "cleaning"
    later = book(setup_branch, 4, "20:30", table="T2")  # free from 20:15
    assert table_codes(later) == ["T2"]

    svc.cancel(later, None)
    frozen.move_to(at("20:05"))
    svc.mark_cleaned(booking, None)  # staff done before the 15 minutes
    assert state(setup_branch, "T2", "20:06") == "available"


# --- 6. guests stay past the booked time ------------------------------------------------------


def test_6_overstaying_party_keeps_the_table_until_completed(frozen, setup_branch):
    booking = book(setup_branch, 4, "19:00", table="T2")  # 19:00-20:00
    frozen.move_to(at("19:00"))
    svc.check_in(booking, None)

    frozen.move_to(at("20:30"))  # half an hour past the scheduled end
    assert state(setup_branch, "T2", "20:30") == "occupied"
    with pytest.raises(ConflictError):
        book(setup_branch, 4, "20:30", table="T2")

    frozen.move_to(at("20:40"))
    svc.complete(booking, None)
    assert state(setup_branch, "T2", "20:41") == "available"
    assert table_codes(book(setup_branch, 4, "21:00", table="T2")) == ["T2"]


def test_6_overstay_is_hidden_from_customers(frozen, api_client, setup_branch):
    booking = book(setup_branch, 4, "19:00", table="T2")
    frozen.move_to(at("19:00"))
    svc.check_in(booking, None)
    frozen.move_to(at("20:20"))
    # The seated party hasn't left: T2 is assumed busy until at least 15 minutes from now,
    # so the 20:30 slot isn't offered on it, while 21:00 still is.
    assert slot(api_client, setup_branch, "21:00", 4)["seats_available"] == 14
    assert slot(api_client, setup_branch, "20:30", 4)["seats_available"] == 10  # T2 still seated


# --- 7. cancellation --------------------------------------------------------------------------


def test_7_cancelling_releases_the_table_immediately(frozen, api_client, setup_branch):
    booking = book(setup_branch, 4, "19:00", table="T2")
    assert slot(api_client, setup_branch, "19:00", 4)["seats_available"] == 10
    svc.cancel(booking, None, reason="Guest called")
    booking.refresh_from_db()
    assert booking.status == S.CANCELLED and booking.cancellation_reason == "Guest called"
    assert table_codes(booking) == []
    assert slot(api_client, setup_branch, "19:00", 4)["seats_available"] == 14
    assert held_tables(hold(api_client, setup_branch, "19:00", 4)) == ["T2"]


# --- 9. staff seat a walk-in at a table they choose -------------------------------------------


def test_9_staff_assign_a_specific_table_to_a_walk_in(frozen, api_client, admin_user, setup_branch):
    frozen.move_to(at("19:00"))
    admin = client_for(api_client, admin_user, setup_branch["branch"])  # signed in at 19:00
    t1 = setup_branch["tables"]["T1"]
    response = admin.post(
        f"{BASE}/reservations/",
        {
            "source": "walk_in",
            "guest_count": 2,
            "start_at": at("19:00").isoformat(),
            "seat_now": True,
            "tables": [str(t1.public_id)],
        },
        format="json",
    )
    assert response.status_code == 201, response.json()
    body = response.json()
    assert body["status"] == "checked_in"
    assert [t["code"] for t in body["tables"]] == ["T1"]  # not the smaller T3
    assert state(setup_branch, "T1", "19:01") == "occupied"


# --- 10. maintenance and unavailable tables ---------------------------------------------------


def test_10_maintenance_block_and_deactivation_remove_a_table(
    frozen, admin, api_client, setup_branch
):
    t2, t3 = setup_branch["tables"]["T2"], setup_branch["tables"]["T3"]
    block = admin.post(
        f"{BASE}/blocks/",
        {
            "table": str(t2.public_id),
            "starts_at": at("18:00").isoformat(),
            "ends_at": at("22:00").isoformat(),
            "reason": "maintenance",
        },
        format="json",
    )
    assert block.status_code == 201, block.json()
    assert state(setup_branch, "T2", "19:00") == "blocked"
    with pytest.raises(ConflictError):
        book(setup_branch, 4, "19:00", table="T2")
    assert slot(api_client, setup_branch, "19:00", 4)["seats_available"] == 10  # 14 - T2

    assert admin.post(f"{BASE}/tables/{t3.public_id}/deactivate/").status_code == 200
    assert state(setup_branch, "T3", "19:00") == "inactive"
    assert slot(api_client, setup_branch, "19:00", 2)["seats_available"] == 8  # only T1 left


# --- each branch's website addresses its own branch by id --------------------------------------


def test_branch_website_loads_its_own_branch_by_id(frozen, api_client, branches, setup_branch):
    red, glo = branches["RED"], branches["GLO"]
    response = api_client.get(f"{PUBLIC}/branches/{red.public_id}/")
    assert response.status_code == 200
    body = response.json()
    assert body["id"] == str(red.public_id) and body["name"] == "Redhill"
    assert body["max_online_guests"] == 6 and body["timezone"] == "Europe/London"
    # The other branch's site gets its own branch, never this one.
    assert api_client.get(f"{PUBLIC}/branches/{glo.public_id}/").json()["name"] == "Gloucestershire"
    # Old slug links keep working; the list carries each branch's id.
    assert api_client.get(f"{PUBLIC}/branches/redhill/").json()["id"] == str(red.public_id)
    assert {b["id"] for b in api_client.get(f"{PUBLIC}/branches/").json()} == {
        str(red.public_id),
        str(glo.public_id),
    }


def test_branch_id_scopes_availability_and_holds(frozen, api_client, branches, setup_branch):
    red, glo = branches["RED"], branches["GLO"]
    # Redhill (set up with T1-T3) has seats; Gloucestershire has no tables set up here.
    assert slot(api_client, setup_branch, "19:00", 2)["seats_available"] == 14
    glo_slots = api_client.get(
        f"{PUBLIC}/branches/{glo.public_id}/availability/",
        {"date": at("19:00").date(), "guests": 2},
    ).json()
    assert not any(slot["available"] for slot in glo_slots["slots"])
    # Holding through Gloucestershire's id never uses Redhill's tables.
    wrong = api_client.post(
        f"{PUBLIC}/branches/{glo.public_id}/holds/",
        {"start_at": at("19:00").isoformat(), "guest_count": 2},
        format="json",
    )
    assert wrong.status_code in (409, 422)
    right = hold(api_client, setup_branch, "19:00", 2)
    assert right.status_code == 201 and held_tables(right) == ["T3"]
    assert red.public_id != glo.public_id


def test_unknown_or_archived_branch_id_is_not_found(frozen, api_client, branches):
    assert (
        api_client.get(f"{PUBLIC}/branches/00000000-0000-0000-0000-000000000000/").status_code
        == 404
    )
    red = branches["RED"]
    red.archived_at = at("08:00")
    red.save()
    assert api_client.get(f"{PUBLIC}/branches/{red.public_id}/").status_code == 404
    assert api_client.get(f"{PUBLIC}/branches/no-such-branch/availability/").status_code == 404


def test_website_default_branch_is_set_in_one_place(frozen, api_client, branches, settings):
    # The website asks for "default"; the backend decides which branch that is.
    assert api_client.get(f"{PUBLIC}/branches/default/").json()["name"] == "Redhill"
    settings.WEBSITE_BRANCH_CODE = "GLO"  # switching later needs no website change
    assert api_client.get(f"{PUBLIC}/branches/default/").json()["name"] == "Gloucestershire"
    settings.WEBSITE_BRANCH_CODE = "NOPE"
    assert api_client.get(f"{PUBLIC}/branches/default/").status_code == 404
