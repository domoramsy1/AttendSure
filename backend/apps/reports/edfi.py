# AttendSure Backend - Reports Edfi
# File: D:\AttendSure\backend\apps\reports\edfi.py

"""
AttendSure - Ed-Fi Data Standard v6.0 Interoperability & Privacy Export Engine
File: backend/apps/reports/edfi.py

Produces standards-compliant Ed-Fi v6.0 JSON bundles with optional pseudonymization
(`anonymize=True`) so districts and ministries can ingest live attendance, class list,
and teacher data without vendor lock-in.
"""

from datetime import timedelta
import hashlib
import hmac
from django.conf import settings
from django.utils import timezone

from apps.accounts.models import TeacherProfile
from apps.attendance.models import ClassAttendance, DailyAttendance
from apps.school.models import SchoolYear, Section
from apps.school.selectors import get_school_metadata
from apps.students.models import Enrollment, Student
from common import cache_utils


ATTENDANCE_DESCRIPTOR_MAP = {
    "PRESENT": "uri://ed-fi.org/AttendanceEventCategoryDescriptor#In Attendance",
    "LATE": "uri://ed-fi.org/AttendanceEventCategoryDescriptor#Tardy",
    "ABSENT": "uri://ed-fi.org/AttendanceEventCategoryDescriptor#Unexcused Absence",
    "EXCUSED": "uri://ed-fi.org/AttendanceEventCategoryDescriptor#Excused Absence",
}

SEX_DESCRIPTOR_MAP = {
    "M": "uri://ed-fi.org/SexDescriptor#Male",
    "MALE": "uri://ed-fi.org/SexDescriptor#Male",
    "F": "uri://ed-fi.org/SexDescriptor#Female",
    "FEMALE": "uri://ed-fi.org/SexDescriptor#Female",
}


def _pseudonymize(prefix: str, value: str) -> str:
    secret = str(getattr(settings, "SECRET_KEY", "attendsure")).encode("utf-8")
    digest = hmac.new(
        secret,
        f"edfi-pseudonym:v1:{prefix}:{value}".encode("utf-8"),
        hashlib.sha256,
    ).hexdigest()[:16].upper()
    return f"{prefix}-{digest}"


def build_edfi_v6_export(
    *,
    request=None,
    days: int = 30,
    anonymize: bool = False,
) -> dict:
    days_clean = max(1, min(90, int(days)))
    anon_flag = bool(anonymize)
    today = timezone.localdate()
    host_key = cache_utils.request_cache_host(request)
    cache_key = (
        f"reports:edfi:vs{cache_utils.get_cache_version('school')}"
        f":va{cache_utils.get_cache_version('attendance')}"
        f":vc{cache_utils.get_cache_version('campus')}"
        f":vacc{cache_utils.get_cache_version('accounts')}"
        f":d{days_clean}:a{int(anon_flag)}:{today}:{host_key}"
    )
    return cache_utils.get_or_compute_cached(
        cache_key,
        lambda: _compute_edfi_v6_export(
            request=request, days=days_clean, anonymize=anon_flag
        ),
        timeout=180,
    )


def _compute_edfi_v6_export(
    *,
    request=None,
    days: int = 30,
    anonymize: bool = False,
) -> dict:
    days = max(1, min(90, int(days)))
    today = timezone.localdate()
    start_date = today - timedelta(days=days - 1)
    meta = get_school_metadata(request)
    active_sy = SchoolYear.objects.filter(is_active=True).first()
    sy_name = active_sy.name if active_sy else f"{today.year}-{today.year + 1}"
    school_id_raw = str(meta.get("school_id") or "ATTENDSURE-001").strip()
    school_numeric_id = (
        int(school_id_raw)
        if (school_id_raw.isascii() and school_id_raw.isdigit())
        else school_id_raw
    )

    sections_qs = Section.objects.filter(is_active=True).select_related(
        "grade_level", "adviser", "adviser__user"
    ).order_by("id")
    if active_sy:
        sections_qs = sections_qs.filter(school_year=active_sy)
    students_qs = Student.objects.filter(is_active=True).order_by("id")[:2000]
    enrollments_filter = {
        "status__in": ["ENROLLED", "TRANSFERRED_IN"],
        "student__is_active": True,
        "section__is_active": True,
    }
    if active_sy:
        enrollments_filter["section__school_year"] = active_sy
    enrollments_qs = list(
        Enrollment.objects.filter(**enrollments_filter)
        .select_related(
            "student", "section", "section__grade_level", "section__school_year"
        )
        .order_by("id")[:2000]
    )
    teachers_qs = (
        TeacherProfile.objects.filter(user__is_active=True)
        .select_related("user", "department", "position")
        .order_by("id")[:500]
    )

    daily_qs = (
        DailyAttendance.objects.filter(
            attendance_date__gte=start_date,
            attendance_date__lte=today,
            enrollment__student__is_active=True,
        )
        .select_related("enrollment__student", "enrollment__section")
        .order_by("-attendance_date", "id")[:5000]
    )
    class_qs = (
        ClassAttendance.objects.filter(
            attendance_date__gte=start_date,
            attendance_date__lte=today,
            enrollment__student__is_active=True,
        )
        .select_related(
            "enrollment__student",
            "class_period",
            "class_period__section",
            "class_period__subject",
        )
        .order_by("-attendance_date", "-scanned_at")[:5000]
    )

    def student_uid(st: Student) -> str:
        raw = st.lrn or str(st.id)
        return _pseudonymize("STU", raw) if anonymize else raw

    def staff_uid(t: TeacherProfile) -> str:
        raw = t.employee_id or str(t.id)
        return _pseudonymize("STF", raw) if anonymize else raw

    schools_payload = [
        {
            "schoolId": school_numeric_id,
            "nameOfInstitution": meta.get("school_name") or "AttendSure Pilot School",
            "localEducationAgency": meta.get("division") or "District Education Office",
            "region": meta.get("region") or "",
            "schoolTypeDescriptor": "uri://ed-fi.org/SchoolTypeDescriptor#Regular",
            "operationalStatusDescriptor": "uri://ed-fi.org/OperationalStatusDescriptor#Active",
        }
    ]

    sections_payload = [
        {
            "sectionIdentifier": f"SEC-{sec.id}",
            "sectionName": sec.name,
            "gradeLevelDescriptor": (
                f"uri://ed-fi.org/GradeLevelDescriptor#{sec.grade_level.name}"
                if sec.grade_level
                else "uri://ed-fi.org/GradeLevelDescriptor#Ungraded"
            ),
            "schoolReference": {"schoolId": school_numeric_id},
            "adviserStaffUniqueId": staff_uid(sec.adviser) if sec.adviser else None,
        }
        for sec in sections_qs
    ]

    students_payload = []
    for st in students_qs:
        sex_key = str(st.gender or "").strip().upper()
        entry = {
            "studentUniqueId": student_uid(st),
            "sexDescriptor": SEX_DESCRIPTOR_MAP.get(
                sex_key, "uri://ed-fi.org/SexDescriptor#Not Selected"
            ),
            "birthDate": (
                f"{st.birth_date.year}-01-01"
                if (anonymize and st.birth_date)
                else (str(st.birth_date) if st.birth_date else None)
            ),
        }
        if not anonymize:
            entry["firstName"] = st.first_name
            entry["middleName"] = st.middle_name or ""
            entry["lastSurname"] = st.last_name
        students_payload.append(entry)

    enrollments_payload = [
        {
            "studentReference": {"studentUniqueId": student_uid(enr.student)},
            "sectionReference": {
                "schoolId": school_numeric_id,
                "sectionIdentifier": f"SEC-{enr.section_id}" if enr.section_id else "",
            },
            "beginDate": str(enr.enrolled_date),
            "enrollmentStatus": enr.status,
            "schoolYear": (
                enr.section.school_year.name
                if (enr.section and enr.section.school_year)
                else sy_name
            ),
            "isConditionalCashTransferRecipient": bool(enr.is_cct_recipient),
        }
        for enr in enrollments_qs
    ]

    staff_payload = []
    for t in teachers_qs:
        entry = {
            "staffUniqueId": staff_uid(t),
            "positionTitle": t.position_title or "Teacher",
            "department": t.department_name or "",
            "canTeach": bool(t.can_handle_classes),
        }
        if not anonymize:
            entry["firstName"] = t.user.first_name
            entry["lastSurname"] = t.user.last_name
        staff_payload.append(entry)

    school_attendance_events = [
        {
            "studentReference": {"studentUniqueId": student_uid(row.enrollment.student)},
            "schoolReference": {"schoolId": school_numeric_id},
            "eventDate": str(row.attendance_date),
            "attendanceEventCategoryDescriptor": ATTENDANCE_DESCRIPTOR_MAP.get(
                str(row.status).upper(),
                "uri://ed-fi.org/AttendanceEventCategoryDescriptor#In Attendance",
            ),
            "sectionIdentifier": (
                f"SEC-{row.enrollment.section_id}" if row.enrollment.section_id else ""
            ),
            "attendanceEventReason": "" if anonymize else (row.remarks or ""),
        }
        for row in daily_qs
    ]

    section_attendance_events = [
        {
            "studentReference": {"studentUniqueId": student_uid(row.enrollment.student)},
            "sectionReference": {
                "schoolId": school_numeric_id,
                "sectionIdentifier": (
                    f"SEC-{row.class_period.section_id}"
                    if (row.class_period and row.class_period.section_id)
                    else ""
                ),
                "subjectCode": (
                    row.class_period.subject.code
                    if (row.class_period and row.class_period.subject)
                    else ""
                ),
            },
            "eventDate": str(row.attendance_date),
            "attendanceEventCategoryDescriptor": ATTENDANCE_DESCRIPTOR_MAP.get(
                str(row.status).upper(),
                "uri://ed-fi.org/AttendanceEventCategoryDescriptor#In Attendance",
            ),
            "sourceMethod": row.scan_method,
            "scannedAt": timezone.localtime(row.scanned_at).isoformat(),
        }
        for row in class_qs
    ]

    return {
        "edFiVersion": "6.0",
        "standard": "Ed-Fi ODS/API Data Standard v6.0",
        "generatedAt": timezone.localtime().isoformat(),
        "privacyMode": "GDPR_PSEUDONYMIZED" if anonymize else "STANDARD_INSTITUTIONAL",
        "complianceFrameworks": [
            "Ed-Fi Data Standard v6.0",
            "GDPR Art. 5 & Art. 25 (Data Minimization / Pseudonymization)",
            "FERPA & COPPA Student Privacy",
            "Philippines Data Privacy Act (RA 10173)",
            "DepEd Official School Forms (SF1/SF2/SF4/CSC Form 48)",
        ],
        "reportingWindow": {
            "startDate": str(start_date),
            "endDate": str(today),
            "days": days,
            "schoolYear": sy_name,
        },
        "recordCounts": {
            "schools": len(schools_payload),
            "sections": len(sections_payload),
            "students": len(students_payload),
            "studentSectionAssociations": len(enrollments_payload),
            "staffs": len(staff_payload),
            "studentSchoolAttendanceEvents": len(school_attendance_events),
            "studentSectionAttendanceEvents": len(section_attendance_events),
        },
        "schools": schools_payload,
        "sections": sections_payload,
        "students": students_payload,
        "studentSectionAssociations": enrollments_payload,
        "staffs": staff_payload,
        "studentSchoolAttendanceEvents": school_attendance_events,
        "studentSectionAttendanceEvents": section_attendance_events,
    }
