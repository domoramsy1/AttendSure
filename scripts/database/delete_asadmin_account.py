# AttendSure Scripts - Analyze & Delete the 'asadmin' Account
# File: D:\AttendSure\scripts\database\delete_asadmin_account.py

r"""
Analyzes and deletes all database records, tokens, audit logs, media files,
and cached entries tied to the 'asadmin' account inside AttendSure.

Usage:
  # 1. Safe preview (shows every matching row without deleting anything):
  .\backend\venv\Scripts\python.exe scripts\database\delete_asadmin_account.py

  # 2. Permanently delete 'asadmin' (moves any student exit passes they issued
  #    to another active Admin so school records stay intact):
  .\backend\venv\Scripts\python.exe scripts\database\delete_asadmin_account.py --confirm-delete

  # 3. Also delete student or teacher exit passes issued by 'asadmin':
  .\backend\venv\Scripts\python.exe scripts\database\delete_asadmin_account.py --confirm-delete --delete-issued-passes
"""

from __future__ import annotations

import argparse
import re
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from _bootstrap import setup_django

setup_django()

from django.contrib.admin.models import LogEntry
from django.contrib.auth import get_user_model
from django.contrib.sessions.models import Session
from django.core.cache import cache
from django.db import transaction
from django.db.models import Q
from rest_framework_simplejwt.token_blacklist.models import (
    BlacklistedToken,
    OutstandingToken,
)

from apps.accounts.models import AuditLog, TeacherProfile, UserProfile
from apps.attendance.models import ClassAttendance, DailyAttendance, ExitPass
from apps.campus.models import (
    LoafingIncident,
    MonthlyTimeRecord,
    TeacherDailyAttendance,
    TeacherLocationPing,
)
from apps.school.models import ClassPeriod, SchoolSettings, Section
from apps.students.models import StudentSubjectRecord
from common.cache_utils import bump_cache_version

User = get_user_model()
SAFE_USERNAME_PATTERN = re.compile(r"^[A-Za-z0-9_.@-]{1,150}$")


def validate_username(raw_username: str) -> str:
    """Validate the target username format before running any database query."""
    clean_username = (raw_username or "").strip()
    if not SAFE_USERNAME_PATTERN.fullmatch(clean_username):
        raise ValueError(
            "Invalid username format. Use only letters, numbers, dots, underscores, @, or hyphens."
        )
    return clean_username


def build_audit_log_queryset(user, teacher: TeacherProfile | None):
    """Match all AuditLog rows created by or directly referencing this account."""
    query = Q(performed_by=user) | (
        Q(table_name__in=["auth_user", "user_profiles"]) & Q(record_id=user.id)
    )
    if user.username:
        query |= Q(new_data__username__iexact=user.username)
        query |= Q(old_data__username__iexact=user.username)
    if teacher is not None:
        query |= Q(table_name="teacher_profiles", record_id=teacher.id)
        if teacher.employee_id:
            query |= Q(new_data__employee_id__iexact=teacher.employee_id)
            query |= Q(old_data__employee_id__iexact=teacher.employee_id)
    return AuditLog.objects.filter(query).distinct()


def find_replacement_admin(exclude_user_id: int):
    """Find another active Admin account to prevent lockout and keep issued passes safe."""
    return (
        User.objects.filter(is_active=True)
        .filter(Q(is_superuser=True) | Q(profile__role="ADMIN"))
        .exclude(id=exclude_user_id)
        .order_by("id")
        .first()
    )


def handle_user_sessions(target_user_id: int, dry_run: bool) -> int:
    """Count and optionally remove active Django sessions belonging to the account."""
    target_id_text = str(target_user_id)
    matched_keys: list[str] = []

    for session in Session.objects.all().iterator():
        try:
            decoded = session.get_decoded()
        except Exception:
            continue
        if str(decoded.get("_auth_user_id", "")) == target_id_text:
            matched_keys.append(session.session_key)

    if not dry_run and matched_keys:
        Session.objects.filter(session_key__in=matched_keys).delete()
    return len(matched_keys)


def analyze_account(user) -> dict:
    """Count every database row tied to the target account."""
    teacher = TeacherProfile.objects.filter(user=user).first()
    audit_qs = build_audit_log_queryset(user, teacher)

    issued_other_passes_qs = ExitPass.objects.filter(issued_by=user)
    if teacher is not None:
        issued_other_passes_qs = issued_other_passes_qs.exclude(teacher=teacher)

    return {
        "user": user,
        "teacher": teacher,
        "user_profiles": UserProfile.objects.filter(user=user).count(),
        "teacher_profiles": 1 if teacher else 0,
        "photo_path": teacher.photo.name if (teacher and teacher.photo) else "",
        "outstanding_tokens": OutstandingToken.objects.filter(user=user).count(),
        "blacklisted_tokens": BlacklistedToken.objects.filter(token__user=user).count(),
        "django_admin_logs": LogEntry.objects.filter(user=user).count(),
        "audit_logs": audit_qs.count(),
        "teacher_daily_attendance": (
            TeacherDailyAttendance.objects.filter(teacher=teacher).count() if teacher else 0
        ),
        "teacher_location_pings": (
            TeacherLocationPing.objects.filter(teacher=teacher).count() if teacher else 0
        ),
        "monthly_dtrs_owned": (
            MonthlyTimeRecord.objects.filter(teacher=teacher).count() if teacher else 0
        ),
        "monthly_dtrs_approved": MonthlyTimeRecord.objects.filter(approved_by=user).count(),
        "loafing_incidents_owned": (
            LoafingIncident.objects.filter(teacher=teacher).count() if teacher else 0
        ),
        "loafing_incidents_reviewed": LoafingIncident.objects.filter(reviewed_by=user).count(),
        "own_locator_slips": (
            ExitPass.objects.filter(teacher=teacher).count() if teacher else 0
        ),
        "issued_other_exit_passes": issued_other_passes_qs.count(),
        "approved_exit_passes": ExitPass.objects.filter(approved_by=user).count(),
        "school_principal_links": (
            SchoolSettings.objects.filter(principal_teacher=teacher).count() if teacher else 0
        ),
        "advised_sections": (
            Section.objects.filter(adviser=teacher).count() if teacher else 0
        ),
        "assigned_periods": (
            ClassPeriod.objects.filter(teacher=teacher).count() if teacher else 0
        ),
        "class_scans_recorded": (
            ClassAttendance.objects.filter(recorded_by=teacher).count() if teacher else 0
        ),
        "daily_att_recorded": (
            DailyAttendance.objects.filter(recorded_by=teacher).count() if teacher else 0
        ),
        "evaluated_subject_records": (
            StudentSubjectRecord.objects.filter(subject_teacher=teacher).count()
            if teacher
            else 0
        ),
    }


def print_report(report: dict, session_count: int) -> None:
    user = report["user"]
    teacher = report["teacher"]
    role = getattr(getattr(user, "profile", None), "role", "NONE")

    print("-" * 76)
    print(f"Account Found     : {user.get_full_name() or user.username} (@{user.username})")
    print(f"User ID / Role    : ID={user.id} | Role={role} | Superuser={user.is_superuser}")
    print(f"Email / Active    : {user.email or '(none)'} | Active={user.is_active}")
    if teacher:
        print(
            f"Teacher Profile   : ID={teacher.id} | Employee ID={teacher.employee_id} | "
            f"Phone={teacher.contact_number or '(none)'}"
        )
        print(f"Bound Phone       : {teacher.bound_device_id or '(none)'}")
        print(f"Portrait Photo    : {report['photo_path'] or '(none)'}")

    print("\nDirect Account Records to DELETE:")
    print(f"  - Active Django Sessions       : {session_count}")
    print(f"  - UserProfile                  : {report['user_profiles']}")
    print(f"  - TeacherProfile               : {report['teacher_profiles']}")
    print(f"  - JWT Outstanding / Blacklist  : {report['outstanding_tokens']} / {report['blacklisted_tokens']}")
    print(f"  - Django Admin LogEntry        : {report['django_admin_logs']}")
    print(f"  - AuditLog entries             : {report['audit_logs']}")
    print(f"  - TeacherDailyAttendance       : {report['teacher_daily_attendance']}")
    print(f"  - TeacherLocationPing          : {report['teacher_location_pings']}")
    print(f"  - MonthlyTimeRecord (own DTR)  : {report['monthly_dtrs_owned']}")
    print(f"  - LoafingIncident (own)        : {report['loafing_incidents_owned']}")
    print(f"  - ExitPass (own locator slips) : {report['own_locator_slips']}")

    print("\nShared School Records (Cleared or Reassigned, School History Kept):")
    print(f"  - Student/Other ExitPasses issued by account : {report['issued_other_exit_passes']}")
    print(f"  - ExitPasses approved by account             : {report['approved_exit_passes']}")
    print(f"  - SchoolSettings principal link              : {report['school_principal_links']}")
    print(f"  - Sections advised                           : {report['advised_sections']}")
    print(f"  - ClassPeriods taught                        : {report['assigned_periods']}")
    print(f"  - ClassAttendance recorded_by                : {report['class_scans_recorded']}")
    print(f"  - DailyAttendance recorded_by                : {report['daily_att_recorded']}")
    print(f"  - StudentSubjectRecord subject_teacher       : {report['evaluated_subject_records']}")
    print(f"  - MonthlyTimeRecord approved_by              : {report['monthly_dtrs_approved']}")
    print(f"  - LoafingIncident reviewed_by                : {report['loafing_incidents_reviewed']}")


def main() -> int:
    parser = argparse.ArgumentParser(
        description="Analyze and permanently delete the 'asadmin' account from AttendSure."
    )
    parser.add_argument(
        "--username",
        default="asadmin",
        help="Exact username to remove (defaults to 'asadmin').",
    )
    parser.add_argument(
        "--confirm-delete",
        action="store_true",
        help="Permanently delete the account. Omit to run a safe preview first.",
    )
    parser.add_argument(
        "--delete-issued-passes",
        action="store_true",
        help="Delete student or teacher exit passes issued by this account instead of moving them to another Admin.",
    )
    parser.add_argument(
        "--keep-audit-logs",
        action="store_true",
        help="Keep past AuditLog rows (clears performed_by instead of deleting them).",
    )
    args = parser.parse_args()

    try:
        target_username = validate_username(args.username)
    except ValueError as err:
        print(f"[ERROR] {err}")
        return 1

    dry_run = not args.confirm_delete
    user = (
        User.objects.select_related("profile", "teacher_profile")
        .filter(username__iexact=target_username)
        .first()
    )

    print("=" * 76)
    print(f"ATTENDSURE ACCOUNT CLEANUP (@{target_username}) — {'PREVIEW ONLY' if dry_run else 'PERMANENT DELETE'}")
    print("=" * 76)

    if user is None:
        print(f"No user account found with username '@{target_username}'.")
        return 0

    report = analyze_account(user)
    session_count = handle_user_sessions(user.id, dry_run=True)
    print_report(report, session_count)

    replacement_admin = find_replacement_admin(user.id)
    print("-" * 76)
    if replacement_admin:
        print(
            f"Remaining Active Admin Account : @{replacement_admin.username} "
            f"(ID={replacement_admin.id})"
        )
    else:
        print("[WARNING] No other active Admin account exists in the database!")

    if dry_run:
        print("=" * 76)
        print("Preview finished. No data was changed.")
        print("To permanently delete this account, re-run with: --confirm-delete")
        print("=" * 76)
        return 0

    if replacement_admin is None:
        print(
            "\n[BLOCKED] Refusing to delete the last active Admin account so you do not "
            "lock yourself out of AttendSure. Create another Admin account first."
        )
        return 1

    teacher = report["teacher"]

    with transaction.atomic():
        # 1. Remove active Django sessions
        handle_user_sessions(user.id, dry_run=False)

        # 2. Handle exit passes issued by this account for students or other teachers
        issued_other_qs = ExitPass.objects.filter(issued_by=user)
        if teacher is not None:
            issued_other_qs = issued_other_qs.exclude(teacher=teacher)

        if args.delete_issued_passes:
            for exit_pass in issued_other_qs:
                exit_pass.delete()
        else:
            issued_other_qs.update(issued_by=replacement_admin)

        # 3. Delete own locator slips one by one so uploaded proof files are cleaned up
        if teacher is not None:
            for exit_pass in ExitPass.objects.filter(teacher=teacher):
                exit_pass.delete()

        # 4. Delete JWT refresh and blacklist tokens
        BlacklistedToken.objects.filter(token__user=user).delete()
        OutstandingToken.objects.filter(user=user).delete()

        # 5. Delete or detach AuditLog entries
        if not args.keep_audit_logs:
            build_audit_log_queryset(user, teacher).delete()
        else:
            AuditLog.objects.filter(performed_by=user).update(performed_by=None)

        # 6. Clear shared school links so class lists and attendance history stay intact
        MonthlyTimeRecord.objects.filter(approved_by=user).update(approved_by=None)
        LoafingIncident.objects.filter(reviewed_by=user).update(reviewed_by=None)
        ExitPass.objects.filter(approved_by=user).update(approved_by=None)

        if teacher is not None:
            SchoolSettings.objects.filter(principal_teacher=teacher).update(
                principal_teacher=None
            )
            Section.objects.filter(adviser=teacher).update(adviser=None)
            ClassPeriod.objects.filter(teacher=teacher).update(teacher=None)
            ClassAttendance.objects.filter(recorded_by=teacher).update(recorded_by=None)
            DailyAttendance.objects.filter(recorded_by=teacher).update(recorded_by=None)
            StudentSubjectRecord.objects.filter(subject_teacher=teacher).update(
                subject_teacher=None
            )
            # Delete TeacherProfile first so its portrait image is removed from disk
            teacher.delete()

        # 7. Delete User (also removes UserProfile and Django Admin LogEntry)
        user.delete()

    # 8. Clear server cache and refresh cached read versions
    cache.clear()
    bump_cache_version("school", "attendance", "campus", "dtr")

    print("=" * 76)
    print(f"[DONE] Permanently deleted account '@{target_username}' and cleared server cache.")
    print("=" * 76)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())