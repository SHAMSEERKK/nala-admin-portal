from django.db import migrations


def create_roles(apps, schema_editor):
    from apps.accounts.rbac import create_default_roles

    create_default_roles(
        apps.get_model("accounts", "Role"), apps.get_model("accounts", "RolePermission")
    )


class Migration(migrations.Migration):
    dependencies = [("accounts", "0003_roles")]

    # Reversing drops the tables (0003), so there is nothing to undo here.
    operations = [migrations.RunPython(create_roles, migrations.RunPython.noop)]
