import logging

from celery import shared_task

from apps.inventory.services.stock import expire_due_batches

logger = logging.getLogger(__name__)


@shared_task(name="apps.inventory.tasks.expire_batches")
def expire_batches() -> int:
    """Mark batches Wasted once their branch's local date reaches the expiry date
    (Celery beat, every 15 minutes; idempotent).

    Stock actions never depend on this job: expired batches are unusable from the start
    of their expiry day and are marked Wasted under lock by any action that meets them.
    """
    count = expire_due_batches()
    if count:
        logger.info("Marked %s expired stock batches as wasted", count)
    return count
