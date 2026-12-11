# AttendSure Backend - Background Task Runner Setup
# File: D:\AttendSure\backend\config\celery.py

import os
from celery import Celery
from celery.schedules import crontab

os.environ.setdefault("DJANGO_SETTINGS_MODULE", "config.settings")

app = Celery("attendsure")
app.config_from_object("django.conf:settings", namespace="CELERY")
app.autodiscover_tasks()

app.conf.beat_schedule = {
    "run-daily-loafing-audit-every-15-minutes": {
        "task": "apps.campus.tasks.run_scheduled_loafing_audit",
        "schedule": 900.0,
    },
    "flush-expired-jwt-tokens-daily": {
        "task": "apps.campus.tasks.flush_expired_jwt_tokens",
        "schedule": crontab(hour=2, minute=30),
    },
}
