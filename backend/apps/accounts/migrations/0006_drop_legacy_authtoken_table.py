# AttendSure Backend - Drop Unused DRF Authtoken Table
# File: D:\AttendSure\backend\apps\accounts\migrations\0006_drop_legacy_authtoken_table.py

from django.db import migrations


def drop_legacy_authtoken_table(apps, schema_editor):
    """Safely drop the unused authtoken_token table on existing SQLite/PostgreSQL databases.

    AttendSure uses SimpleJWT exclusively; dropping the obsolete table prevents
    stale foreign-key constraints to auth_user after removing rest_framework.authtoken
    from INSTALLED_APPS. On fresh databases where the table never existed, this is a no-op.
    """
    existing_tables = set(schema_editor.connection.introspection.table_names())
    if "authtoken_token" in existing_tables:
        quoted_table = schema_editor.quote_name("authtoken_token")
        schema_editor.execute(f"DROP TABLE IF EXISTS {quoted_table}")

    if "django_migrations" in existing_tables:
        with schema_editor.connection.cursor() as cursor:
            cursor.execute("DELETE FROM django_migrations WHERE app = %s", ["authtoken"])


class Migration(migrations.Migration):

    dependencies = [
        ("accounts", "0005_remove_parentpushtoken_idx_push_student_active_and_more"),
    ]

    operations = [
        migrations.RunPython(drop_legacy_authtoken_table, migrations.RunPython.noop),
    ]
