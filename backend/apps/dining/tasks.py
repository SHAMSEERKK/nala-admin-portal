import logging

from celery import shared_task

from apps.dining.services.reservations import expire_stale_holds as _expire

logger = logging.getLogger(__name__)


@shared_task(name="apps.dining.tasks.expire_stale_holds")
def expire_stale_holds() -> int:
    """Housekeeping: mark lapsed holds / approval requests as expired (every minute).

    Availability never depends on this job: expired holds are ignored at read time and
    expired in-lock before any booking that needs their table.
    """
    count = _expire()
    if count:
        logger.info("Expired %s stale reservation holds", count)
    return count
