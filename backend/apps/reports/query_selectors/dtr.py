# AttendSure Backend - Monthly CSC Form 48 (DTR) Read Selectors
# File: D:\AttendSure\backend\apps\reports\query_selectors\dtr.py

import calendar
from datetime import date, datetime, time, timedelta

from django.db.models import Count, Q
from django.utils import timezone

from apps.accounts.models import TeacherProfile
from apps.accounts.selectors import get_dept_head_teacher_ids, resolve_teacher_for_user
from apps.attendance.models import ExitPass
from apps.campus.models import (
    CampusBoundary,
    LoafingIncident,
    ManualTimeLogRequest,
    MonthlyTimeRecord,
    TeacherDailyAttendance,
    TeacherLocationPing,
)
from apps.school.models import SchoolHoliday
from apps.school.selectors import get_school_metadata
from common.cache_utils import get_cache_version, get_or_compute_cached, request_cache_host
from common.exceptions import AppError
from common.permissions import (
    get_user_role,
    is_admin_or_principal,
    is_department_head,
    is_school_leader,
)
from common.time_utils import format_time_12h, local_month_bounds


def format_default_dtr_regular_hours(
    duty_start: time | None = None,
    duty_end: time | None = None,
) -> str:
    """Builds the default CSC Form 48 Official Working Hours label from active campus duty hours."""
    if duty_start is None or duty_end is None:
        active_boundary = (
            CampusBoundary.objects.filter(is_active=True)
            .only("duty_start_time", "duty_end_time")
            .first()
        )
        duty_start = duty_start or (active_boundary.duty_start_time if active_boundary else time(7, 30))
        duty_end = duty_end or (active_boundary.duty_end_time if active_boundary else time(17, 0))
    if duty_start and duty_end:
        if duty_start < time(12, 0) and duty_end > time(13, 0):
            return (
                f"{format_time_12h(duty_start)} - 12:00 PM / "
                f"1:00 PM - {format_time_12h(duty_end)}"
            )
        return f"{format_time_12h(duty_start)} - {format_time_12h(duty_end)}"
    return "7:30 AM - 12:00 PM / 1:00 PM - 5:00 PM"


def get_monthly_dtr_data(
    *,
    user,
    month: int,
    year: int,
    teacher_id: int | None = None,
    list_only: bool = False,
    request=None,
) -> dict:
    """Computes Civil Service Form 48 rows from real database check-in logs, GPS pings, and loafing incidents."""
    safe_month = max(1, min(12, int(month)))
    safe_year = int(year)
    today = timezone.localdate()
    ver_dtr = get_cache_version("dtr")
    ver_campus = get_cache_version("campus")
    ver_school = get_cache_version("school")
    host_key = request_cache_host(request)
    cache_key = (
        f"rep:dtr:v{ver_dtr}:c{ver_campus}:s{ver_school}:u{getattr(user, 'id', 0)}"
        f":t{teacher_id or 0}:m{safe_month}:y{safe_year}:l{int(list_only)}:{today}:{host_key}"
    )
    return get_or_compute_cached(
        cache_key,
        lambda: _compute_monthly_dtr_data(
            user=user,
            month=safe_month,
            year=safe_year,
            teacher_id=teacher_id,
            list_only=list_only,
            request=request,
        ),
        timeout=15,
    )


def _compute_monthly_dtr_data(
    *,
    user,
    month: int,
    year: int,
    teacher_id: int | None = None,
    list_only: bool = False,
    request=None,
) -> dict:
    month = max(1, min(12, int(month)))
    year = int(year)
    role = get_user_role(user)
    leader = is_school_leader(user)
    exec_leader = is_admin_or_principal(user)
    dept_head = is_department_head(user)
    own_teacher = resolve_teacher_for_user(user)
    dept_teacher_ids = get_dept_head_teacher_ids(own_teacher) if (dept_head and own_teacher) else None

    if list_only and not teacher_id:
        if exec_leader:
            teacher_list = list(
                TeacherProfile.objects.filter(user__is_active=True)
                .select_related("user", "department", "position")
                .order_by("user__last_name", "user__first_name")
            )
        elif dept_head and dept_teacher_ids is not None:
            teacher_list = list(
                TeacherProfile.objects.filter(user__is_active=True, id__in=dept_teacher_ids)
                .select_related("user", "department", "position")
                .order_by("user__last_name", "user__first_name")
            )
        else:
            teacher_list = [own_teacher] if own_teacher else []
        t_ids = [t.id for t in teacher_list]

        daily_counts = dict(
            TeacherDailyAttendance.objects.filter(
                Q(time_in__isnull=False) | Q(time_out__isnull=False),
                teacher_id__in=t_ids,
                attendance_date__year=year,
                attendance_date__month=month,
            )
            .values("teacher_id")
            .annotate(days=Count("attendance_date", distinct=True))
            .values_list("teacher_id", "days")
        )
        existing_dtrs = {
            d.teacher_id: d
            for d in MonthlyTimeRecord.objects.filter(
                teacher_id__in=t_ids, month=month, year=year
            )
        }
        return {
            "month": calendar.month_name[month],
            "month_number": month,
            "year": year,
            "records": [
                {
                    "id": existing_dtrs[t.id].id if t.id in existing_dtrs else t.id,
                    "teacher_id": t.id,
                    "employee_id": t.employee_id,
                    "teacher_name": t.full_name,
                    "position": t.position_title,
                    "department": t.department_name,
                    "month": month,
                    "year": year,
                    "days_present": daily_counts.get(t.id, 0),
                    "is_submitted": bool(
                        t.id in existing_dtrs and existing_dtrs[t.id].is_submitted
                    ),
                    "is_dept_head_approved": bool(
                        t.id in existing_dtrs
                        and existing_dtrs[t.id].is_dept_head_approved
                    ),
                }
                for t in teacher_list
            ],
        }

    if teacher_id:
        if not leader and (not own_teacher or own_teacher.id != teacher_id):
            raise AppError(
                "FORBIDDEN", "You can only view your own Daily Time Record.", 403
            )
        if dept_head and (dept_teacher_ids is None or teacher_id not in dept_teacher_ids):
            raise AppError(
                "FORBIDDEN",
                "You can only view Daily Time Records for teachers in your own department.",
                403,
            )
        teacher = (
            TeacherProfile.objects.select_related("user", "department", "position")
            .filter(id=teacher_id)
            .first()
        )
    else:
        teacher = own_teacher or (
            TeacherProfile.objects.select_related("user", "department", "position")
            .filter(user__is_active=True)
            .order_by("user__last_name", "user__first_name")
            .first()
            if leader
            else None
        )

    if not teacher:
        raise AppError(
            "TEACHER_NOT_FOUND", "No teacher profile is linked to this account.", 404
        )

    dtr = MonthlyTimeRecord.objects.filter(
        teacher=teacher, month=month, year=year
    ).first()

    _, num_days = calendar.monthrange(year, month)
    daily_by_day: dict[int, TeacherDailyAttendance] = {}
    pings_by_day: dict[int, list[datetime]] = {}
    verified_days: set[int] = set()

    for daily in (
        TeacherDailyAttendance.objects.filter(
            teacher=teacher,
            attendance_date__year=year,
            attendance_date__month=month,
        )
        .select_related("boundary")
    ):
        day_num = daily.attendance_date.day
        daily_by_day[day_num] = daily
        if daily.time_in or daily.time_out:
            verified_days.add(day_num)

    month_start_dt, month_end_dt = local_month_bounds(year, month)

    if verified_days:
        for ping in TeacherLocationPing.objects.filter(
            teacher=teacher,
            recorded_at__gte=month_start_dt,
            recorded_at__lt=month_end_dt,
            zone_status="INSIDE",
        ).order_by("recorded_at"):
            local_dt = timezone.localtime(ping.recorded_at)
            if local_dt.day in verified_days:
                pings_by_day.setdefault(local_dt.day, []).append(local_dt)

    for day_list in pings_by_day.values():
        day_list.sort()

    active_boundary = (
        CampusBoundary.objects.filter(is_active=True)
        .only("duty_start_time", "duty_end_time", "loafing_grace_minutes")
        .first()
    )
    default_duty_start = active_boundary.duty_start_time if active_boundary else time(7, 30)
    default_duty_end = active_boundary.duty_end_time if active_boundary else time(17, 0)
    default_grace_minutes = (
        max(0, int(active_boundary.loafing_grace_minutes or 0))
        if active_boundary
        else 0
    )
    current_tz = timezone.get_current_timezone()

    holiday_dates = set(
        SchoolHoliday.objects.filter(
            holiday_date__range=(date(year, month, 1), date(year, month, num_days))
        ).values_list("holiday_date", flat=True)
    )

    today_local = timezone.localdate()
    if year == today_local.year and month == today_local.month:
        today_att_rec = daily_by_day.get(today_local.day)
    else:
        today_att_rec = (
            TeacherDailyAttendance.objects.filter(
                teacher=teacher,
                attendance_date=today_local,
            )
            .only("time_in", "time_out")
            .first()
        )
    is_clocked_in_today = bool(
        today_att_rec and today_att_rec.time_in and not today_att_rec.time_out
    )
    has_timed_out_today = bool(today_att_rec and today_att_rec.time_out)

    incidents_by_day: dict[int, list[LoafingIncident]] = {}
    for inc in LoafingIncident.objects.filter(
        teacher=teacher,
        detected_at__gte=month_start_dt,
        detected_at__lt=month_end_dt,
    ).order_by("-detected_at"):
        inc_day = timezone.localtime(inc.detected_at).day
        incidents_by_day.setdefault(inc_day, []).append(inc)

    approved_teacher_passes: list[tuple[datetime, datetime]] = []
    for ep in ExitPass.objects.filter(
        pass_scope="TEACHER",
        teacher=teacher,
        is_approved=True,
        is_cancelled=False,
        issued_at__lt=month_end_dt,
        valid_until__gte=month_start_dt,
    ).only("issued_at", "valid_until", "returned_at"):
        pass_start_dt = timezone.localtime(ep.issued_at)
        pass_end_raw = (
            ep.returned_at
            if (ep.returned_at and ep.returned_at < ep.valid_until)
            else ep.valid_until
        )
        pass_end_dt = timezone.localtime(pass_end_raw)
        if pass_end_dt > pass_start_dt:
            approved_teacher_passes.append((pass_start_dt, pass_end_dt))

    rows = []
    days_present = 0
    complete_days = 0
    incomplete_days: list[int] = []
    total_undertime_mins_sum = 0

    for day_num in range(1, 32):
        if day_num > num_days:
            rows.append(
                {
                    "day": day_num,
                    "date_str": "",
                    "day_of_week": "",
                    "is_weekend": False,
                    "am_arrival": "",
                    "am_departure": "",
                    "pm_arrival": "",
                    "pm_departure": "",
                    "undertime_hours": "",
                    "undertime_minutes": "",
                    "status": "OUT_OF_MONTH",
                    "is_loafing": False,
                    "loafing_excused": False,
                    "loafing_remarks": "",
                }
            )
            continue

        dt_obj = date(year, month, day_num)
        is_weekend = dt_obj.weekday() >= 5
        is_holiday = dt_obj in holiday_dates
        daily_rec = daily_by_day.get(day_num)
        daily_in_dt = (
            timezone.localtime(daily_rec.time_in)
            if (daily_rec and daily_rec.time_in)
            else None
        )
        daily_out_dt = (
            timezone.localtime(daily_rec.time_out)
            if (daily_rec and daily_rec.time_out)
            else None
        )
        day_pings = pings_by_day.get(day_num, [])
        has_verified_log = bool(daily_in_dt or daily_out_dt)
        has_arrival_and_departure = bool(daily_in_dt and daily_out_dt)
        is_incomplete_day = bool(daily_in_dt) != bool(daily_out_dt)

        if has_verified_log:
            days_present += 1
        if has_arrival_and_departure:
            complete_days += 1
        elif is_incomplete_day:
            incomplete_days.append(day_num)

        # Exclude pings recorded at the exact time_in/time_out event (within 60s)
        def _is_distinct_ping(p_dt: datetime) -> bool:
            if daily_in_dt is not None and abs((p_dt - daily_in_dt).total_seconds()) < 60:
                return False
            if daily_out_dt is not None and abs((p_dt - daily_out_dt).total_seconds()) < 60:
                return False
            return True

        distinct_pings = [p for p in day_pings if _is_distinct_ping(p)]

        # Strictly derive AM/PM arrivals and departures from verified TeacherDailyAttendance
        # time_in / time_out. Never let passive GPS pings fabricate departures or treat
        # 12:00 PM - 12:59 PM noon pings as afternoon arrival.
        am_arrival_dt = daily_in_dt if (daily_in_dt and daily_in_dt.hour < 12) else None
        am_departure_dt = daily_out_dt if (daily_out_dt and daily_out_dt.hour < 12) else None

        if daily_in_dt and daily_in_dt.hour >= 12:
            pm_arrival_dt = daily_in_dt
        elif daily_in_dt and daily_in_dt.hour < 12:
            afternoon_pings = [
                p
                for p in distinct_pings
                if p.hour >= 13 and (daily_out_dt is None or p < daily_out_dt)
            ]
            pm_arrival_dt = afternoon_pings[0] if afternoon_pings else None
        else:
            pm_arrival_dt = None

        pm_departure_dt = daily_out_dt if (daily_out_dt and daily_out_dt.hour >= 12) else None

        # Calculate CSC Form 48 undertime ONLY when both Arrival and Departure are recorded
        # on regular working days (skip weekends, holidays, incomplete days, and official passes).
        day_ut_minutes = 0
        if (
            has_arrival_and_departure
            and not is_weekend
            and not is_holiday
            and (not daily_rec or daily_rec.status not in ("ON_OFFICIAL_PASS", "ON_LEAVE"))
        ):
            duty_start = (
                daily_rec.boundary.duty_start_time
                if (daily_rec and daily_rec.boundary_id and daily_rec.boundary)
                else default_duty_start
            )
            duty_end = (
                daily_rec.boundary.duty_end_time
                if (daily_rec and daily_rec.boundary_id and daily_rec.boundary)
                else default_duty_end
            )
            grace_mins = (
                max(0, int(daily_rec.boundary.loafing_grace_minutes or 0))
                if (daily_rec and daily_rec.boundary_id and daily_rec.boundary)
                else default_grace_minutes
            )
            if duty_start and duty_end and duty_start < duty_end:
                duty_start_dt = timezone.make_aware(
                    datetime.combine(dt_obj, duty_start), current_tz
                )
                duty_end_dt = timezone.make_aware(
                    datetime.combine(dt_obj, duty_end), current_tz
                )
                lunch_start_dt = timezone.make_aware(
                    datetime.combine(dt_obj, time(12, 0)), current_tz
                )
                lunch_end_dt = timezone.make_aware(
                    datetime.combine(dt_obj, time(13, 0)), current_tz
                )

                def _working_minutes_between(a_dt: datetime, b_dt: datetime) -> int:
                    if b_dt <= a_dt:
                        return 0
                    total_secs = (b_dt - a_dt).total_seconds()
                    overlap_start = max(a_dt, lunch_start_dt)
                    overlap_end = min(b_dt, lunch_end_dt)
                    lunch_secs = max(0.0, (overlap_end - overlap_start).total_seconds())
                    return max(0, int((total_secs - lunch_secs) // 60))

                def _uncovered_working_minutes(a_dt: datetime, b_dt: datetime) -> int:
                    if b_dt <= a_dt:
                        return 0
                    segments: list[tuple[datetime, datetime]] = [(a_dt, b_dt)]
                    for p_start, p_end in approved_teacher_passes:
                        if p_end <= a_dt or p_start >= b_dt:
                            continue
                        next_segments: list[tuple[datetime, datetime]] = []
                        for seg_start, seg_end in segments:
                            if p_end <= seg_start or p_start >= seg_end:
                                next_segments.append((seg_start, seg_end))
                            else:
                                if p_start > seg_start:
                                    next_segments.append((seg_start, p_start))
                                if p_end < seg_end:
                                    next_segments.append((p_end, seg_end))
                        segments = next_segments
                        if not segments:
                            return 0
                    return sum(_working_minutes_between(s_a, s_b) for s_a, s_b in segments)

                max_duty_mins = _working_minutes_between(duty_start_dt, duty_end_dt)
                grace_cutoff_dt = duty_start_dt + timedelta(minutes=grace_mins)

                late_mins = 0
                if daily_in_dt and daily_in_dt > duty_start_dt:
                    within_grace_on_time = (
                        daily_rec is not None
                        and str(daily_rec.status or "").upper() == "ON_TIME"
                        and daily_in_dt <= grace_cutoff_dt
                    )
                    if not within_grace_on_time:
                        clamped_in = min(daily_in_dt, duty_end_dt)
                        late_mins = _uncovered_working_minutes(duty_start_dt, clamped_in)

                early_mins = 0
                if daily_out_dt and daily_out_dt < duty_end_dt:
                    clamped_out = max(daily_out_dt, duty_start_dt)
                    early_mins = _uncovered_working_minutes(clamped_out, duty_end_dt)

                day_ut_minutes = min(max_duty_mins, late_mins + early_mins)

        if day_ut_minutes > 0:
            row_ut_hours, row_ut_mins = divmod(day_ut_minutes, 60)
            total_undertime_mins_sum += day_ut_minutes
        else:
            row_ut_hours, row_ut_mins = "", ""

        day_incs = incidents_by_day.get(day_num) or []
        has_inc = bool(day_incs)
        is_excused = bool(day_incs) and all(str(i.status).upper() == "EXCUSED" for i in day_incs)
        sev_rank = {"OPEN": 0, "CONFIRMED_LOAFING": 1, "RETURNED": 2, "EXCUSED": 3}
        primary_inc = (
            min(day_incs, key=lambda i: sev_rank.get(str(i.status).upper(), 2))
            if day_incs
            else None
        )

        rows.append(
            {
                "day": day_num,
                "date_str": dt_obj.strftime("%Y-%m-%d"),
                "day_of_week": dt_obj.strftime("%a"),
                "is_weekend": is_weekend,
                "am_arrival": am_arrival_dt.strftime("%I:%M") if am_arrival_dt else "",
                "am_departure": am_departure_dt.strftime("%I:%M") if am_departure_dt else "",
                "pm_arrival": pm_arrival_dt.strftime("%I:%M") if pm_arrival_dt else "",
                "pm_departure": pm_departure_dt.strftime("%I:%M") if pm_departure_dt else "",
                "undertime_hours": row_ut_hours,
                "undertime_minutes": row_ut_mins,
                "has_arrival_and_departure": has_arrival_and_departure,
                "is_incomplete": is_incomplete_day,
                "status": "PRESENT"
                if has_verified_log
                else ("WEEKEND" if is_weekend else "NO_LOG"),
                "is_loafing": has_inc,
                "loafing_excused": is_excused,
                "loafing_remarks": primary_inc.remarks if primary_inc else "",
            }
        )

    has_complete_totals = bool(complete_days > 0 and len(incomplete_days) == 0)
    if has_complete_totals:
        total_ut_hours, total_ut_minutes = divmod(total_undertime_mins_sum, 60)
    else:
        total_ut_hours, total_ut_minutes = "", ""

    pending_manual_logs_count = ManualTimeLogRequest.objects.filter(
        teacher=teacher,
        attendance_date__year=year,
        attendance_date__month=month,
        status="PENDING",
    ).count()

    school_meta = get_school_metadata(request)
    default_reg_hours = format_default_dtr_regular_hours(default_duty_start, default_duty_end)
    reg_hours = dtr.regular_hours if dtr else default_reg_hours
    sat_hours = dtr.saturday_hours if dtr else "As Required"
    submitted = bool(dtr and dtr.is_submitted)
    approved = bool(dtr and dtr.is_dept_head_approved)

    return {
        "id": dtr.id if dtr else teacher.id,
        "teacher_id": teacher.id,
        "employee_id": teacher.employee_id,
        "teacher_name": teacher.full_name,
        "position": teacher.position_title,
        "department": teacher.department_name,
        "month": calendar.month_name[month],
        "month_number": month,
        "year": year,
        "regular_days_hours": reg_hours,
        "saturdays_hours": sat_hours,
        "regular_hours": reg_hours,
        "saturday_hours": sat_hours,
        "school_head": school_meta.get("school_head", ""),
        "school_head_title": school_meta.get("principal_title", ""),
        "dtr_submitted": submitted,
        "is_submitted": submitted,
        "dept_head_approved": approved,
        "is_dept_head_approved": approved,
        "user_role": role,
        "can_approve_dept": bool(
            leader and (user.is_superuser or teacher.user_id != getattr(user, "id", None))
        ),
        "can_clear_loafing": bool(
            user.is_superuser
            or (role in ("ADMIN", "PRINCIPAL") and teacher.user_id != getattr(user, "id", None))
        ),
        "today_date": str(today_local),
        "is_clocked_in_today": is_clocked_in_today,
        "has_timed_out_today": has_timed_out_today,
        "days_present": days_present,
        "complete_days": complete_days,
        "incomplete_days": incomplete_days,
        "has_complete_totals": has_complete_totals,
        "pending_manual_logs_count": pending_manual_logs_count,
        "total_undertime_hours": total_ut_hours,
        "total_undertime_minutes": total_ut_minutes,
        "rows": rows,
        "daily_logs": rows,
        "school": school_meta,
    }
