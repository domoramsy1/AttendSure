# AttendSure Backend - Attendance App Configuration
# File: D:\AttendSure\backend\apps\attendance\apps.py

from django.apps import AppConfig


class AttendanceConfig(AppConfig):
    default_auto_field = "django.db.models.BigAutoField"
    name = "apps.attendance"
    label = "attendance"
    verbose_name = "Class Attendance & Exit Passes"
