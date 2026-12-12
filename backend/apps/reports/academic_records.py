# AttendSure Backend - Student Academic Records & Filter Metadata Selectors
# File: D:\AttendSure\backend\apps\reports\academic_records.py

"""
DepEd High School Student Academic Records (SF1 / SF9 / SF10 aligned) and
Role-Scoped Sorted Filter Metadata.
"""

from __future__ import annotations

import hashlib
from collections import defaultdict
from datetime import date
from typing import Any

from django.db.models import Q
from django.utils import timezone

from apps.accounts.models import TeacherProfile
from apps.accounts.selectors import (
    get_dept_head_section_ids,
    resolve_teacher_for_user,
)
from apps.school.models import ClassPeriod, GradeLevel, SchoolYear, Section
from apps.school.selectors import format_section_label, get_school_metadata
from apps.students.models import (
    ACTIVE_ENROLLMENT_STATUSES,
    Enrollment,
    Student,
    StudentSubjectRecord,
)
from common.cache_utils import get_cache_version, get_or_compute_cached, request_cache_host
from common.exceptions import AppError
from common.media import build_media_url
from common.permissions import is_admin_or_principal, is_department_head, is_school_leader
from common.sorting import (
    extract_grade_number,
    extract_school_year_start,
    format_school_year_label,
    get_education_level_label,
    get_education_stage,
    group_sections_by_grade,
    natural_text_key,
    sort_grade_levels,
    sort_school_years,
    sort_sections,
    sort_students,
)
from common.time_utils import format_datetime_12h, format_time_range_12h

DAY_LABELS = {
    "ALL_WEEKDAYS": "Mon–Fri",
    "MWF": "Mon / Wed / Fri",
    "TTH": "Tue / Thu",
    "1": "Monday",
    "2": "Tuesday",
    "3": "Wednesday",
    "4": "Thursday",
    "5": "Friday",
    "6": "Saturday",
    "7": "Sunday",
}

TERM_LABELS = {
    "FULL_YEAR": "Full Year",
    "FIRST_SEM": "1st Semester",
    "SECOND_SEM": "2nd Semester",
}

TERM_ORDER = {
    "FULL_YEAR": 0,
    "FIRST_SEM": 1,
    "SECOND_SEM": 2,
}

ENROLLMENT_STATUS_LABELS = {
    "ENROLLED": "Enrolled",
    "TRANSFERRED_IN": "Transferred In",
    "TRANSFERRED_OUT": "Transferred Out",
    "DROPPED": "Dropped",
    "COMPLETED": "Completed",
    "UNASSIGNED": "Unassigned",
}

PROMOTION_STATUS_LABELS = {
    "IN_PROGRESS": "Enrolled",
    "PROMOTED": "Promoted",
    "CONDITIONAL": "Conditionally Promoted",
    "RETAINED": "Retained",
    "COMPLETED": "Completed",
    "TRANSFERRED_OUT": "Transferred Out",
    "DROPPED": "Dropped",
}

SUBJECT_REMARK_LABELS = {
    "ENROLLED": "Enrolled",
    "PASSED": "Passed",
    "PROMOTED": "Promoted",
    "INCOMPLETE": "Incomplete",
    "FAILED": "Did Not Meet Expectations",
    "DROPPED": "Dropped",
}

LEGACY_STRAND_TOKENS = ("STEM", "ABM", "HUMSS", "GAS", "TVL", "SPORTS", "ARTS")


def format_day_label(day_of_week: str | None) -> str:
    clean = str(day_of_week or "ALL_WEEKDAYS").strip().upper()
    return DAY_LABELS.get(clean, clean.replace("_", " ").title())


def format_term_label(term_code: str | None) -> str:
    clean = str(term_code or "FULL_YEAR").strip().upper()
    return TERM_LABELS.get(clean, "Full Year")


def compute_age_years(birth_date: date | None, reference_date: date | None = None) -> int | None:
    if not birth_date:
        return None
    ref = reference_date or timezone.localdate()
    years = ref.year - birth_date.year
    if (ref.month, ref.day) < (birth_date.month, birth_date.day):
        years -= 1
    return max(0, years)


def build_student_full_name(student: Student) -> str:
    """Format Full Name as 'Last Name, First Name Middle Name Suffix'."""
    last = str(student.last_name or "").strip()
    first = str(student.first_name or "").strip()
    middle = str(student.middle_name or "").strip()
    suffix = str(student.suffix or "").strip()
    given = " ".join(part for part in (first, middle, suffix) if part)
    if last and given:
        return f"{last}, {given}"
    return last or given or student.lrn


def build_student_home_address(student: Student) -> str:
    parts = [
        str(student.house_street_sitio or "").strip(),
        str(student.barangay or "").strip(),
        str(student.municipality_city or "").strip(),
        str(student.province or "").strip(),
    ]
    return ", ".join(p for p in parts if p)


def get_teacher_all_section_ids(teacher: TeacherProfile | None) -> set[int]:
    """Return ALL Section IDs (current + historical) advised or taught by this teacher."""
    if not teacher:
        return set()
    advised_ids = set(
        Section.objects.filter(adviser_id=teacher.id).values_list("id", flat=True)
    )
    taught_ids = set(
        ClassPeriod.objects.filter(teacher_id=teacher.id)
        .filter(Q(is_active=True) | Q(section__school_year__is_active=False))
        .values_list("section_id", flat=True)
    )
    return advised_ids | taught_ids


def resolve_student_scope(user) -> dict[str, Any]:
    """
    Resolve RBAC scope for student academic records & student attendance history.
    - Executive Leaders (ADMIN, PRINCIPAL): full school-wide access.
    - Department Head (DEPT_HEAD): strictly sections within their department.
    - Teaching TEACHER / Adviser: strictly sections they advise or teach.
    - Non-teaching TEACHER: denied (HTTP 403).
    """
    if is_admin_or_principal(user):
        return {
            "is_leader": True,
            "teacher": resolve_teacher_for_user(user),
            "allowed_section_ids": None,
        }

    teacher = resolve_teacher_for_user(user)
    if is_department_head(user):
        return {
            "is_leader": False,
            "teacher": teacher,
            "allowed_section_ids": (
                get_dept_head_section_ids(teacher, include_historical=True) if teacher else set()
            ),
        }

    if not teacher or not teacher.can_handle_classes:
        raise AppError(
            "FORBIDDEN",
            "Only teaching teachers, homeroom advisers, and school leaders can view student academic and attendance records.",
            403,
        )

    return {
        "is_leader": False,
        "teacher": teacher,
        "allowed_section_ids": get_teacher_all_section_ids(teacher),
    }


def assert_student_in_scope(scope: dict[str, Any], student_id: int) -> None:
    if scope["is_leader"]:
        return
    allowed_ids = scope["allowed_section_ids"] or set()
    if not allowed_ids:
        raise AppError(
            "FORBIDDEN",
            "You can only view records for students in your assigned class lists or advisory sections.",
            403,
        )
    has_access = Enrollment.objects.filter(
        student_id=student_id, section_id__in=allowed_ids
    ).exists()
    if not has_access:
        raise AppError(
            "FORBIDDEN",
            "You do not have access to this student's record because they are not in your assigned class lists or advisory sections.",
            403,
        )


def assert_section_in_scope(scope: dict[str, Any], section_id: int | None) -> None:
    if not section_id or scope["is_leader"]:
        return
    allowed_ids = scope["allowed_section_ids"] or set()
    if section_id not in allowed_ids:
        raise AppError(
            "FORBIDDEN",
            "You can only filter or view sections assigned to your class lists or advisory load.",
            403,
        )


def resolve_shs_curriculum_details(section: Section) -> dict[str, Any]:
    """
    Resolve Senior High School curriculum details supporting both:
    - Strengthened SHS (SY 2026-2027+): Track (Academic / TechPro) + Elective Cluster
    - Legacy K-12 SHS: Track + Strand (STEM / ABM / HUMSS / GAS / TVL / Sports / Arts & Design)
    """
    grade_num = extract_grade_number(section.grade_level if section.grade_level_id else None)
    education_level = get_education_level_label(grade_num)
    sy_start = extract_school_year_start(section.school_year if section.school_year_id else None)

    if grade_num < 11:
        return {
            "is_shs": False,
            "education_level": education_level,
            "curriculum_type": "JHS",
            "curriculum_label": "Junior High School (K–12 Basic Education)",
            "track": "",
            "strand_or_cluster_label": "",
            "strand_or_cluster": "",
            "semester_code": "FULL_YEAR",
            "semester_label": "Full Year",
        }

    raw_combo = str(section.track_strand or "").strip()
    track = str(section.shs_track or "").strip()
    strand_or_cluster = str(section.shs_strand_or_cluster or "").strip()

    if not track and not strand_or_cluster and raw_combo:
        for sep in (" - ", " / ", " | ", ":"):
            if sep in raw_combo:
                left, right = raw_combo.split(sep, 1)
                track = left.strip()
                strand_or_cluster = right.strip()
                break
        else:
            upper_combo = raw_combo.upper()
            if any(tok in upper_combo for tok in ("TECHPRO", "TECH-PRO", "TECHNICAL-PROFESSIONAL")):
                track = "TechPro"
                strand_or_cluster = raw_combo
            elif any(tok in upper_combo for tok in ("STEM", "ABM", "HUMSS", "GAS")):
                track = "Academic"
                strand_or_cluster = raw_combo
            elif "TVL" in upper_combo:
                track = "TVL"
                strand_or_cluster = raw_combo
            else:
                track = raw_combo

    curr_type = str(section.curriculum_type or "").strip().upper()
    if curr_type not in ("SHS_STRENGTHENED", "SHS_LEGACY"):
        upper_all = f"{track} {strand_or_cluster} {raw_combo}".upper()
        if "TECHPRO" in upper_all or "CLUSTER" in upper_all or sy_start >= 2026:
            curr_type = "SHS_STRENGTHENED"
        elif any(tok in upper_all for tok in LEGACY_STRAND_TOKENS):
            curr_type = "SHS_LEGACY"
        else:
            curr_type = "SHS_STRENGTHENED" if sy_start >= 2026 else "SHS_LEGACY"

    if curr_type == "SHS_STRENGTHENED":
        curr_label = "Strengthened SHS (SY 2026–2027+)"
        sub_label = "Elective Cluster"
    else:
        curr_label = "Legacy K–12 SHS"
        sub_label = "Strand"

    sem_code = str(section.term_semester or "FIRST_SEM").strip().upper()
    if sem_code not in TERM_LABELS:
        sem_code = "FIRST_SEM"

    return {
        "is_shs": True,
        "education_level": education_level,
        "curriculum_type": curr_type,
        "curriculum_label": curr_label,
        "track": track or "Academic",
        "strand_or_cluster_label": sub_label,
        "strand_or_cluster": strand_or_cluster or "—",
        "semester_code": sem_code,
        "semester_label": format_term_label(sem_code),
    }


def _derive_default_subject_remark(enrollment: Enrollment) -> str:
    promo = str(enrollment.promotion_status or "").strip().upper()
    status = str(enrollment.status or "").strip().upper()
    if promo == "RETAINED":
        return "FAILED"
    if promo in ("PROMOTED", "COMPLETED"):
        return "PROMOTED"
    if status == "COMPLETED":
        return "PASSED"
    if status == "DROPPED":
        return "DROPPED"
    if status == "TRANSFERRED_OUT":
        return "DROPPED"
    return "ENROLLED"


def _derive_overall_term_remark(enrollment: Enrollment) -> str:
    promo = str(enrollment.promotion_status or "").strip().upper()
    status = str(enrollment.status or "").strip().upper()
    if promo and promo != "IN_PROGRESS":
        return PROMOTION_STATUS_LABELS.get(promo, promo.replace("_", " ").title())
    if status == "COMPLETED":
        return "Completed"
    if status == "TRANSFERRED_OUT":
        return "Transferred Out"
    if status == "DROPPED":
        return "Dropped"
    if status == "TRANSFERRED_IN":
        return "Transferred In (Enrolled)"
    return "Currently Enrolled"


def _build_enrollment_subjects(
    enrollment: Enrollment,
    periods_by_section: dict[int, list[ClassPeriod]],
    explicit_records_by_enrollment: dict[int, list[StudentSubjectRecord]],
    *,
    semester_filter: str = "ALL",
) -> list[dict[str, Any]]:
    sec = enrollment.section
    sec_periods = periods_by_section.get(enrollment.section_id, [])
    explicit_records = explicit_records_by_enrollment.get(enrollment.id, [])

    period_by_subject_term: dict[tuple[int, str], ClassPeriod] = {}
    period_by_subject: dict[int, ClassPeriod] = {}
    for p in sec_periods:
        p_term = str(p.term_semester or sec.term_semester or "FULL_YEAR").upper()
        period_by_subject_term.setdefault((p.subject_id, p_term), p)
        period_by_subject.setdefault(p.subject_id, p)

    default_remark_code = _derive_default_subject_remark(enrollment)
    rows: list[dict[str, Any]] = []
    seen_keys: set[tuple[int, str]] = set()

    # 1. Start with explicit StudentSubjectRecord entries (preserves evaluated remarks across years)
    for rec in explicit_records:
        term_code = str(rec.term_semester or sec.term_semester or "FULL_YEAR").upper()
        if semester_filter != "ALL" and term_code != semester_filter:
            continue
        period = (
            rec.class_period
            or period_by_subject_term.get((rec.subject_id, term_code))
            or period_by_subject.get(rec.subject_id)
        )
        teacher = rec.subject_teacher or (period.teacher if period else None)
        days_label = format_day_label(period.day_of_week) if period else "—"
        time_range = (
            format_time_range_12h(period.start_time, period.end_time, fallback="")
            if period
            else ""
        )
        room_name = (
            (period.room_name if period else "")
            or (sec.room_name if sec else "")
            or "Main Room"
        )
        schedule_parts = [p for p in (days_label if days_label != "—" else "", time_range, room_name) if p]
        remark_code = str(rec.final_remark or default_remark_code).upper()
        seen_keys.add((rec.subject_id, term_code))
        rows.append(
            {
                "subject_id": rec.subject_id,
                "subject_code": rec.subject.code if rec.subject_id else "",
                "subject_title": rec.subject.title if rec.subject_id else "",
                "subject_type": (rec.subject.subject_category if rec.subject_id else "") or "Core",
                "section_name": sec.name if sec else "",
                "room_name": room_name,
                "days_label": days_label,
                "time_range": time_range or "—",
                "days_time_room": " | ".join(schedule_parts) if schedule_parts else "—",
                "start_time_sort": (
                    f"{period.start_time.hour:02d}:{period.start_time.minute:02d}"
                    if (period and period.start_time)
                    else "99:99"
                ),
                "teacher_name": teacher.full_name if teacher else "Unassigned",
                "term_code": term_code,
                "term_label": format_term_label(term_code),
                "final_remark_code": remark_code,
                "final_remark": SUBJECT_REMARK_LABELS.get(remark_code, remark_code.title()),
                "remarks": rec.remarks or "",
            }
        )

    # 2. Fill remaining subjects from the section's ClassPeriods
    for period in sec_periods:
        term_code = str(period.term_semester or sec.term_semester or "FULL_YEAR").upper()
        if semester_filter != "ALL" and term_code != semester_filter:
            continue
        if (period.subject_id, term_code) in seen_keys:
            continue
        seen_keys.add((period.subject_id, term_code))
        days_label = format_day_label(period.day_of_week)
        time_range = format_time_range_12h(period.start_time, period.end_time, fallback="—")
        room_name = period.room_name or (sec.room_name if sec else "") or "Main Room"
        schedule_parts = [p for p in (days_label, time_range if time_range != "—" else "", room_name) if p]
        teacher_name = period.teacher.full_name if (period.teacher_id and period.teacher) else "Unassigned"
        rows.append(
            {
                "subject_id": period.subject_id,
                "subject_code": period.subject.code if period.subject_id else "",
                "subject_title": period.subject.title if period.subject_id else "",
                "subject_type": (period.subject.subject_category if period.subject_id else "") or "Core",
                "section_name": sec.name if sec else "",
                "room_name": room_name,
                "days_label": days_label,
                "time_range": time_range,
                "days_time_room": " | ".join(schedule_parts) if schedule_parts else "—",
                "start_time_sort": (
                    f"{period.start_time.hour:02d}:{period.start_time.minute:02d}"
                    if period.start_time
                    else "99:99"
                ),
                "teacher_name": teacher_name,
                "term_code": term_code,
                "term_label": format_term_label(term_code),
                "final_remark_code": default_remark_code,
                "final_remark": SUBJECT_REMARK_LABELS.get(default_remark_code, "Enrolled"),
                "remarks": "",
            }
        )

    rows.sort(
        key=lambda r: (
            TERM_ORDER.get(r["term_code"], 9),
            r["start_time_sort"],
            natural_text_key(r["subject_code"]),
            natural_text_key(r["subject_title"]),
        )
    )
    for idx, row in enumerate(rows, start=1):
        row["row_number"] = idx
        row.pop("start_time_sort", None)
    return rows


def get_filter_metadata(
    *,
    user,
    school_year_id: int | None = None,
    grade_level_id: int | None = None,
    include_historical: bool = True,
) -> dict[str, Any]:
    """
    Returns sorted School Years (newest-first), Grade Levels (numeric 7-12, grouped JHS/SHS),
    and Sections (grouped by Grade Level, sorted A-Z with natural numeric tie-breaking),
    strictly scoped to the authenticated user's role.
    """
    leader = is_school_leader(user)
    exec_leader = is_admin_or_principal(user)
    dept_head = is_department_head(user)
    scope_key = "leader" if exec_leader else f"u{getattr(user, 'id', 0)}"
    cache_key = (
        f"reports:filter_meta:vs{get_cache_version('school')}"
        f":{scope_key}:sy{school_year_id}:gl{grade_level_id}:hist{int(include_historical)}"
    )

    def _compute() -> dict[str, Any]:
        own_teacher = resolve_teacher_for_user(user)
        can_view_students = leader or bool(own_teacher and own_teacher.can_handle_classes)

        all_sy = list(SchoolYear.objects.all())
        ordered_sy = sort_school_years(all_sy, newest_first=True)

        if not can_view_students:
            return {
                "is_school_leader": False,
                "can_view_students": False,
                "school_years": [
                    {
                        "id": sy.id,
                        "name": sy.name,
                        "label": format_school_year_label(sy.name),
                        "start_date": sy.start_date.isoformat() if sy.start_date else "",
                        "end_date": sy.end_date.isoformat() if sy.end_date else "",
                        "is_active": bool(sy.is_active),
                    }
                    for sy in ordered_sy
                ],
                "grade_levels": [],
                "grade_groups": [],
                "sections": [],
                "section_groups": [],
            }

        sec_qs = Section.objects.select_related(
            "grade_level", "school_year", "adviser", "adviser__user"
        )
        if not include_historical:
            sec_qs = sec_qs.filter(is_active=True)

        if not exec_leader:
            if dept_head:
                allowed_ids = (
                    get_dept_head_section_ids(own_teacher, include_historical=include_historical)
                    if own_teacher
                    else set()
                )
            else:
                allowed_ids = get_teacher_all_section_ids(own_teacher)
            sec_qs = sec_qs.filter(id__in=allowed_ids)

        all_scoped_sections = list(sec_qs)

        if not exec_leader:
            scoped_sy_ids = {s.school_year_id for s in all_scoped_sections if s.school_year_id}
            filtered_sy = [sy for sy in ordered_sy if sy.id in scoped_sy_ids or sy.is_active]
        else:
            filtered_sy = ordered_sy

        if exec_leader:
            grades_raw = list(GradeLevel.objects.all())
        else:
            scoped_grade_ids = {s.grade_level_id for s in all_scoped_sections if s.grade_level_id}
            grades_raw = list(GradeLevel.objects.filter(id__in=scoped_grade_ids))

        ordered_grades = sort_grade_levels(grades_raw)
        grade_items: list[dict[str, Any]] = []
        grade_groups_map: dict[str, dict[str, Any]] = {}
        for g in ordered_grades:
            num = extract_grade_number(g)
            stage_code, stage_label = get_education_stage(num)
            item = {
                "id": g.id,
                "level_number": num,
                "code": g.code,
                "name": g.name,
                "stage": stage_code,
                "stage_label": stage_label,
            }
            grade_items.append(item)
            if stage_code not in grade_groups_map:
                grade_groups_map[stage_code] = {
                    "stage": stage_code,
                    "label": stage_label,
                    "grades": [],
                }
            grade_groups_map[stage_code]["grades"].append(item)

        stage_priority = {"JHS": 0, "SHS": 1, "ELEM": 2, "OTHER": 3}
        grade_groups = [
            grade_groups_map[k]
            for k in sorted(grade_groups_map.keys(), key=lambda x: stage_priority.get(x, 9))
        ]

        filtered_sections = all_scoped_sections
        if school_year_id:
            filtered_sections = [s for s in filtered_sections if s.school_year_id == school_year_id]
        if grade_level_id:
            filtered_sections = [s for s in filtered_sections if s.grade_level_id == grade_level_id]

        ordered_sections = sort_sections(filtered_sections)
        serialized_sections: list[dict[str, Any]] = []
        for sec in ordered_sections:
            g_num = extract_grade_number(sec.grade_level if sec.grade_level_id else None)
            g_name = sec.grade_level.name if sec.grade_level_id else f"Grade {g_num}"
            sy_name = sec.school_year.name if sec.school_year_id else ""
            serialized_sections.append(
                {
                    "id": sec.id,
                    "name": sec.name,
                    "code": sec.code,
                    "grade_level_id": sec.grade_level_id,
                    "grade_level_number": g_num,
                    "grade_level_name": g_name,
                    "school_year_id": sec.school_year_id,
                    "school_year_name": sy_name,
                    "school_year_label": format_school_year_label(sy_name),
                    "display_label": format_section_label(g_name, sec.name),
                    "adviser_id": sec.adviser_id,
                    "adviser_name": sec.adviser.full_name if (sec.adviser_id and sec.adviser) else "Unassigned",
                    "is_active": bool(sec.is_active),
                }
            )

        section_groups = group_sections_by_grade(serialized_sections)

        return {
            "is_school_leader": leader,
            "can_view_students": True,
            "school_years": [
                {
                    "id": sy.id,
                    "name": sy.name,
                    "label": format_school_year_label(sy.name),
                    "start_date": sy.start_date.isoformat() if sy.start_date else "",
                    "end_date": sy.end_date.isoformat() if sy.end_date else "",
                    "is_active": bool(sy.is_active),
                }
                for sy in filtered_sy
            ],
            "grade_levels": grade_items,
            "grade_groups": grade_groups,
            "sections": serialized_sections,
            "section_groups": section_groups,
        }

    return get_or_compute_cached(cache_key, _compute, timeout=30)


def list_student_academic_directory(
    *,
    user,
    request=None,
    school_year_id: int | None = None,
    grade_level_id: int | None = None,
    section_id: int | None = None,
    status_filter: str = "ALL",
    search: str = "",
    sort_mode: str = "az",
) -> dict[str, Any]:
    """
    Return the full sorted list of students (with current/latest enrollment & subject counts)
    for browsing, searching, and bulk academic-record export.
    """
    scope = resolve_student_scope(user)
    assert_section_in_scope(scope, section_id)

    clean_status = str(status_filter or "ALL").strip().upper()
    allowed_statuses = {
        "ALL",
        "ACTIVE",
        "ENROLLED",
        "TRANSFERRED_IN",
        "TRANSFERRED_OUT",
        "DROPPED",
        "COMPLETED",
    }
    if clean_status not in allowed_statuses:
        raise AppError(
            "INVALID_STATUS",
            "Status must be ALL, ACTIVE, ENROLLED, TRANSFERRED_IN, TRANSFERRED_OUT, DROPPED, or COMPLETED.",
            400,
        )
    clean_search = str(search or "").strip()
    group_by_sex = str(sort_mode or "az").strip().lower() == "deped_sex"
    scope_key = "leader" if scope["is_leader"] else f"u{getattr(user, 'id', 0)}"
    search_hash = hashlib.blake2b(clean_search.lower().encode("utf-8"), digest_size=8).hexdigest() if clean_search else ""
    host_key = request_cache_host(request)
    cache_key = (
        f"reports:acad_dir:vs{get_cache_version('school')}:va{get_cache_version('attendance')}"
        f":{scope_key}:sy{school_year_id}:gl{grade_level_id}:sec{section_id}"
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
        if clean_status and clean_status != "ALL":
            if clean_status == "ACTIVE":
                enr_qs = enr_qs.filter(status__in=ACTIVE_ENROLLMENT_STATUSES)
            else:
                enr_qs = enr_qs.filter(status=clean_status)

        if clean_search:
            enr_qs = enr_qs.filter(
                Q(student__lrn__icontains=clean_search)
                | Q(student__first_name__icontains=clean_search)
                | Q(student__middle_name__icontains=clean_search)
                | Q(student__last_name__icontains=clean_search)
                | Q(section__name__icontains=clean_search)
            )

        enrollments = list(enr_qs)
        best_by_student: dict[int, Enrollment] = {}
        all_sy_count_by_student: dict[int, set[int]] = defaultdict(set)

        for enr in enrollments:
            stu_id = enr.student_id
            if enr.section and enr.section.school_year_id:
                all_sy_count_by_student[stu_id].add(enr.section.school_year_id)
            prev = best_by_student.get(stu_id)
            if prev is None:
                best_by_student[stu_id] = enr
            else:
                prev_key = (
                    1 if (prev.section and prev.section.school_year and prev.section.school_year.is_active) else 0,
                    extract_school_year_start(prev.section.school_year if prev.section else None),
                    prev.id,
                )
                curr_key = (
                    1 if (enr.section and enr.section.school_year and enr.section.school_year.is_active) else 0,
                    extract_school_year_start(enr.section.school_year if enr.section else None),
                    enr.id,
                )
                if curr_key > prev_key:
                    best_by_student[stu_id] = enr

        matched_student_ids = list(best_by_student.keys())
        if matched_student_ids:
            for sid, sy_id in Enrollment.objects.filter(student_id__in=matched_student_ids).values_list(
                "student_id", "section__school_year_id"
            ):
                if sy_id:
                    all_sy_count_by_student[sid].add(sy_id)

        section_ids = {enr.section_id for enr in best_by_student.values() if enr.section_id}
        matched_enr_ids = [enr.id for enr in best_by_student.values()]
        subject_keys_by_section: dict[int, set[tuple[int, str]]] = defaultdict(set)
        if section_ids:
            for sec_id_val, subj_id, term_sem, cp_active, sy_active in ClassPeriod.objects.filter(
                section_id__in=section_ids
            ).values_list(
                "section_id",
                "subject_id",
                "term_semester",
                "is_active",
                "section__school_year__is_active",
            ):
                is_hist_sy = sy_active is False
                if cp_active or is_hist_sy:
                    term_val = str(term_sem or "FULL_YEAR").upper()
                    subject_keys_by_section[sec_id_val].add((subj_id, term_val))

        explicit_subject_keys_by_enr: dict[int, set[tuple[int, str]]] = defaultdict(set)
        if matched_enr_ids:
            for enr_id, subj_id, term_val in StudentSubjectRecord.objects.filter(
                enrollment_id__in=matched_enr_ids
            ).values_list("enrollment_id", "subject_id", "term_semester"):
                explicit_subject_keys_by_enr[enr_id].add(
                    (subj_id, str(term_val or "FULL_YEAR").upper())
                )

        rows: list[dict[str, Any]] = []
        for stu_id, enr in best_by_student.items():
            stu = enr.student
            sec = enr.section
            grade_num = extract_grade_number(sec.grade_level if (sec and sec.grade_level_id) else None)
            grade_name = sec.grade_level.name if (sec and sec.grade_level_id) else ""
            sy_name = sec.school_year.name if (sec and sec.school_year_id) else ""
            shs = resolve_shs_curriculum_details(sec) if sec else {}
            enrolled_subject_keys = (
                subject_keys_by_section.get(enr.section_id, set())
                | explicit_subject_keys_by_enr.get(enr.id, set())
            )

            rows.append(
                {
                    "student_id": stu.id,
                    "lrn": stu.lrn,
                    "full_name": build_student_full_name(stu),
                    "last_name": stu.last_name,
                    "first_name": stu.first_name,
                    "middle_name": stu.middle_name,
                    "sex": stu.gender,
                    "birth_date": stu.birth_date.isoformat() if stu.birth_date else "",
                    "age": compute_age_years(stu.birth_date),
                    "photo_url": build_media_url(stu.photo, request) if stu.photo else None,
                    "education_level": shs.get("education_level", get_education_level_label(grade_num)),
                    "grade_level_id": sec.grade_level_id if sec else None,
                    "grade_level_number": grade_num,
                    "grade_level_name": grade_name,
                    "section_id": sec.id if sec else None,
                    "section_name": sec.name if sec else "",
                    "section_label": format_section_label(grade_name, sec.name if sec else ""),
                    "school_year_id": sec.school_year_id if sec else None,
                    "school_year_name": sy_name,
                    "school_year_label": format_school_year_label(sy_name),
                    "adviser_name": (
                        sec.adviser.full_name if (sec and sec.adviser_id and sec.adviser) else "Unassigned"
                    ),
                    "curriculum_type": shs.get("curriculum_type", "JHS"),
                    "shs_track": shs.get("track", ""),
                    "shs_strand_or_cluster": shs.get("strand_or_cluster", ""),
                    "enrollment_status": enr.status,
                    "enrollment_status_label": ENROLLMENT_STATUS_LABELS.get(enr.status, enr.status),
                    "enrolled_subjects_count": len(enrolled_subject_keys),
                    "school_years_count": len(all_sy_count_by_student.get(stu.id, set())),
                }
            )

        rows = sort_students(rows, group_by_sex=group_by_sex)

        return {
            "school": get_school_metadata(request),
            "total_students": len(rows),
            "sort_mode": "deped_sex" if group_by_sex else "az",
            "students": rows,
        }

    return get_or_compute_cached(cache_key, _compute, timeout=25)


def get_student_academic_record(
    *,
    user,
    student_id: int,
    school_year_id: int | None = None,
    semester: str = "ALL",
    history_order: str = "asc",
    request=None,
) -> dict[str, Any]:
    """
    Build the complete Student Academic Record (Feature 1A + Feature 1B):
    - Current / Selected School Year Enrollment & Class Load Slip
    - Multi-Year Academic History (SF10-aligned) grouped by School Year -> Grade Level -> Term/Semester
    """
    scope = resolve_student_scope(user)
    student = Student.objects.select_related("location").filter(id=student_id).first()
    if not student:
        raise AppError("STUDENT_NOT_FOUND", "Student record not found.", 404)

    assert_student_in_scope(scope, student.id)

    today = timezone.localdate()
    clean_sem = str(semester or "ALL").strip().upper()
    clean_order = str(history_order or "asc").strip().lower()
    host_key = request_cache_host(request)
    cache_key = (
        f"reports:stu_acad_rec:vs{get_cache_version('school')}"
        f":va{get_cache_version('attendance')}:vacc{get_cache_version('accounts')}"
        f":stu{student.id}:sy{school_year_id}:{clean_sem}:{clean_order}:{today}:{host_key}"
    )

    return get_or_compute_cached(
        cache_key,
        lambda: _compute_student_academic_record(
            student=student,
            school_year_id=school_year_id,
            semester=semester,
            history_order=history_order,
            request=request,
        ),
        timeout=180,
    )


def _compute_student_academic_record(
    *,
    student: Student,
    school_year_id: int | None,
    semester: str,
    history_order: str,
    request,
) -> dict[str, Any]:
    enrollments = list(
        Enrollment.objects.filter(student=student)
        .select_related(
            "section",
            "section__grade_level",
            "section__school_year",
            "section__adviser",
            "section__adviser__user",
        )
    )

    # Sort enrollments chronologically (oldest School Year -> newest School Year)
    enrollments.sort(
        key=lambda e: (
            extract_school_year_start(e.section.school_year if e.section else None),
            extract_grade_number(e.section.grade_level if e.section else None),
            e.id,
        )
    )

    section_ids = [e.section_id for e in enrollments if e.section_id]
    enrollment_ids = [e.id for e in enrollments]

    periods_by_section: dict[int, list[ClassPeriod]] = defaultdict(list)
    if section_ids:
        for period in (
            ClassPeriod.objects.filter(section_id__in=section_ids)
            .select_related("subject", "teacher", "teacher__user", "section")
            .order_by("start_time", "id")
        ):
            # Include active periods for current SY, and all periods for historical SY sections
            if period.is_active or (
                period.section and period.section.school_year and not period.section.school_year.is_active
            ):
                periods_by_section[period.section_id].append(period)

    explicit_records_by_enrollment: dict[int, list[StudentSubjectRecord]] = defaultdict(list)
    if enrollment_ids:
        for rec in (
            StudentSubjectRecord.objects.filter(enrollment_id__in=enrollment_ids)
            .select_related(
                "subject",
                "class_period",
                "class_period__section",
                "class_period__teacher",
                "class_period__teacher__user",
                "subject_teacher",
                "subject_teacher__user",
            )
            .order_by("id")
        ):
            explicit_records_by_enrollment[rec.enrollment_id].append(rec)

    # Choose the primary enrollment for the Enrollment & Class Load Slip
    selected_enrollment: Enrollment | None = None
    if school_year_id:
        for enr in reversed(enrollments):
            if enr.section and enr.section.school_year_id == school_year_id:
                selected_enrollment = enr
                break
    if selected_enrollment is None:
        for enr in reversed(enrollments):
            if enr.section and enr.section.school_year and enr.section.school_year.is_active:
                selected_enrollment = enr
                break
    if selected_enrollment is None and enrollments:
        selected_enrollment = enrollments[-1]

    clean_semester = str(semester or "ALL").strip().upper()
    if clean_semester not in ("ALL", "FULL_YEAR", "FIRST_SEM", "SECOND_SEM"):
        clean_semester = "ALL"

    school_meta = get_school_metadata(request)

    # Feature 1A: Current / Selected Enrollment & Class Load Slip
    current_slip: dict[str, Any] | None = None
    available_school_years: list[dict[str, Any]] = []
    for enr in reversed(enrollments):
        if enr.section and enr.section.school_year:
            sy = enr.section.school_year
            available_school_years.append(
                {
                    "school_year_id": sy.id,
                    "school_year_name": sy.name,
                    "school_year_label": format_school_year_label(sy.name),
                    "grade_level_name": enr.section.grade_level.name if enr.section.grade_level_id else "",
                    "section_name": enr.section.name,
                    "is_active": bool(sy.is_active),
                }
            )

    adviser_name_for_sig = "Unassigned"
    if selected_enrollment and selected_enrollment.section:
        sec = selected_enrollment.section
        grade_num = extract_grade_number(sec.grade_level if sec.grade_level_id else None)
        grade_name = sec.grade_level.name if sec.grade_level_id else f"Grade {grade_num}"
        sy_name = sec.school_year.name if sec.school_year_id else school_meta.get("school_year", "")
        shs_info = resolve_shs_curriculum_details(sec)
        adviser_name_for_sig = (
            sec.adviser.full_name if (sec.adviser_id and sec.adviser) else "Unassigned"
        )
        subjects = _build_enrollment_subjects(
            selected_enrollment,
            periods_by_section,
            explicit_records_by_enrollment,
            semester_filter=clean_semester,
        )
        available_terms = sorted(
            {s["term_code"] for s in _build_enrollment_subjects(selected_enrollment, periods_by_section, explicit_records_by_enrollment, semester_filter="ALL")},
            key=lambda code: TERM_ORDER.get(code, 9),
        )
        effective_sem_code = (
            clean_semester
            if clean_semester != "ALL"
            else (available_terms[0] if len(available_terms) == 1 else shs_info["semester_code"])
        )
        current_slip = {
            "enrollment_id": selected_enrollment.id,
            "school_year_id": sec.school_year_id,
            "school_year_name": sy_name,
            "school_year_label": format_school_year_label(sy_name),
            "education_level": shs_info["education_level"],
            "is_shs": shs_info["is_shs"],
            "grade_level_id": sec.grade_level_id,
            "grade_level_number": grade_num,
            "grade_level_name": grade_name,
            "section_id": sec.id,
            "section_name": sec.name,
            "section_label": format_section_label(grade_name, sec.name),
            "room_name": sec.room_name or "Main Room",
            "adviser_name": adviser_name_for_sig,
            "adviser_employee_id": (
                sec.adviser.employee_id if (sec.adviser_id and sec.adviser) else ""
            ),
            "curriculum_type": shs_info["curriculum_type"],
            "curriculum_label": shs_info["curriculum_label"],
            "shs_track": shs_info["track"],
            "shs_strand_or_cluster_label": shs_info["strand_or_cluster_label"],
            "shs_strand_or_cluster": shs_info["strand_or_cluster"],
            "semester_code": effective_sem_code,
            "semester_label": format_term_label(effective_sem_code),
            "available_semesters": [
                {"code": c, "label": format_term_label(c)} for c in available_terms
            ],
            "enrollment_status": selected_enrollment.status,
            "enrollment_status_label": ENROLLMENT_STATUS_LABELS.get(
                selected_enrollment.status, selected_enrollment.status
            ),
            "promotion_status": selected_enrollment.promotion_status,
            "promotion_status_label": _derive_overall_term_remark(selected_enrollment),
            "enrolled_date": (
                selected_enrollment.enrolled_date.isoformat()
                if selected_enrollment.enrolled_date
                else ""
            ),
            "subjects": subjects,
            "total_subjects": len(subjects),
        }

    # Feature 1B: Multi-Year Academic History (SF10-aligned)
    history_groups: list[dict[str, Any]] = []
    for enr in enrollments:
        sec = enr.section
        if not sec:
            continue
        grade_num = extract_grade_number(sec.grade_level if sec.grade_level_id else None)
        grade_name = sec.grade_level.name if sec.grade_level_id else f"Grade {grade_num}"
        sy_name = sec.school_year.name if sec.school_year_id else ""
        sy_label = format_school_year_label(sy_name)
        shs_info = resolve_shs_curriculum_details(sec)
        adviser_name = sec.adviser.full_name if (sec.adviser_id and sec.adviser) else "Unassigned"

        all_enr_subjects = _build_enrollment_subjects(
            enr,
            periods_by_section,
            explicit_records_by_enrollment,
            semester_filter="ALL",
        )

        # Group subjects within this enrollment by Term/Semester
        by_term: dict[str, list[dict[str, Any]]] = defaultdict(list)
        if all_enr_subjects:
            for subj in all_enr_subjects:
                by_term[subj["term_code"]].append(subj)
        else:
            default_term = str(sec.term_semester or "FULL_YEAR").upper()
            by_term[default_term] = []

        for term_code in sorted(by_term.keys(), key=lambda c: TERM_ORDER.get(c, 9)):
            term_subjects = by_term[term_code]
            for idx, subj in enumerate(term_subjects, start=1):
                subj["row_number"] = idx
                subj["school_year_term"] = f"{sy_label} — {format_term_label(term_code)}"
            term_label = format_term_label(term_code)
            history_groups.append(
                {
                    "enrollment_id": enr.id,
                    "school_year_id": sec.school_year_id,
                    "school_year_name": sy_name,
                    "school_year_label": sy_label,
                    "school_year_start": extract_school_year_start(sec.school_year),
                    "grade_level_id": sec.grade_level_id,
                    "grade_level_number": grade_num,
                    "grade_level_name": grade_name,
                    "education_level": shs_info["education_level"],
                    "is_shs": shs_info["is_shs"],
                    "curriculum_label": shs_info["curriculum_label"],
                    "shs_track": shs_info["track"],
                    "shs_strand_or_cluster": shs_info["strand_or_cluster"],
                    "section_id": sec.id,
                    "section_name": sec.name,
                    "section_label": format_section_label(grade_name, sec.name),
                    "adviser_name": adviser_name,
                    "term_code": term_code,
                    "term_label": term_label,
                    "group_header": f"{sy_label} | {grade_name} — {term_label}",
                    "enrollment_status": enr.status,
                    "enrollment_status_label": ENROLLMENT_STATUS_LABELS.get(enr.status, enr.status),
                    "overall_remark": _derive_overall_term_remark(enr),
                    "total_subjects": len(term_subjects),
                    "subjects": term_subjects,
                }
            )

    order_desc = str(history_order or "asc").strip().lower() == "desc"
    history_groups.sort(
        key=lambda g: (
            g["school_year_start"],
            g["grade_level_number"],
            TERM_ORDER.get(g["term_code"], 9),
            g["enrollment_id"],
        ),
        reverse=order_desc,
    )

    now_local = timezone.localtime()
    principal_name = str(school_meta.get("principal_name") or "").strip()
    principal_title = str(school_meta.get("principal_title") or "School Principal").strip()

    return {
        "school": school_meta,
        "student": {
            "id": student.id,
            "lrn": student.lrn,
            "full_name": build_student_full_name(student),
            "last_name": student.last_name,
            "first_name": student.first_name,
            "middle_name": student.middle_name,
            "suffix": student.suffix,
            "sex": student.gender,
            "birth_date": student.birth_date.isoformat() if student.birth_date else "",
            "birth_date_display": (
                student.birth_date.strftime("%B %d, %Y") if student.birth_date else "—"
            ),
            "age": compute_age_years(student.birth_date),
            "home_address": build_student_home_address(student) or "—",
            "contact_number": student.guardian_contact or "—",
            "guardian_name": student.guardian_name or "",
            "photo_url": build_media_url(student.photo, request) if student.photo else None,
        },
        "available_school_years": available_school_years,
        "current_enrollment": current_slip,
        "academic_history": history_groups,
        "history_order": "desc" if order_desc else "asc",
        "total_terms": len(history_groups),
        "total_history_subjects": sum(g["total_subjects"] for g in history_groups),
        "signatories": {
            "prepared_by_name": adviser_name_for_sig if adviser_name_for_sig != "Unassigned" else "",
            "prepared_by_title": "Homeroom Adviser",
            "approved_by_name": principal_name,
            "approved_by_title": principal_title,
        },
        "generated_at": format_datetime_12h(now_local),
        "lrn_reference_code": f"LRN-{student.lrn}-{now_local.strftime('%Y%m%d')}",
    }
