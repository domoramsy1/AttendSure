# AttendSure Backend - Accounts App Configuration
# File: D:\AttendSure\backend\apps\accounts\apps.py

from django.apps import AppConfig


class AccountsConfig(AppConfig):
    default_auto_field = "django.db.models.BigAutoField"
    name = "apps.accounts"
    label = "accounts"
    verbose_name = "Accounts & Teachers"

    def ready(self):
        # Register shared cache system check, production LocMemCache warning, and media cleanup signals
        from common.cache_utils import warn_if_local_cache_in_production
        from common.media_cleanup import register_media_cleanup_signals

        warn_if_local_cache_in_production()
        register_media_cleanup_signals()
