"""Write off expired stock now (normally Celery beat does this every 15 minutes).

python manage.py expire_inventory
"""

from django.core.management.base import BaseCommand

from apps.inventory.services.stock import expire_due_batches


class Command(BaseCommand):
    help = "Write off the remaining stock of expired batches as waste (all branches)."

    def handle(self, *args, **options):
        count = expire_due_batches()
        self.stdout.write(self.style.SUCCESS(f"{count} expired batch(es) written off as waste."))
