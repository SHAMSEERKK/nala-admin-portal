"""Create any missing default role (idempotent; existing roles are never changed).

Migrations already do this once; run it again after a database flush or when a release adds
a default role.
"""

from django.core.management.base import BaseCommand

from apps.accounts.models import Role, RolePermission
from apps.accounts.rbac import create_default_roles


class Command(BaseCommand):
    help = "Create any missing default staff role."

    def handle(self, *args, **options):
        created = create_default_roles(Role, RolePermission)
        self.stdout.write(f"Created: {', '.join(created)}." if created else "Nothing to create.")
