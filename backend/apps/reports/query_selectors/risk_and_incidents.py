# AttendSure Backend - 30-Day SARDO Risk & Loafing Incident Read Selectors
# File: D:\AttendSure\backend\apps\reports\query_selectors\risk_and_incidents.py

import hashlib
from datetime import date, time, timedelta

from django.db.models import Count, Q
from django.utils import timezone

from apps.accounts.models import Department, TeacherProfile
from apps.accounts.selectors import (
    get_adviser_section_ids,
    get_dept_head_section_ids,
    get_dept_head_teacher_ids,
    get_teacher_section_ids,
    resolve_teacher_for_user,
)
from apps.attendance.models import ClassAttendance, DailyAttendance
from apps.campus.models import LoafingIncident
from apps.school.models import GradeLevel, SchoolYear, Section
from apps.school.selectors import format_section_label, get_school_metadata
from apps.students.models import ACTIVE_ENROLLMENT_STATUSES, Enrollment
from common.cache_utils import get_cache_version, get_or_compute_cached, request_cache_host
from common.exceptions import AppError
from common.media import build_media_url
from common.permissions import (
    ALLOWED_ROLES,
    get_user_role,
    is_admin_or_principal,
    is_department_head,
    is_school_leader,
)
from common.time_utils import (
    format_datetime_12h,
    format_time_range_12h,
    local_day_bounds,
)

SARDO_RISK_LABELS = {
    "CRITICAL_SARDO": "Critical SARDO",
    "EARLY_WARNING": "Early Warning",
}


def compute_sardo_score_and_tier(
    *,
    absences: int,
    cutting: int,
    lates: int,
    morning_lates: int,
) -> tuple[int, str | None, bool]:
    """
    Single source of truth for the 30-day DepEd SARDO early-warning formula.
    Returns (score, risk_tier_or_None, is_critical).
    """
    score = min(100, (absences * 15) + (cutting * 20) + (lates * 5) + (morning_lates * 3))
    if score < 20:
        return score, None, False
    is_crit = absences >= 5 or cutting >= 3 or score >= 60
    tier = "CRITICAL_SARDO" if is_crit else "EARLY_WARNING"
    return score, tier, is_crit

LOAFING_INCIDENT_TYPE_LABELS = {
    "TEACHER_OUTSIDE_GEOFENCE": "Teacher Outside School Boundary",
    "TEACHER_SIGNAL_LOST": "Teacher Phone Signal Lost",
    "STUDENT_CUTTING_CLASS": "Student Class Cutting",
    "EXPIRED_EXIT_PASS": "Expired Pass",
}


def _resolve_prepared_by_signatory(user) -> tuple[str, str]:
    """Return (full_name, title) for the signed-in user preparing the PDF report."""
    role_titles = {
        "ADMIN": "System Administrator",
        "PRINCIPAL": "School Principal",
        "DEPT_HEAD": "Department Head",
        "TEACHER": "Teacher / Adviser",
    }
    role_code = get_user_role(user)
    teacher = resolve_teacher_for_user(user)
    if teacher:
        return (
            teacher.full_name,
            teacher.position_title or role_titles.get(role_code, "School Staff"),
        )
    full_name = (user.get_full_name() or user.username or "").strip()
    return full_name, role_titles.get(role_code, "School Staff")


def _require_report_download_scope(
    user, *, report_label: str, adviser_only: bool = False
) -> tuple[bool, TeacherProfile | None, set[int] | None]:
    """
    Enforce AttendSure's 5-role staff rules for SARDO and Loafing PDF downloads:
    - System Administrator, School Principal -> school-wide access.
    - Department Head -> strictly scoped to their own department's teachers and sections.
    - Classroom Teacher / Adviser (can_handle_classes=True) -> advised sections only when adviser_only=True
      (e.g. SARDO Risk List), otherwise advised/assigned class lists.
    - Non-Teaching Staff (can_handle_classes=False) or unauthorized profile -> HTTP 403.
    """
    if not user or not getattr(user, "is_authenticated", False):
        raise AppError("FORBIDDEN", f"Sign in is required to download the {report_label}.", 403)

    profile = getattr(user, "profile", None)
    if profile and profile.role and str(profile.role).upper() not in ALLOWED_ROLES and not user.is_superuser:
        raise AppError("FORBIDDEN", f"Your role does not have permission to download the {report_label}.", 403)

    if is_admin_or_principal(user):
        return True, resolve_teacher_for_user(user), None

    teacher = resolve_teacher_for_user(user)
    if is_department_head(user):
        return False, teacher, (get_dept_head_section_ids(teacher) if teacher else set())

    if not teacher or not teacher.can_handle_classes:
        raise AppError(
            "FORBIDDEN",
            f"Only classroom teachers, advisers, and school leaders can download the {report_label}.",
            403,
        )

    section_ids = (
        get_adviser_section_ids(teacher) if adviser_only else get_teacher_section_ids(teacher)
    )
    return False, teacher, section_ids


def _compute_sardo_risk_rows(
    *,
    enrollments: list[Enrollment],
    window_start: date,
    risk_level: str = "ALL",
    search: str = "",
    request=None,
) -> tuple[list[dict], int, int]:
    """Compute live 30-day SARDO scores and risk tiers from real attendance and cutting records."""
    enrollment_ids = [e.id for e in enrollments]
    if not enrollment_ids:
        return [], 0, 0

    stats = {
        r["enrollment_id"]: r
        for r in DailyAttendance.objects.filter(
            enrollment_id__in=enrollment_ids, attendance_date__gte=window_start
        )
        .values("enrollment_id")
        .annotate(
            absences=Count("id", filter=Q(status="ABSENT")),
            lates=Count("id", filter=Q(status="LATE")),
        )
    }
    window_start_dt, _ = local_day_bounds(window_start)
    cutting_counts = dict(
        LoafingIncident.objects.filter(
            incident_type="STUDENT_CUTTING_CLASS",
            enrollment_id__in=enrollment_ids,
            detected_at__gte=window_start_dt,
        )
        .exclude(status__in=["EXCUSED", "RETURNED"])
        .values("enrollment_id")
        .annotate(cnt=Count("id"))
        .values_list("enrollment_id", "cnt")
    )
    morning_lates = dict(
        ClassAttendance.objects.filter(
            enrollment_id__in=enrollment_ids,
            attendance_date__gte=window_start,
            status="LATE",
            class_period__start_time__lte=time(8, 30),
        )
        .values("enrollment_id")
        .annotate(cnt=Count("id"))
        .values_list("enrollment_id", "cnt")
    )

    clean_risk = str(risk_level or "ALL").strip().upper()
    clean_search = str(search or "").strip().lower()

    at_risk: list[dict] = []
    critical = warning = 0
    for enr in enrollments:
        st = enr.student
        row = stats.get(enr.id, {})
        absences = row.get("absences", 0)
        cutting = cutting_counts.get(enr.id, 0)
        lates = row.get("lates", 0)
        m_lates = morning_lates.get(enr.id, 0)

        score, tier, is_crit = compute_sardo_score_and_tier(
            absences=absences,
            cutting=cutting,
            lates=lates,
            morning_lates=m_lates,
        )
        if tier is None:
            continue
        if clean_risk != "ALL" and tier != clean_risk:
            continue

        sec = enr.section
        section_label = format_section_label(
            sec.grade_level.name if (sec and sec.grade_level) else "",
            sec.name if sec else "",
        )
        adviser_name = (
            sec.adviser.full_name
            if (sec and sec.adviser_id and sec.adviser)
            else "Unassigned"
        )

        if clean_search:
            haystack = " ".join(
                (st.lrn or "", st.full_name or "", section_label, adviser_name)
            ).lower()
            if clean_search not in haystack:
                continue

        if is_crit:
            critical += 1
        else:
            warning += 1

        at_risk.append(
            {
                "student_id": st.id,
                "lrn": st.lrn,
                "full_name": st.full_name,
                "section_id": enr.section_id,
                "grade_level_id": sec.grade_level_id if sec else None,
                "section": section_label,
                "adviser_name": adviser_name,
                "is_4ps_beneficiary": enr.is_cct_recipient,
                "guardian_name": st.guardian_name,
                "guardian_contact": st.guardian_contact,
                "photo_url": build_media_url(st.photo, request),
                "absent_days_30d": absences,
                "cutting_days_30d": cutting,
                "late_days_30d": lates,
                "morning_late_scans_30d": m_lates,
                "risk_score": score,
                "risk_level": tier,
                "risk_level_label": SARDO_RISK_LABELS[tier],
                "recommended_intervention": (
                    "Immediate guardian conference and home visit required."
                    if is_crit
                    else "Adviser counseling and guardian phone follow-up."
                ),
            }
        )

    at_risk.sort(key=lambda i: (-i["risk_score"], (i["full_name"] or "").lower()))
    return at_risk, critical, warning


def get_dropout_risk_report(
    *, user, section_id: int | None = None, request=None
) -> dict:
    today = timezone.localdate()
    exec_leader = is_admin_or_principal(user)
    dept_head = is_department_head(user)
    allowed_sec_ids: set[int] | None = None
    if not exec_leader:
        teacher = resolve_teacher_for_user(user)
        if dept_head:
            allowed_sec_ids = get_dept_head_section_ids(teacher) if teacher else set()
        elif teacher and teacher.can_handle_classes:
            allowed_sec_ids = get_adviser_section_ids(teacher)
        else:
            if section_id is not None:
                raise AppError(
                    "FORBIDDEN",
                    "You do not have access to view the 30-Day SARDO Risk List for this section.",
                    403,
                )
            return {
                "window_days": 30,
                "total_evaluated": 0,
                "critical_sardo_count": 0,
                "early_warning_count": 0,
                "at_risk_students": [],
            }
        if section_id is not None and section_id not in allowed_sec_ids:
            raise AppError(
                "FORBIDDEN",
                "You can only view the 30-Day SARDO Risk List for your own advisory section.",
                403,
            )

    scope_key = "leader" if exec_leader else f"u{getattr(user, 'id', 0)}"
    host_key = request_cache_host(request)
    cache_key = (
        f"reports:dropout_risk:va{get_cache_version('attendance')}"
        f":vc{get_cache_version('campus')}:vs{get_cache_version('school')}"
        f":{scope_key}:sec{section_id}:{today}:{host_key}"
    )

    def _compute() -> dict:
        window_start = today - timedelta(days=30)

        active_sy = SchoolYear.objects.filter(is_active=True).first()
        qs = Enrollment.objects.filter(
            status__in=ACTIVE_ENROLLMENT_STATUSES,
            student__is_active=True,
            section__is_active=True,
        ).select_related(
            "student",
            "section",
            "section__grade_level",
            "section__adviser",
            "section__adviser__user",
        )
        if active_sy and section_id is None:
            qs = qs.filter(section__school_year=active_sy)

        if allowed_sec_ids is not None:
            qs = qs.filter(section_id__in=allowed_sec_ids)
        if section_id:
            qs = qs.filter(section_id=section_id)

        enrollments = list(qs)
        at_risk, critical, warning = _compute_sardo_risk_rows(
            enrollments=enrollments,
            window_start=window_start,
            request=request,
        )
        return {
            "window_days": 30,
            "total_evaluated": len(enrollments),
            "critical_sardo_count": critical,
            "early_warning_count": warning,
            "at_risk_students": at_risk[:100],
        }

    return get_or_compute_cached(cache_key, _compute, timeout=20)


def get_sardo_risk_pdf_payload(
    *,
    user,
    section_id: int | None = None,
    grade_level_id: int | None = None,
    risk_level: str = "ALL",
    search: str = "",
    request=None,
) -> dict:
    """Build complete, role-scoped 30-Day SARDO Risk List dataset for PDF export."""
    is_leader, _teacher, allowed_section_ids = _require_report_download_scope(
        user, report_label="30-Day SARDO Risk List", adviser_only=True
    )

    if not is_leader and section_id is not None and section_id not in (allowed_section_ids or set()):
        raise AppError(
            "FORBIDDEN",
            "You can only download the 30-Day SARDO Risk List for your own advisory section.",
            403,
        )

    today = timezone.localdate()
    clean_risk_key = str(risk_level or "ALL").strip().upper()
    clean_search_key = str(search or "").strip().lower()
    search_hash = (
        hashlib.blake2b(clean_search_key.encode("utf-8"), digest_size=8).hexdigest()
        if clean_search_key
        else ""
    )
    host_key = request_cache_host(request)
    cache_key = (
        f"reports:sardo_pdf:va{get_cache_version('attendance')}"
        f":vc{get_cache_version('campus')}:vs{get_cache_version('school')}"
        f":vacc{get_cache_version('accounts')}"
        f":u{getattr(user, 'id', 0)}:sec{section_id}:gl{grade_level_id}"
        f":{clean_risk_key}:{search_hash}:{today}:{host_key}"
    )

    return get_or_compute_cached(
        cache_key,
        lambda: _compute_sardo_risk_pdf_payload(
            user=user,
            is_leader=is_leader,
            allowed_section_ids=allowed_section_ids,
            section_id=section_id,
            grade_level_id=grade_level_id,
            risk_level=risk_level,
            search=search,
            request=request,
            today=today,
        ),
        timeout=120,
    )


def _compute_sardo_risk_pdf_payload(
    *,
    user,
    is_leader: bool,
    allowed_section_ids: set[int] | None,
    section_id: int | None,
    grade_level_id: int | None,
    risk_level: str,
    search: str,
    request,
    today: date,
) -> dict:
    window_start = today - timedelta(days=30)

    active_sy = SchoolYear.objects.filter(is_active=True).first()
    qs = Enrollment.objects.filter(
        status__in=ACTIVE_ENROLLMENT_STATUSES,
        student__is_active=True,
        section__is_active=True,
    ).select_related(
        "student",
        "section",
        "section__grade_level",
        "section__adviser",
        "section__adviser__user",
    )
    if active_sy and section_id is None:
        qs = qs.filter(section__school_year=active_sy)

    if not is_leader:
        qs = qs.filter(section_id__in=allowed_section_ids or set())
    if grade_level_id is not None:
        qs = qs.filter(section__grade_level_id=grade_level_id)
    if section_id is not None:
        qs = qs.filter(section_id=section_id)

    enrollments = list(qs)
    at_risk, critical, warning = _compute_sardo_risk_rows(
        enrollments=enrollments,
        window_start=window_start,
        risk_level=risk_level,
        search=search,
        request=request,
    )

    grade_label = "All Grades"
    if grade_level_id is not None:
        gl = GradeLevel.objects.filter(id=grade_level_id).only("name").first()
        grade_label = gl.name if gl else f"Grade #{grade_level_id}"

    section_label = "All Sections" if is_leader else "My Assigned Sections"
    if section_id is not None:
        sec = (
            Section.objects.select_related("grade_level")
            .filter(id=section_id)
            .only("name", "grade_level__name")
            .first()
        )
        section_label = (
            format_section_label(sec.grade_level.name if sec.grade_level else "", sec.name)
            if sec
            else f"Section #{section_id}"
        )

    clean_risk_level = str(risk_level or "ALL").strip().upper()
    risk_label = SARDO_RISK_LABELS.get(clean_risk_level, "All Risk Levels")
    clean_search = str(search or "").strip()

    filter_parts = [
        f"Grade: {grade_label}",
        f"Section: {section_label}",
        f"Risk Level: {risk_label}",
    ]
    if clean_search:
        filter_parts.append(f'Search: "{clean_search}"')

    school_meta = get_school_metadata(request)
    prep_name, prep_title = _resolve_prepared_by_signatory(user)
    generated_at = f"{format_datetime_12h(timezone.localtime(), date_format='%b %d, %Y')} (PHT)"

    return {
        "school": school_meta,
        "school_year": school_meta.get("school_year") or "Active School Year",
        "window_days": 30,
        "coverage_range": f"{window_start.strftime('%b %d, %Y')} – {today.strftime('%b %d, %Y')} (Last 30 Days)",
        "generated_at": generated_at,
        "filters": {
            "grade_label": grade_label,
            "section_label": section_label,
            "risk_level_label": risk_label,
            "search": clean_search,
            "summary_text": "  |  ".join(filter_parts),
        },
        "summary": {
            "total_evaluated": len(enrollments),
            "total_flagged": len(at_risk),
            "critical_sardo_count": critical,
            "early_warning_count": warning,
        },
        "students": at_risk,
        "signatories": {
            "prepared_by_name": prep_name,
            "prepared_by_title": prep_title,
            "approved_by_name": school_meta.get("principal_name") or "",
            "approved_by_title": school_meta.get("principal_title") or "School Principal",
        },
    }


def _format_loafing_status_label(status_code: str, incident_type: str) -> str:
    code = str(status_code or "").upper()
    if code == "OPEN":
        return "Open Alert"
    if code == "RETURNED":
        return "Returned"
    if code == "EXCUSED":
        return "Excused"
    if code == "CONFIRMED_LOAFING":
        if incident_type == "STUDENT_CUTTING_CLASS":
            return "Confirmed Cutting"
        if incident_type == "TEACHER_SIGNAL_LOST":
            return "Confirmed Signal Lost"
        return "Confirmed Loafing"
    return code.replace("_", " ").title() or "Unknown"


def get_loafing_incident_pdf_payload(
    *,
    user,
    date_from: date | None = None,
    date_to: date | None = None,
    incident_type: str = "ALL",
    status_filter: str = "ALL",
    department_id: int | None = None,
    section_id: int | None = None,
    search: str = "",
    request=None,
) -> dict:
    """Build complete, role-scoped Loafing Incident Report dataset for PDF export."""
    is_leader, teacher, allowed_section_ids = _require_report_download_scope(
        user, report_label="Loafing Incident Report"
    )

    if not is_leader:
        if section_id is not None and section_id not in (allowed_section_ids or set()):
            raise AppError(
                "FORBIDDEN",
                "You can only download incident reports for sections you advise or teach.",
                403,
            )
        if department_id is not None and (
            not teacher or not teacher.department_id or department_id != teacher.department_id
        ):
            raise AppError(
                "FORBIDDEN",
                "You can only filter loafing incident reports within your own department.",
                403,
            )

    today = timezone.localdate()
    clean_type_key = str(incident_type or "ALL").strip().upper()
    clean_status_key = str(status_filter or "ALL").strip().upper()
    clean_search_key = str(search or "").strip().lower()
    search_hash = (
        hashlib.blake2b(clean_search_key.encode("utf-8"), digest_size=8).hexdigest()
        if clean_search_key
        else ""
    )
    host_key = request_cache_host(request)
    cache_key = (
        f"reports:loafing_pdf:vc{get_cache_version('campus')}"
        f":vs{get_cache_version('school')}:va{get_cache_version('attendance')}"
        f":vacc{get_cache_version('accounts')}"
        f":u{getattr(user, 'id', 0)}:df{date_from}:dt{date_to}"
        f":{clean_type_key}:{clean_status_key}:dep{department_id}:sec{section_id}"
        f":{search_hash}:{today}:{host_key}"
    )

    return get_or_compute_cached(
        cache_key,
        lambda: _compute_loafing_incident_pdf_payload(
            user=user,
            is_leader=is_leader,
            teacher=teacher,
            allowed_section_ids=allowed_section_ids,
            date_from=date_from,
            date_to=date_to,
            incident_type=incident_type,
            status_filter=status_filter,
            department_id=department_id,
            section_id=section_id,
            search=search,
            request=request,
        ),
        timeout=120,
    )


def _compute_loafing_incident_pdf_payload(
    *,
    user,
    is_leader: bool,
    teacher: TeacherProfile | None,
    allowed_section_ids: set[int] | None,
    date_from: date | None,
    date_to: date | None,
    incident_type: str,
    status_filter: str,
    department_id: int | None,
    section_id: int | None,
    search: str,
    request,
) -> dict:
    qs = LoafingIncident.objects.select_related(
        "teacher",
        "teacher__user",
        "teacher__department",
        "teacher__position",
        "enrollment",
        "enrollment__student",
        "enrollment__section",
        "enrollment__section__grade_level",
        "enrollment__section__adviser",
        "enrollment__section__adviser__department",
        "class_period",
        "class_period__subject",
        "class_period__section",
        "class_period__section__grade_level",
        "class_period__teacher",
        "class_period__teacher__department",
        "exit_pass",
        "trigger_ping",
        "trigger_ping__boundary",
        "reviewed_by",
    ).order_by("-detected_at", "-id")

    if not is_leader:
        if is_department_head(user) and teacher:
            dept_teacher_ids = get_dept_head_teacher_ids(teacher)
            qs = qs.filter(
                Q(teacher_id__in=dept_teacher_ids)
                | Q(enrollment__section_id__in=allowed_section_ids or set())
                | Q(class_period__section_id__in=allowed_section_ids or set())
            ).distinct()
        else:
            qs = qs.filter(
                Q(teacher=teacher)
                | Q(enrollment__section_id__in=allowed_section_ids or set())
                | Q(class_period__section_id__in=allowed_section_ids or set())
            ).distinct()

    if date_from is not None:
        from_start, _ = local_day_bounds(date_from)
        qs = qs.filter(detected_at__gte=from_start)
    if date_to is not None:
        _, to_end = local_day_bounds(date_to)
        qs = qs.filter(detected_at__lt=to_end)

    clean_type = str(incident_type or "ALL").strip().upper()
    if clean_type != "ALL":
        qs = qs.filter(incident_type=clean_type)

    clean_status = str(status_filter or "ALL").strip().upper()
    if clean_status != "ALL":
        qs = qs.filter(status=clean_status)

    if department_id is not None:
        qs = qs.filter(
            Q(teacher__department_id=department_id)
            | Q(class_period__teacher__department_id=department_id)
            | Q(enrollment__section__adviser__department_id=department_id)
        ).distinct()

    if section_id is not None:
        qs = qs.filter(
            Q(enrollment__section_id=section_id)
            | Q(class_period__section_id=section_id)
        ).distinct()

    clean_search = str(search or "").strip().lower()
    rows: list[dict] = []
    open_count = 0
    resolved_count = 0
    type_counts = {
        "TEACHER_OUTSIDE_GEOFENCE": 0,
        "TEACHER_SIGNAL_LOST": 0,
        "STUDENT_CUTTING_CLASS": 0,
        "EXPIRED_EXIT_PASS": 0,
    }

    for inc in qs:
        type_label = LOAFING_INCIDENT_TYPE_LABELS.get(
            inc.incident_type,
            str(inc.incident_type or "").replace("_", " ").title(),
        )
        status_label = _format_loafing_status_label(inc.status, inc.incident_type)

        if inc.teacher_id and inc.teacher:
            person_name = inc.teacher.full_name
            dept_name = inc.teacher.department_name
            id_part = f"Teacher ({inc.teacher.employee_id})" if inc.teacher.employee_id else "Teacher"
            person_context = f"{id_part} • {dept_name}" if dept_name else id_part
        elif inc.enrollment_id and inc.enrollment and inc.enrollment.student:
            stu = inc.enrollment.student
            person_name = stu.full_name
            sec = inc.enrollment.section or (inc.class_period.section if inc.class_period_id and inc.class_period else None)
            sec_label = (
                format_section_label(sec.grade_level.name if sec.grade_level else "", sec.name)
                if sec
                else ""
            )
            id_part = f"Student (LRN: {stu.lrn})" if stu.lrn else "Student"
            person_context = f"{id_part} • {sec_label}" if sec_label else id_part
        else:
            person_name = "Unknown"
            person_context = "—"

        details_parts: list[str] = []
        if inc.class_period_id and inc.class_period and inc.class_period.subject:
            tw = format_time_range_12h(
                inc.class_period.start_time, inc.class_period.end_time, fallback=""
            )
            period_txt = (
                f"Period: {inc.class_period.subject.code} ({tw})"
                if tw
                else f"Period: {inc.class_period.subject.code}"
            )
            details_parts.append(period_txt)
        if inc.exit_pass_id and inc.exit_pass:
            valid_txt = format_datetime_12h(inc.exit_pass.valid_until, date_format="%b %d, %Y")
            pass_txt = f"Pass #{inc.exit_pass.pass_number}"
            if valid_txt and valid_txt != "—":
                pass_txt += f" (Expired {valid_txt})"
            details_parts.append(pass_txt)
        dist = inc.distance_meters
        if dist is not None:
            details_parts.append(f"{round(dist)}m from school center")
        if inc.remarks and inc.remarks.strip():
            details_parts.append(inc.remarks.strip()[:600])

        details_text = " | ".join(details_parts) if details_parts else "—"
        reviewed_by_name = (
            (inc.reviewed_by.get_full_name() or inc.reviewed_by.username).strip()
            if inc.reviewed_by_id and inc.reviewed_by
            else "—"
        )
        detected_display = format_datetime_12h(inc.detected_at, date_format="%b %d, %Y")
        resolved_display = (
            format_datetime_12h(inc.resolved_at, date_format="%b %d, %Y")
            if inc.resolved_at
            else "—"
        )

        if clean_search:
            haystack = " ".join(
                (person_name, person_context, type_label, status_label, details_text, reviewed_by_name)
            ).lower()
            if clean_search not in haystack:
                continue

        if inc.status == "OPEN":
            open_count += 1
        else:
            resolved_count += 1
        if inc.incident_type in type_counts:
            type_counts[inc.incident_type] += 1

        rows.append(
            {
                "id": inc.id,
                "detected_at_display": detected_display,
                "incident_type": inc.incident_type,
                "incident_type_label": type_label,
                "person_name": person_name,
                "person_context": person_context,
                "details_text": details_text,
                "status": inc.status,
                "status_label": status_label,
                "reviewed_by_name": reviewed_by_name,
                "resolved_at_display": resolved_display,
            }
        )

    today = timezone.localdate()
    if date_from and date_to:
        date_range_display = (
            date_from.strftime("%b %d, %Y")
            if date_from == date_to
            else f"{date_from.strftime('%b %d, %Y')} – {date_to.strftime('%b %d, %Y')}"
        )
    elif date_from:
        date_range_display = f"{date_from.strftime('%b %d, %Y')} – {today.strftime('%b %d, %Y')}"
    elif date_to:
        date_range_display = f"Up to {date_to.strftime('%b %d, %Y')}"
    else:
        date_range_display = f"All Recorded Dates (As of {today.strftime('%b %d, %Y')})"

    type_filter_label = (
        LOAFING_INCIDENT_TYPE_LABELS.get(clean_type, clean_type)
        if clean_type != "ALL"
        else "All Incident Types"
    )
    status_filter_label = (
        _format_loafing_status_label(clean_status, clean_type)
        if clean_status != "ALL"
        else "All Statuses"
    )

    dept_label = "All Departments"
    if department_id is not None:
        dept = Department.objects.filter(id=department_id).only("name").first()
        dept_label = dept.name if dept else f"Department #{department_id}"

    sec_label = "All Sections" if is_leader else "My Assigned Scope"
    if section_id is not None:
        sec = (
            Section.objects.select_related("grade_level")
            .filter(id=section_id)
            .only("name", "grade_level__name")
            .first()
        )
        sec_label = (
            format_section_label(sec.grade_level.name if sec.grade_level else "", sec.name)
            if sec
            else f"Section #{section_id}"
        )

    filter_parts = [
        f"Type: {type_filter_label}",
        f"Status: {status_filter_label}",
        f"Department: {dept_label}",
        f"Section: {sec_label}",
    ]
    if clean_search:
        filter_parts.append(f'Search: "{str(search or "").strip()}"')

    school_meta = get_school_metadata(request)
    prep_name, prep_title = _resolve_prepared_by_signatory(user)
    generated_at = f"{format_datetime_12h(timezone.localtime(), date_format='%b %d, %Y')} (PHT)"

    return {
        "school": school_meta,
        "date_range_display": date_range_display,
        "generated_at": generated_at,
        "filters": {
            "incident_type_label": type_filter_label,
            "status_label": status_filter_label,
            "department_label": dept_label,
            "section_label": sec_label,
            "summary_text": "  |  ".join(filter_parts),
        },
        "summary": {
            "total_incidents": len(rows),
            "open_count": open_count,
            "resolved_count": resolved_count,
            "by_type": type_counts,
        },
        "incidents": rows,
        "signatories": {
            "prepared_by_name": prep_name,
            "prepared_by_title": prep_title,
            "approved_by_name": school_meta.get("principal_name") or "",
            "approved_by_title": school_meta.get("principal_title") or "School Principal",
        },
    }
