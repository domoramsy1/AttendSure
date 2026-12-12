# AttendSure Backend - Attendance Loafing Detector
# File: D:\AttendSure\backend\apps\attendance\loafing_detector.py

from datetime import datetime, time as dt_time, timedelta
from django.core.cache import cache
from django.db import connection, transaction
from django.db.models import Exists, OuterRef, Q
from django.utils import timezone

from apps.accounts.selectors import (
    get_scoped_section_ids_for_user,
    resolve_teacher_for_user,
)
from apps.campus.models import LoafingIncident
from apps.school.models import ClassPeriod, SchoolHoliday, SchoolSettings, period_runs_on_weekday
from apps.students.models import ACTIVE_ENROLLMENT_STATUSES, Enrollment
from common.cache_utils import bump_cache_version
from common.exceptions import AppError
from common.permissions import is_school_leader
from common.time_utils import local_day_bounds
from .models import ClassAttendance, DailyAttendance, ExitPass

CUTTING_GRACE_MINUTES = 15


@transaction.atomic
def detect_daily_student_cutting(
    *,
    target_date=None,
    section_id: int | None = None,
    user=None,
    force_all_periods: bool = False,
) -> dict:
    """
    Bulk, zero-N+1 student cutting detector for:
    1. STUDENT_CUTTING_CLASS: student marked PRESENT/LATE in an earlier period today (or DailyAttendance)
       but cutting a subsequent active class period without an active ExitPass.
    2. EXPIRED_EXIT_PASS: unreturned, uncancelled ExitPass whose valid_until has already passed.
    """
    now = timezone.now()
    local_now = timezone.localtime(now)
    audit_date = target_date or local_now.date()
    audit_weekday = audit_date.isoweekday()
    is_past_date = audit_date < local_now.date()
    is_future_date = audit_date > local_now.date()
    is_holiday = SchoolHoliday.objects.filter(holiday_date=audit_date).exists()
    is_weekend_rest = bool(
        not force_all_periods
        and audit_date.weekday() >= 5
        and SchoolSettings.objects.filter(weekend_rest_enabled=True).exists()
    )

    if connection.vendor == "postgresql":
        with connection.cursor() as cursor:
            cursor.execute("SELECT pg_advisory_xact_lock(%s, %s)", [4041, audit_date.toordinal()])

    allowed_section_ids: set[int] | None = None
    if user is not None:
        allowed_section_ids = get_scoped_section_ids_for_user(user)
        if section_id is not None and allowed_section_ids is not None and section_id not in allowed_section_ids:
            raise AppError(
                "FORBIDDEN",
                "You can only run cutting-class audits for your own assigned classes.",
                403,
            )

    # 1. Fetch active enrollments scoped by section / teacher permissions
    enr_qs = Enrollment.objects.filter(
        status__in=ACTIVE_ENROLLMENT_STATUSES,
        student__is_active=True,
        section__is_active=True,
    ).select_related("student", "section", "section__grade_level")
    if section_id:
        enr_qs = enr_qs.filter(section_id=section_id)
    if allowed_section_ids is not None:
        enr_qs = enr_qs.filter(section_id__in=allowed_section_ids)

    enrollments = list(enr_qs)
    enrollment_ids = [e.id for e in enrollments]
    section_ids = {e.section_id for e in enrollments}

    created_cutting = 0
    created_expired = 0

    if not is_holiday and not is_weekend_rest and enrollment_ids:
        # 2. Fetch active class periods for relevant sections in 1 query,
        # then keep only periods scheduled to meet on audit_date's weekday.
        periods = [
            p
            for p in ClassPeriod.objects.filter(section_id__in=section_ids, is_active=True)
            .select_related("subject", "section")
            .order_by("section_id", "start_time", "id")
            if period_runs_on_weekday(p.day_of_week, audit_weekday)
        ]
        periods_by_section: dict[int, list[ClassPeriod]] = {}
        period_ids = []
        for p in periods:
            periods_by_section.setdefault(p.section_id, []).append(p)
            period_ids.append(p.id)

        eligible_section_ids = {
            sec_id for sec_id, sec_periods in periods_by_section.items() if len(sec_periods) >= 2
        }

        if eligible_section_ids:
            # 3. Fetch all ClassAttendance and DailyAttendance rows for audit_date in 2 queries
            class_rows = list(
                ClassAttendance.objects.filter(
                    attendance_date=audit_date,
                    enrollment_id__in=enrollment_ids,
                    class_period_id__in=period_ids,
                ).values("enrollment_id", "class_period_id", "status", "class_period__start_time")
            )
            daily_present_ids = set(
                DailyAttendance.objects.filter(
                    attendance_date=audit_date,
                    enrollment_id__in=enrollment_ids,
                    status__in=["PRESENT", "LATE"],
                ).values_list("enrollment_id", flat=True)
            )

            # Build lookup maps
            present_or_excused_pairs: set[tuple[int, int]] = set()
            explicit_absent_pairs: set[tuple[int, int]] = set()
            earliest_present_time: dict[int, dt_time] = {}

            for row in class_rows:
                enr_id = row["enrollment_id"]
                pid = row["class_period_id"]
                st = row["status"]
                if st in ("PRESENT", "LATE", "EXCUSED"):
                    present_or_excused_pairs.add((enr_id, pid))
                    if st in ("PRESENT", "LATE"):
                        daily_present_ids.add(enr_id)
                        p_start = row["class_period__start_time"]
                        if p_start is not None:
                            prev = earliest_present_time.get(enr_id)
                            if prev is None or p_start < prev:
                                earliest_present_time[enr_id] = p_start
                elif st == "ABSENT":
                    explicit_absent_pairs.add((enr_id, pid))

            # 4. Fetch non-cancelled ExitPasses for these enrollments that could overlap audit_date (1 query)
            day_start, day_end = local_day_bounds(audit_date)
            student_passes_by_enr: dict[int, list[ExitPass]] = {}
            for ep in ExitPass.objects.filter(
                pass_scope="STUDENT",
                enrollment_id__in=enrollment_ids,
                is_cancelled=False,
                issued_at__lt=day_end,
                valid_until__gte=day_start,
            ):
                student_passes_by_enr.setdefault(ep.enrollment_id, []).append(ep)

            # 5. Fetch already-logged STUDENT_CUTTING_CLASS incidents for audit_date (1 query)
            existing_cutting_pairs = set(
                LoafingIncident.objects.filter(
                    incident_type="STUDENT_CUTTING_CLASS",
                    detected_at__gte=day_start,
                    detected_at__lt=day_end,
                    enrollment_id__in=enrollment_ids,
                ).values_list("enrollment_id", "class_period_id")
            )

            new_incidents: list[LoafingIncident] = []
            current_tz = timezone.get_current_timezone()

            for enr in enrollments:
                if enr.id not in daily_present_ids:
                    continue
                sec_periods = periods_by_section.get(enr.section_id, [])
                if len(sec_periods) < 2:
                    continue

                first_seen_time = earliest_present_time.get(enr.id)
                enr_passes = student_passes_by_enr.get(enr.id, [])

                for period in sec_periods:
                    if (enr.id, period.id) in present_or_excused_pairs:
                        continue
                    if (enr.id, period.id) in existing_cutting_pairs:
                        continue

                    period_start_dt = timezone.make_aware(
                        datetime.combine(audit_date, period.start_time), current_tz
                    )
                    period_end_dt = timezone.make_aware(
                        datetime.combine(audit_date, period.end_time), current_tz
                    )
                    grace_cutoff_dt = period_start_dt + timedelta(minutes=CUTTING_GRACE_MINUTES)
                    cutting_cutoff_dt = (
                        min(grace_cutoff_dt, period_end_dt)
                        if period_end_dt > period_start_dt
                        else grace_cutoff_dt
                    )

                    # Only flag periods after the 15-minute student arrival grace window has elapsed
                    # (never upcoming classes or learners still arriving within grace).
                    is_subsequent = bool(
                        first_seen_time is None
                        or (period.start_time is not None and period.start_time > first_seen_time)
                    )
                    period_elapsed = (
                        force_all_periods
                        or is_past_date
                        or ((enr.id, period.id) in explicit_absent_pairs)
                        or (not is_future_date and local_now >= cutting_cutoff_dt)
                    )
                    if not period_elapsed:
                        continue
                    if not is_subsequent:
                        continue

                    # Check if an active ExitPass covers this period
                    covered_by_pass = any(
                        ep.issued_at <= period_end_dt
                        and ep.valid_until >= period_start_dt
                        and (ep.returned_at is None or ep.returned_at >= period_start_dt)
                        for ep in enr_passes
                    )
                    if covered_by_pass:
                        continue

                    if audit_date != local_now.date():
                        incident_detected_at = (
                            period_end_dt
                            if (day_start <= period_end_dt < day_end)
                            else period_start_dt
                        )
                    else:
                        incident_detected_at = now

                    subj_label = period.subject.code if period.subject_id else "Class"
                    new_incidents.append(
                        LoafingIncident(
                            incident_type="STUDENT_CUTTING_CLASS",
                            status="OPEN",
                            enrollment=enr,
                            class_period=period,
                            detected_at=incident_detected_at,
                            remarks=f"Present earlier on {audit_date} but missing from {subj_label} without an exit pass.",
                        )
                    )
                    existing_cutting_pairs.add((enr.id, period.id))

            if new_incidents:
                LoafingIncident.objects.bulk_create(new_incidents)
                created_cutting = len(new_incidents)

    # 6. Detect EXPIRED_EXIT_PASS incidents (overdue, approved, unreturned, uncancelled passes)
    # Guard future target_date evaluations, and for past dates scope strictly to passes expiring on audit_date.
    if not is_future_date:
        day_start, day_end = local_day_bounds(audit_date)
        overdue_qs = ExitPass.objects.filter(
            is_approved=True,
            is_cancelled=False,
            returned_at__isnull=True,
            valid_until__lt=now,
        ).filter(
            ~Exists(
                LoafingIncident.objects.filter(
                    incident_type="EXPIRED_EXIT_PASS",
                    exit_pass_id=OuterRef("pk"),
                )
            )
        ).select_related("enrollment", "teacher")
        if is_past_date:
            overdue_qs = overdue_qs.filter(
                valid_until__gte=day_start,
                valid_until__lt=day_end,
            )
        if section_id:
            overdue_qs = overdue_qs.filter(
                pass_scope="STUDENT",
                enrollment__section_id=section_id,
            )
        if allowed_section_ids is not None:
            teacher = resolve_teacher_for_user(user)
            overdue_qs = overdue_qs.filter(
                Q(enrollment__section_id__in=allowed_section_ids)
                | (
                    Q(teacher=teacher)
                    if (teacher and not section_id)
                    else Q(pk__isnull=True)
                )
            )

        overdue_passes = list(overdue_qs[:200])
        if overdue_passes:
            overdue_ids = [ep.id for ep in overdue_passes]
            existing_pass_incidents = set(
                LoafingIncident.objects.filter(
                    incident_type="EXPIRED_EXIT_PASS",
                    exit_pass_id__in=overdue_ids,
                ).values_list("exit_pass_id", flat=True)
            )
            expired_incidents = [
                LoafingIncident(
                    incident_type="EXPIRED_EXIT_PASS",
                    status="OPEN",
                    teacher=ep.teacher,
                    enrollment=ep.enrollment,
                    exit_pass=ep,
                    detected_at=ep.valid_until if is_past_date else now,
                    remarks=f"Exit pass #{ep.pass_number} expired without a recorded return.",
                )
                for ep in overdue_passes
                if ep.id not in existing_pass_incidents
            ]
            if expired_incidents:
                LoafingIncident.objects.bulk_create(expired_incidents)
                created_expired = len(expired_incidents)

    if created_cutting > 0 or created_expired > 0:
        bump_cache_version("campus", "attendance")
        cache.delete_many(["dashboard:leader", "reports:system_status"])

    return {
        "ok": True,
        "audit_date": str(audit_date),
        "is_holiday": is_holiday,
        "created_cutting_incidents": created_cutting,
        "created_expired_pass_incidents": created_expired,
        "total_created": created_cutting + created_expired,
    }


# Backwards-compatible alias for existing callers and tests
detect_daily_student_loafing = detect_daily_student_cutting
