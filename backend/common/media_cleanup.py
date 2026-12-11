# AttendSure Backend - Transaction-Safe Uploaded Media Cleanup Helper
# File: D:\AttendSure\backend\common\media_cleanup.py

"""
Safely deletes replaced, cleared, or deleted uploaded files strictly after the
database transaction commits (`transaction.on_commit`), preventing orphaned disk
files while never touching shared/default assets or paths outside MEDIA_ROOT.
"""

from __future__ import annotations

import logging
import os
from pathlib import Path
from typing import Iterable

from django.conf import settings
from django.db import transaction
from django.db.models import Q
from django.db.models.signals import post_delete, pre_save

logger = logging.getLogger(__name__)

MANAGED_MEDIA_SUBDIRS: frozenset[str] = frozenset(
    {"students", "teachers", "school_logos", "exit_passes", "avatars"}
)
PROTECTED_NAME_PREFIXES: tuple[str, ...] = ("default_", "default.", "placeholder_", "sample_")
PROTECTED_PATH_SEGMENTS: frozenset[str] = frozenset({"defaults", "default", "static", "branding", "shared"})

_SIGNALS_REGISTERED = False


def normalize_media_relative_path(raw_value) -> str | None:
    """
    Normalizes a FileField/ImageField or `/media/...` CharField value into a clean
    POSIX relative path beneath MEDIA_ROOT, or returns None for external/invalid values.
    """
    if raw_value is None:
        return None

    if hasattr(raw_value, "name"):
        raw_str = str(getattr(raw_value, "name") or "").strip()
    elif isinstance(raw_value, str):
        raw_str = raw_value.strip()
    else:
        return None

    if not raw_str or raw_str.lower() in ("none", "null", "undefined"):
        return None

    lowered = raw_str.lower()
    if lowered.startswith(("http://", "https://", "data:", "file:", "blob:")):
        return None
    if "\x00" in raw_str:
        return None

    posix = raw_str.split("?", 1)[0].split("#", 1)[0].replace("\\", "/").strip()
    media_url = "/" + str(getattr(settings, "MEDIA_URL", "/media/") or "/media/").strip("/") + "/"
    if posix.startswith(media_url):
        posix = posix[len(media_url) :]
    elif posix.startswith(media_url.lstrip("/")):
        posix = posix[len(media_url.lstrip("/")) :]
    elif posix.startswith("/media/"):
        posix = posix[len("/media/") :]
    elif posix.startswith("media/"):
        posix = posix[len("media/") :]

    posix = posix.lstrip("/")
    if not posix or ":" in posix.split("/", 1)[0]:
        return None

    parts = [p for p in posix.split("/") if p not in ("", ".")]
    if not parts or any(p == ".." for p in parts):
        return None
    return "/".join(parts)


def is_protected_media_path(rel_path: str) -> bool:
    """Returns True for shared, default, or non-managed asset paths that must never be deleted."""
    parts = [p.lower() for p in rel_path.split("/") if p]
    if len(parts) < 2:
        return True
    if any(seg in PROTECTED_PATH_SEGMENTS for seg in parts[:-1]):
        return True
    filename = parts[-1]
    if any(filename.startswith(prefix) for prefix in PROTECTED_NAME_PREFIXES):
        return True
    return False


def resolve_safe_media_path(rel_path: str, *, require_managed_subdir: bool = True) -> Path | None:
    """
    Resolves `rel_path` strictly inside `settings.MEDIA_ROOT`, refusing symlinks,
    parent traversal, directories, and protected default assets.
    """
    normalized = normalize_media_relative_path(rel_path)
    if not normalized:
        return None
    if is_protected_media_path(normalized):
        return None

    top_dir = normalized.split("/", 1)[0].lower()
    if require_managed_subdir and top_dir not in MANAGED_MEDIA_SUBDIRS:
        return None

    media_root = Path(settings.MEDIA_ROOT).resolve()
    candidate = media_root.joinpath(*normalized.split("/"))
    if candidate.is_symlink():
        return None
    try:
        resolved = candidate.resolve()
    except OSError:
        return None

    if resolved == media_root or not resolved.is_relative_to(media_root):
        return None
    return resolved


def collect_referenced_media_paths() -> set[str]:
    """Collects every normalized relative media path currently referenced by live DB rows."""
    from apps.accounts.models import TeacherProfile
    from apps.attendance.models import ExitPass
    from apps.school.models import SchoolSettings
    from apps.students.models import Student

    referenced: set[str] = set()

    def _add_values(values: Iterable) -> None:
        for val in values:
            rel = normalize_media_relative_path(val)
            if rel:
                referenced.add(rel)

    _add_values(Student.objects.exclude(photo="").exclude(photo__isnull=True).values_list("photo", flat=True))
    _add_values(
        TeacherProfile.objects.exclude(photo="").exclude(photo__isnull=True).values_list("photo", flat=True)
    )
    _add_values(
        ExitPass.objects.exclude(attachment="")
        .exclude(attachment__isnull=True)
        .values_list("attachment", flat=True)
    )
    for row in SchoolSettings.objects.values_list("school_logo", "left_logo", "right_logo"):
        _add_values(row)

    return referenced


def is_media_path_still_referenced(rel_path: str) -> bool:
    """Checks whether any live database row still references `rel_path`."""
    from apps.accounts.models import TeacherProfile
    from apps.attendance.models import ExitPass
    from apps.school.models import SchoolSettings
    from apps.students.models import Student

    normalized = normalize_media_relative_path(rel_path)
    if not normalized:
        return True

    variants = {normalized, f"/media/{normalized}", f"media/{normalized}"}
    if Student.objects.filter(photo__in=variants).exists():
        return True
    if TeacherProfile.objects.filter(photo__in=variants).exists():
        return True
    if ExitPass.objects.filter(attachment__in=variants).exists():
        return True
    if SchoolSettings.objects.filter(
        Q(school_logo__in=variants) | Q(left_logo__in=variants) | Q(right_logo__in=variants)
    ).exists():
        return True
    return False


def safe_delete_unreferenced_media_file(raw_value) -> bool:
    """
    Deletes an uploaded media file ONLY when:
    1. Its resolved path is strictly inside MEDIA_ROOT and under a managed upload folder.
    2. It is not a protected/default asset or symlink.
    3. No remaining database row still references it.
    """
    rel_path = normalize_media_relative_path(raw_value)
    if not rel_path:
        return False

    target_path = resolve_safe_media_path(rel_path, require_managed_subdir=True)
    if target_path is None:
        return False

    try:
        if is_media_path_still_referenced(rel_path):
            return False
    except Exception as exc:
        logger.warning("Skipped media cleanup reference check for %s: %s", rel_path, exc)
        return False

    if not target_path.exists() or not target_path.is_file():
        return False

    try:
        os.unlink(target_path)
        return True
    except FileNotFoundError:
        return False
    except OSError as exc:
        logger.warning("Could not delete orphaned media file %s: %s", rel_path, exc)
        return False


def schedule_media_file_cleanup(raw_value) -> None:
    """Schedules safe media file deletion strictly after the enclosing transaction commits."""
    rel_path = normalize_media_relative_path(raw_value)
    if not rel_path or is_protected_media_path(rel_path):
        return
    transaction.on_commit(lambda rel=rel_path: safe_delete_unreferenced_media_file(rel))


def _make_pre_save_handler(field_names: tuple[str, ...]):
    def _handle_pre_save(sender, instance, raw=False, update_fields=None, **kwargs):
        if raw or not instance.pk:
            return
        if update_fields is not None:
            tracked = [f for f in field_names if f in update_fields]
            if not tracked:
                return
        else:
            tracked = list(field_names)

        previous = sender.objects.filter(pk=instance.pk).values(*tracked).first()
        if not previous:
            return

        for field_name in tracked:
            old_rel = normalize_media_relative_path(previous.get(field_name))
            new_rel = normalize_media_relative_path(getattr(instance, field_name, None))
            if old_rel and old_rel != new_rel:
                schedule_media_file_cleanup(old_rel)

    return _handle_pre_save


def _make_post_delete_handler(field_names: tuple[str, ...]):
    def _handle_post_delete(sender, instance, **kwargs):
        for field_name in field_names:
            old_rel = normalize_media_relative_path(getattr(instance, field_name, None))
            if old_rel:
                schedule_media_file_cleanup(old_rel)

    return _handle_post_delete


def register_media_cleanup_signals() -> None:
    """Connects pre_save and post_delete media cleanup signals once across all upload models."""
    global _SIGNALS_REGISTERED
    if _SIGNALS_REGISTERED:
        return

    from apps.accounts.models import TeacherProfile
    from apps.attendance.models import ExitPass
    from apps.school.models import SchoolSettings
    from apps.students.models import Student

    watched_models = [
        (Student, ("photo",), "student_photo"),
        (TeacherProfile, ("photo",), "teacher_photo"),
        (SchoolSettings, ("school_logo", "left_logo", "right_logo"), "school_logos"),
        (ExitPass, ("attachment",), "exit_pass_attachment"),
    ]
    for model_cls, fields, tag in watched_models:
        pre_save.connect(
            _make_pre_save_handler(fields),
            sender=model_cls,
            weak=False,
            dispatch_uid=f"attendsure_media_pre_save_{tag}",
        )
        post_delete.connect(
            _make_post_delete_handler(fields),
            sender=model_cls,
            weak=False,
            dispatch_uid=f"attendsure_media_post_delete_{tag}",
        )

    _SIGNALS_REGISTERED = True
