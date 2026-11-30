"""Create the restaurant branches from apps/branches/seed_data.py (idempotent).

    python manage.py seed_branches            # create missing branches only
    python manage.py seed_branches --update   # also overwrite seeded fields on existing ones

Branches are matched by `code` (case-insensitive). Existing branches are never changed
without --update, so edits made later in the admin portal are not lost. Safe to run in
any environment: branch records are reference data, not credentials.
"""

from django.core.exceptions import ValidationError
from django.core.management.base import BaseCommand, CommandError
from django.db import transaction

from apps.branches.models import Branch
from apps.branches.seed_data import BRANCHES


class Command(BaseCommand):
    help = "Create (or with --update, refresh) the restaurant branches."

    def add_arguments(self, parser):
        parser.add_argument(
            "--update",
            action="store_true",
            help="Overwrite seeded fields on branches that already exist.",
        )

    @transaction.atomic
    def handle(self, *args, **options):
        created = updated = unchanged = 0
        for data in BRANCHES:
            branch = Branch.objects.filter(code__iexact=data["code"]).first()
            if branch is None:
                branch = Branch(**data)
                self._save(branch)
                created += 1
                self.stdout.write(self.style.SUCCESS(f"Created branch {branch.code} {branch.name}"))
            elif options["update"]:
                for field, value in data.items():
                    setattr(branch, field, value)
                self._save(branch)
                updated += 1
                self.stdout.write(f"Updated branch {branch.code} {branch.name}")
            else:
                unchanged += 1
                self.stdout.write(f"Branch {branch.code} {branch.name} already exists; unchanged")

        self.stdout.write(
            self.style.SUCCESS(
                f"Branches: {created} created, {updated} updated, {unchanged} unchanged."
            )
        )

    @staticmethod
    def _save(branch: Branch) -> None:
        try:
            branch.full_clean()
        except ValidationError as exc:
            raise CommandError(f"Invalid seed data for {branch.code}: {exc}") from exc
        branch.save()
