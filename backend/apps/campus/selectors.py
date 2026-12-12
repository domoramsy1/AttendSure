# AttendSure Backend - Campus Read Queries
# File: D:\AttendSure\backend\apps\campus\selectors.py

# D:\AttendSure\backend\apps\campus\selectors.py
from datetime import timedelta
from django.core.cache import cache
from django.db.models import OuterRef, Q, Subquery
from django.utils import timezone

from apps.accounts.models import AuditLog, TeacherProfile
from apps.accounts.selectors import (
    get_dept_head_section_ids,
    get_dept_head_teacher_ids,
    get_teacher_section_ids,
    resolve_teacher_for_user,
)
from apps.attendance.models import DailyAttendance, ExitPass
from apps.school.models import SchoolSettings
from apps.school.selectors import format_section_label
from apps.students.models import ACTIVE_ENROLLMENT_STATUSES
from common.cache_utils import get_cache_version, get_or_compute_cached, request_cache_host
from common.exceptions import AppError
from common.media import build_media_url
from common.permissions import is_admin_or_principal, is_department_head, is_school_leader
from common.time_utils import (
    format_datetime_12h,
    format_time_12h,
    format_time_range_12h,
    local_day_bounds,
    parse_local_date,
)
from common.validators import parse_positive_int
from .models import (
    CampusBoundary,
    LoafingIncident,
    ManualTimeLogRequest,
    TeacherDailyAttendance,
    TeacherLocationPing,
)

ONLINE_WINDOW_MINUTES = 6  # Covers two 2.5-minute GPS telemetry intervals plus 1-minute jitter buffer
ACTIVE_BOUNDARY_CACHE_KEY = "campus:active_boundary"


def get_active_campus_boundary() -> CampusBoundary:
    def _load():
        boundary = CampusBoundary.objects.filter(is_active=True).order_by("id").first()
        if not boundary:
            boundary = CampusBoundary.objects.order_by("id").first()
        if not boundary:
            boundary = CampusBoundary.objects.create(campus_name="Main Campus")
        return boundary

    return cache.get_or_set(ACTIVE_BOUNDARY_CACHE_KEY, _load, timeout=30)


def get_active_campus_coords() -> tuple[float, float, int, str]:
    boundary = get_active_campus_boundary()
    return (
        float(boundary.center_latitude),
        float(boundary.center_longitude),
        int(boundary.radius_meters),
        boundary.campus_name,
    )


def format_loafing_incident(inc: LoafingIncident) -> dict:
    if inc.teacher_id and inc.teacher:
        person_name = inc.teacher.full_name
        person_code = inc.teacher.employee_id
        person_role = "TEACHER"
    elif inc.enrollment_id and inc.enrollment and inc.enrollment.student:
        person_name = inc.enrollment.student.full_name
        person_code = inc.enrollment.student.lrn
        person_role = "STUDENT"
    else:
        person_name = "Unknown"
        person_code = ""
        person_role = ""

    section_name = ""
    if inc.enrollment_id and inc.enrollment and inc.enrollment.section:
        sec = inc.enrollment.section
        section_name = format_section_label(
            sec.grade_level.name if sec.grade_level else "",
            sec.name,
        )
    elif inc.class_period_id and inc.class_period and inc.class_period.section:
        sec = inc.class_period.section
        section_name = format_section_label(
            sec.grade_level.name if sec.grade_level else "",
            sec.name,
        )

    period_label = ""
    if inc.class_period_id and inc.class_period and inc.class_period.subject:
        time_window = format_time_range_12h(
            inc.class_period.start_time,
            inc.class_period.end_time,
            fallback="",
        )
        period_label = (
            f"{inc.class_period.subject.code} ({time_window})"
            if time_window
            else inc.class_period.subject.code
        )

    local_det = timezone.localtime(inc.detected_at)
    local_res = timezone.localtime(inc.resolved_at) if inc.resolved_at else None

    return {
        "id": inc.id,
        "incident_type": inc.incident_type,
        "status": inc.status,
        "person_role": person_role,
        "person_name": person_name,
        "person_code": person_code,
        "teacher_id": inc.teacher_id,
        "teacher_name": inc.teacher.full_name if inc.teacher_id and inc.teacher else "",
        "enrollment_id": inc.enrollment_id,
        "section_name": section_name,
        "class_period_id": inc.class_period_id,
        "class_period_label": period_label,
        "exit_pass_id": inc.exit_pass_id,
        "pass_number": inc.exit_pass.pass_number if (inc.exit_pass_id and inc.exit_pass) else "",
        "distance_meters": inc.distance_meters,
        "incident_date": str(local_det.date()),
        "detected_at": format_datetime_12h(local_det, include_seconds=True, date_format="%Y-%m-%d"),
        "detected_time": format_time_12h(local_det),
        "resolved_at": (
            format_datetime_12h(local_res, include_seconds=True, date_format="%Y-%m-%d")
            if local_res
            else None
        ),
        "remarks": inc.remarks,
        "reviewed_by_name": (
            (inc.reviewed_by.get_full_name() or inc.reviewed_by.username).strip()
            if inc.reviewed_by
            else ""
        ),
    }


def get_campus_boundary_overview(*, user, request=None) -> dict:
    """
    O(1) SQL-query Campus Overview using Subquery/OuterRef for latest teacher ping.
    Only pings recorded TODAY count toward live Inside/Outside Campus status;
    older pings from previous days show as Off Duty / No Ping Today.
    """
    today = timezone.localdate()
    leader = is_school_leader(user)
    ver_campus = get_cache_version("campus")
    ver_school = get_cache_version("school")
    host_key = request_cache_host(request)
    cache_key = (
        f"campus:overview:v{ver_campus}:s{ver_school}:u{getattr(user, 'id', 0)}"
        f":l{int(leader)}:{today}:{host_key}"
    )
    return get_or_compute_cached(
        cache_key,
        lambda: _compute_campus_boundary_overview(user=user, request=request),
        timeout=10,
    )


def _compute_campus_boundary_overview(*, user, request=None) -> dict:
    now_dt = timezone.now()
    today = timezone.localdate()
    today_start, today_end = local_day_bounds(today)
    online_cutoff = now_dt - timedelta(minutes=ONLINE_WINDOW_MINUTES)

    boundary = get_active_campus_boundary()
    lat = float(boundary.center_latitude)
    lon = float(boundary.center_longitude)
    radius = int(boundary.radius_meters)
    name = boundary.campus_name
    leader = is_school_leader(user)

    latest_ping_subquery = Subquery(
        TeacherLocationPing.objects.filter(teacher_id=OuterRef("pk"))
        .order_by("-recorded_at", "-id")
        .values("id")[:1]
    )

    teachers_qs = (
        TeacherProfile.objects.filter(user__is_active=True)
        .select_related("user", "department", "position")
        .annotate(latest_ping_id=latest_ping_subquery)
        .order_by("user__last_name", "user__first_name")
    )

    dept_head = is_department_head(user)
    own_dh_teacher = resolve_teacher_for_user(user) if dept_head else None
    dept_teacher_ids = get_dept_head_teacher_ids(own_dh_teacher) if dept_head else None
    dept_sec_ids = get_dept_head_section_ids(own_dh_teacher) if dept_head else None

    if not leader:
        teachers_qs = teachers_qs.filter(user_id=user.id)
    elif dept_head:
        teachers_qs = teachers_qs.filter(id__in=dept_teacher_ids or set())

    teachers = list(teachers_qs)
    latest_ping_ids = [t.latest_ping_id for t in teachers if t.latest_ping_id]

    latest_pings_by_id: dict[int, TeacherLocationPing] = (
        {
            p.id: p
            for p in TeacherLocationPing.objects.filter(id__in=latest_ping_ids).select_related("boundary")
        }
        if latest_ping_ids
        else {}
    )

    clocked_in_today_ids = set(
        TeacherDailyAttendance.objects.filter(
            attendance_date=today,
            time_in__isnull=False,
            time_out__isnull=True,
        ).values_list("teacher_id", flat=True)
    )
    timed_out_today_ids = set(
        TeacherDailyAttendance.objects.filter(
            attendance_date=today,
            time_out__isnull=False,
        ).values_list("teacher_id", flat=True)
    )
    signal_lost_today_ids = set(
        LoafingIncident.objects.filter(
            incident_type="TEACHER_SIGNAL_LOST",
            status="OPEN",
            detected_at__gte=today_start,
            detected_at__lt=today_end,
            teacher_id__isnull=False,
        ).values_list("teacher_id", flat=True)
    )

    incidents_qs = (
        LoafingIncident.objects.filter(detected_at__gte=today_start, detected_at__lt=today_end)
        .select_related(
            "teacher",
            "teacher__user",
            "enrollment",
            "enrollment__student",
            "enrollment__section",
            "enrollment__section__grade_level",
            "class_period",
            "class_period__subject",
            "class_period__section",
            "class_period__section__grade_level",
            "exit_pass",
            "trigger_ping",
            "trigger_ping__boundary",
            "reviewed_by",
        )
        .order_by("-detected_at")
    )
    if not leader:
        own_teacher = teachers[0] if teachers else None
        if own_teacher:
            scope_q = Q(teacher=own_teacher)
            if own_teacher.can_handle_classes:
                scope_q = scope_q | Q(enrollment__section_id__in=get_teacher_section_ids(own_teacher))
            incidents_qs = incidents_qs.filter(scope_q)
        else:
            incidents_qs = incidents_qs.none()
    elif dept_head:
        incidents_qs = incidents_qs.filter(
            Q(teacher_id__in=dept_teacher_ids or set())
            | Q(enrollment__section_id__in=dept_sec_ids or set())
        )

    incidents_list = [format_loafing_incident(inc) for inc in incidents_qs[:100]]

    teacher_list: list[dict] = []
    online_count = 0
    verified_inside_count = 0
    outside_count = 0

    for t in teachers:
        latest = latest_pings_by_id.get(t.latest_ping_id) if t.latest_ping_id else None
        local_seen = timezone.localtime(latest.recorded_at) if latest else None
        ping_is_today = bool(local_seen and local_seen.date() == today)
        has_timed_out_today = t.id in timed_out_today_ids
        is_clocked_in = t.id in clocked_in_today_ids and not has_timed_out_today
        is_online = bool(latest and latest.recorded_at >= online_cutoff and not has_timed_out_today)
        has_signal_lost = bool(
            is_clocked_in and not is_online and t.id in signal_lost_today_ids
        )

        inside = bool(
            ping_is_today
            and latest
            and not has_timed_out_today
            and not has_signal_lost
            and latest.zone_status != "OFF_DUTY"
            and latest.is_inside
        )
        dist = latest.distance_meters if (ping_is_today and latest) else None
        acc = latest.accuracy_meters if (ping_is_today and latest) else None
        ping_lat = float(latest.latitude) if (ping_is_today and latest) else None
        ping_lon = float(latest.longitude) if (ping_is_today and latest) else None

        if is_online:
            online_count += 1
        if ping_is_today and latest and not has_timed_out_today and not has_signal_lost:
            if inside:
                verified_inside_count += 1
            else:
                outside_count += 1

        if has_signal_lost:
            zone_status = "SIGNAL_LOST"
            row_status = "SIGNAL_LOST"
        elif not ping_is_today or not latest or has_timed_out_today:
            zone_status = "OFF_DUTY"
            row_status = "OFFLINE"
        elif inside:
            zone_status = "INSIDE"
            row_status = "VERIFIED_INSIDE"
        elif latest.zone_status == "AUTHORIZED_OUTSIDE":
            zone_status = "AUTHORIZED_OUTSIDE"
            row_status = "AUTHORIZED_LEAVE"
        elif latest.zone_status == "LOAFING_ALERT":
            zone_status = "LOAFING_ALERT"
            row_status = "PERIMETER_BREACH"
        else:
            zone_status = "OFF_DUTY"
            row_status = "AWAY_OFF_DUTY" if is_online else "OFFLINE"

        if local_seen:
            last_seen_str = (
                format_time_12h(local_seen, include_seconds=True)
                if ping_is_today
                else format_datetime_12h(local_seen, date_format="%b %d,", zero_pad_hour=True)
            )
        else:
            last_seen_str = "No ping yet"

        teacher_list.append(
            {
                "id": t.id,
                "teacher_id": t.id,
                "user_id": t.user_id,
                "employee_id": t.employee_id,
                "full_name": t.full_name,
                "teacher_name": t.full_name,
                "department": t.department_name,
                "position": t.position_title,
                "photo_url": build_media_url(t.photo, request),
                "is_online": is_online,
                "is_clocked_in": is_clocked_in,
                "has_timed_out": has_timed_out_today,
                "has_signal_lost": has_signal_lost,
                "zone_status": zone_status,
                "status": row_status,
                "is_inside": inside,
                "is_inside_geofence": inside,
                "distance_meters": dist,
                "distance": dist,
                "accuracy_meters": acc,
                "latitude": ping_lat,
                "longitude": ping_lon,
                "last_seen": last_seen_str,
                "recorded_at": (
                    format_time_12h(local_seen, include_seconds=True)
                    if (ping_is_today and local_seen)
                    else None
                ),
                "bound_device_id": t.bound_device_id,
                "has_bound_device": bool(t.bound_device_id),
                "is_device_bound": bool(t.bound_device_id),
                "device_model": t.device_model or "",
                "battery_percent": latest.battery_percent if (ping_is_today and latest) else None,
                "is_charging": latest.is_charging if (ping_is_today and latest) else None,
                "is_low_power_mode": latest.is_low_power_mode if (ping_is_today and latest) else None,
                "network_type": latest.network_type if (ping_is_today and latest) else "UNKNOWN",
                "is_gps_enabled": latest.is_gps_enabled if (ping_is_today and latest) else None,
                "app_state": latest.app_state if (ping_is_today and latest) else "UNKNOWN",
                "ping_source": latest.ping_source if (ping_is_today and latest) else None,
            }
        )

    offline_count = max(len(teachers) - online_count, 0)

    return {
        "today_date": str(today),
        "campus_name": name,
        "name": name,
        "latitude": lat,
        "longitude": lon,
        "center_latitude": lat,
        "center_longitude": lon,
        "radius_meters": radius,
        "geofence_radius_meters": radius,
        "loafing_grace_minutes": boundary.loafing_grace_minutes,
        "duty_start_time": str(boundary.duty_start_time)[:5],
        "duty_end_time": str(boundary.duty_end_time)[:5],
        "duty_start_time_display": format_time_12h(boundary.duty_start_time),
        "duty_end_time_display": format_time_12h(boundary.duty_end_time),
        "enforce_geofence_checkin": boundary.enforce_geofence_checkin,
        "is_active": boundary.is_active,
        "inside_count": verified_inside_count,
        "verified_inside": verified_inside_count,
        "outside_count": outside_count,
        "online_users_count": online_count,
        "offline_users_count": offline_count,
        "incidents_today": len(incidents_list),
        "open_incidents_count": sum(1 for i in incidents_list if i["status"] == "OPEN"),
        "teacher_list": teacher_list,
        "recent_breaches": incidents_list,
        "loafing_incidents": incidents_list,
    }


def get_campus_audit_history(*, user, request=None) -> dict:
    today = timezone.localdate()
    leader = is_school_leader(user)
    admin_or_principal = is_admin_or_principal(user)
    q_date_from = str(request.query_params.get("date_from") or "").strip() if request else ""
    q_date_to = str(request.query_params.get("date_to") or "").strip() if request else ""
    q_teacher_id = str(request.query_params.get("teacher_id") or "").strip() if request else ""
    q_status = str(request.query_params.get("status") or "").strip().upper() if request else ""

    cache_key = (
        f"campus:audit_history:vc{get_cache_version('campus')}"
        f":vs{get_cache_version('school')}:vacc{get_cache_version('accounts')}"
        f":u{getattr(user, 'id', 0)}:ldr{int(leader)}:ap{int(admin_or_principal)}"
        f":df{q_date_from}:dt{q_date_to}:t{q_teacher_id}:st{q_status}:{today}"
    )

    return get_or_compute_cached(
        cache_key,
        lambda: _compute_campus_audit_history(
            user=user,
            request=request,
            today=today,
            leader=leader,
        ),
        timeout=60,
    )


def _compute_campus_audit_history(*, user, request, today, leader: bool) -> dict:
    pings_qs = TeacherLocationPing.objects.select_related("teacher", "teacher__user", "boundary").order_by(
        "-recorded_at"
    )
    incidents_qs = LoafingIncident.objects.select_related(
        "teacher",
        "teacher__user",
        "enrollment",
        "enrollment__student",
        "enrollment__section",
        "enrollment__section__grade_level",
        "class_period",
        "class_period__subject",
        "class_period__section",
        "class_period__section__grade_level",
        "exit_pass",
        "trigger_ping",
        "trigger_ping__boundary",
        "reviewed_by",
    ).order_by("-detected_at")

    tracked_tables = {
        CampusBoundary._meta.db_table,
        SchoolSettings._meta.db_table,
        TeacherLocationPing._meta.db_table,
        LoafingIncident._meta.db_table,
    }
    audit_qs = (
        AuditLog.objects.select_related("performed_by")
        .filter(table_name__in=tracked_tables)
        .order_by("-created_at")
    )

    if not leader:
        own_teacher = resolve_teacher_for_user(user)
        pings_qs = pings_qs.filter(teacher=own_teacher) if own_teacher else pings_qs.none()
        if own_teacher:
            scope_q = Q(teacher=own_teacher)
            if own_teacher.can_handle_classes:
                scope_q = scope_q | Q(enrollment__section_id__in=get_teacher_section_ids(own_teacher))
            incidents_qs = incidents_qs.filter(scope_q)
        else:
            incidents_qs = incidents_qs.none()
    elif is_department_head(user):
        own_teacher = resolve_teacher_for_user(user)
        dh_t_ids = get_dept_head_teacher_ids(own_teacher)
        dh_s_ids = get_dept_head_section_ids(own_teacher)
        pings_qs = pings_qs.filter(teacher_id__in=dh_t_ids)
        incidents_qs = incidents_qs.filter(
            Q(teacher_id__in=dh_t_ids) | Q(enrollment__section_id__in=dh_s_ids)
        )

    if not is_admin_or_principal(user):
        audit_qs = audit_qs.filter(performed_by=user)

    if request:
        date_from = request.query_params.get("date_from")
        date_to = request.query_params.get("date_to")
        if date_from:
            parsed_from = parse_local_date(date_from)
            if parsed_from is not None:
                from_start, _ = local_day_bounds(parsed_from)
                pings_qs = pings_qs.filter(recorded_at__gte=from_start)
                incidents_qs = incidents_qs.filter(detected_at__gte=from_start)
            else:
                pings_qs = pings_qs.none()
                incidents_qs = incidents_qs.none()
        if date_to:
            parsed_to = parse_local_date(date_to)
            if parsed_to is not None:
                _, to_end = local_day_bounds(parsed_to)
                pings_qs = pings_qs.filter(recorded_at__lt=to_end)
                incidents_qs = incidents_qs.filter(detected_at__lt=to_end)
            else:
                pings_qs = pings_qs.none()
                incidents_qs = incidents_qs.none()
        teacher_id = str(request.query_params.get("teacher_id") or "").strip()
        if teacher_id:
            parsed_teacher_id = parse_positive_int(teacher_id)
            if parsed_teacher_id is not None:
                pings_qs = pings_qs.filter(teacher_id=parsed_teacher_id)
                incidents_qs = incidents_qs.filter(teacher_id=parsed_teacher_id)
            else:
                pings_qs = pings_qs.none()
                incidents_qs = incidents_qs.none()
        st_filter = str(request.query_params.get("status") or "").upper()
        if st_filter == "INSIDE":
            pings_qs = pings_qs.filter(zone_status="INSIDE")
        elif st_filter == "OUTSIDE":
            pings_qs = pings_qs.exclude(zone_status="INSIDE")

    zone_labels = {
        "INSIDE": "On Campus",
        "AUTHORIZED_OUTSIDE": "Official Exit Pass",
        "LOAFING_ALERT": "Teacher Loafing Alert",
        "OFF_DUTY": "Off Duty",
    }
    records = []
    for p in pings_qs[:150]:
        local_rec = timezone.localtime(p.recorded_at)
        dist = p.distance_meters
        dist_label = (
            f"{dist / 1000:.2f} km"
            if (dist is not None and dist >= 1000)
            else f"{round(dist)}m" if dist is not None else "—"
        )
        readable_zone = zone_labels.get(p.zone_status, p.zone_status.replace("_", " ").title())
        records.append(
            {
                "id": f"ping-{p.id}",
                "teacher_id": p.teacher_id,
                "teacher_name": p.teacher.full_name,
                "employee_id": p.teacher.employee_id,
                "category": "PING",
                "action": p.zone_status,
                "status": p.zone_status,
                "is_inside": p.is_inside,
                "is_inside_geofence": p.is_inside,
                "latitude": float(p.latitude),
                "longitude": float(p.longitude),
                "distance_meters": dist,
                "distance": dist,
                "accuracy_meters": p.accuracy_meters,
                "device_id": p.device_id,
                "timestamp": format_datetime_12h(local_rec, include_seconds=True, date_format="%Y-%m-%d"),
                "date_only": str(local_rec.date()),
                "time_only": format_time_12h(local_rec, include_seconds=True),
                "details": f"{readable_zone} ({dist_label} from school center)",
            }
        )

    incidents_data = [format_loafing_incident(inc) for inc in incidents_qs[:100]]
    audit_logs = [
        {
            "id": f"audit-{item.id}",
            "record_id": item.id,
            "category": "AUDIT",
            "user": (item.performed_by.get_full_name() or item.performed_by.username)
            if item.performed_by
            else "System",
            "action": item.action,
            "table_name": item.table_name,
            "ip_address": item.client_ip or "",
            "timestamp": format_datetime_12h(item.created_at, include_seconds=True, date_format="%Y-%m-%d"),
        }
        for item in audit_qs[:60]
    ]

    return {
        "ok": True,
        "count": len(records),
        "records": records,
        "results": records,
        "loafing_incidents": incidents_data,
        "audit_logs": audit_logs,
        "today": str(today),
    }


def get_loafing_incidents_queryset(
    *,
    user,
    incident_type: str = "",
    status_filter: str = "",
    date_str: str = "",
    date_from: str = "",
    date_to: str = "",
):
    qs = LoafingIncident.objects.select_related(
        "teacher",
        "teacher__user",
        "enrollment",
        "enrollment__student",
        "enrollment__section",
        "enrollment__section__grade_level",
        "class_period",
        "class_period__subject",
        "class_period__section",
        "class_period__section__grade_level",
        "exit_pass",
        "trigger_ping",
        "trigger_ping__boundary",
        "reviewed_by",
    ).order_by("-detected_at")

    if not is_admin_or_principal(user):
        own_teacher = resolve_teacher_for_user(user)
        if not own_teacher:
            return qs.none()
        if is_department_head(user):
            dh_t_ids = get_dept_head_teacher_ids(own_teacher)
            dh_s_ids = get_dept_head_section_ids(own_teacher)
            qs = qs.filter(Q(teacher_id__in=dh_t_ids) | Q(enrollment__section_id__in=dh_s_ids))
        else:
            scope_q = Q(teacher=own_teacher)
            if own_teacher.can_handle_classes:
                scope_q = scope_q | Q(enrollment__section_id__in=get_teacher_section_ids(own_teacher))
            qs = qs.filter(scope_q)

    if incident_type and incident_type.upper() != "ALL":
        qs = qs.filter(incident_type=incident_type.upper())
    if status_filter and status_filter.upper() != "ALL":
        qs = qs.filter(status=status_filter.upper())
    if date_str:
        parsed_day = parse_local_date(date_str)
        if parsed_day is not None:
            day_start, day_end = local_day_bounds(parsed_day)
            qs = qs.filter(detected_at__gte=day_start, detected_at__lt=day_end)
        else:
            return qs.none()
    if date_from:
        parsed_from = parse_local_date(date_from)
        if parsed_from is not None:
            from_start, _ = local_day_bounds(parsed_from)
            qs = qs.filter(detected_at__gte=from_start)
        else:
            return qs.none()
    if date_to:
        parsed_to = parse_local_date(date_to)
        if parsed_to is not None:
            _, to_end = local_day_bounds(parsed_to)
            qs = qs.filter(detected_at__lt=to_end)
        else:
            return qs.none()
    return qs


def get_emergency_roll_call(*, user=None, request=None) -> dict:
    allowed_section_ids: set[int] | None = None
    allowed_teacher_ids: set[int] | None = None
    if user is not None and not is_admin_or_principal(user):
        own_teacher = resolve_teacher_for_user(user)
        if is_department_head(user):
            allowed_section_ids = get_dept_head_section_ids(own_teacher)
            allowed_teacher_ids = get_dept_head_teacher_ids(own_teacher)
        else:
            if not own_teacher or not own_teacher.can_handle_classes:
                raise AppError(
                    "FORBIDDEN",
                    "Emergency Roll Call is only available to school leaders and classroom teachers.",
                    403,
                )
            allowed_section_ids = get_teacher_section_ids(own_teacher)
            allowed_teacher_ids = {own_teacher.id}

    today = timezone.localdate()
    today_start, today_end = local_day_bounds(today)
    now = timezone.now()

    # Include any unreturned pass already issued today (including expired unreturned passes,
    # since the student has left campus and has not returned yet) while excluding future passes.
    departed_enr_ids = set(
        ExitPass.objects.filter(
            pass_scope="STUDENT",
            is_cancelled=False,
            returned_at__isnull=True,
            issued_at__gte=today_start,
            issued_at__lte=now,
        ).values_list("enrollment_id", flat=True)
    )

    present_qs = (
        DailyAttendance.objects.filter(
            attendance_date=today,
            status__in=["PRESENT", "LATE"],
            enrollment__student__is_active=True,
            enrollment__status__in=ACTIVE_ENROLLMENT_STATUSES,
            enrollment__section__is_active=True,
        )
        .exclude(enrollment_id__in=departed_enr_ids)
        .select_related(
            "enrollment",
            "enrollment__student",
            "enrollment__section",
            "enrollment__section__grade_level",
        )
    )
    if allowed_section_ids is not None:
        present_qs = present_qs.filter(enrollment__section_id__in=allowed_section_ids)
    present_rows = list(present_qs)

    students = []
    for row in present_rows:
        st = row.enrollment.student
        sec = row.enrollment.section
        students.append(
            {
                "student_id": st.id,
                "enrollment_id": row.enrollment_id,
                "lrn": st.lrn,
                "full_name": st.full_name,
                "section": format_section_label(
                    sec.grade_level.name if (sec and sec.grade_level) else "",
                    sec.name if sec else "",
                ),
                "guardian_contact": st.guardian_contact,
                "photo_url": build_media_url(st.photo, request),
            }
        )
    students.sort(key=lambda item: (item["section"], item["full_name"]))

    timed_out_teacher_ids = set(
        TeacherDailyAttendance.objects.filter(
            attendance_date=today,
            time_out__isnull=False,
        ).values_list("teacher_id", flat=True)
    )
    clocked_in_teacher_ids = set(
        TeacherDailyAttendance.objects.filter(
            attendance_date=today,
            time_in__isnull=False,
            time_out__isnull=True,
        ).values_list("teacher_id", flat=True)
    )
    departed_teacher_ids = set(
        ExitPass.objects.filter(
            pass_scope="TEACHER",
            is_approved=True,
            is_cancelled=False,
            returned_at__isnull=True,
            issued_at__lte=now,
            valid_until__gte=today_start,
        ).values_list("teacher_id", flat=True)
    )
    latest_ping_subquery = Subquery(
        TeacherLocationPing.objects.filter(
            teacher_id=OuterRef("pk"),
            recorded_at__gte=today_start,
            recorded_at__lt=today_end,
        )
        .order_by("-recorded_at", "-id")
        .values("zone_status")[:1]
    )
    teachers_inside_qs = (
        TeacherProfile.objects.filter(user__is_active=True)
        .exclude(id__in=timed_out_teacher_ids | departed_teacher_ids)
        .select_related("user", "department")
        .annotate(latest_zone=latest_ping_subquery)
        .filter(
            Q(latest_zone="INSIDE")
            | (
                Q(id__in=clocked_in_teacher_ids)
                & (Q(latest_zone__isnull=True) | ~Q(latest_zone__in=["AUTHORIZED_OUTSIDE", "LOAFING_ALERT"]))
            )
        )
        .order_by("user__last_name", "user__first_name")
    )
    if allowed_teacher_ids is not None:
        teachers_inside_qs = teachers_inside_qs.filter(id__in=allowed_teacher_ids)
    teachers_inside = list(teachers_inside_qs)

    teachers_payload = [
        {
            "teacher_id": t.id,
            "employee_id": t.employee_id,
            "full_name": t.full_name,
            "department": t.department_name,
        }
        for t in teachers_inside
    ]

    return {
        "timestamp": format_datetime_12h(timezone.localtime(), include_seconds=True, date_format="%Y-%m-%d"),
        "total_people_on_campus": len(students) + len(teachers_payload),
        "students_count": len(students),
        "teachers_count": len(teachers_payload),
        "students": students,
        "teachers": teachers_payload,
    }


def get_manual_time_logs_queryset(
    *,
    user,
    status_filter: str = "",
    teacher_id: int | None = None,
    month: int | None = None,
    year: int | None = None,
):
    qs = ManualTimeLogRequest.objects.select_related(
        "teacher",
        "teacher__user",
        "teacher__department",
        "submitted_by",
        "reviewed_by",
    ).order_by("-created_at", "-id")

    if not is_admin_or_principal(user):
        own_teacher = resolve_teacher_for_user(user)
        if not own_teacher:
            return qs.none()
        if is_department_head(user):
            dh_t_ids = get_dept_head_teacher_ids(own_teacher)
            qs = qs.filter(teacher_id__in=dh_t_ids)
            if teacher_id:
                qs = qs.filter(teacher_id=teacher_id)
        else:
            qs = qs.filter(teacher=own_teacher)
    elif teacher_id:
        qs = qs.filter(teacher_id=teacher_id)

    clean_status = str(status_filter or "").strip().upper()
    if clean_status in ("PENDING", "APPROVED", "REJECTED"):
        qs = qs.filter(status=clean_status)

    if year and 1 <= int(year) <= 9999:
        qs = qs.filter(attendance_date__year=int(year))
    if month and 1 <= int(month) <= 12:
        qs = qs.filter(attendance_date__month=int(month))

    return qs


_UNSET = object()


def format_manual_time_log(req: ManualTimeLogRequest, *, viewer=None, own_teacher=_UNSET) -> dict:
    reviewer_name = ""
    if req.reviewed_by_id and req.reviewed_by:
        reviewer_name = req.reviewed_by.get_full_name() or req.reviewed_by.username
    submitter_name = ""
    if req.submitted_by_id and req.submitted_by:
        submitter_name = req.submitted_by.get_full_name() or req.submitted_by.username

    is_leader = bool(viewer and is_school_leader(viewer))
    can_review = bool(
        req.status == "PENDING"
        and is_leader
        and (getattr(viewer, "is_superuser", False) or req.teacher.user_id != getattr(viewer, "id", None))
    )
    resolved_own_teacher = (
        (resolve_teacher_for_user(viewer) if viewer else None)
        if own_teacher is _UNSET
        else own_teacher
    )
    is_owner = bool(
        viewer
        and (
            (resolved_own_teacher and resolved_own_teacher.id == req.teacher_id)
            or req.submitted_by_id == getattr(viewer, "id", None)
        )
    )
    can_cancel = bool(req.status == "PENDING" and is_owner)

    return {
        "id": req.id,
        "teacher_id": req.teacher_id,
        "teacher_name": req.teacher.full_name,
        "employee_id": req.teacher.employee_id,
        "department": req.teacher.department_name,
        "attendance_date": str(req.attendance_date),
        "time_in": req.time_in.strftime("%H:%M") if req.time_in else "",
        "time_out": req.time_out.strftime("%H:%M") if req.time_out else "",
        "time_in_display": format_time_12h(req.time_in) if req.time_in else "",
        "time_out_display": format_time_12h(req.time_out) if req.time_out else "",
        "reason": req.reason,
        "status": req.status,
        "status_label": req.get_status_display(),
        "submitted_by_name": submitter_name,
        "reviewed_by_name": reviewer_name,
        "review_remarks": req.review_remarks or "",
        "created_at": format_datetime_12h(req.created_at),
        "reviewed_at": format_datetime_12h(req.reviewed_at) if req.reviewed_at else "",
        "can_review": can_review,
        "can_cancel": can_cancel,
    }
