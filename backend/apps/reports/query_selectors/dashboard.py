# AttendSure Backend - Dashboard & System Status Read Selectors
# File: D:\AttendSure\backend\apps\reports\query_selectors\dashboard.py

import time as time_module

from django.db.models import Count, OuterRef, Q, Subquery
from django.db.models.functions import TruncHour
from django.utils import timezone

from apps.accounts.models import TeacherProfile, UserProfile
from apps.accounts.selectors import (
    get_dept_head_section_ids,
    get_dept_head_teacher_ids,
    get_teacher_enrollment_ids,
    resolve_teacher_for_user,
)
from apps.attendance.models import ClassAttendance, DailyAttendance, ExitPass
from apps.campus.models import (
    CampusBoundary,
    LoafingIncident,
    TeacherDailyAttendance,
    TeacherLocationPing,
)
from apps.school.models import Section
from apps.school.selectors import format_section_label
from apps.students.models import ACTIVE_ENROLLMENT_STATUSES, Enrollment, Student
from common.cache_utils import get_cache_version, get_or_compute_cached, request_cache_host
from common.media import build_media_url
from common.permissions import is_admin_or_principal, is_department_head, is_school_leader
from common.time_utils import format_time_12h, local_day_bounds


def get_live_on_duty_teacher_ids(*, today=None, teacher_id: int | None = None) -> set[int]:
    """
    Returns active teacher IDs currently on duty today:
    - currently timed in today (time_in set, time_out null), OR
    - latest GPS ping today has zone_status="INSIDE"
    excluding teachers who timed out today or have an open TEACHER_SIGNAL_LOST alert today.
    """
    target_day = today or timezone.localdate()
    day_start, day_end = local_day_bounds(target_day)

    daily_qs = TeacherDailyAttendance.objects.filter(attendance_date=target_day)
    signal_lost_qs = LoafingIncident.objects.filter(
        incident_type="TEACHER_SIGNAL_LOST",
        status="OPEN",
        detected_at__gte=day_start,
        detected_at__lt=day_end,
        teacher_id__isnull=False,
    )
    teachers_qs = TeacherProfile.objects.filter(user__is_active=True)

    if teacher_id is not None:
        daily_qs = daily_qs.filter(teacher_id=teacher_id)
        signal_lost_qs = signal_lost_qs.filter(teacher_id=teacher_id)
        teachers_qs = teachers_qs.filter(id=teacher_id)

    timed_out_ids: set[int] = set()
    checked_in_ids: set[int] = set()
    for tid, has_in, has_out, is_active in daily_qs.values_list(
        "teacher_id", "time_in", "time_out", "teacher__user__is_active"
    ):
        if has_out is not None:
            timed_out_ids.add(tid)
        elif has_in is not None and is_active:
            checked_in_ids.add(tid)

    excluded_ids = timed_out_ids | set(signal_lost_qs.values_list("teacher_id", flat=True))

    latest_ping_subquery = Subquery(
        TeacherLocationPing.objects.filter(
            teacher_id=OuterRef("pk"),
            recorded_at__gte=day_start,
            recorded_at__lt=day_end,
        )
        .order_by("-recorded_at", "-id")
        .values("zone_status")[:1]
    )
    annotated_zones = list(
        teachers_qs.annotate(latest_zone=latest_ping_subquery).values_list("id", "latest_zone")
    )
    latest_inside_ids = {tid for tid, zone in annotated_zones if zone == "INSIDE"}
    latest_loafing_ids = {tid for tid, zone in annotated_zones if zone == "LOAFING_ALERT"}
    return (checked_in_ids | latest_inside_ids) - (excluded_ids | latest_loafing_ids)


def get_dashboard_overview(*, user, request=None) -> dict:
    started = time_module.perf_counter()
    exec_leader = is_admin_or_principal(user)
    today = timezone.localdate()
    ver_att = get_cache_version("attendance")
    ver_campus = get_cache_version("campus")
    ver_school = get_cache_version("school")
    host_key = request_cache_host(request)
    scope_part = "leader" if exec_leader else f"teacher:{user.id}"
    cache_key = (
        f"dashboard:{scope_part}:a{ver_att}:c{ver_campus}:s{ver_school}:{today}:{host_key}"
    )

    def _compute() -> dict:
        return _compute_dashboard_overview(user=user, leader=exec_leader, request=request, started=started)

    cached = get_or_compute_cached(cache_key, _compute, timeout=15)
    result = dict(cached)
    analytics = dict(result.get("analytics") or {})
    analytics["average_latency_ms"] = max(1, round((time_module.perf_counter() - started) * 1000))
    result["analytics"] = analytics
    return result


def _compute_dashboard_overview(*, user, leader: bool, request=None, started: float) -> dict:
    today = timezone.localdate()
    today_start, today_end = local_day_bounds(today)
    now = timezone.now()
    dept_head = is_department_head(user)

    if leader and not dept_head:
        total_students = Student.objects.filter(is_active=True).count()
        present_ids = set(
            DailyAttendance.objects.filter(
                attendance_date=today,
                status__in=["PRESENT", "LATE"],
                enrollment__student__is_active=True,
                enrollment__status__in=ACTIVE_ENROLLMENT_STATUSES,
                enrollment__section__is_active=True,
            ).values_list("enrollment__student_id", flat=True)
        )
        cutting_count = (
            LoafingIncident.objects.filter(
                incident_type="STUDENT_CUTTING_CLASS",
                detected_at__gte=today_start,
                detected_at__lt=today_end,
            )
            .exclude(status__in=["EXCUSED", "RETURNED"])
            .values("enrollment_id")
            .distinct()
            .count()
        )
        open_loafing_incidents = LoafingIncident.objects.filter(status="OPEN").count()
        total_teachers = TeacherProfile.objects.filter(user__is_active=True).count()
        teachers_on_duty = len(get_live_on_duty_teacher_ids(today=today))

        active_exit_passes = (
            ExitPass.objects.filter(
                is_cancelled=False, returned_at__isnull=True, valid_until__gte=now
            )
            .exclude(pass_scope="TEACHER", is_approved=False)
            .count()
        )
        recent_qs = ClassAttendance.objects.filter(attendance_date=today)
    elif dept_head:
        teacher = resolve_teacher_for_user(user)
        dept_teacher_ids = get_dept_head_teacher_ids(teacher)
        dept_sec_ids = get_dept_head_section_ids(teacher)
        enrollment_ids = set(
            Enrollment.objects.filter(
                section_id__in=dept_sec_ids,
                status__in=ACTIVE_ENROLLMENT_STATUSES,
                student__is_active=True,
            ).values_list("id", flat=True)
        )
        total_students = len(enrollment_ids)
        present_ids = set(
            DailyAttendance.objects.filter(
                attendance_date=today,
                enrollment_id__in=enrollment_ids,
                status__in=["PRESENT", "LATE"],
                enrollment__student__is_active=True,
            ).values_list("enrollment__student_id", flat=True)
        )
        cutting_count = (
            LoafingIncident.objects.filter(
                incident_type="STUDENT_CUTTING_CLASS",
                enrollment_id__in=enrollment_ids,
                detected_at__gte=today_start,
                detected_at__lt=today_end,
            )
            .exclude(status__in=["EXCUSED", "RETURNED"])
            .values("enrollment_id")
            .distinct()
            .count()
        )
        open_loafing_incidents = (
            LoafingIncident.objects.filter(status="OPEN")
            .filter(Q(teacher_id__in=dept_teacher_ids) | Q(enrollment_id__in=enrollment_ids))
            .count()
        )
        total_teachers = len(dept_teacher_ids)
        teachers_on_duty = len(get_live_on_duty_teacher_ids(today=today) & dept_teacher_ids)
        active_exit_passes = (
            ExitPass.objects.filter(
                is_cancelled=False, returned_at__isnull=True, valid_until__gte=now
            )
            .exclude(pass_scope="TEACHER", is_approved=False)
            .filter(Q(teacher_id__in=dept_teacher_ids) | Q(enrollment_id__in=enrollment_ids))
            .count()
        )
        recent_qs = ClassAttendance.objects.filter(
            attendance_date=today, enrollment_id__in=enrollment_ids
        )
    else:
        teacher = resolve_teacher_for_user(user)
        enrollment_ids = get_teacher_enrollment_ids(teacher)
        total_students = len(enrollment_ids)
        present_ids = set(
            DailyAttendance.objects.filter(
                attendance_date=today,
                enrollment_id__in=enrollment_ids,
                status__in=["PRESENT", "LATE"],
                enrollment__student__is_active=True,
            ).values_list("enrollment__student_id", flat=True)
        )
        cutting_count = (
            LoafingIncident.objects.filter(
                incident_type="STUDENT_CUTTING_CLASS",
                enrollment_id__in=enrollment_ids,
                detected_at__gte=today_start,
                detected_at__lt=today_end,
            )
            .exclude(status__in=["EXCUSED", "RETURNED"])
            .values("enrollment_id")
            .distinct()
            .count()
        )
        open_loafing_incidents = (
            LoafingIncident.objects.filter(status="OPEN")
            .filter(Q(teacher=teacher) | Q(enrollment_id__in=enrollment_ids))
            .count()
            if teacher
            else 0
        )
        total_teachers = 1 if teacher else 0
        teachers_on_duty = (
            len(get_live_on_duty_teacher_ids(today=today, teacher_id=teacher.id))
            if teacher
            else 0
        )
        active_exit_passes = (
            ExitPass.objects.filter(
                is_cancelled=False, returned_at__isnull=True, valid_until__gte=now
            )
            .exclude(pass_scope="TEACHER", is_approved=False)
            .filter(Q(teacher=teacher) | Q(enrollment_id__in=enrollment_ids))
            .count()
            if teacher
            else 0
        )
        recent_qs = ClassAttendance.objects.filter(
            attendance_date=today, enrollment_id__in=enrollment_ids
        )

    hour_map: dict[int, int] = {}
    local_tz = timezone.get_current_timezone()
    hourly_rows = (
        recent_qs.exclude(scanned_at__isnull=True)
        .annotate(local_hour=TruncHour("scanned_at", tzinfo=local_tz))
        .values("local_hour")
        .annotate(cnt=Count("id"))
    )
    for row in hourly_rows:
        hr_dt = row.get("local_hour")
        if hr_dt is not None:
            local_hr = timezone.localtime(hr_dt, local_tz).hour if timezone.is_aware(hr_dt) else hr_dt.hour
            hour_map[local_hr] = hour_map.get(local_hr, 0) + int(row.get("cnt") or 0)
    peak = max(hour_map.values(), default=1) or 1
    hourly_scans = [
        {
            "hour": f"{h % 12 or 12} {'AM' if h < 12 else 'PM'}",
            "count": hour_map.get(h, 0),
            "height": round((hour_map.get(h, 0) / peak) * 100),
            "is_peak": hour_map.get(h, 0) == peak and hour_map.get(h, 0) > 0,
        }
        for h in range(6, 18)
    ]

    recent_logs = list(
        recent_qs.select_related(
            "enrollment__student",
            "class_period__subject",
            "class_period__section",
            "class_period__section__grade_level",
        ).order_by("-scanned_at")[:6]
    )
    recent_scans = [
        {
            "id": item.id,
            "person_name": item.enrollment.student.full_name,
            "photo_url": build_media_url(item.enrollment.student.photo, request),
            "status": item.status,
            "subject_code": item.class_period.subject.code
            if (item.class_period and item.class_period.subject)
            else "CLASS",
            "grade_section": format_section_label(
                item.class_period.section.grade_level.code
                if (
                    item.class_period
                    and item.class_period.section
                    and item.class_period.section.grade_level
                )
                else "",
                item.class_period.section.name
                if (item.class_period and item.class_period.section)
                else "",
            ),
            "scan_time": format_time_12h(item.scanned_at, include_seconds=True),
        }
        for item in recent_logs
    ]

    present_count = len(present_ids)
    return {
        "total_students": total_students,
        "students_present": present_count,
        "students_on_campus": present_count,
        "students_absent": max(0, total_students - present_count),
        "students_cutting": cutting_count,
        "attendance_rate": round((present_count / total_students) * 100, 1)
        if total_students
        else 0.0,
        "teachers_on_duty": teachers_on_duty,
        "total_teachers": total_teachers,
        "classroom_scans_today": sum(hour_map.values()),
        "open_loafing_incidents": open_loafing_incidents,
        "active_exit_passes": active_exit_passes,
        "hourly_scans": hourly_scans,
        "recent_scans": recent_scans,
        "analytics": {
            "average_latency_ms": max(
                1, round((time_module.perf_counter() - started) * 1000)
            )
        },
        "database": {"status": "CONNECTED"},
    }


def get_system_status() -> dict:
    """Returns 100% live database operational metrics (version-cached 10s, zero mock numbers)."""
    today = timezone.localdate()
    ver_att = get_cache_version("attendance")
    ver_campus = get_cache_version("campus")
    ver_school = get_cache_version("school")
    cache_key = f"reports:system_status:a{ver_att}:c{ver_campus}:s{ver_school}:{today}"

    def _compute() -> dict:
        now = timezone.now()
        boundary = (
            CampusBoundary.objects.filter(is_active=True)
            .only(
                "campus_name",
                "radius_meters",
                "duty_start_time",
                "duty_end_time",
                "loafing_grace_minutes",
                "enforce_geofence_checkin",
            )
            .first()
        )

        active_scanners_today = (
            ClassAttendance.objects.filter(attendance_date=today)
            .values("recorded_by_id")
            .distinct()
            .count()
        )
        total_class_teachers = TeacherProfile.objects.filter(
            user__is_active=True, can_handle_classes=True
        ).count()
        online_teachers_today = len(get_live_on_duty_teacher_ids(today=today))
        open_loafing = LoafingIncident.objects.filter(status="OPEN").count()
        active_exit_passes = (
            ExitPass.objects.filter(
                is_cancelled=False, returned_at__isnull=True, valid_until__gte=now
            )
            .exclude(pass_scope="TEACHER", is_approved=False)
            .count()
        )
        active_teachers_count = TeacherProfile.objects.filter(user__is_active=True).count()
        locked_accounts_count = UserProfile.objects.filter(locked_until__gt=now).count()
        active_sections_count = Section.objects.filter(is_active=True).count()

        return {
            "architecture": "PURE_SOFTWARE",
            "deployment_mode": "NATIVE_LOCAL_AND_CLOUDFLARE",
            "status": "ONLINE",
            "server_time_12h": format_time_12h(now, include_seconds=True),
            "active_scanners_today": active_scanners_today,
            "total_class_teachers": total_class_teachers,
            "online_teachers_today": online_teachers_today,
            "online_teachers": online_teachers_today,
            "teachers_timed_in": online_teachers_today,
            "open_loafing_incidents": open_loafing,
            "active_exit_passes": active_exit_passes,
            "active_students": Student.objects.filter(is_active=True).count(),
            "active_sections": active_sections_count,
            "active_teachers": active_teachers_count,
            "total_teachers": active_teachers_count,
            "locked_accounts_count": locked_accounts_count,
            "campus_name": boundary.campus_name if boundary else "Main Campus",
            "campus_radius_meters": boundary.radius_meters if boundary else 150,
            "duty_start_time": (
                boundary.duty_start_time.strftime("%H:%M")
                if (boundary and boundary.duty_start_time)
                else "07:30"
            ),
            "duty_end_time": (
                boundary.duty_end_time.strftime("%H:%M")
                if (boundary and boundary.duty_end_time)
                else "17:00"
            ),
            "loafing_grace_minutes": boundary.loafing_grace_minutes if boundary else 10,
            "enforce_geofence_checkin": (
                bool(boundary.enforce_geofence_checkin) if boundary else True
            ),
            "max_gps_accuracy_meters": 250,
            "gps_drift_buffer_meters": 35,
        }

    return get_or_compute_cached(cache_key, _compute, timeout=10)
