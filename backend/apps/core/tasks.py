import smtplib
import socket

from celery import shared_task
from django.core.mail import EmailMultiAlternatives

from apps.core.mail import from_address


@shared_task(
    autoretry_for=(smtplib.SMTPException, socket.error, TimeoutError),
    retry_backoff=30,
    retry_backoff_max=600,
    retry_jitter=True,
    max_retries=5,
    acks_late=True,
)
def send_guest_email(
    *, to: list[str] | str, subject: str, text: str, html: str, reply_to: list[str]
) -> None:
    """Send one email (to a guest, or a booking alert to the restaurant); mail-server
    errors are retried with back-off (5 tries)."""
    if isinstance(to, str):
        to = [to]
    message = EmailMultiAlternatives(
        subject=subject, body=text, from_email=from_address(), to=to, reply_to=reply_to or None
    )
    message.attach_alternative(html, "text/html")
    message.send()
