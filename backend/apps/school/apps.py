# AttendSure Backend - School App Configuration
# File: D:\AttendSure\backend\apps\school\apps.py

from django.apps import AppConfig


class SchoolConfig(AppConfig):
    default_auto_field = "django.db.models.BigAutoField"
    name = "apps.school"
    label = "school"
    verbose_name = "School Setup & Classes"
