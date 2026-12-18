@echo off
setlocal EnableDelayedExpansion
title AttendSure Database Data Gatherer (Read-Only)

echo ========================================================================
echo   ATTENDSURE - SAFE READ-ONLY DATABASE DATA GATHERER FOR MANUSCRIPT
echo ========================================================================
echo.
echo   * Read-only: This script NEVER changes or deletes any database record.
echo   * Privacy-safe: Passwords, tokens, emails, phone numbers, IPs, and
echo     raw device IDs are automatically hidden before saving the report.
echo.

set "SCRIPT_DIR=%~dp0"
if "%SCRIPT_DIR:~-1%"=="\" set "SCRIPT_DIR=%SCRIPT_DIR:~0,-1%"

rem --- 1. Locate Django backend folder (manage.py) ---
set "BACKEND_DIR="
if exist "%SCRIPT_DIR%\manage.py" set "BACKEND_DIR=%SCRIPT_DIR%"
if not defined BACKEND_DIR if exist "%SCRIPT_DIR%\backend\manage.py" set "BACKEND_DIR=%SCRIPT_DIR%\backend"
if not defined BACKEND_DIR if exist "%SCRIPT_DIR%\..\backend\manage.py" (
    pushd "%SCRIPT_DIR%\..\backend"
    set "BACKEND_DIR=!CD!"
    popd
)

if not defined BACKEND_DIR (
    echo Could not find manage.py automatically in this folder or .\backend.
    echo Please paste or drag-and-drop your AttendSure "backend" folder path below:
    set /p "BACKEND_DIR=Backend folder path: "
    set "BACKEND_DIR=!BACKEND_DIR:"=!"
)

if not exist "%BACKEND_DIR%\manage.py" (
    echo.
    echo [ERROR] manage.py was not found in: "%BACKEND_DIR%"
    echo Place this .bat file in your AttendSure project root or backend folder and try again.
    pause
    exit /b 1
)

echo [OK] Found Django backend: "%BACKEND_DIR%"

rem --- 2. Locate Python executable ---
set "PYTHON_EXE="
if exist "%BACKEND_DIR%\venv\Scripts\python.exe" set "PYTHON_EXE=%BACKEND_DIR%\venv\Scripts\python.exe"
if not defined PYTHON_EXE if exist "%BACKEND_DIR%\.venv\Scripts\python.exe" set "PYTHON_EXE=%BACKEND_DIR%\.venv\Scripts\python.exe"
if not defined PYTHON_EXE if exist "%SCRIPT_DIR%\venv\Scripts\python.exe" set "PYTHON_EXE=%SCRIPT_DIR%\venv\Scripts\python.exe"
if not defined PYTHON_EXE if exist "%SCRIPT_DIR%\.venv\Scripts\python.exe" set "PYTHON_EXE=%SCRIPT_DIR%\.venv\Scripts\python.exe"
if not defined PYTHON_EXE (
    where python >nul 2>&1
    if !errorlevel! equ 0 set "PYTHON_EXE=python"
)
if not defined PYTHON_EXE (
    where py >nul 2>&1
    if !errorlevel! equ 0 set "PYTHON_EXE=py"
)

if not defined PYTHON_EXE (
    echo.
    echo [ERROR] Python was not found. Activate your virtual environment or install Python first.
    pause
    exit /b 1
)

echo [OK] Using Python: "%PYTHON_EXE%"

rem --- 3. Extract the built-in Python reader script safely (UTF-8 without BOM) ---
set "TEMP_PY=%TEMP%\attendsure_db_reader_%RANDOM%.py"
set "SELF_BAT=%~f0"

powershell -NoProfile -ExecutionPolicy Bypass -Command "$lines = [System.IO.File]::ReadAllLines($env:SELF_BAT, [System.Text.Encoding]::UTF8); $marker = '###' + 'PYTHON_SCRIPT_START###'; $idx = [Array]::IndexOf($lines, $marker); if ($idx -lt 0) { exit 2 }; $utf8NoBom = New-Object System.Text.UTF8Encoding($false); [System.IO.File]::WriteAllLines($env:TEMP_PY, $lines[($idx + 1)..($lines.Length - 1)], $utf8NoBom)"

if not exist "%TEMP_PY%" (
    echo.
    echo [ERROR] Could not prepare the temporary reader script.
    pause
    exit /b 1
)

rem --- 4. Run read-only query inside Django environment ---
set "ATTENDSURE_EXPORT_DIR=%SCRIPT_DIR%"
echo.
echo Reading live AttendSure database (read-only)... please wait...
echo.

pushd "%BACKEND_DIR%"
"%PYTHON_EXE%" manage.py shell -c "exec(open(r'%TEMP_PY%', encoding='utf-8-sig').read())"
set "RUN_ERR=%errorlevel%"
popd

rem --- 5. Clean up temporary file ---
if exist "%TEMP_PY%" del /f /q "%TEMP_PY%" >nul 2>&1

if not "%RUN_ERR%"=="0" (
    echo.
    echo [ERROR] Database export stopped with error code %RUN_ERR%.
    echo Check that PostgreSQL is running and your backend .env settings are active.
    pause
    exit /b %RUN_ERR%
)

echo.
echo ========================================================================
echo   DONE! Your safe, privacy-cleaned reports were saved to:
echo     1) %SCRIPT_DIR%\attendsure_db_report.txt
echo     2) %SCRIPT_DIR%\attendsure_db_report.json
echo.
echo   Next step: Upload attendsure_db_report.txt to analyze which real
echo   numbers are ready for Tables 2 and 3 of your manuscript.
echo ========================================================================
echo.
pause
exit /b 0

###PYTHON_SCRIPT_START###
import json
import math
import os
from datetime import datetime, timezone
from zoneinfo import ZoneInfo

from django.apps import apps
from django.db import connection

MANILA_TZ = ZoneInfo("Asia/Manila")
EXPORT_DIR = os.environ.get("ATTENDSURE_EXPORT_DIR") or os.getcwd()
TXT_PATH = os.path.join(EXPORT_DIR, "attendsure_db_report.txt")
JSON_PATH = os.path.join(EXPORT_DIR, "attendsure_db_report.json")


def fmt_manila(dt_val):
    if dt_val is None:
        return None
    if isinstance(dt_val, str):
        return dt_val
    try:
        if dt_val.tzinfo is None:
            dt_val = dt_val.replace(tzinfo=timezone.utc)
        local_dt = dt_val.astimezone(MANILA_TZ)
        return local_dt.strftime("%Y-%m-%d %I:%M:%S %p PHT")
    except Exception:
        return str(dt_val)


def haversine_meters(lat1, lon1, lat2, lon2):
    if None in (lat1, lon1, lat2, lon2):
        return None
    r = 6371000.0
    p1 = math.radians(float(lat1))
    p2 = math.radians(float(lat2))
    dp = math.radians(float(lat2) - float(lat1))
    dl = math.radians(float(lon2) - float(lon1))
    a = math.sin(dp / 2.0) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2.0) ** 2
    return round(2.0 * r * math.asin(math.sqrt(a)), 2)


def get_table_columns(cursor, table_name):
    cursor.execute(
        """
        SELECT column_name
        FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = %s
        ORDER BY ordinal_position
        """,
        [table_name],
    )
    return {row[0] for row in cursor.fetchall()}


def table_exists(cursor, table_name):
    cursor.execute(
        """
        SELECT EXISTS (
            SELECT 1
            FROM information_schema.tables
            WHERE table_schema = 'public' AND table_name = %s
        )
        """,
        [table_name],
    )
    return bool(cursor.fetchone()[0])


def safe_count(cursor, table_name):
    if not table_exists(cursor, table_name):
        return None
    cursor.execute(f'SELECT COUNT(*) FROM "{table_name}"')
    return int(cursor.fetchone()[0])


def safe_group_counts(cursor, table_name, col_name):
    if not table_exists(cursor, table_name):
        return {}
    cols = get_table_columns(cursor, table_name)
    if col_name not in cols:
        return {}
    cursor.execute(
        f'SELECT COALESCE(CAST("{col_name}" AS TEXT), \'NULL\'), COUNT(*) '
        f'FROM "{table_name}" GROUP BY 1 ORDER BY 2 DESC'
    )
    return {row[0]: int(row[1]) for row in cursor.fetchall()}


def build_label_map():
    mapping = {}

    def get_label(prefix, raw_value):
        if raw_value is None or str(raw_value).strip() == "":
            return "None"
        key = str(raw_value)
        if key not in mapping:
            mapping[key] = f"{prefix} #{len(mapping) + 1} (Redacted)"
        return mapping[key]

    return get_label


report = {
    "generated_at_manila": datetime.now(MANILA_TZ).strftime("%Y-%m-%d %I:%M:%S %p PHT"),
    "database_engine": connection.vendor,
    "schema_summary": {},
    "school_and_boundary": {},
    "accounts_and_roles": {},
    "students_and_class_lists": {},
    "gps_and_geofence_validation": {},
    "student_qr_and_offline_sync": {},
    "alerts_and_loafing_incidents": {},
    "exit_passes_and_teacher_dtr": {},
    "pilot_activity_and_feedback": {},
}

teacher_redactor = build_label_map()
device_redactor = build_label_map()

with connection.cursor() as cur:
    # 1. Schema and Table Row Counts
    cur.execute(
        """
        SELECT table_name
        FROM information_schema.tables
        WHERE table_schema = 'public' AND table_type = 'BASE TABLE'
        ORDER BY table_name
        """
    )
    all_tables = [r[0] for r in cur.fetchall()]
    table_counts = {}
    for tbl in all_tables:
        cur.execute(f'SELECT COUNT(*) FROM "{tbl}"')
        table_counts[tbl] = int(cur.fetchone()[0])

    framework_prefixes = ("django_", "auth_group", "auth_permission", "token_blacklist_")
    custom_models = [
        m for m in apps.get_models()
        if not m._meta.app_label.startswith(("admin", "auth", "contenttypes", "sessions", "token_blacklist"))
    ]
    domain_tables = [t for t in all_tables if not t.startswith(framework_prefixes)]

    report["schema_summary"] = {
        "total_public_tables": len(all_tables),
        "domain_tables_count": len(domain_tables),
        "custom_django_models_count": len(custom_models),
        "table_row_counts": table_counts,
    }

    # 2. School Settings and Campus Boundaries (Safe Fields Only)
    school_info = {}
    if table_exists(cur, "school_settings"):
        cols = get_table_columns(cur, "school_settings")
        wanted = [c for c in ("school_id", "school_name", "weekend_rest_enabled", "campus_boundary_id") if c in cols]
        if wanted:
            col_sql = ", ".join(f'"{c}"' for c in wanted)
            cur.execute(f'SELECT {col_sql} FROM "school_settings" LIMIT 5')
            school_info["school_settings"] = [
                dict(zip(wanted, [str(v) if v is not None else None for v in row]))
                for row in cur.fetchall()
            ]

    boundaries_by_id = {}
    if table_exists(cur, "campus_boundaries"):
        cols = get_table_columns(cur, "campus_boundaries")
        wanted = [
            c for c in (
                "id", "campus_name", "center_latitude", "center_longitude",
                "radius_meters", "loafing_grace_minutes", "duty_start_time",
                "duty_end_time", "enforce_geofence_checkin", "is_active"
            ) if c in cols
        ]
        if wanted:
            col_sql = ", ".join(f'"{c}"' for c in wanted)
            cur.execute(f'SELECT {col_sql} FROM "campus_boundaries" ORDER BY id')
            boundary_list = []
            for row in cur.fetchall():
                item = dict(zip(wanted, row))
                if "id" in item:
                    boundaries_by_id[item["id"]] = item
                boundary_list.append({k: (str(v) if v is not None else None) for k, v in item.items()})
            school_info["campus_boundaries"] = boundary_list

    report["school_and_boundary"] = school_info

    # 3. User Accounts and Role Distribution
    acct_info = {
        "total_auth_users": safe_count(cur, "auth_user"),
        "roles_breakdown": safe_group_counts(cur, "user_profiles", "role"),
        "teacher_profiles_total": safe_count(cur, "teacher_profiles"),
        "can_handle_classes_breakdown": safe_group_counts(cur, "teacher_profiles", "can_handle_classes"),
    }
    if table_exists(cur, "teacher_profiles"):
        cols = get_table_columns(cur, "teacher_profiles")
        if "bound_device_id" in cols:
            cur.execute(
                'SELECT COUNT(*) FROM "teacher_profiles" '
                'WHERE bound_device_id IS NOT NULL AND TRIM(bound_device_id) <> \'\''
            )
            acct_info["phones_bound_1_to_1"] = int(cur.fetchone()[0])
        if "employee_id" in cols:
            cur.execute(
                'SELECT COUNT(*) FROM "teacher_profiles" '
                'WHERE UPPER(COALESCE(employee_id, \'\')) LIKE %s '
                'OR UPPER(COALESCE(employee_id, \'\')) LIKE %s',
                ["%PILOT%", "%TEST%"],
            )
            acct_info["pilot_or_test_teacher_accounts"] = int(cur.fetchone()[0])
    report["accounts_and_roles"] = acct_info

    # 4. Students, Enrollments, and Class Lists
    stud_info = {
        "total_students": safe_count(cur, "students"),
        "total_sections": safe_count(cur, "sections"),
        "total_class_periods": safe_count(cur, "class_periods"),
        "total_enrollments": safe_count(cur, "enrollments"),
        "enrollment_status_breakdown": safe_group_counts(cur, "enrollments", "status"),
    }
    if table_exists(cur, "students"):
        cols = get_table_columns(cur, "students")
        if "qr_token" in cols:
            cur.execute(
                'SELECT COUNT(*) FROM "students" '
                'WHERE qr_token IS NOT NULL AND TRIM(qr_token) <> \'\''
            )
            stud_info["students_with_signed_qr"] = int(cur.fetchone()[0])
    report["students_and_class_lists"] = stud_info

    # 5. Campus GPS and Geofence Logs (For Manuscript Table 2)
    gps_info = {
        "total_pings": safe_count(cur, "teacher_location_pings"),
        "zone_status_breakdown": safe_group_counts(cur, "teacher_location_pings", "zone_status"),
        "ping_source_breakdown": safe_group_counts(cur, "teacher_location_pings", "ping_source"),
        "network_type_breakdown": safe_group_counts(cur, "teacher_location_pings", "network_type"),
    }
    if table_exists(cur, "teacher_location_pings"):
        cols = get_table_columns(cur, "teacher_location_pings")
        if "accuracy_meters" in cols:
            cur.execute(
                """
                SELECT
                    COUNT(accuracy_meters),
                    ROUND(CAST(MIN(accuracy_meters) AS NUMERIC), 2),
                    ROUND(CAST(MAX(accuracy_meters) AS NUMERIC), 2),
                    ROUND(CAST(AVG(accuracy_meters) AS NUMERIC), 2),
                    SUM(CASE WHEN accuracy_meters <= 250 THEN 1 ELSE 0 END),
                    SUM(CASE WHEN accuracy_meters > 250 THEN 1 ELSE 0 END)
                FROM "teacher_location_pings"
                WHERE accuracy_meters IS NOT NULL
                """
            )
            row = cur.fetchone()
            gps_info["accuracy_stats_meters"] = {
                "count_with_accuracy": int(row[0] or 0),
                "min_m": float(row[1]) if row[1] is not None else None,
                "max_m": float(row[2]) if row[2] is not None else None,
                "mean_m": float(row[3]) if row[3] is not None else None,
                "within_250m_limit": int(row[4] or 0),
                "above_250m_weak_fixes": int(row[5] or 0),
            }

        if "client_ping_uuid" in cols:
            cur.execute(
                """
                SELECT COUNT(*), COUNT(DISTINCT client_ping_uuid)
                FROM "teacher_location_pings"
                WHERE client_ping_uuid IS NOT NULL
                """
            )
            tot_u, dist_u = cur.fetchone()
            gps_info["client_ping_uuid_check"] = {
                "total_with_uuid": int(tot_u or 0),
                "unique_uuids": int(dist_u or 0),
                "duplicate_uuids": int((tot_u or 0) - (dist_u or 0)),
            }

        # Pull latest 40 pings (redacted) with dynamically computed Haversine distance
        wanted = [
            c for c in (
                "id", "teacher_id", "boundary_id", "latitude", "longitude",
                "accuracy_meters", "zone_status", "device_id", "battery_percent",
                "is_charging", "network_type", "is_gps_enabled", "ping_source", "recorded_at"
            ) if c in cols
        ]
        order_col = "recorded_at" if "recorded_at" in cols else "id"
        col_sql = ", ".join(f'"{c}"' for c in wanted)
        cur.execute(f'SELECT {col_sql} FROM "teacher_location_pings" ORDER BY "{order_col}" DESC LIMIT 40')
        recent_pings = []
        for row in cur.fetchall():
            rec = dict(zip(wanted, row))
            b_id = rec.get("boundary_id")
            b_obj = boundaries_by_id.get(b_id)
            if b_obj is None and boundaries_by_id:
                active_b = [b for b in boundaries_by_id.values() if b.get("is_active")]
                b_obj = active_b[0] if active_b else next(iter(boundaries_by_id.values()))
            dist_m = None
            radius_m = None
            if b_obj:
                dist_m = haversine_meters(
                    b_obj.get("center_latitude"),
                    b_obj.get("center_longitude"),
                    rec.get("latitude"),
                    rec.get("longitude"),
                )
                radius_m = b_obj.get("radius_meters")

            recent_pings.append({
                "timestamp_manila": fmt_manila(rec.get("recorded_at")),
                "teacher": teacher_redactor("Teacher", rec.get("teacher_id")),
                "device": device_redactor("Android Device", rec.get("device_id")),
                "distance_from_center_m": dist_m,
                "configured_radius_m": radius_m,
                "accuracy_m": round(float(rec["accuracy_meters"]), 2) if rec.get("accuracy_meters") is not None else None,
                "zone_status": rec.get("zone_status"),
                "ping_source": rec.get("ping_source"),
                "network_type": rec.get("network_type"),
                "battery_percent": rec.get("battery_percent"),
                "gps_enabled": rec.get("is_gps_enabled"),
            })
        gps_info["recent_40_pings_redacted"] = recent_pings

    report["gps_and_geofence_validation"] = gps_info

    # 6. Student QR Scans and Offline Sync Proof (For Manuscript Table 3)
    qr_info = {
        "total_daily_attendance": safe_count(cur, "daily_attendance"),
        "daily_status_breakdown": safe_group_counts(cur, "daily_attendance", "status"),
        "total_class_attendance": safe_count(cur, "class_attendance"),
        "class_status_breakdown": safe_group_counts(cur, "class_attendance", "status"),
        "class_scan_method_breakdown": safe_group_counts(cur, "class_attendance", "scan_method"),
    }
    if table_exists(cur, "class_attendance"):
        cols = get_table_columns(cur, "class_attendance")
        if "client_scan_uuid" in cols:
            cur.execute(
                """
                SELECT COUNT(*), COUNT(DISTINCT client_scan_uuid)
                FROM "class_attendance"
                WHERE client_scan_uuid IS NOT NULL
                """
            )
            tot_s, dist_s = cur.fetchone()
            qr_info["client_scan_uuid_check"] = {
                "total_with_uuid": int(tot_s or 0),
                "unique_uuids": int(dist_s or 0),
                "duplicate_uuids": int((tot_s or 0) - (dist_s or 0)),
            }
        if "attendance_date" in cols:
            cur.execute(
                """
                SELECT CAST(attendance_date AS TEXT), COUNT(*)
                FROM "class_attendance"
                GROUP BY 1
                ORDER BY 1 DESC
                LIMIT 15
                """
            )
            qr_info["recent_scan_dates"] = {r[0]: int(r[1]) for r in cur.fetchall()}

    report["student_qr_and_offline_sync"] = qr_info

    # 7. Alerts and Loafing Incidents
    alert_info = {
        "total_incidents": safe_count(cur, "loafing_incidents"),
        "incident_type_breakdown": safe_group_counts(cur, "loafing_incidents", "incident_type"),
        "incident_status_breakdown": safe_group_counts(cur, "loafing_incidents", "status"),
    }
    if table_exists(cur, "loafing_incidents"):
        cols = get_table_columns(cur, "loafing_incidents")
        wanted = [c for c in ("incident_type", "status", "detected_at", "resolved_at") if c in cols]
        if wanted:
            order_col = "detected_at" if "detected_at" in cols else "id"
            col_sql = ", ".join(f'"{c}"' for c in wanted)
            cur.execute(f'SELECT {col_sql} FROM "loafing_incidents" ORDER BY "{order_col}" DESC LIMIT 20')
            alert_info["recent_20_incidents"] = [
                {
                    "incident_type": rec.get("incident_type"),
                    "status": rec.get("status"),
                    "detected_at": fmt_manila(rec.get("detected_at")),
                    "resolved_at": fmt_manila(rec.get("resolved_at")),
                }
                for rec in (dict(zip(wanted, row)) for row in cur.fetchall())
            ]
    report["alerts_and_loafing_incidents"] = alert_info

    # 8. Exit Passes, Teacher Attendance, and DTRs
    pass_dtr_info = {
        "total_exit_passes": safe_count(cur, "exit_passes"),
        "exit_pass_scope_breakdown": safe_group_counts(cur, "exit_passes", "pass_scope"),
        "exit_pass_approved_breakdown": safe_group_counts(cur, "exit_passes", "is_approved"),
        "total_teacher_daily_attendance": safe_count(cur, "teacher_daily_attendance"),
        "teacher_daily_status_breakdown": safe_group_counts(cur, "teacher_daily_attendance", "status"),
        "teacher_on_device_verified_breakdown": safe_group_counts(cur, "teacher_daily_attendance", "face_verified_on_device"),
        "total_monthly_time_records_dtr": safe_count(cur, "monthly_time_records"),
        "dtr_submitted_breakdown": safe_group_counts(cur, "monthly_time_records", "is_submitted"),
        "dtr_approved_breakdown": safe_group_counts(cur, "monthly_time_records", "is_dept_head_approved"),
        "total_manual_time_log_requests": safe_count(cur, "manual_time_log_requests"),
    }
    report["exit_passes_and_teacher_dtr"] = pass_dtr_info

    # 9. Audit Logs, Pilot Activity, and In-App Feedback
    pilot_info = {
        "total_audit_logs": safe_count(cur, "audit_logs"),
        "audit_action_breakdown": safe_group_counts(cur, "audit_logs", "action"),
        "audit_table_breakdown": safe_group_counts(cur, "audit_logs", "table_name"),
        "total_system_feedback": safe_count(cur, "system_feedback"),
    }
    if table_exists(cur, "auth_user"):
        cols = get_table_columns(cur, "auth_user")
        if "last_login" in cols and "username" in cols:
            cur.execute(
                """
                SELECT COUNT(*),
                       SUM(CASE WHEN last_login IS NOT NULL THEN 1 ELSE 0 END)
                FROM "auth_user"
                """
            )
            tot_u, logged_u = cur.fetchone()
            pilot_info["users_who_have_logged_in"] = {
                "total_accounts": int(tot_u or 0),
                "logged_in_at_least_once": int(logged_u or 0),
            }
            cur.execute(
                """
                SELECT COUNT(*)
                FROM "auth_user"
                WHERE last_login IS NOT NULL
                  AND (LOWER(username) LIKE %s OR last_login >= NOW() - INTERVAL '7 days')
                """,
                ["pilot%"],
            )
            pilot_info["accounts_active_last_7_days_or_pilot"] = int(cur.fetchone()[0] or 0)

    if table_exists(cur, "system_feedback"):
        cols = get_table_columns(cur, "system_feedback")
        safe_fb_cols = [c for c in ("category", "rating", "status", "created_at") if c in cols]
        if safe_fb_cols:
            col_sql = ", ".join(f'"{c}"' for c in safe_fb_cols)
            cur.execute(f'SELECT {col_sql} FROM "system_feedback" ORDER BY id DESC LIMIT 20')
            pilot_info["recent_feedback_metadata"] = [
                {k: (fmt_manila(v) if k == "created_at" else v) for k, v in zip(safe_fb_cols, row)}
                for row in cur.fetchall()
            ]
    report["pilot_activity_and_feedback"] = pilot_info

# Save JSON report
with open(JSON_PATH, "w", encoding="utf-8") as jf:
    json.dump(report, jf, indent=2, ensure_ascii=False, default=str)

# Save easy-to-read TXT report
lines = []
lines.append("=" * 72)
lines.append("ATTENDSURE REAL DATABASE REPORT (PRIVACY-CLEANED FOR MANUSCRIPT AUDIT)")
lines.append(f"Generated: {report['generated_at_manila']}")
lines.append(f"Database Engine: {report['database_engine']}")
lines.append("=" * 72)
lines.append("")

s = report["schema_summary"]
lines.append("1. DATABASE SCHEMA & TABLE COUNTS")
lines.append(f"   - Total PostgreSQL Public Tables: {s.get('total_public_tables')}")
lines.append(f"   - Domain Tables (Non-Framework):  {s.get('domain_tables_count')}")
lines.append(f"   - Custom Django Models:           {s.get('custom_django_models_count')}")
lines.append("   - Row Counts per Table:")
for tbl, cnt in s.get("table_row_counts", {}).items():
    lines.append(f"       * {tbl}: {cnt}")
lines.append("")

lines.append("2. SCHOOL SETTINGS & CAMPUS BOUNDARIES")
lines.append(json.dumps(report["school_and_boundary"], indent=2, ensure_ascii=False))
lines.append("")

lines.append("3. ACCOUNTS & FIVE-ROLE DISTRIBUTION")
lines.append(json.dumps(report["accounts_and_roles"], indent=2, ensure_ascii=False))
lines.append("")

lines.append("4. STUDENTS, ENROLLMENTS & CLASS LISTS")
lines.append(json.dumps(report["students_and_class_lists"], indent=2, ensure_ascii=False))
lines.append("")

gps = report["gps_and_geofence_validation"]
lines.append("5. REAL CAMPUS GPS & GEOFENCE LOGS (CANDIDATE DATA FOR TABLE 2)")
lines.append(f"   - Total GPS Pings: {gps.get('total_pings')}")
lines.append(f"   - Zone Statuses:   {gps.get('zone_status_breakdown')}")
lines.append(f"   - Ping Sources:    {gps.get('ping_source_breakdown')}")
lines.append(f"   - Network Types:   {gps.get('network_type_breakdown')}")
lines.append(f"   - Accuracy Stats:  {gps.get('accuracy_stats_meters')}")
lines.append(f"   - UUID Dup Check:  {gps.get('client_ping_uuid_check')}")
lines.append("   - Latest 40 GPS Pings (Redacted):")
for i, p in enumerate(gps.get("recent_40_pings_redacted", []), 1):
    lines.append(
        f"       {i:2d}. {p['timestamp_manila']} | {p['teacher']} | {p['device']} | "
        f"Dist={p['distance_from_center_m']}m (Radius={p['configured_radius_m']}m) | "
        f"Acc=+/-{p['accuracy_m']}m | Status={p['zone_status']} | "
        f"Src={p['ping_source']} | Net={p['network_type']} | Batt={p['battery_percent']}%"
    )
lines.append("")

lines.append("6. STUDENT QR SCANS & OFFLINE SYNC (CANDIDATE DATA FOR TABLE 3)")
lines.append(json.dumps(report["student_qr_and_offline_sync"], indent=2, ensure_ascii=False))
lines.append("")

lines.append("7. ALERTS & LOAFING INCIDENTS")
lines.append(json.dumps(report["alerts_and_loafing_incidents"], indent=2, ensure_ascii=False))
lines.append("")

lines.append("8. EXIT PASSES, TEACHER ATTENDANCE & DTRs")
lines.append(json.dumps(report["exit_passes_and_teacher_dtr"], indent=2, ensure_ascii=False))
lines.append("")

lines.append("9. AUDIT LOGS, PILOT ACTIVITY & IN-APP FEEDBACK")
lines.append(json.dumps(report["pilot_activity_and_feedback"], indent=2, ensure_ascii=False))
lines.append("")

with open(TXT_PATH, "w", encoding="utf-8") as tf:
    tf.write("\n".join(lines))

print(f"[OK] Saved TXT report:  {TXT_PATH}")
print(f"[OK] Saved JSON report: {JSON_PATH}")
