# AttendSure Backend - Personal & Student Full Attendance History Selectors
# File: D:\AttendSure\backend\apps\reports\attendance_history.py

"""
Feature 2: Full Personal Attendance History (Start of System Use -> Present)
Feature 3: All-Students Attendance History (School-Wide / Class-List + Individual Student Timeline)
Strictly Asia/Manila timezone safe (timezone.localdate / local_day_bounds / 12-hour AM/PM).
"""

from __future__ import annotations

import calendar
import hashlib
from collections import defaultdict
from datetime import date, datetime, time
from typing import Any

from django.db.models import Count, Max, Min, Q
from django.utils import timezone

from apps.accounts.selectors import resolve_teacher_for_user
from apps.attendance.models import DailyAttendance, ExitPass
from apps.campus.models import CampusBoundary, LoafingIncident, TeacherDailyAttendance
from apps.school.models import SchoolHoliday, SchoolYear, Section
from apps.school.selectors import format_section_label, get_school_metadata
from apps.students.models import ACTIVE_ENROLLMENT_STATUSES, Enrollment, Student
from common.cache_utils import get_cache_version, get_or_compute_cached, request_cache_host
from common.exceptions import AppError
from common.media import build_media_url
from common.permissions import get_user_role
from common.sorting import (
    extract_grade_number,
    extract_school_year_start,
    format_school_year_label,
    sort_school_years,
    sort_students,
)
from common.time_utils import (
    format_datetime_12h,
    format_time_12h,
    local_day_bounds,
    parse_local_date,
)
from .academic_records import (
    assert_section_in_scope,
    assert_student_in_scope,
    build_student_full_name,
    resolve_student_scope,
)

PERSONAL_STATUS_LABELS = {
    "PRESENT": "Present",
    "LATE": "Late",
    "ABSENT": "Absent",
    "ON_LEAVE": "On Leave",
    "EARLY_OUT": "Early Out",
}

STUDENT_STATUS_LABELS = {
    "PRESENT": "Present",
    "LATE": "Late",
    "ABSENT": "Absent",
    "EXCUSED": "Excused",
}


def _match_school_year_for_date(target_date: date, school_years: list[SchoolYear]) -> tuple[int | None, str]:
    for sy in school_years:
        if sy.start_date and sy.end_date and sy.start_date <= target_date <= sy.end_date:
            return sy.id, format_school_year_label(sy.name)
    # Fallback: determine approximate DepEd SY label
    if target_date.month >= 6:
        return None, f"SY {target_date.year}–{target_date.year + 1}"
    return None, f"SY {target_date.year - 1}–{target_date.year}"


def _resolve_date_window(
    *,
    range_preset: str = "all_time",
    school_year_id: int | None = None,
    month: int | None = None,
    year: int | None = None,
    quarter: int | None = None,
    start_date_raw: str | None = None,
    end_date_raw: str | None = None,
) -> dict[str, Any]:
    """Validate and resolve date range bounds strictly in Asia/Manila local calendar dates."""
    today = timezone.localdate()
    preset = str(range_preset or "all_time").strip().lower()
    if preset not in ("all_time", "current_sy", "school_year", "this_month", "month", "quarter", "custom"):
        preset = "all_time"

    start_d: date | None = None
    end_d: date | None = today
    label = "All Time (Start of System Use – Present)"

    if school_year_id:
        selected_sy = SchoolYear.objects.filter(id=school_year_id).first()
        if selected_sy is None:
            raise AppError("SCHOOL_YEAR_NOT_FOUND", "Selected school year was not found.", 404)
        if preset == "all_time" and not start_date_raw and not end_date_raw:
            preset = "school_year"
    else:
        selected_sy = SchoolYear.objects.filter(is_active=True).first()

    if preset in ("current_sy", "school_year") and selected_sy:
        start_d = selected_sy.start_date
        raw_end = selected_sy.end_date or today
        end_d = min(today, raw_end) if (start_d is None or start_d <= today) else raw_end
        label = f"{format_school_year_label(selected_sy.name)}"
    elif preset == "this_month":
        start_d = date(today.year, today.month, 1)
        end_d = today
        label = f"{today.strftime('%B %Y')}"
    elif preset == "month":
        eff_year = year or today.year
        eff_month = month or today.month
        if not (1 <= eff_month <= 12):
            raise AppError("INVALID_MONTH", "Month must be between 1 and 12.", 400)
        if not (1900 <= eff_year <= 2100):
            raise AppError("INVALID_YEAR", "Year must be between 1900 and 2100.", 400)
        _, last_day = calendar.monthrange(eff_year, eff_month)
        start_d = date(eff_year, eff_month, 1)
        month_end = date(eff_year, eff_month, last_day)
        end_d = min(today, month_end) if start_d <= today else month_end
        label = f"{calendar.month_name[eff_month]} {eff_year}"
    elif preset == "quarter":
        eff_q = quarter or 1
        if eff_q not in (1, 2, 3, 4):
            raise AppError("INVALID_QUARTER", "Quarter must be 1, 2, 3, or 4.", 400)
        # DepEd school-year aligned quarters (Q1 Jun-Aug, Q2 Sep-Nov, Q3 Dec-Feb, Q4 Mar-May)
        sy_start_year = (
            selected_sy.start_date.year
            if (selected_sy and selected_sy.start_date)
            else (today.year if today.month >= 6 else today.year - 1)
        )
        if eff_q == 1:
            start_d, end_d = date(sy_start_year, 6, 1), date(sy_start_year, 8, 31)
        elif eff_q == 2:
            start_d, end_d = date(sy_start_year, 9, 1), date(sy_start_year, 11, 30)
        elif eff_q == 3:
            _, feb_last = calendar.monthrange(sy_start_year + 1, 2)
            start_d, end_d = date(sy_start_year, 12, 1), date(sy_start_year + 1, 2, feb_last)
        else:
            start_d, end_d = date(sy_start_year + 1, 3, 1), date(sy_start_year + 1, 5, 31)
        if start_d <= today:
            end_d = min(today, end_d)
        label = f"Quarter {eff_q} (SY {sy_start_year}–{sy_start_year + 1})"
    elif preset == "custom" or start_date_raw or end_date_raw:
        parsed_start = parse_local_date(start_date_raw) if start_date_raw else None
        parsed_end = parse_local_date(end_date_raw) if end_date_raw else None
        if start_date_raw and parsed_start is None:
            raise AppError("INVALID_DATE", "Start date must use YYYY-MM-DD format.", 400)
        if end_date_raw and parsed_end is None:
            raise AppError("INVALID_DATE", "End date must use YYYY-MM-DD format.", 400)
        if parsed_start and parsed_end and parsed_start > parsed_end:
            raise AppError("INVALID_DATE_RANGE", "Start date cannot be later than end date.", 400)
        start_d = parsed_start
        end_d = parsed_end if parsed_end is not None else (today if (parsed_start is None or parsed_start <= today) else None)
        preset = "custom"
        start_txt = start_d.strftime("%b %d, %Y") if start_d else "Start"
        end_txt = end_d.strftime("%b %d, %Y") if end_d else "Present"
        label = f"{start_txt} – {end_txt}"

    return {
        "preset": preset,
        "start_date": start_d,
        "end_date": end_d,
        "label": label,
    }


def _derive_verification_method(rec: TeacherDailyAttendance) -> str:
    if rec.face_verified_on_device and rec.checkin_latitude is not None:
        return "Phone Lock + Campus GPS"
    if rec.checkin_latitude is not None:
        return "Campus GPS Check-In"
    if rec.device_id:
        return "Bound Phone Check-In"
    if rec.status == "ON_OFFICIAL_PASS":
        return "Official Locator Pass"
    if rec.status == "ON_LEAVE":
        return "Approved Leave Record"
    return "Attendance System Log"


def get_personal_attendance_history(
    *,
    user,
    range_preset: str = "all_time",
    school_year_id: int | None = None,
    start_date_raw: str | None = None,
    end_date_raw: str | None = None,
    status_filter: str = "ALL",
    request=None,
) -> dict[str, Any]:
    """
    Feature 2: Full Personal Attendance History for the signed-in user (Start of System Use -> Today).
    Strictly scoped to the authenticated user's own TeacherProfile.
    """
    teacher = resolve_teacher_for_user(user)
    school_meta = get_school_metadata(request)
    window = _resolve_date_window(
        range_preset=range_preset,
        school_year_id=school_year_id,
        start_date_raw=start_date_raw,
        end_date_raw=end_date_raw,
    )
    clean_status = str(status_filter or "ALL").strip().upper()
    if clean_status not in ("ALL", "PRESENT", "LATE", "ABSENT", "ON_LEAVE", "EARLY_OUT"):
        raise AppError(
            "INVALID_STATUS",
            "Status must be All, Present, Late, Absent, On Leave, or Early Out.",
            400,
        )

    today = timezone.localdate()
    host_key = request_cache_host(request)
    cache_key = (
        f"reports:my_att_hist:vd{get_cache_version('dtr')}"
        f":vc{get_cache_version('campus')}:vs{get_cache_version('school')}"
        f":vacc{get_cache_version('accounts')}"
        f":u{getattr(user, 'id', 0)}:{window['preset']}:{window['start_date']}:{window['end_date']}"
        f":sy{school_year_id}:{clean_status}:{today}:{host_key}"
    )

    return get_or_compute_cached(
        cache_key,
        lambda: _compute_personal_attendance_history(
            user=user,
            teacher=teacher,
            school_meta=school_meta,
            window=window,
            clean_status=clean_status,
            request=request,
        ),
        timeout=120,
    )


def _compute_personal_attendance_history(
    *,
    user,
    teacher,
    school_meta: dict[str, Any],
    window: dict[str, Any],
    clean_status: str,
    request,
) -> dict[str, Any]:
    role = get_user_role(user)
    display_name = (
        teacher.full_name
        if teacher
        else (f"{user.first_name} {user.last_name}".strip() or user.username)
    )
    user_info = {
        "user_id": user.id,
        "teacher_id": teacher.id if teacher else None,
        "has_teacher_profile": bool(teacher),
        "full_name": display_name,
        "employee_id": teacher.employee_id if teacher else user.username,
        "role": role,
        "position": teacher.position_title if teacher else role.replace("_", " ").title(),
        "department": teacher.department_name if teacher else "School Administration",
    }

    now_local = timezone.localtime()

    if not teacher:
        return {
            "school": school_meta,
            "user_info": user_info,
            "filters": {
                "range_preset": window["preset"],
                "date_range_label": window["label"],
                "start_date": window["start_date"].isoformat() if window["start_date"] else "",
                "end_date": window["end_date"].isoformat() if window["end_date"] else "",
                "status": clean_status,
            },
            "summary": {
                "first_recorded_date": None,
                "first_recorded_display": "No logs yet",
                "last_recorded_date": None,
                "total_days_logged": 0,
                "present_count": 0,
                "late_count": 0,
                "absent_count": 0,
                "on_leave_count": 0,
                "early_out_count": 0,
                "attendance_rate": 0.0,
            },
            "records": [],
            "message": "No personal attendance records are linked to this account yet.",
            "generated_at": format_datetime_12h(now_local),
        }

    school_years = sort_school_years(SchoolYear.objects.all(), newest_first=True)
    active_boundary = CampusBoundary.objects.filter(is_active=True).only("duty_end_time").first()
    default_duty_end = active_boundary.duty_end_time if active_boundary else time(17, 0)

    qs = TeacherDailyAttendance.objects.filter(teacher=teacher).select_related("boundary")
    if window["start_date"]:
        qs = qs.filter(attendance_date__gte=window["start_date"])
    if window["end_date"]:
        qs = qs.filter(attendance_date__lte=window["end_date"])

    raw_records = list(qs.order_by("-attendance_date", "-time_in"))

    # Fetch holiday dates and teacher locator passes & loafing incidents for remarks enrichment
    if raw_records:
        min_d = raw_records[-1].attendance_date
        max_d = raw_records[0].attendance_date
        holiday_dates = set(
            SchoolHoliday.objects.filter(holiday_date__range=(min_d, max_d)).values_list(
                "holiday_date", flat=True
            )
        )
        range_start_dt, _ = local_day_bounds(min_d)
        _, range_end_dt = local_day_bounds(max_d)
        passes_by_date: dict[date, list[str]] = defaultdict(list)
        approved_pass_intervals: list[tuple[datetime, datetime]] = []
        for ep in ExitPass.objects.filter(
            teacher=teacher,
            pass_scope="TEACHER",
            is_cancelled=False,
            is_approved=True,
            issued_at__lt=range_end_dt,
            valid_until__gte=range_start_dt,
        ):
            ep_start_dt = timezone.localtime(ep.issued_at)
            ep_end_raw = (
                ep.returned_at
                if (ep.returned_at and ep.returned_at < ep.valid_until)
                else ep.valid_until
            )
            ep_end_dt = timezone.localtime(ep_end_raw)
            if ep_end_dt > ep_start_dt:
                approved_pass_intervals.append((ep_start_dt, ep_end_dt))
            ep_day = ep_start_dt.date()
            passes_by_date[ep_day].append(
                f"{ep.pass_type}: {ep.destination or ep.reason[:60]}".strip(": ")
            )

        incidents_by_date: dict[date, list[str]] = defaultdict(list)
        for inc in LoafingIncident.objects.filter(
            teacher=teacher,
            detected_at__gte=range_start_dt,
            detected_at__lt=range_end_dt,
        ):
            inc_day = timezone.localtime(inc.detected_at).date()
            if inc.remarks:
                incidents_by_date[inc_day].append(inc.remarks[:100])
    else:
        holiday_dates = set()
        passes_by_date = {}
        approved_pass_intervals = []
        incidents_by_date = {}

    # Compute overall earliest recorded date across ALL TIME (even when filtered)
    earliest_all_time = (
        TeacherDailyAttendance.objects.filter(teacher=teacher)
        .order_by("attendance_date")
        .values_list("attendance_date", flat=True)
        .first()
    )

    all_rows: list[dict[str, Any]] = []
    for rec in raw_records:
        att_date = rec.attendance_date
        _, sy_label = _match_school_year_for_date(att_date, school_years)
        time_in_local = timezone.localtime(rec.time_in) if rec.time_in else None
        time_out_local = timezone.localtime(rec.time_out) if rec.time_out else None

        duty_end = (
            rec.boundary.duty_end_time
            if (rec.boundary_id and rec.boundary and rec.boundary.duty_end_time)
            else default_duty_end
        )
        is_weekend = att_date.weekday() >= 5
        is_holiday = att_date in holiday_dates

        raw_status = str(rec.status or "ON_TIME").upper()
        duty_end_dt = (
            timezone.make_aware(
                datetime.combine(att_date, duty_end), timezone.get_current_timezone()
            )
            if duty_end
            else None
        )
        is_early_out = bool(
            time_in_local
            and time_out_local
            and duty_end_dt is not None
            and not is_weekend
            and not is_holiday
            and raw_status not in ("ABSENT", "ON_OFFICIAL_PASS", "ON_LEAVE")
            and time_out_local < duty_end_dt
        )
        if is_early_out and approved_pass_intervals and time_out_local is not None and duty_end_dt is not None:
            uncovered_segments: list[tuple[datetime, datetime]] = [(time_out_local, duty_end_dt)]
            for p_start, p_end in approved_pass_intervals:
                if p_end <= time_out_local or p_start >= duty_end_dt:
                    continue
                next_segments: list[tuple[datetime, datetime]] = []
                for seg_a, seg_b in uncovered_segments:
                    if p_end <= seg_a or p_start >= seg_b:
                        next_segments.append((seg_a, seg_b))
                    else:
                        if p_start > seg_a:
                            next_segments.append((seg_a, p_start))
                        if p_end < seg_b:
                            next_segments.append((p_end, seg_b))
                uncovered_segments = next_segments
                if not uncovered_segments:
                    break
            if not uncovered_segments:
                is_early_out = False

        if raw_status == "ABSENT":
            norm_status = "ABSENT"
        elif raw_status in ("ON_OFFICIAL_PASS", "ON_LEAVE"):
            norm_status = "ON_LEAVE"
        elif raw_status == "LATE":
            norm_status = "LATE"
        elif is_early_out:
            norm_status = "EARLY_OUT"
        else:
            norm_status = "PRESENT"

        remark_parts: list[str] = []
        if raw_status == "ON_OFFICIAL_PASS":
            remark_parts.append("Official Business / Locator Pass")
        elif raw_status == "ON_LEAVE":
            remark_parts.append("Approved Leave")
        if is_early_out:
            remark_parts.append(
                f"Timed out before {format_time_12h(duty_end)}"
            )
        if att_date in passes_by_date:
            remark_parts.extend(passes_by_date[att_date][:2])
        if att_date in incidents_by_date:
            remark_parts.extend(incidents_by_date[att_date][:1])

        row = {
            "id": rec.id,
            "date": att_date.isoformat(),
            "date_display": att_date.strftime("%b %d, %Y"),
            "day_of_week": att_date.strftime("%A"),
            "day_short": att_date.strftime("%a"),
            "school_year": sy_label,
            "time_in": format_time_12h(time_in_local, fallback="—"),
            "time_out": format_time_12h(time_out_local, fallback="—"),
            "verification_method": _derive_verification_method(rec),
            "status": norm_status,
            "status_label": PERSONAL_STATUS_LABELS.get(norm_status, norm_status.title()),
            "raw_status": raw_status,
            "is_early_out": is_early_out,
            "remarks": "; ".join(remark_parts) if remark_parts else "—",
        }
        all_rows.append(row)

    # Filter by selected status
    if clean_status == "ALL":
        filtered_rows = all_rows
    elif clean_status == "EARLY_OUT":
        filtered_rows = [r for r in all_rows if r["is_early_out"]]
    elif clean_status == "PRESENT":
        filtered_rows = [r for r in all_rows if r["status"] in ("PRESENT", "EARLY_OUT") and r["raw_status"] == "ON_TIME"]
    else:
        filtered_rows = [r for r in all_rows if r["status"] == clean_status]

    total_days = len(filtered_rows)
    present_count = sum(1 for r in filtered_rows if r["raw_status"] == "ON_TIME")
    late_count = sum(1 for r in filtered_rows if r["raw_status"] == "LATE")
    absent_count = sum(1 for r in filtered_rows if r["status"] == "ABSENT")
    on_leave_count = sum(1 for r in filtered_rows if r["status"] == "ON_LEAVE")
    early_out_count = sum(1 for r in filtered_rows if r["is_early_out"])
    attended_count = present_count + late_count + on_leave_count
    attendance_rate = round((attended_count / total_days) * 100, 1) if total_days > 0 else 0.0

    first_in_range = filtered_rows[-1]["date"] if filtered_rows else (
        earliest_all_time.isoformat() if earliest_all_time else None
    )
    first_display = (
        parse_local_date(first_in_range).strftime("%b %d, %Y")
        if first_in_range and parse_local_date(first_in_range)
        else "No logs yet"
    )
    last_in_range = filtered_rows[0]["date"] if filtered_rows else None

    return {
        "school": school_meta,
        "user_info": user_info,
        "filters": {
            "range_preset": window["preset"],
            "date_range_label": window["label"],
            "start_date": window["start_date"].isoformat() if window["start_date"] else "",
            "end_date": window["end_date"].isoformat() if window["end_date"] else "",
            "status": clean_status,
        },
        "summary": {
            "first_recorded_date": first_in_range,
            "first_recorded_display": first_display,
            "last_recorded_date": last_in_range,
            "total_days_logged": total_days,
            "present_count": present_count,
            "late_count": late_count,
            "absent_count": absent_count,
            "on_leave_count": on_leave_count,
            "early_out_count": early_out_count,
            "attendance_rate": attendance_rate,
        },
        "records": filtered_rows,
        "generated_at": format_datetime_12h(now_local),
    }


def _format_teacher_name_values(
    first_name: str | None,
    middle_name: str | None,
    last_name: str | None,
    suffix: str | None,
    username: str | None,
    employee_id: str | None,
) -> str:
    first = (first_name or "").strip()
    last = (last_name or "").strip()
    mid = f" {middle_name[:1]}." if middle_name else ""
    suf = f" {suffix}" if suffix else ""
    computed = f"{first}{mid} {last}{suf}".strip()
    return computed or (username or employee_id or "System")


def get_student_attendance_history(
    *,
    user,
    view_mode: str = "summary",
    range_preset: str = "all_time",
    school_year_id: int | None = None,
    grade_level_id: int | None = None,
    section_id: int | None = None,
    student_id: int | None = None,
    month: int | None = None,
    year: int | None = None,
    quarter: int | None = None,
    start_date_raw: str | None = None,
    end_date_raw: str | None = None,
    status_filter: str = "ALL",
    search: str = "",
    sort_mode: str = "az",
    request=None,
) -> dict[str, Any]:
    """
    Feature 3 (View 1): Class-List & School-Wide Student Attendance History (Start to Present).
    Supports per-student totals ('summary') and daily attendance logs ('daily').
    """
    scope = resolve_student_scope(user)
    assert_section_in_scope(scope, section_id)
    if student_id:
        assert_student_in_scope(scope, student_id)

    window = _resolve_date_window(
        range_preset=range_preset,
        school_year_id=school_year_id,
        month=month,
        year=year,
        quarter=quarter,
        start_date_raw=start_date_raw,
        end_date_raw=end_date_raw,
    )
    clean_view = str(view_mode or "summary").strip().lower()
    if clean_view not in ("summary", "daily"):
        clean_view = "summary"

    clean_status = str(status_filter or "ALL").strip().upper()
    if clean_status not in ("ALL", "PRESENT", "LATE", "ABSENT", "EXCUSED"):
        raise AppError("INVALID_STATUS", "Status must be All, Present, Late, Absent, or Excused.", 400)

    clean_search = str(search or "").strip()
    group_by_sex = str(sort_mode or "az").strip().lower() == "deped_sex"

    scope_key = "leader" if scope["is_leader"] else f"u{getattr(user, 'id', 0)}"
    search_hash = hashlib.blake2b(clean_search.lower().encode("utf-8"), digest_size=8).hexdigest() if clean_search else ""
    host_key = request_cache_host(request)
    cache_key = (
        f"reports:stu_att_hist:va{get_cache_version('attendance')}"
        f":vs{get_cache_version('school')}:vc{get_cache_version('campus')}"
        f":{scope_key}:{clean_view}:{window['preset']}:{window['start_date']}:{window['end_date']}"
        f":sy{school_year_id}:gl{grade_level_id}:sec{section_id}:stu{student_id}"
        f":{clean_status}:{int(group_by_sex)}:{search_hash}:{host_key}"
    )

    def _compute() -> dict[str, Any]:
        enr_qs = Enrollment.objects.select_related(
            "student",
            "section",
            "section__grade_level",
            "section__school_year",
            "section__adviser",
            "section__adviser__user",
        ).filter(student__is_active=True)

        if not scope["is_leader"]:
            enr_qs = enr_qs.filter(section_id__in=scope["allowed_section_ids"])
        if school_year_id:
            enr_qs = enr_qs.filter(section__school_year_id=school_year_id)
        if grade_level_id:
            enr_qs = enr_qs.filter(section__grade_level_id=grade_level_id)
        if section_id:
            enr_qs = enr_qs.filter(section_id=section_id)
        if student_id:
            enr_qs = enr_qs.filter(student_id=student_id)
        if clean_search:
            enr_qs = enr_qs.filter(
                Q(student__lrn__icontains=clean_search)
                | Q(student__first_name__icontains=clean_search)
                | Q(student__middle_name__icontains=clean_search)
                | Q(student__last_name__icontains=clean_search)
                | Q(section__name__icontains=clean_search)
            )

        enrollments = list(enr_qs)
        enrollment_ids = [e.id for e in enrollments]
        enr_by_id = {e.id: e for e in enrollments}

        best_enr_by_student: dict[int, Enrollment] = {}
        for enr in enrollments:
            prev = best_enr_by_student.get(enr.student_id)
            if prev is None:
                best_enr_by_student[enr.student_id] = enr
            else:
                prev_rank = (
                    1 if (prev.section and prev.section.school_year and prev.section.school_year.is_active) else 0,
                    extract_school_year_start(prev.section.school_year if prev.section else None),
                    prev.id,
                )
                curr_rank = (
                    1 if (enr.section and enr.section.school_year and enr.section.school_year.is_active) else 0,
                    extract_school_year_start(enr.section.school_year if enr.section else None),
                    enr.id,
                )
                if curr_rank > prev_rank:
                    best_enr_by_student[enr.student_id] = enr

        att_qs = DailyAttendance.objects.filter(enrollment_id__in=enrollment_ids)
        if window["start_date"]:
            att_qs = att_qs.filter(attendance_date__gte=window["start_date"])
        if window["end_date"]:
            att_qs = att_qs.filter(attendance_date__lte=window["end_date"])
        if clean_status != "ALL":
            att_qs = att_qs.filter(status=clean_status)

        daily_logs: list[dict[str, Any]] = []
        student_summaries: list[dict[str, Any]] = []
        overall_present = overall_late = overall_absent = overall_excused = 0
        total_logs = 0
        total_students_count = 0
        first_date: date | None = None
        last_date: date | None = None

        if clean_view == "summary":
            per_student_stats: dict[int, dict[str, Any]] = {}
            for stu_id, enr in best_enr_by_student.items():
                stu = enr.student
                sec = enr.section
                g_num = extract_grade_number(sec.grade_level if (sec and sec.grade_level_id) else None)
                g_name = sec.grade_level.name if (sec and sec.grade_level_id) else ""
                sy_name = sec.school_year.name if (sec and sec.school_year_id) else ""
                per_student_stats[stu_id] = {
                    "student_id": stu.id,
                    "lrn": stu.lrn,
                    "full_name": build_student_full_name(stu),
                    "last_name": stu.last_name,
                    "first_name": stu.first_name,
                    "middle_name": stu.middle_name,
                    "sex": stu.gender,
                    "photo_url": build_media_url(stu.photo, request) if stu.photo else None,
                    "grade_level_number": g_num,
                    "grade_level_name": g_name,
                    "section_id": sec.id if sec else None,
                    "section_name": sec.name if sec else "",
                    "section_label": format_section_label(g_name, sec.name if sec else ""),
                    "school_year_label": format_school_year_label(sy_name),
                    "adviser_name": (
                        sec.adviser.full_name if (sec and sec.adviser_id and sec.adviser) else "Unassigned"
                    ),
                    "enrollment_status": enr.status,
                    "first_recorded_date": None,
                    "last_recorded_date": None,
                    "total_days": 0,
                    "present_count": 0,
                    "late_count": 0,
                    "absent_count": 0,
                    "excused_count": 0,
                    "attendance_rate": 0.0,
                }

            if enrollment_ids:
                agg_rows = att_qs.values("enrollment_id").annotate(
                    total_c=Count("id"),
                    present_c=Count("id", filter=Q(status="PRESENT")),
                    late_c=Count("id", filter=Q(status="LATE")),
                    absent_c=Count("id", filter=Q(status="ABSENT")),
                    excused_c=Count("id", filter=Q(status="EXCUSED")),
                    first_d=Min("attendance_date"),
                    last_d=Max("attendance_date"),
                )
                for row in agg_rows:
                    enr = enr_by_id.get(row["enrollment_id"])
                    if not enr:
                        continue
                    row_total = int(row["total_c"] or 0)
                    row_present = int(row["present_c"] or 0)
                    row_late = int(row["late_c"] or 0)
                    row_absent = int(row["absent_c"] or 0)
                    row_excused = int(row["excused_c"] or 0)
                    row_first = row["first_d"]
                    row_last = row["last_d"]

                    total_logs += row_total
                    overall_present += row_present
                    overall_late += row_late
                    overall_absent += row_absent
                    overall_excused += row_excused
                    if row_first is not None and (first_date is None or row_first < first_date):
                        first_date = row_first
                    if row_last is not None and (last_date is None or row_last > last_date):
                        last_date = row_last

                    bucket = per_student_stats.get(enr.student_id)
                    if bucket is not None:
                        bucket["total_days"] += row_total
                        bucket["present_count"] += row_present
                        bucket["late_count"] += row_late
                        bucket["absent_count"] += row_absent
                        bucket["excused_count"] += row_excused
                        if row_first is not None:
                            iso_f = row_first.isoformat()
                            if bucket["first_recorded_date"] is None or iso_f < bucket["first_recorded_date"]:
                                bucket["first_recorded_date"] = iso_f
                        if row_last is not None:
                            iso_l = row_last.isoformat()
                            if bucket["last_recorded_date"] is None or iso_l > bucket["last_recorded_date"]:
                                bucket["last_recorded_date"] = iso_l

            for bucket in per_student_stats.values():
                if clean_status != "ALL" and bucket["total_days"] == 0:
                    continue
                td = bucket["total_days"]
                attended = bucket["present_count"] + bucket["late_count"] + bucket["excused_count"]
                bucket["attendance_rate"] = round((attended / td) * 100, 1) if td > 0 else 0.0
                student_summaries.append(bucket)

            student_summaries = sort_students(student_summaries, group_by_sex=group_by_sex)
            total_students_count = len(student_summaries)
        else:
            matched_student_ids_with_logs: set[int] = set()
            recorder_name_cache: dict[int, str] = {}
            enr_meta_cache: dict[int, tuple[Any, str, str, str, str]] = {}
            for enr in enrollments:
                stu = enr.student
                sec = enr.section
                g_name = sec.grade_level.name if (sec and sec.grade_level_id) else ""
                sy_name = sec.school_year.name if (sec and sec.school_year_id) else ""
                enr_meta_cache[enr.id] = (
                    stu,
                    build_student_full_name(stu),
                    g_name,
                    sec.name if sec else "",
                    format_section_label(g_name, sec.name if sec else ""),
                )
            sy_label_by_enr = {
                enr.id: format_school_year_label(
                    enr.section.school_year.name if (enr.section and enr.section.school_year_id) else ""
                )
                for enr in enrollments
            }

            if enrollment_ids:
                value_rows = att_qs.values(
                    "id",
                    "enrollment_id",
                    "attendance_date",
                    "time_in",
                    "status",
                    "remarks",
                    "recorded_by_id",
                    "recorded_by__middle_name",
                    "recorded_by__suffix",
                    "recorded_by__employee_id",
                    "recorded_by__user__first_name",
                    "recorded_by__user__last_name",
                    "recorded_by__user__username",
                )
                for row in value_rows:
                    enr_id = row["enrollment_id"]
                    meta = enr_meta_cache.get(enr_id)
                    if not meta:
                        continue
                    stu, full_name, g_name, sec_name, sec_label = meta
                    d = row["attendance_date"]
                    if first_date is None or d < first_date:
                        first_date = d
                    if last_date is None or d > last_date:
                        last_date = d

                    st_code = str(row["status"] or "PRESENT").upper()
                    if st_code == "PRESENT":
                        overall_present += 1
                    elif st_code == "LATE":
                        overall_late += 1
                    elif st_code == "ABSENT":
                        overall_absent += 1
                    elif st_code == "EXCUSED":
                        overall_excused += 1
                    matched_student_ids_with_logs.add(stu.id)

                    rec_id = row["recorded_by_id"]
                    if rec_id:
                        rec_name = recorder_name_cache.get(rec_id)
                        if rec_name is None:
                            rec_name = _format_teacher_name_values(
                                row["recorded_by__user__first_name"],
                                row["recorded_by__middle_name"],
                                row["recorded_by__user__last_name"],
                                row["recorded_by__suffix"],
                                row["recorded_by__user__username"],
                                row["recorded_by__employee_id"],
                            )
                            recorder_name_cache[rec_id] = rec_name
                    else:
                        rec_name = "System"

                    daily_logs.append(
                        {
                            "id": row["id"],
                            "date": d.isoformat(),
                            "date_display": d.strftime("%b %d, %Y"),
                            "day_of_week": d.strftime("%a"),
                            "school_year_label": sy_label_by_enr.get(enr_id, ""),
                            "student_id": stu.id,
                            "lrn": stu.lrn,
                            "full_name": full_name,
                            "last_name": stu.last_name,
                            "first_name": stu.first_name,
                            "middle_name": stu.middle_name,
                            "sex": stu.gender,
                            "grade_level_name": g_name,
                            "section_name": sec_name,
                            "section_label": sec_label,
                            "time_in": format_time_12h(row["time_in"], fallback="—"),
                            "status": st_code,
                            "status_label": STUDENT_STATUS_LABELS.get(st_code, st_code.title()),
                            "recorded_by": rec_name,
                            "remarks": row["remarks"] or "—",
                        }
                    )

            if group_by_sex:
                daily_logs.sort(
                    key=lambda r: (
                        -int(r["date"].replace("-", "")),
                        1 if str(r["sex"]).lower().startswith("f") else 0,
                        r["last_name"].lower(),
                        r["first_name"].lower(),
                        r["middle_name"].lower(),
                        r["lrn"],
                    )
                )
            else:
                daily_logs.sort(
                    key=lambda r: (
                        -int(r["date"].replace("-", "")),
                        r["last_name"].lower(),
                        r["first_name"].lower(),
                        r["middle_name"].lower(),
                        r["lrn"],
                    )
                )

            total_logs = len(daily_logs)
            total_students_count = (
                len(matched_student_ids_with_logs)
                if clean_status != "ALL"
                else len(best_enr_by_student)
            )

        overall_attended = overall_present + overall_late + overall_excused
        overall_rate = round((overall_attended / total_logs) * 100, 1) if total_logs > 0 else 0.0

        selected_section_obj = (
            Section.objects.select_related("grade_level", "adviser", "adviser__user")
            .filter(id=section_id)
            .first()
            if section_id
            else None
        )
        adviser_sig_name = (
            selected_section_obj.adviser.full_name
            if (selected_section_obj and selected_section_obj.adviser_id and selected_section_obj.adviser)
            else (scope["teacher"].full_name if (not scope["is_leader"] and scope["teacher"]) else "")
        )
        school_meta = get_school_metadata(request)
        now_local = timezone.localtime()

        return {
            "school": school_meta,
            "view_mode": clean_view,
            "filters": {
                "range_preset": window["preset"],
                "date_range_label": window["label"],
                "start_date": window["start_date"].isoformat() if window["start_date"] else "",
                "end_date": window["end_date"].isoformat() if window["end_date"] else "",
                "school_year_id": school_year_id,
                "grade_level_id": grade_level_id,
                "section_id": section_id,
                "section_label": (
                    format_section_label(
                        selected_section_obj.grade_level.name if selected_section_obj.grade_level_id else "",
                        selected_section_obj.name,
                    )
                    if selected_section_obj
                    else "All Accessible Sections"
                ),
                "status": clean_status,
                "search": clean_search,
                "sort_mode": "deped_sex" if group_by_sex else "az",
            },
            "summary": {
                "first_recorded_date": first_date.isoformat() if first_date else None,
                "first_recorded_display": first_date.strftime("%b %d, %Y") if first_date else "No logs yet",
                "last_recorded_date": last_date.isoformat() if last_date else None,
                "total_students": total_students_count,
                "total_logs": total_logs,
                "present_count": overall_present,
                "late_count": overall_late,
                "absent_count": overall_absent,
                "excused_count": overall_excused,
                "attendance_rate": overall_rate,
            },
            "student_summaries": student_summaries,
            "daily_logs": daily_logs,
            "signatories": {
                "prepared_by_name": adviser_sig_name,
                "prepared_by_title": "Homeroom Adviser" if adviser_sig_name else "Adviser / School Coordinator",
                "approved_by_name": str(school_meta.get("principal_name") or "").strip(),
                "approved_by_title": str(school_meta.get("principal_title") or "School Principal").strip(),
            },
            "generated_at": format_datetime_12h(now_local),
        }

    return get_or_compute_cached(cache_key, _compute, timeout=20)


def get_student_individual_attendance_timeline(
    *,
    user,
    student_id: int,
    school_year_id: int | None = None,
    start_date_raw: str | None = None,
    end_date_raw: str | None = None,
    status_filter: str = "ALL",
    request=None,
) -> dict[str, Any]:
    """
    Feature 3 (View 2): Individual Student Full Attendance Timeline (Start of System Use -> Today),
    grouped by School Year -> Month with Present / Late / Absent / Excused totals.
    """
    scope = resolve_student_scope(user)
    student = Student.objects.select_related("location").filter(id=student_id).first()
    if not student:
        raise AppError("STUDENT_NOT_FOUND", "Student record not found.", 404)
    assert_student_in_scope(scope, student.id)

    window = _resolve_date_window(
        range_preset="custom" if (start_date_raw or end_date_raw) else ("school_year" if school_year_id else "all_time"),
        school_year_id=school_year_id,
        start_date_raw=start_date_raw,
        end_date_raw=end_date_raw,
    )

    clean_status = str(status_filter or "ALL").strip().upper()
    if clean_status not in ("ALL", "PRESENT", "LATE", "ABSENT", "EXCUSED"):
        raise AppError("INVALID_STATUS", "Status must be All, Present, Late, Absent, or Excused.", 400)

    today = timezone.localdate()
    host_key = request_cache_host(request)
    cache_key = (
        f"reports:stu_timeline:va{get_cache_version('attendance')}"
        f":vs{get_cache_version('school')}:vacc{get_cache_version('accounts')}"
        f":stu{student.id}:sy{school_year_id}:{window['start_date']}:{window['end_date']}"
        f":{clean_status}:{today}:{host_key}"
    )

    return get_or_compute_cached(
        cache_key,
        lambda: _compute_student_individual_attendance_timeline(
            student=student,
            school_year_id=school_year_id,
            window=window,
            clean_status=clean_status,
            request=request,
        ),
        timeout=120,
    )


def _compute_student_individual_attendance_timeline(
    *,
    student: Student,
    school_year_id: int | None,
    window: dict[str, Any],
    clean_status: str,
    request,
) -> dict[str, Any]:
    enr_qs = Enrollment.objects.filter(student=student).select_related(
        "section",
        "section__grade_level",
        "section__school_year",
        "section__adviser",
        "section__adviser__user",
    )
    if school_year_id:
        enr_qs = enr_qs.filter(section__school_year_id=school_year_id)
    enrollments = list(enr_qs)
    enr_by_id = {e.id: e for e in enrollments}

    # Latest enrollment for header
    latest_enr = None
    for enr in enrollments:
        if latest_enr is None:
            latest_enr = enr
        else:
            prev_rank = (
                1 if (latest_enr.section and latest_enr.section.school_year and latest_enr.section.school_year.is_active) else 0,
                extract_school_year_start(latest_enr.section.school_year if latest_enr.section else None),
                latest_enr.id,
            )
            curr_rank = (
                1 if (enr.section and enr.section.school_year and enr.section.school_year.is_active) else 0,
                extract_school_year_start(enr.section.school_year if enr.section else None),
                enr.id,
            )
            if curr_rank > prev_rank:
                latest_enr = enr

    att_qs = (
        DailyAttendance.objects.filter(enrollment_id__in=list(enr_by_id.keys()))
        .select_related("recorded_by", "recorded_by__user")
    )
    if window["start_date"]:
        att_qs = att_qs.filter(attendance_date__gte=window["start_date"])
    if window["end_date"]:
        att_qs = att_qs.filter(attendance_date__lte=window["end_date"])
    if clean_status != "ALL":
        att_qs = att_qs.filter(status=clean_status)

    att_list = list(att_qs.order_by("-attendance_date"))

    flat_records: list[dict[str, Any]] = []
    groups_map: dict[tuple[int, str, int, int], dict[str, Any]] = {}
    present_c = late_c = absent_c = excused_c = 0
    first_d: date | None = None
    last_d: date | None = None

    for att in att_list:
        enr = enr_by_id.get(att.enrollment_id)
        sec = enr.section if enr else None
        sy = sec.school_year if sec else None
        sy_name = sy.name if sy else ""
        sy_label = format_school_year_label(sy_name) or "School Year"
        sy_start = extract_school_year_start(sy)
        g_name = sec.grade_level.name if (sec and sec.grade_level_id) else ""
        sec_label = format_section_label(g_name, sec.name if sec else "")
        d = att.attendance_date
        if first_d is None or d < first_d:
            first_d = d
        if last_d is None or d > last_d:
            last_d = d

        st_code = str(att.status or "PRESENT").upper()
        if st_code == "PRESENT":
            present_c += 1
        elif st_code == "LATE":
            late_c += 1
        elif st_code == "ABSENT":
            absent_c += 1
        elif st_code == "EXCUSED":
            excused_c += 1

        entry = {
            "id": att.id,
            "date": d.isoformat(),
            "date_display": d.strftime("%b %d, %Y"),
            "day_of_week": d.strftime("%A"),
            "day_short": d.strftime("%a"),
            "school_year_label": sy_label,
            "section_label": sec_label,
            "time_in": format_time_12h(att.time_in, fallback="—"),
            "status": st_code,
            "status_label": STUDENT_STATUS_LABELS.get(st_code, st_code.title()),
            "recorded_by": att.recorded_by.full_name if (att.recorded_by_id and att.recorded_by) else "System",
            "remarks": att.remarks or "—",
        }
        flat_records.append(entry)

        grp_key = (sy_start, sy_label, d.year, d.month)
        if grp_key not in groups_map:
            groups_map[grp_key] = {
                "school_year_label": sy_label,
                "section_label": sec_label,
                "year": d.year,
                "month": d.month,
                "month_label": f"{calendar.month_name[d.month]} {d.year}",
                "group_header": f"{sy_label} — {calendar.month_name[d.month]} {d.year}",
                "present_count": 0,
                "late_count": 0,
                "absent_count": 0,
                "excused_count": 0,
                "total_days": 0,
                "records": [],
            }
        grp = groups_map[grp_key]
        grp["total_days"] += 1
        if st_code == "PRESENT":
            grp["present_count"] += 1
        elif st_code == "LATE":
            grp["late_count"] += 1
        elif st_code == "ABSENT":
            grp["absent_count"] += 1
        elif st_code == "EXCUSED":
            grp["excused_count"] += 1
        grp["records"].append(entry)

    grouped_timeline = [
        groups_map[k]
        for k in sorted(groups_map.keys(), key=lambda x: (x[0], x[2], x[3]), reverse=True)
    ]

    total_days = len(flat_records)
    attended = present_c + late_c + excused_c
    rate = round((attended / total_days) * 100, 1) if total_days > 0 else 0.0

    sec = latest_enr.section if latest_enr else None
    g_name = sec.grade_level.name if (sec and sec.grade_level_id) else ""
    adviser_name = sec.adviser.full_name if (sec and sec.adviser_id and sec.adviser) else ""
    school_meta = get_school_metadata(request)
    now_local = timezone.localtime()

    return {
        "school": school_meta,
        "student": {
            "id": student.id,
            "lrn": student.lrn,
            "full_name": build_student_full_name(student),
            "sex": student.gender,
            "photo_url": build_media_url(student.photo, request) if student.photo else None,
            "grade_level_name": g_name,
            "section_name": sec.name if sec else "",
            "section_label": format_section_label(g_name, sec.name if sec else "") or "Unassigned",
            "adviser_name": adviser_name or "Unassigned",
            "enrollment_status": latest_enr.status if latest_enr else "UNASSIGNED",
        },
        "filters": {
            "date_range_label": window["label"],
            "start_date": window["start_date"].isoformat() if window["start_date"] else "",
            "end_date": window["end_date"].isoformat() if window["end_date"] else "",
            "school_year_id": school_year_id,
            "status": clean_status,
        },
        "summary": {
            "first_recorded_date": first_d.isoformat() if first_d else None,
            "first_recorded_display": first_d.strftime("%b %d, %Y") if first_d else "No logs yet",
            "last_recorded_date": last_d.isoformat() if last_d else None,
            "total_days_logged": total_days,
            "present_count": present_c,
            "late_count": late_c,
            "absent_count": absent_c,
            "excused_count": excused_c,
            "attendance_rate": rate,
        },
        "grouped_timeline": grouped_timeline,
        "records": flat_records,
        "signatories": {
            "prepared_by_name": adviser_name,
            "prepared_by_title": "Homeroom Adviser",
            "approved_by_name": str(school_meta.get("principal_name") or "").strip(),
            "approved_by_title": str(school_meta.get("principal_title") or "School Principal").strip(),
        },
        "generated_at": format_datetime_12h(now_local),
    }
