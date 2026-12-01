"""Concurrency: real threads and real PostgreSQL row locks. Stock is never taken twice."""

import threading
from collections import Counter

import pytest
from django.db import connection

from apps.core.exceptions import DomainError
from apps.inventory.models import StockBatch, TransactionKind
from apps.inventory.services import stock
from apps.inventory.tests.conftest import D, receive

pytestmark = pytest.mark.django_db(transaction=True)


def run_concurrently(n: int, fn):
    barrier = threading.Barrier(n)
    results: list = [None] * n

    def worker(i):
        try:
            barrier.wait()
            results[i] = ("ok", fn(i))
        except DomainError as exc:
            results[i] = ("refused", exc.code)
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


def test_concurrent_usage_never_takes_more_than_in_stock(frozen, branch, tomato):
    receive(branch, tomato, "3", validity_days=2)
    receive(branch, tomato, "2", validity_days=4)
    results = run_concurrently(
        8,
        lambda i: (
            stock.record_stock_out(
                branch,
                None,
                kind=TransactionKind.USAGE,
                item=tomato,
                quantity=D("1"),
                reason="kitchen",
            ).pk
        ),
    )
    kinds = Counter(r[0] for r in results)
    assert kinds == Counter({"ok": 5, "refused": 3}), results
    assert {r[1] for r in results if r[0] == "refused"} == {"insufficient_stock"}
    assert sum(b.quantity_remaining for b in StockBatch.objects.all()) == 0


def test_concurrent_void_of_same_waste_entry_happens_once(frozen, branch, tomato):
    receive(branch, tomato, "2")
    txn = stock.record_stock_out(
        branch, None, kind=TransactionKind.WASTE, item=tomato, quantity=D("2"), reason="spoiled"
    )
    results = run_concurrently(4, lambda i: stock.void_transaction(branch, None, txn, "dup").pk)
    assert Counter(r[0] for r in results) == Counter({"ok": 1, "refused": 3}), results
    assert StockBatch.objects.get().quantity_remaining == D("2")
