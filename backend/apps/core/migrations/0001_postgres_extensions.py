"""PostgreSQL extensions required by the planned schema (decision D11 in database.md).

The app database role needs CREATE privilege on the database, or the extensions must be
pre-created by the owner role (the Docker init script does this for local development).
"""

from django.contrib.postgres.operations import (
    BtreeGistExtension,
    CITextExtension,
    CryptoExtension,
    TrigramExtension,
)
from django.db import migrations


class Migration(migrations.Migration):
    initial = True
    dependencies: list = []

    operations = [
        BtreeGistExtension(),
        CITextExtension(),
        CryptoExtension(),
        TrigramExtension(),
    ]
