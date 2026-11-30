"""Create the development Super Admin account (idempotent, development only).

    python manage.py seed_admin
    python manage.py seed_admin --email someone@example.com --name "Someone" --password ...
    python manage.py seed_admin --reset-password

Defaults come from DEV_ADMIN_NAME / DEV_ADMIN_EMAIL / DEV_ADMIN_PASSWORD.
The password is set with Django's hasher directly, so the deliberately weak development
password ("123") does not require weakening the global AUTH_PASSWORD_VALIDATORS.
"""

import os

from django.conf import settings
from django.core.exceptions import ValidationError
from django.core.management.base import BaseCommand, CommandError
from django.core.validators import validate_email
from django.db import transaction

from apps.accounts.models import User, normalize_email_address

DEFAULT_NAME = "Nala Admin"
DEFAULT_EMAIL = "nalaadmin@gmail.com"
DEFAULT_PASSWORD = "123"  # noqa: S105 - requested local-dev default; command refuses prod


class Command(BaseCommand):
    help = "Create the development Super Admin account. Refuses to run in production."

    def add_arguments(self, parser):
        parser.add_argument("--email", default=os.environ.get("DEV_ADMIN_EMAIL", DEFAULT_EMAIL))
        parser.add_argument("--name", default=os.environ.get("DEV_ADMIN_NAME", DEFAULT_NAME))
        parser.add_argument(
            "--password", default=os.environ.get("DEV_ADMIN_PASSWORD", DEFAULT_PASSWORD)
        )
        parser.add_argument(
            "--reset-password",
            action="store_true",
            help="Reset the password if the admin account already exists.",
        )

    def handle(self, *args, **options):
        if settings.ENVIRONMENT == "production":
            raise CommandError("seed_admin is a development tool and cannot run in production.")

        email = normalize_email_address(options["email"])
        try:
            validate_email(email)
        except ValidationError as exc:
            raise CommandError(f"Invalid email address: {email!r}") from exc
        if not options["password"]:
            raise CommandError("A password is required (DEV_ADMIN_PASSWORD or --password).")

        with transaction.atomic():
            user = User.objects.select_for_update().filter(email__iexact=email).first()
            if user is None:
                user = User(
                    email=email,
                    full_name=options["name"],
                    is_active=True,
                    is_staff=True,
                    is_superuser=True,
                )
                user.set_password(options["password"])
                user.save()
                self.stdout.write(self.style.SUCCESS(f"Created development Super Admin {email}."))
                return

            if not (user.is_active and user.is_staff and user.is_superuser):
                raise CommandError(
                    f"A user with email {email} already exists but is not an active Super Admin. "
                    "It was left unchanged. Promote it manually or choose another email."
                )

            if options["reset_password"]:
                user.set_password(options["password"])
                user.save(update_fields=["password"])
                self.stdout.write(self.style.SUCCESS(f"Password reset for Super Admin {email}."))
            else:
                self.stdout.write(
                    f"Super Admin {email} already exists; left unchanged "
                    "(use --reset-password to reset its password)."
                )
