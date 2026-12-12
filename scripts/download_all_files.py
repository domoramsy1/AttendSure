# AttendSure Scripts - Complete System Downloadable Files Exporter
# File: D:\AttendSure\scripts\download_all_files.py

"""
AttendSure: Geofencing System for Attendance and Loafing Monitoring
Master Downloader for ALL Downloadable Files in the System (Windows, macOS & Linux)

Exports real live data from PostgreSQL / Django across all 5 canonical formats
(.pdf, .xls, .csv, .doc, .json), plus freshly rendered documentation PDFs and
300-DPI manuscript diagrams stamped with the verified active release version:

  1. Official DepEd Forms       : SF1 (per section), SF2 (per section), SF4 (school-wide)
  2. CSC Form No. 48 (DTR)      : Per active teacher / school staff
  3. Official Print Packs (x5)  : Class Schedule, Class List, QR ID Cards,
                                  Teacher Directory, Complete Teacher Packet
  4. Academic & History Reports : Student Academic Records, Student Attendance History
                                  (Daily & Class views), Personal Attendance History
  5. SARDO, Loafing & Division  : 30-Day SARDO Risk, Loafing & Cutting Incident Report,
                                  DepEd Division Exports (30/60/90d masked + 30d standard),
                                  Emergency Roll-Call & School Operations Snapshots
  6. Documentation PDFs (x11)   : Branded Chrome-headless PDFs from docs/*.md
  7. Manuscript Diagrams (x20)  : 10 x 300-DPI PNG + 10 x vector SVG figures

Usage:
    scripts\\download_all_files.bat
    scripts\\download_all_files.bat --zip
    scripts\\download_all_files.bat --formats pdf,csv --skip-diagrams
"""

from __future__ import annotations

import argparse
import json
import os
import re
import shutil
import subprocess
import sys
import time
import zipfile
from pathlib import Path
from typing import Any

SCRIPTS_DIR = Path(__file__).resolve().parent
sys.path.insert(0, str(SCRIPTS_DIR))
from _bootstrap import EXPORTS_DIR, PROJECT_ROOT, setup_django

CANONICAL_FORMATS = ("pdf", "xls", "csv", "doc", "json")
OFFICIAL_SYSTEM_TITLE = "AttendSure: Geofencing System for Attendance and Loafing Monitoring"
PRINT_PACK_TYPES = (
    "CLASS_SCHEDULE",
    "CLASS_LIST",
    "QR_ID_CARDS",
    "TEACHER_DIRECTORY",
    "COMPLETE_TEACHER_PACKET",
)


def _configure_stdio() -> None:
    if hasattr(sys.stdout, "reconfigure"):
        try:
            sys.stdout.reconfigure(encoding="utf-8", errors="replace")
        except Exception:
            pass
    if hasattr(sys.stderr, "reconfigure"):
        try:
            sys.stderr.reconfigure(encoding="utf-8", errors="replace")
        except Exception:
            pass


def _slug(value: Any, fallback: str = "item") -> str:
    raw = re.sub(r"[^A-Za-z0-9._-]+", "_", str(value or "").strip())
    cleaned = raw.strip("._-")
    return cleaned[:72] or fallback


def _read_git_info() -> tuple[str, str]:
    tag = ""
    commit = ""
    try:
        t_proc = subprocess.run(
            ["git", "-C", str(PROJECT_ROOT), "describe", "--tags", "--abbrev=0"],
            capture_output=True,
            text=True,
            timeout=5,
            check=False,
        )
        tag = (t_proc.stdout or "").strip().lstrip("vV")
    except Exception:
        pass
    try:
        c_proc = subprocess.run(
            ["git", "-C", str(PROJECT_ROOT), "rev-parse", "--short", "HEAD"],
            capture_output=True,
            text=True,
            timeout=5,
            check=False,
        )
        commit = (c_proc.stdout or "").strip()
    except Exception:
        pass
    return tag, commit


def inspect_system_versions() -> dict[str, Any]:
    """Reads and cross-checks release versions across Git, Web, Mobile, and Docs."""
    git_tag, git_commit = _read_git_info()

    def _read_json_ver(rel_path: str, nested_key: str | None = None) -> str:
        fp = PROJECT_ROOT / rel_path
        if not fp.is_file():
            return ""
        try:
            parsed = json.loads(fp.read_text(encoding="utf-8"))
            if nested_key:
                parsed = parsed.get(nested_key, {})
            return str(parsed.get("version") or "").strip()
        except Exception:
            return ""

    web_ver = _read_json_ver("web/package.json")
    mobile_pkg_ver = _read_json_ver("mobile/package.json")
    mobile_app_ver = _read_json_ver("mobile/app.json", nested_key="expo")

    doc_versions: dict[str, str] = {}
    docs_dir = PROJECT_ROOT / "docs"
    if docs_dir.is_dir():
        for md_file in sorted(docs_dir.glob("*.md")):
            head = "\n".join(md_file.read_text(encoding="utf-8", errors="ignore").splitlines()[:18])
            m = re.search(r"\*\*Document Version:\*\*\s*([^\n|]+)", head)
            doc_versions[md_file.name] = m.group(1).strip() if m else ""

    version_file = PROJECT_ROOT / "VERSION"
    root_ver = ""
    if version_file.is_file():
        try:
            root_ver = version_file.read_text(encoding="utf-8").strip().lstrip("vV")
        except Exception:
            root_ver = ""

    canonical = (
        root_ver
        if re.match(r"^\d+\.\d+\.\d+$", root_ver)
        else (web_ver or mobile_pkg_ver or (git_tag if re.match(r"^\d+\.\d+\.\d+$", git_tag) else "1.0.0"))
    )
    mismatches: list[str] = []
    for label, val in (
        ("VERSION", root_ver),
        ("web/package.json", web_ver),
        ("mobile/package.json", mobile_pkg_ver),
        ("mobile/app.json", mobile_app_ver),
    ):
        if val and val != canonical:
            mismatches.append(f"{label}={val} (expected {canonical})")
    for doc_name, dver in doc_versions.items():
        if dver and dver != canonical:
            mismatches.append(f"docs/{doc_name}={dver} (expected {canonical})")

    return {
        "canonical_version": canonical,
        "git_tag": git_tag or canonical,
        "git_commit": git_commit,
        "web_version": web_ver,
        "mobile_package_version": mobile_pkg_ver,
        "mobile_app_version": mobile_app_ver,
        "doc_versions": doc_versions,
        "in_sync": len(mismatches) == 0,
        "mismatches": mismatches,
    }


def _format_size(num_bytes: int) -> str:
    if num_bytes >= 1024 * 1024:
        return f"{num_bytes / (1024 * 1024):.2f} MB"
    if num_bytes >= 1024:
        return f"{num_bytes / 1024:.1f} KB"
    return f"{num_bytes} B"


def _resolve_admin_user(username: str | None = None):
    from django.contrib.auth import get_user_model
    from apps.accounts.models import UserProfile

    User = get_user_model()
    if username:
        user = User.objects.filter(username=username, is_active=True).first()
        if not user:
            raise RuntimeError(f"Active user '{username}' was not found in the database.")
        return user

    admin_profile = (
        UserProfile.objects.select_related("user")
        .filter(role="ADMIN", user__is_active=True)
        .order_by("user__id")
        .first()
    )
    if admin_profile and admin_profile.user:
        return admin_profile.user

    superuser = User.objects.filter(is_superuser=True, is_active=True).order_by("id").first()
    if superuser:
        return superuser

    raise RuntimeError("No active ADMIN or superuser account found in the database.")


def _validate_payload_bytes(content: bytes, fmt: str) -> str | None:
    if not content:
        return "Empty file response (0 bytes)"
    if fmt == "pdf" and not content.startswith(b"%PDF-"):
        return f"Invalid PDF header (got {content[:24]!r})"
    if fmt == "json":
        try:
            json.loads(content.decode("utf-8-sig"))
        except Exception as exc:
            return f"Invalid JSON response: {exc}"
    return None


def _save_api_download(
    client,
    *,
    url: str,
    dest_path: Path,
    fmt: str,
    category: str,
    label: str,
    manifest_files: list[dict[str, Any]],
    failures: list[dict[str, str]],
) -> bool:
    for attempt in range(2):
        resp = client.get(url, HTTP_HOST="127.0.0.1:8000")
        if resp.status_code == 429 and attempt == 0:
            retry_after = min(15, max(1, int(resp.headers.get("Retry-After", "2") or "2")))
            time.sleep(retry_after)
            continue
        break

    if resp.status_code != 200:
        detail = ""
        try:
            detail = resp.content.decode("utf-8", errors="ignore")[:220].strip()
        except Exception:
            pass
        failures.append(
            {
                "category": category,
                "label": label,
                "url": url,
                "error": f"HTTP {resp.status_code}: {detail}",
            }
        )
        print(f"  [FAIL] {label} ({fmt.upper()}) -> HTTP {resp.status_code}")
        return False

    content = b"".join(resp.streaming_content) if getattr(resp, "streaming", False) else resp.content
    err = _validate_payload_bytes(content, fmt)
    if err:
        failures.append({"category": category, "label": label, "url": url, "error": err})
        print(f"  [FAIL] {label} ({fmt.upper()}) -> {err}")
        return False

    dest_path.parent.mkdir(parents=True, exist_ok=True)
    dest_path.write_bytes(content)
    manifest_files.append(
        {
            "category": category,
            "label": label,
            "format": fmt,
            "relative_path": str(dest_path),
            "bytes": len(content),
        }
    )
    return True


def _run_subprocess_exporter(script_name: str, extra_args: list[str]) -> tuple[bool, str]:
    script_path = SCRIPTS_DIR / script_name
    if not script_path.is_file():
        return False, f"Missing script: {script_path}"
    cmd = [sys.executable, str(script_path), *extra_args]
    proc = subprocess.run(cmd, cwd=str(PROJECT_ROOT), capture_output=True, text=True, check=False)
    if proc.returncode != 0:
        detail = ((proc.stderr or "") + "\n" + (proc.stdout or "")).strip()[-600:]
        return False, detail or f"Exited with code {proc.returncode}"
    return True, (proc.stdout or "").strip()


def _parse_formats(raw: str) -> tuple[str, ...]:
    items = [p.strip().lower() for p in raw.split(",") if p.strip()]
    if not items:
        return CANONICAL_FORMATS
    invalid = [p for p in items if p not in CANONICAL_FORMATS]
    if invalid:
        raise ValueError(
            f"Unsupported format(s): {', '.join(invalid)}. Allowed: {', '.join(CANONICAL_FORMATS)}."
        )
    # Preserve canonical order without duplicates
    return tuple(f for f in CANONICAL_FORMATS if f in items)


def main() -> int:
    _configure_stdio()

    parser = argparse.ArgumentParser(
        description="Download all downloadable AttendSure system files (reports, forms, print packs, docs PDFs, and 300-DPI diagrams)."
    )
    parser.add_argument(
        "--output-dir",
        type=Path,
        default=None,
        help="Destination folder (default: scripts/exports/AttendSure_v<VERSION>_All_Downloads_<STAMP>).",
    )
    parser.add_argument(
        "--formats",
        default=",".join(CANONICAL_FORMATS),
        help="Comma-separated canonical formats (default: pdf,xls,csv,doc,json).",
    )
    parser.add_argument(
        "--month",
        type=int,
        default=None,
        help="Optional month number (1-12) for SF2, SF4, and DTR (defaults to current Asia/Manila month).",
    )
    parser.add_argument(
        "--year",
        type=int,
        default=None,
        help="Optional 4-digit year for SF2, SF4, and DTR (defaults to current Asia/Manila year).",
    )
    parser.add_argument(
        "--username",
        default=None,
        help="Optional active ADMIN username to run exports as (auto-detected if omitted).",
    )
    parser.add_argument(
        "--include-individual-students",
        action="store_true",
        help="Also export per-student Academic Record and Attendance Timeline files for every active student.",
    )
    parser.add_argument(
        "--skip-reports",
        action="store_true",
        help="Skip live database report/form exports.",
    )
    parser.add_argument(
        "--skip-docs",
        action="store_true",
        help="Skip regenerating/copying docs/pdf/*.pdf files.",
    )
    parser.add_argument(
        "--skip-diagrams",
        action="store_true",
        help="Skip regenerating/copying docs/diagrams/*.png and *.svg files.",
    )
    parser.add_argument(
        "--reuse-docs",
        action="store_true",
        help="Copy existing docs/pdf and docs/diagrams files without re-rendering via headless Chrome.",
    )
    parser.add_argument(
        "--zip",
        action="store_true",
        help="Also compress the complete download bundle into a .zip archive next to the output folder.",
    )
    parser.add_argument(
        "--strict-version",
        action="store_true",
        help="Fail immediately if any app or documentation file version differs from the active release version.",
    )
    args = parser.parse_args()

    try:
        formats = _parse_formats(args.formats)
    except ValueError as exc:
        print(f"[ERROR] {exc}", file=sys.stderr)
        return 2

    started_at = time.monotonic()

    # 1. Verify canonical release version before starting
    ver_info = inspect_system_versions()
    version = ver_info["canonical_version"]

    setup_django()
    from django.utils import timezone
    from rest_framework.test import APIClient
    from apps.accounts.models import TeacherProfile
    from apps.school.models import SchoolYear, Section
    from apps.students.models import Enrollment

    now_local = timezone.localtime()
    today = timezone.localdate()
    target_month = args.month if args.month and 1 <= args.month <= 12 else today.month
    target_year = args.year if args.year and 1900 <= args.year <= 2100 else today.year
    month_names = (
        "January", "February", "March", "April", "May", "June",
        "July", "August", "September", "October", "November", "December",
    )
    target_month_name = month_names[target_month - 1]
    stamp = now_local.strftime("%Y%m%d_%H%M%S")

    output_dir = (
        args.output_dir.resolve()
        if args.output_dir
        else (EXPORTS_DIR / f"AttendSure_v{version}_All_Downloads_{stamp}").resolve()
    )
    output_dir.mkdir(parents=True, exist_ok=True)

    print("=" * 78)
    print(f"  {OFFICIAL_SYSTEM_TITLE}")
    print(f"  Complete System Download Bundle Exporter — v{version}")
    print("=" * 78)
    print(f"  Canonical Version : v{version} (Git tag: {ver_info['git_tag']}, commit: {ver_info['git_commit'] or 'n/a'})")
    print(f"  Web / Mobile App  : web={ver_info['web_version']} | mobile={ver_info['mobile_package_version']} | app.json={ver_info['mobile_app_version']}")
    print(f"  Version Sync      : {'ALL IN SYNC (OK)' if ver_info['in_sync'] else 'MISMATCH DETECTED'}")
    if ver_info["mismatches"]:
        for item in ver_info["mismatches"]:
            print(f"    [WARN] {item}")
        if args.strict_version:
            print("[ERROR] Stopping because --strict-version was enabled.", file=sys.stderr)
            return 1
    print(f"  Reporting Period  : {target_month_name} {target_year} (Asia/Manila)")
    print(f"  Export Formats    : {', '.join(f'.{f}' for f in formats)}")
    print(f"  Output Folder     : {output_dir}")
    print("=" * 78)

    manifest_files: list[dict[str, Any]] = []
    failures: list[dict[str, str]] = []

    # 2. Export all live database reports, DepEd forms, DTRs, print packs, histories & analytics
    if not args.skip_reports:
        admin_user = _resolve_admin_user(args.username)
        client = APIClient()
        client.force_authenticate(user=admin_user)

        active_sy = SchoolYear.objects.filter(is_active=True).order_by("-start_date").first()
        sections_qs = Section.objects.select_related("grade_level", "school_year").filter(is_active=True)
        if active_sy:
            sections_qs = sections_qs.filter(school_year=active_sy)
        sections = list(sections_qs.order_by("grade_level__level_number", "name"))
        teachers = list(
            TeacherProfile.objects.select_related("user")
            .filter(user__is_active=True)
            .order_by("user__last_name", "user__first_name")
        )

        # 2A. Official DepEd Forms: SF1, SF2, SF4
        print(f"\n[1/7] Exporting Official DepEd Forms (SF1 & SF2 for {len(sections)} sections + school-wide SF4)...")
        sf1_dir = output_dir / "01_Official_DepEd_Forms" / "SF1_School_Register"
        sf2_dir = output_dir / "01_Official_DepEd_Forms" / "SF2_Daily_Attendance"
        sf4_dir = output_dir / "01_Official_DepEd_Forms" / "SF4_Monthly_Movement"

        for sec in sections:
            grade_slug = _slug(getattr(sec.grade_level, "name", "Grade"))
            sec_slug = _slug(sec.name, f"section_{sec.id}")
            for fmt in formats:
                _save_api_download(
                    client,
                    url=f"/api/v1/reports/export/?report_type=SF1&section_id={sec.id}&export_format={fmt}&download=1",
                    dest_path=sf1_dir / fmt.upper() / f"SF1_{grade_slug}_{sec_slug}_v{version}.{fmt}",
                    fmt=fmt,
                    category="SF1",
                    label=f"SF1 {sec.name}",
                    manifest_files=manifest_files,
                    failures=failures,
                )
                _save_api_download(
                    client,
                    url=(
                        f"/api/v1/reports/export/?report_type=SF2&section_id={sec.id}"
                        f"&month={target_month_name}&year={target_year}&export_format={fmt}&download=1"
                    ),
                    dest_path=sf2_dir / fmt.upper() / f"SF2_{grade_slug}_{sec_slug}_{target_month_name}_{target_year}_v{version}.{fmt}",
                    fmt=fmt,
                    category="SF2",
                    label=f"SF2 {sec.name}",
                    manifest_files=manifest_files,
                    failures=failures,
                )

        for fmt in formats:
            _save_api_download(
                client,
                url=(
                    f"/api/v1/reports/export/?report_type=SF4&month={target_month_name}"
                    f"&year={target_year}&export_format={fmt}&download=1"
                ),
                dest_path=sf4_dir / f"SF4_School_Wide_{target_month_name}_{target_year}_v{version}.{fmt}",
                fmt=fmt,
                category="SF4",
                label="SF4 School-Wide",
                manifest_files=manifest_files,
                failures=failures,
            )
        print(f"  [OK] DepEd SF1/SF2/SF4 exports complete ({len(sections) * 2 * len(formats) + len(formats)} attempted).")

        # 2B. Official CSC Form No. 48 (DTR)
        print(f"\n[2/7] Exporting CSC Form No. 48 (DTR) for {len(teachers)} active staff...")
        dtr_dir = output_dir / "02_CSC_Form_48_DTR"
        for teacher in teachers:
            full_name = teacher.user.get_full_name() or teacher.user.username
            t_slug = _slug(f"{teacher.employee_id}_{full_name}", f"teacher_{teacher.id}")
            for fmt in formats:
                _save_api_download(
                    client,
                    url=(
                        f"/api/v1/reports/export/?report_type=DTR&teacher_id={teacher.id}"
                        f"&month={target_month}&year={target_year}&export_format={fmt}&download=1"
                    ),
                    dest_path=dtr_dir / fmt.upper() / f"CSC_Form_48_{t_slug}_{target_month_name}_{target_year}_v{version}.{fmt}",
                    fmt=fmt,
                    category="DTR",
                    label=f"DTR {full_name}",
                    manifest_files=manifest_files,
                    failures=failures,
                )
        print(f"  [OK] CSC Form 48 DTR exports complete ({len(teachers) * len(formats)} attempted).")

        # 2C. All 5 Official Print Packs
        print(f"\n[3/7] Exporting All {len(PRINT_PACK_TYPES)} Official Print Packs (Class Schedule, Class List, QR ID Cards, Teachers, Complete Packet)...")
        packs_dir = output_dir / "03_Official_Print_Packs"
        for pack_type in PRINT_PACK_TYPES:
            pack_slug = _slug(pack_type)
            for fmt in formats:
                _save_api_download(
                    client,
                    url=f"/api/v1/reports/print-pack/?pack_type={pack_type}&scope=ALL&export_format={fmt}&download=1",
                    dest_path=packs_dir / pack_slug / f"AttendSure_{pack_slug}_v{version}.{fmt}",
                    fmt=fmt,
                    category="PRINT_PACK",
                    label=f"Print Pack {pack_type}",
                    manifest_files=manifest_files,
                    failures=failures,
                )
        print(f"  [OK] Official Print Packs complete ({len(PRINT_PACK_TYPES) * len(formats)} attempted).")

        # 2D. Academic Records & Attendance Histories
        print("\n[4/7] Exporting Academic Records & Attendance Histories...")
        hist_dir = output_dir / "04_Academic_Records_And_Histories"
        history_jobs = [
            ("Student_Academic_Records", "/api/v1/reports/student-academic-records/", "Student Academic Records"),
            ("Student_Attendance_History_Daily", "/api/v1/reports/student-attendance-history/?view_mode=daily", "Student Attendance History (Daily)"),
            ("Student_Attendance_History_Class", "/api/v1/reports/student-attendance-history/?view_mode=class", "Student Attendance History (Class)"),
            ("My_Attendance_History", "/api/v1/reports/my-attendance-history/", "Personal Attendance History"),
        ]
        for base_name, base_url, label in history_jobs:
            sep = "&" if "?" in base_url else "?"
            for fmt in formats:
                _save_api_download(
                    client,
                    url=f"{base_url}{sep}export_format={fmt}",
                    dest_path=hist_dir / base_name / f"{base_name}_v{version}.{fmt}",
                    fmt=fmt,
                    category="HISTORIES",
                    label=label,
                    manifest_files=manifest_files,
                    failures=failures,
                )

        if args.include_individual_students:
            active_enr = list(
                Enrollment.objects.select_related("student")
                .filter(status__in=["ENROLLED", "TRANSFERRED_IN"], student__is_active=True)
                .order_by("student__last_name", "student__first_name")
            )
            seen_stu: set[int] = set()
            indiv_dir = hist_dir / "Individual_Students"
            print(f"  [INFO] Exporting individual student academic records & attendance timelines ({len(active_enr)} enrollments)...")
            for enr in active_enr:
                stu = enr.student
                if stu.id in seen_stu:
                    continue
                seen_stu.add(stu.id)
                s_slug = _slug(f"{stu.lrn}_{stu.last_name}_{stu.first_name}", f"student_{stu.id}")
                for fmt in formats:
                    _save_api_download(
                        client,
                        url=f"/api/v1/reports/student-academic-records/{stu.id}/?export_format={fmt}",
                        dest_path=indiv_dir / "Academic_Records" / fmt.upper() / f"Academic_Record_{s_slug}_v{version}.{fmt}",
                        fmt=fmt,
                        category="INDIVIDUAL_ACADEMIC",
                        label=f"Academic Record {stu.lrn}",
                        manifest_files=manifest_files,
                        failures=failures,
                    )
                    _save_api_download(
                        client,
                        url=f"/api/v1/reports/student-attendance-history/{stu.id}/?export_format={fmt}",
                        dest_path=indiv_dir / "Attendance_Timelines" / fmt.upper() / f"Attendance_Timeline_{s_slug}_v{version}.{fmt}",
                        fmt=fmt,
                        category="INDIVIDUAL_TIMELINE",
                        label=f"Attendance Timeline {stu.lrn}",
                        manifest_files=manifest_files,
                        failures=failures,
                    )
        print("  [OK] Academic records & attendance histories complete.")

        # 2E. SARDO Risk, Loafing Reports, DepEd Division Exports & Live Snapshots
        print("\n[5/7] Exporting SARDO Risk, Loafing Reports, DepEd Division Exports & Operational Snapshots...")
        analytics_dir = output_dir / "05_SARDO_Loafing_And_Division_Analytics"
        analytics_jobs = [
            ("SARDO_30Day_Risk_List", "/api/v1/reports/dropout-risk/pdf/", "30-Day SARDO Risk List"),
            ("Loafing_And_Cutting_Report", "/api/v1/reports/loafing-incidents/pdf/", "Loafing & Cutting Report"),
            ("Division_Export_30d_Masked", "/api/v1/reports/division-export/?days=30&anonymize=true", "DepEd Division Export (30d Masked)"),
            ("Division_Export_60d_Masked", "/api/v1/reports/division-export/?days=60&anonymize=true", "DepEd Division Export (60d Masked)"),
            ("Division_Export_90d_Masked", "/api/v1/reports/division-export/?days=90&anonymize=true", "DepEd Division Export (90d Masked)"),
            ("Division_Export_30d_Standard", "/api/v1/reports/division-export/?days=30&anonymize=false", "DepEd Division Export (30d Standard)"),
        ]
        for base_name, base_url, label in analytics_jobs:
            sep = "&" if "?" in base_url else "?"
            for fmt in formats:
                _save_api_download(
                    client,
                    url=f"{base_url}{sep}export_format={fmt}",
                    dest_path=analytics_dir / base_name / f"{base_name}_v{version}.{fmt}",
                    fmt=fmt,
                    category="ANALYTICS",
                    label=label,
                    manifest_files=manifest_files,
                    failures=failures,
                )

        json_snapshots = [
            ("Emergency_Campus_Roll_Call", "/api/v1/campus/roll-call/", "Emergency Campus Roll-Call"),
            ("School_Operations_And_Impact_Summary", "/api/v1/reports/sdg-impact/", "School Operations & Impact Summary"),
            ("Dashboard_Overview_Snapshot", "/api/v1/reports/dashboard/", "Live Dashboard Overview"),
            ("System_Status_Snapshot", "/api/v1/reports/system-status/", "System Health & Status"),
        ]
        for base_name, url, label in json_snapshots:
            _save_api_download(
                client,
                url=url,
                dest_path=analytics_dir / "Live_Snapshots_JSON" / f"{base_name}_v{version}.json",
                fmt="json",
                category="SNAPSHOTS",
                label=label,
                manifest_files=manifest_files,
                failures=failures,
            )
        print("  [OK] SARDO, loafing, division exports, and live snapshots complete.")
    else:
        print("\n[SKIP] Live database reports skipped (--skip-reports).")

    # 3. Branded System Documentation PDFs (docs/pdf/*.pdf)
    if not args.skip_docs:
        print(f"\n[6/7] Exporting Branded System Documentation PDFs (v{version})...")
        docs_pdf_src = PROJECT_ROOT / "docs" / "pdf"
        docs_pdf_dest = output_dir / "06_System_Documentation_PDFs"
        docs_pdf_dest.mkdir(parents=True, exist_ok=True)
        if not args.reuse_docs:
            ok, detail = _run_subprocess_exporter(
                "export_docs_pdf.py",
                ["--output-dir", str(docs_pdf_src), "--version", version],
            )
            if not ok:
                failures.append(
                    {"category": "DOCS_PDF", "label": "export_docs_pdf.py", "url": "scripts/export_docs_pdf.py", "error": detail}
                )
                print(f"  [FAIL] Documentation PDF build failed: {detail[:200]}")
        copied_pdfs = 0
        for pdf_file in sorted(docs_pdf_src.glob("*.pdf")):
            target = docs_pdf_dest / pdf_file.name
            shutil.copy2(pdf_file, target)
            manifest_files.append(
                {
                    "category": "DOCS_PDF",
                    "label": pdf_file.stem,
                    "format": "pdf",
                    "relative_path": str(target),
                    "bytes": target.stat().st_size,
                }
            )
            copied_pdfs += 1
        print(f"  [OK] Collected {copied_pdfs} branded documentation PDF(s) (v{version}).")
    else:
        print("\n[SKIP] Documentation PDFs skipped (--skip-docs).")

    # 4. 300-DPI Manuscript Diagrams (docs/diagrams/*.png + *.svg)
    if not args.skip_diagrams:
        print(f"\n[7/7] Exporting 300-DPI Manuscript Diagrams (v{version})...")
        diag_src = PROJECT_ROOT / "docs" / "diagrams"
        diag_dest = output_dir / "07_Manuscript_Diagrams_300DPI"
        diag_dest.mkdir(parents=True, exist_ok=True)
        if not args.reuse_docs:
            ok, detail = _run_subprocess_exporter(
                "export_diagrams.py",
                ["--output-dir", str(diag_src), "--version", version],
            )
            if not ok:
                failures.append(
                    {"category": "DIAGRAMS", "label": "export_diagrams.py", "url": "scripts/export_diagrams.py", "error": detail}
                )
                print(f"  [FAIL] Diagram export failed: {detail[:200]}")
        copied_diags = 0
        for fig_file in sorted(diag_src.glob("*")):
            if fig_file.is_file() and fig_file.suffix.lower() in {".png", ".svg"}:
                target = diag_dest / fig_file.name
                shutil.copy2(fig_file, target)
                manifest_files.append(
                    {
                        "category": "DIAGRAMS",
                        "label": fig_file.name,
                        "format": fig_file.suffix.lstrip(".").lower(),
                        "relative_path": str(target),
                        "bytes": target.stat().st_size,
                    }
                )
                copied_diags += 1
        print(f"  [OK] Collected {copied_diags} diagram file(s) (PNG + SVG, v{version}).")
    else:
        print("\n[SKIP] Manuscript diagrams skipped (--skip-diagrams).")

    # 5. Normalize manifest paths relative to output_dir and write MANIFEST.json + DOWNLOAD_SUMMARY.txt
    total_bytes = 0
    category_counts: dict[str, int] = {}
    for entry in manifest_files:
        p = Path(entry["relative_path"])
        try:
            entry["relative_path"] = p.relative_to(output_dir).as_posix()
        except ValueError:
            entry["relative_path"] = str(p)
        total_bytes += int(entry["bytes"])
        cat = entry["category"]
        category_counts[cat] = category_counts.get(cat, 0) + 1

    elapsed_sec = round(time.monotonic() - started_at, 2)
    manifest = {
        "system_title": OFFICIAL_SYSTEM_TITLE,
        "system_version": version,
        "version_verification": ver_info,
        "generated_at_manila": now_local.strftime("%Y-%m-%d %I:%M:%S %p %Z"),
        "reporting_period": {"month": target_month_name, "month_number": target_month, "year": target_year},
        "formats": list(formats),
        "total_files": len(manifest_files),
        "total_bytes": total_bytes,
        "total_size_human": _format_size(total_bytes),
        "failed_count": len(failures),
        "elapsed_seconds": elapsed_sec,
        "counts_by_category": category_counts,
        "failures": failures,
        "files": manifest_files,
    }
    manifest_path = output_dir / "MANIFEST.json"
    manifest_path.write_text(json.dumps(manifest, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")

    summary_lines = [
        "=" * 78,
        f"  {OFFICIAL_SYSTEM_TITLE}",
        f"  COMPLETE DOWNLOAD BUNDLE SUMMARY — VERSION {version}",
        "=" * 78,
        f"  Generated (Manila) : {manifest['generated_at_manila']}",
        f"  Git Tag / Commit   : {ver_info['git_tag']} ({ver_info['git_commit'] or 'n/a'})",
        f"  Version Sync       : {'ALL IN SYNC' if ver_info['in_sync'] else 'MISMATCHES FOUND'}",
        f"  Reporting Period   : {target_month_name} {target_year}",
        f"  Formats            : {', '.join(f'.{f}' for f in formats)}",
        f"  Total Files Saved  : {len(manifest_files)}",
        f"  Total Size         : {_format_size(total_bytes)}",
        f"  Failures           : {len(failures)}",
        f"  Elapsed Time       : {elapsed_sec}s",
        "-" * 78,
        "  Files by Category:",
    ]
    for cat, cnt in sorted(category_counts.items()):
        summary_lines.append(f"    - {cat:<24} : {cnt} file(s)")
    if failures:
        summary_lines.append("-" * 78)
        summary_lines.append("  Failures:")
        for fail in failures:
            summary_lines.append(f"    - [{fail['category']}] {fail['label']}: {fail['error']}")
    summary_lines.append("=" * 78)
    summary_text = "\n".join(summary_lines)
    (output_dir / "DOWNLOAD_SUMMARY.txt").write_text(summary_text + "\n", encoding="utf-8")

    zip_path: Path | None = None
    if args.zip:
        zip_path = output_dir.with_suffix(".zip")
        with zipfile.ZipFile(zip_path, "w", compression=zipfile.ZIP_DEFLATED, compresslevel=6) as zf:
            for item in sorted(output_dir.rglob("*")):
                if item.is_file():
                    zf.write(item, item.relative_to(output_dir).as_posix())
        print(f"\n[ZIP] Created archive: {zip_path} ({_format_size(zip_path.stat().st_size)})")

    print("\n" + summary_text)
    print(f"Saved bundle to : {output_dir}")
    print(f"Manifest JSON   : {manifest_path}")
    if zip_path:
        print(f"ZIP Archive     : {zip_path}")

    return 1 if failures else 0


if __name__ == "__main__":
    raise SystemExit(main())
