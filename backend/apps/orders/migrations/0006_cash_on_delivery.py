from django.db import migrations, models

OLD = "Pay by card or cash when your order arrives."
NEW = "Pay by cash when your order arrives."


def cash_only(apps, schema_editor):
    """Branches still on the old standard note move to the new one; their own wording stays."""
    apps.get_model("orders", "BranchOrderSettings").objects.filter(payment_note=OLD).update(
        payment_note=NEW
    )


class Migration(migrations.Migration):
    dependencies = [("orders", "0005_order_offers")]

    operations = [
        migrations.AlterField(
            model_name="branchordersettings",
            name="payment_note",
            field=models.CharField(default=NEW, max_length=200),
        ),
        migrations.RunPython(cash_only, migrations.RunPython.noop),
    ]
