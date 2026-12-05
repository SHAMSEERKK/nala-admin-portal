"""Concurrency: real threads, real PostgreSQL row locks and exclusion constraint.

Each worker uses its own database connection, all start together behind a barrier.
"""

import threading
from collections import Counter

import pytest
from django.db import connection

from apps.core.exceptions import DomainError
from apps.dining.models import Reservation, ReservationTable
from apps.dining.services import reservations as svc
from apps.dining.tests.conftest import at

pytestmark = pytest.mark.django_db(transaction=True)


def run_concurrently(n: int, fn):
    barrier = threading.Barrier(n)
    results: list = [None] * n

    def worker(i):
        try:
            barrier.wait()
            results[i] = ("ok", fn(i))
        except DomainError as exc:
            results[i] = ("conflict", exc.code)
        except Exception as exc:  # surfaced in the assertion message
            results[i] = ("error", repr(exc))
        finally:
            connection.close()

    threads = [threading.Thread(target=worker, args=(i,)) for i in range(n)]
    for t in threads:
        t.start()
    for t in threads:
        t.join(timeout=60)
    return results


def assert_no_overlaps():
    rows = list(
        ReservationTable.objects.filter(is_active=True).values_list("table_id", "blocked_range")
    )
    for i, (table_a, range_a) in enumerate(rows):
        for table_b, range_b in rows[i + 1 :]:
            if table_a == table_b:
                assert not (range_a.lower < range_b.upper and range_b.lower < range_a.upper)


def test_concurrent_auto_allocation_never_double_books(frozen, setup_branch):
    branch = setup_branch["branch"]
    results = run_concurrently(
        8,
        lambda i: svc.create_reservation(branch, guests=4, start=at("12:00"), source="admin")[0].id,
    )
    kinds = Counter(r[0] for r in results)
    assert kinds["error"] == 0, results
    # 4 guests fit T2 or T1 only (T2+T3 needs T2 too): exactly two winners.
    assert kinds["ok"] == 2, results
    assert {r[1] for r in results if r[0] == "conflict"} <= {"no_availability", "slot_taken"}
    assert_no_overlaps()


def test_concurrent_requests_for_the_same_table(frozen, setup_branch):
    branch = setup_branch["branch"]
    t2 = setup_branch["tables"]["T2"]
    results = run_concurrently(
        6,
        lambda i: (
            svc.create_reservation(
                branch, guests=4, start=at("18:00"), source="phone", table_ids=[t2.id]
            )[0].id
        ),
    )
    kinds = Counter(r[0] for r in results)
    assert kinds == Counter({"ok": 1, "conflict": 5}), results
    assert Reservation.objects.count() == 1
    assert_no_overlaps()


def test_concurrent_duplicate_submissions_create_one_reservation(frozen, setup_branch):
    branch = setup_branch["branch"]
    results = run_concurrently(
        5,
        lambda i: (
            svc.create_reservation(
                branch, guests=2, start=at("13:00"), source="admin", idempotency_key="dup-1"
            )[0].id
        ),
    )
    ids = {r[1] for r in results if r[0] == "ok"}
    assert len(ids) == 1, results
    assert Reservation.objects.count() == 1


def test_database_rejects_overlap_even_if_service_is_bypassed(frozen, setup_branch):
    """The exclusion constraint is the last line of defence."""
    from django.db import IntegrityError, transaction

    branch = setup_branch["branch"]
    res = svc.create_reservation(branch, guests=4, start=at("12:00"), source="admin")[0]
    t2 = setup_branch["tables"]["T2"]
    other = Reservation.objects.create(
        branch=branch,
        guest_count=4,
        service_date=res.service_date,
        start_at=at("12:30"),
        end_at=at("13:30"),
        source="admin",
        status="confirmed",
    )
    with pytest.raises(IntegrityError), transaction.atomic():
        ReservationTable.objects.create(
            reservation=other, table=t2, branch=branch, blocked_range=(at("12:30"), at("13:30"))
        )


def test_online_hold_and_walk_in_race_for_the_same_table(frozen, setup_branch):
    """An online customer and a host take the last 2-seat table at the same moment."""
    branch, tables = setup_branch["branch"], setup_branch["tables"]
    # Leave only T3 (2 seats) free at 12:00 for parties of two.
    svc.create_reservation(branch, guests=8, start=at("12:00"), source="admin")
    svc.create_reservation(branch, guests=4, start=at("12:00"), source="admin")

    def attempt(i):
        if i % 2:
            return svc.create_hold(branch, guests=2, start=at("12:00"))[0].id
        return svc.create_reservation(
            branch, guests=2, start=at("12:00"), source="walk_in", table_ids=[tables["T3"].id]
        )[0].id

    results = run_concurrently(6, attempt)
    kinds = Counter(r[0] for r in results)
    assert kinds["error"] == 0, results
    assert kinds["ok"] == 1, results
    assert all(
        r[1] in ("no_availability", "slot_taken", "table_unavailable")
        for r in results
        if r[0] == "conflict"
    )
    assert_no_overlaps()
    assert Reservation.objects.filter(status__in=["held", "confirmed"]).count() == 3


def test_schedule_closure_racing_reservations_never_leaves_a_booking_inside_it(
    frozen, setup_branch
):
    """A partial closure and bookings for the closed hour race. The schedule lock
    serialises them: either the closure is refused (409: a booking already exists) or the
    bookings are refused (closed_period). Never both committed."""
    from datetime import time

    from apps.dining.models import ScheduleClosure
    from apps.dining.services import schedule_admin

    branch = setup_branch["branch"]

    def work(i):
        if i == 0:
            schedule_admin.add_closures(
                branch,
                None,
                kind="partial_closure",
                scope="date",
                dates=[at("13:00").date()],
                start_time=time(13),
                end_time=time(14),
            )
            return "closure"
        return svc.create_reservation(
            branch, guests=2, start=at("13:00"), source="admin", duration_minutes=60
        )[0].id

    results = run_concurrently(5, work)
    assert not [r for r in results if r[0] == "error"], results
    closures = ScheduleClosure.objects.filter(branch=branch, cancelled_at__isnull=True).count()
    booked = Reservation.objects.filter(
        branch=branch, start_at=at("13:00"), status="confirmed"
    ).count()
    assert not (closures and booked), results
    assert closures or booked


# --- customers booking at the same moment (scenario 8) ---------------------------------------


def test_customers_booking_at_once_get_different_tables(frozen, setup_branch):
    branch = setup_branch["branch"]
    results = run_concurrently(
        3, lambda i: svc.create_hold(branch, guests=2, start=at("19:00"))[0].id
    )
    assert [r[0] for r in results] == ["ok", "ok", "ok"], results  # T3, T2, T1
    assert_no_overlaps()


def test_more_customers_than_tables_at_once_never_double_book(frozen, setup_branch):
    branch = setup_branch["branch"]
    results = run_concurrently(
        6, lambda i: svc.create_hold(branch, guests=4, start=at("19:00"))[0].id
    )
    kinds = Counter(r[0] for r in results)
    assert kinds == {"ok": 2, "conflict": 4}, results  # only T2 and T1 seat 4
    assert Reservation.objects.filter(status="held").count() == 2
    assert_no_overlaps()
