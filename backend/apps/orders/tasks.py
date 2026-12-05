import smtplib
import socket

from celery import shared_task

from apps.orders.notifications import deliver


@shared_task(
    autoretry_for=(smtplib.SMTPException, socket.error, TimeoutError),
    retry_backoff=30,
    retry_backoff_max=600,
    retry_jitter=True,
    max_retries=5,
    acks_late=True,
)
def send_order_notification(notification_id: int, token: str | None = None) -> None:
    """Send an order email; mail-server errors are retried with back-off (5 tries)."""
    deliver(notification_id, token)
