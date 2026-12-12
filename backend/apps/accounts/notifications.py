# AttendSure Backend - Role-Scoped Notifications & Per-Tab Unread Badge Engine
# File: D:\AttendSure\backend\apps\accounts\notifications.py

from __future__ import annotations

import calendar
from datetime import datetime, time, timedelta

from django.db import transaction
from django.db.models import Count, Max, Q
from django.utils import timezone

from apps.accounts.models import AuditLog, SystemFeedback, UserNotificationReadState, UserProfile
from apps.accounts.selectors import (
    get_dept_head_section_ids,
    get_dept_head_teacher_ids,
    get_teacher_enrollment_ids,
    get_teacher_section_ids,
    resolve_teacher_for_user,
)
from apps.attendance.models import ClassAttendance, DailyAttendance, ExitPass
from apps.campus.models import LoafingIncident, ManualTimeLogRequest, MonthlyTimeRecord
from apps.school.models import SchoolHoliday
from apps.students.models import ACTIVE_ENROLLMENT_STATUSES, Enrollment
from common.cache_utils import bump_cache_version, get_cache_version, get_or_compute_cached
from common.permissions import (
    get_user_role,
    is_admin_or_principal,
    is_department_head,
    is_school_leader,
    is_system_admin,
)
from common.time_utils import format_datetime_12h, format_time_12h, local_day_bounds

ALL_NOTIFICATION_CATEGORIES = (
    "dtr",
    "gate-passes",
    "geofence",
    "advisory-monitor",
    "impact",
    "users",
    "dashboard",
)

CATEGORY_ALIASES = {
    "dtr": "dtr",
    "gate-passes": "gate-passes",
    "gate_pass": "gate-passes",
    "passes": "gate-passes",
    "geofence": "geofence",
    "campus": "geofence",
    "advisory-monitor": "advisory-monitor",
    "class_list": "advisory-monitor",
    "impact": "impact",
    "sardo_safety": "impact",
    "sardo": "impact",
    "users": "users",
    "dashboard": "dashboard",
    "home": "dashboard",
    "calendar": "dashboard",
    "schedules": "dashboard",
}

CATEGORY_TO_MOBILE_TAB = {
    "dtr": "dtr",
    "gate-passes": "gate_pass",
    "geofence": "geofence",
    "advisory-monitor": "class_list",
    "impact": "sardo_safety",
    "users": "users",
    "dashboard": "calendar",
}

CATEGORY_LABELS = {
    "dtr": "Daily Time Record",
    "gate-passes": "Exit Passes & Locator Slips",
    "geofence": "Campus Geofence & Alerts",
    "advisory-monitor": "Class List & Cutting Monitor",
    "impact": "SARDO & Risk Monitor",
    "users": "User Accounts",
    "dashboard": "School Notices",
}

INCIDENT_TITLES = {
    "TEACHER_OUTSIDE_GEOFENCE": "Teacher Outside Campus",
    "TEACHER_SIGNAL_LOST": "Teacher Phone Signal Lost",
    "STUDENT_CUTTING_CLASS": "Student Cutting Class",
    "EXPIRED_EXIT_PASS": "Expired Exit Pass",
}


def normalize_notification_category(raw: object) -> str | None:
    key = str(raw or "").strip().lower()
    if not key:
        return None
    if key == "all":
        return "all"
    return CATEGORY_ALIASES.get(key)


def _format_month_label(month: int, year: int) -> str:
    try:
        name = calendar.month_name[int(month)]
        if name:
            return f"{name} {year}"
    except Exception:
        pass
    return f"{month}/{year}"


def _is_unread(seen_map: dict[str, datetime], category: str, event_dt: datetime | None) -> bool:
    if event_dt is None:
        return False
    seen_at = seen_map.get(category)
    if seen_at is None:
        return True
    return event_dt > seen_at


def _make_item(
    *,
    item_id: str,
    category: str,
    kind: str,
    severity: str,
    title: str,
    message: str,
    created_at: datetime,
    is_seen: bool,
    count: int = 1,
) -> dict:
    return {
        "id": item_id,
        "category": category,
        "tab_key": category,
        "mobile_tab_key": CATEGORY_TO_MOBILE_TAB.get(category, "home"),
        "kind": kind,
        "severity": severity,
        "title": title,
        "message": message,
        "created_at": timezone.localtime(created_at).isoformat(),
        "time_label": format_datetime_12h(created_at),
        "count": count,
        "is_seen": is_seen,
        "_sort_ts": created_at,
    }


def _collect_dtr_notifications(
    *,
    user,
    leader: bool,
    own_teacher,
    seen_map: dict[str, datetime],
    recent_cutoff: datetime,
) -> tuple[int, list[dict]]:
    unread_count = 0
    items: list[dict] = []
    dtr_seen = seen_map.get("dtr")

    if leader:
        dept_teacher_ids = (
            get_dept_head_teacher_ids(own_teacher)
            if (is_department_head(user) and own_teacher is not None)
            else None
        )
        pending_logs_qs = ManualTimeLogRequest.objects.filter(status="PENDING").select_related(
            "teacher", "teacher__user"
        )
        if dept_teacher_ids is not None:
            pending_logs_qs = pending_logs_qs.filter(teacher_id__in=dept_teacher_ids)
        if not user.is_superuser and own_teacher is not None:
            pending_logs_qs = pending_logs_qs.exclude(teacher=own_teacher)
        pending_logs = list(pending_logs_qs.order_by("-created_at")[:25])
        if len(pending_logs) < 25:
            unread_count += sum(
                1 for req in pending_logs if _is_unread(seen_map, "dtr", req.created_at)
            )
        else:
            unread_count += (
                pending_logs_qs.filter(created_at__gt=dtr_seen).count()
                if dtr_seen
                else pending_logs_qs.count()
            )

        for req in pending_logs:
            ev_dt = req.created_at
            seen = not _is_unread(seen_map, "dtr", ev_dt)
            in_txt = format_time_12h(req.time_in, fallback="") if req.time_in else ""
            out_txt = format_time_12h(req.time_out, fallback="") if req.time_out else ""
            slot_txt = " - ".join(p for p in (in_txt, out_txt) if p) or "Manual log"
            date_txt = req.attendance_date.strftime("%b %d, %Y")
            teacher_name = req.teacher.full_name if req.teacher_id else "Teacher"
            items.append(
                _make_item(
                    item_id=f"dtr-manual-pending-{req.id}",
                    category="dtr",
                    kind="APPROVAL",
                    severity="warning",
                    title="Manual Time Log Needs Approval",
                    message=f"{teacher_name} requested a manual time log for {date_txt} ({slot_txt}).",
                    created_at=ev_dt,
                    is_seen=seen,
                )
            )

        submitted_dtrs_qs = MonthlyTimeRecord.objects.filter(
            is_submitted=True,
            is_dept_head_approved=False,
        ).select_related("teacher", "teacher__user")
        if dept_teacher_ids is not None:
            submitted_dtrs_qs = submitted_dtrs_qs.filter(teacher_id__in=dept_teacher_ids)
        if not user.is_superuser and own_teacher is not None:
            submitted_dtrs_qs = submitted_dtrs_qs.exclude(teacher=own_teacher)
        submitted_dtrs = list(submitted_dtrs_qs.order_by("-submitted_at", "-updated_at")[:25])
        if len(submitted_dtrs) < 25:
            unread_count += sum(
                1
                for rec in submitted_dtrs
                if _is_unread(seen_map, "dtr", rec.submitted_at or rec.updated_at)
            )
        elif dtr_seen:
            unread_count += submitted_dtrs_qs.filter(
                Q(submitted_at__gt=dtr_seen)
                | Q(submitted_at__isnull=True, updated_at__gt=dtr_seen)
            ).count()
        else:
            unread_count += submitted_dtrs_qs.count()

        for rec in submitted_dtrs:
            ev_dt = rec.submitted_at or rec.updated_at
            seen = not _is_unread(seen_map, "dtr", ev_dt)
            teacher_name = rec.teacher.full_name if rec.teacher_id else "Teacher"
            month_label = _format_month_label(rec.month, rec.year)
            items.append(
                _make_item(
                    item_id=f"dtr-submit-pending-{rec.id}",
                    category="dtr",
                    kind="APPROVAL",
                    severity="warning",
                    title="DTR Submitted for Approval",
                    message=f"{teacher_name} submitted their {month_label} Daily Time Record for approval.",
                    created_at=ev_dt,
                    is_seen=seen,
                )
            )

    if own_teacher is not None:
        own_reviewed_logs = list(
            ManualTimeLogRequest.objects.filter(
                teacher=own_teacher,
                status__in=["APPROVED", "REJECTED"],
                reviewed_at__gte=recent_cutoff,
            )
            .exclude(reviewed_by=user)
            .order_by("-reviewed_at")[:20]
        )
        for req in own_reviewed_logs:
            ev_dt = req.reviewed_at or req.created_at
            seen = not _is_unread(seen_map, "dtr", ev_dt)
            if not seen:
                unread_count += 1
            approved = req.status == "APPROVED"
            date_txt = req.attendance_date.strftime("%b %d, %Y")
            remark_note = f" Note: {req.review_remarks.strip()[:80]}" if req.review_remarks.strip() else ""
            items.append(
                _make_item(
                    item_id=f"dtr-manual-decision-{req.id}-{req.status.lower()}",
                    category="dtr",
                    kind="UPDATE",
                    severity="success" if approved else "danger",
                    title="Manual Time Log Approved" if approved else "Manual Time Log Declined",
                    message=(
                        f"Your manual time log for {date_txt} was "
                        f"{'approved and added to your DTR' if approved else 'declined'}.{remark_note}"
                    ),
                    created_at=ev_dt,
                    is_seen=seen,
                )
            )

        own_approved_dtrs = list(
            MonthlyTimeRecord.objects.filter(
                teacher=own_teacher,
                is_dept_head_approved=True,
                dept_head_approved_at__gte=recent_cutoff,
            )
            .exclude(approved_by=user)
            .order_by("-dept_head_approved_at")[:10]
        )
        for rec in own_approved_dtrs:
            ev_dt = rec.dept_head_approved_at or rec.updated_at
            seen = not _is_unread(seen_map, "dtr", ev_dt)
            if not seen:
                unread_count += 1
            month_label = _format_month_label(rec.month, rec.year)
            items.append(
                _make_item(
                    item_id=f"dtr-approved-{rec.id}",
                    category="dtr",
                    kind="UPDATE",
                    severity="success",
                    title="Monthly DTR Approved",
                    message=f"Your {month_label} Daily Time Record has been verified and approved.",
                    created_at=ev_dt,
                    is_seen=seen,
                )
            )

    return unread_count, items


def _collect_gate_pass_notifications(
    *,
    user,
    leader: bool,
    can_teach: bool,
    own_teacher,
    seen_map: dict[str, datetime],
    day_start: datetime,
    day_end: datetime,
    recent_cutoff: datetime,
) -> tuple[int, list[dict]]:
    unread_count = 0
    items: list[dict] = []

    if leader:
        pass_seen = seen_map.get("gate-passes")
        dept_teacher_ids = (
            get_dept_head_teacher_ids(own_teacher)
            if (is_department_head(user) and own_teacher is not None)
            else None
        )
        dept_sec_ids = (
            get_dept_head_section_ids(own_teacher)
            if (is_department_head(user) and own_teacher is not None)
            else None
        )
        pending_slips_qs = ExitPass.objects.filter(
            pass_scope="TEACHER",
            is_approved=False,
            is_cancelled=False,
            returned_at__isnull=True,
        ).select_related("teacher", "teacher__user")
        if dept_teacher_ids is not None:
            pending_slips_qs = pending_slips_qs.filter(teacher_id__in=dept_teacher_ids)
        if not user.is_superuser and own_teacher is not None:
            pending_slips_qs = pending_slips_qs.exclude(teacher=own_teacher)
        pending_slips = list(pending_slips_qs.order_by("-issued_at")[:25])
        if len(pending_slips) < 25:
            unread_count += sum(
                1 for ep in pending_slips if _is_unread(seen_map, "gate-passes", ep.issued_at)
            )
        else:
            unread_count += (
                pending_slips_qs.filter(issued_at__gt=pass_seen).count()
                if pass_seen
                else pending_slips_qs.count()
            )

        for ep in pending_slips:
            ev_dt = ep.issued_at
            seen = not _is_unread(seen_map, "gate-passes", ev_dt)
            teacher_name = ep.teacher.full_name if ep.teacher_id else "Teacher"
            dest = (ep.destination or ep.reason or "Official business").strip()[:80]
            items.append(
                _make_item(
                    item_id=f"pass-locator-pending-{ep.id}",
                    category="gate-passes",
                    kind="APPROVAL",
                    severity="warning",
                    title="Locator Slip Needs Approval",
                    message=f"{teacher_name} requested an official locator slip ({dest}).",
                    created_at=ev_dt,
                    is_seen=seen,
                )
            )

        student_passes_qs = (
            ExitPass.objects.filter(
                pass_scope="STUDENT",
                is_cancelled=False,
                returned_at__isnull=True,
                issued_at__gte=day_start,
                issued_at__lt=day_end,
            )
            .exclude(issued_by=user)
            .select_related("enrollment__student")
        )
        if dept_sec_ids is not None:
            student_passes_qs = student_passes_qs.filter(enrollment__section_id__in=dept_sec_ids)
        student_passes_today = list(student_passes_qs.order_by("-issued_at")[:20])
        if len(student_passes_today) < 20:
            unread_count += sum(
                1
                for ep in student_passes_today
                if _is_unread(seen_map, "gate-passes", ep.issued_at)
            )
        else:
            unread_count += (
                student_passes_qs.filter(issued_at__gt=pass_seen).count()
                if pass_seen
                else student_passes_qs.count()
            )
        for ep in student_passes_today:
            ev_dt = ep.issued_at
            seen = not _is_unread(seen_map, "gate-passes", ev_dt)
            stu_name = (
                ep.enrollment.student.full_name
                if (ep.enrollment_id and ep.enrollment and ep.enrollment.student_id)
                else "Student"
            )
            dest = (ep.destination or ep.reason or "Campus exit").strip()[:80]
            items.append(
                _make_item(
                    item_id=f"pass-student-active-{ep.id}",
                    category="gate-passes",
                    kind="NOTICE",
                    severity="info",
                    title="Student Exit Pass Issued",
                    message=f"{stu_name} has an active exit pass ({dest}).",
                    created_at=ev_dt,
                    is_seen=seen,
                )
            )

    if own_teacher is not None:
        own_approved_slips = list(
            ExitPass.objects.filter(
                pass_scope="TEACHER",
                teacher=own_teacher,
                is_approved=True,
                is_cancelled=False,
                approved_at__gte=recent_cutoff,
            )
            .exclude(approved_by=user)
            .order_by("-approved_at")[:15]
        )
        for ep in own_approved_slips:
            ev_dt = ep.approved_at or ep.issued_at
            seen = not _is_unread(seen_map, "gate-passes", ev_dt)
            if not seen:
                unread_count += 1
            dest = (ep.destination or ep.pass_number).strip()[:80]
            items.append(
                _make_item(
                    item_id=f"pass-locator-approved-{ep.id}",
                    category="gate-passes",
                    kind="UPDATE",
                    severity="success",
                    title="Locator Slip Approved",
                    message=f"Your locator slip ({dest}) has been approved.",
                    created_at=ev_dt,
                    is_seen=seen,
                )
            )

        own_cancelled_slips = list(
            ExitPass.objects.filter(
                pass_scope="TEACHER",
                teacher=own_teacher,
                is_cancelled=True,
                issued_at__gte=recent_cutoff,
            ).order_by("-issued_at")[:15]
        )
        if own_cancelled_slips:
            cancel_ids = [ep.id for ep in own_cancelled_slips]
            cancel_logs = {
                row["record_id"]: row["latest_at"]
                for row in AuditLog.objects.filter(
                    table_name="exit_passes",
                    action="CANCEL",
                    record_id__in=cancel_ids,
                )
                .exclude(performed_by=user)
                .values("record_id")
                .annotate(latest_at=Max("created_at"))
            }
            for ep in own_cancelled_slips:
                ev_dt = cancel_logs.get(ep.id)
                if ev_dt is None:
                    continue
                seen = not _is_unread(seen_map, "gate-passes", ev_dt)
                if not seen:
                    unread_count += 1
                dest = (ep.destination or ep.pass_number).strip()[:80]
                items.append(
                    _make_item(
                        item_id=f"pass-locator-declined-{ep.id}",
                        category="gate-passes",
                        kind="UPDATE",
                        severity="danger",
                        title="Locator Slip Declined",
                        message=f"Your locator slip ({dest}) was declined or cancelled.",
                        created_at=ev_dt,
                        is_seen=seen,
                    )
                )

    if not leader and can_teach and own_teacher is not None:
        sec_ids = get_teacher_section_ids(own_teacher)
        if sec_ids:
            sec_passes = list(
                ExitPass.objects.filter(
                    pass_scope="STUDENT",
                    is_cancelled=False,
                    returned_at__isnull=True,
                    enrollment__section_id__in=sec_ids,
                    issued_at__gte=day_start,
                    issued_at__lt=day_end,
                )
                .exclude(issued_by=user)
                .select_related("enrollment__student")
                .order_by("-issued_at")[:20]
            )
            for ep in sec_passes:
                ev_dt = ep.issued_at
                seen = not _is_unread(seen_map, "gate-passes", ev_dt)
                if not seen:
                    unread_count += 1
                stu_name = (
                    ep.enrollment.student.full_name
                    if (ep.enrollment_id and ep.enrollment and ep.enrollment.student_id)
                    else "Student"
                )
                dest = (ep.destination or ep.reason or "Campus exit").strip()[:80]
                items.append(
                    _make_item(
                        item_id=f"pass-student-sec-{ep.id}",
                        category="gate-passes",
                        kind="NOTICE",
                        severity="info",
                        title="Student Exit Pass in Your Class",
                        message=f"{stu_name} was issued an exit pass ({dest}).",
                        created_at=ev_dt,
                        is_seen=seen,
                    )
                )

    return unread_count, items


def _collect_geofence_and_cutting_notifications(
    *,
    user,
    leader: bool,
    can_teach: bool,
    own_teacher,
    seen_map: dict[str, datetime],
    recent_cutoff: datetime,
) -> tuple[int, int, list[dict]]:
    geofence_unread = 0
    cutting_unread = 0
    items: list[dict] = []

    if leader:
        geo_seen = seen_map.get("geofence")
        open_incidents_qs = LoafingIncident.objects.filter(status="OPEN").select_related(
            "teacher",
            "teacher__user",
            "enrollment__student",
            "class_period__subject",
        )
        if is_department_head(user) and own_teacher is not None:
            dh_t_ids = get_dept_head_teacher_ids(own_teacher)
            dh_s_ids = get_dept_head_section_ids(own_teacher)
            open_incidents_qs = open_incidents_qs.filter(
                Q(teacher_id__in=dh_t_ids) | Q(enrollment__section_id__in=dh_s_ids)
            )
        open_incidents = list(open_incidents_qs.order_by("-detected_at")[:25])
        if len(open_incidents) < 25:
            geofence_unread += sum(
                1 for inc in open_incidents if _is_unread(seen_map, "geofence", inc.detected_at)
            )
        else:
            geofence_unread += (
                open_incidents_qs.filter(detected_at__gt=geo_seen).count()
                if geo_seen
                else open_incidents_qs.count()
            )
        for inc in open_incidents:
            ev_dt = inc.detected_at
            seen = not _is_unread(seen_map, "geofence", ev_dt)
            title = INCIDENT_TITLES.get(inc.incident_type, "Campus Alert")
            if inc.incident_type == "EXPIRED_EXIT_PASS":
                if inc.teacher_id and inc.teacher:
                    msg = f"{inc.teacher.full_name}'s official locator slip expired without a recorded return."
                elif inc.enrollment_id and inc.enrollment and inc.enrollment.student_id:
                    msg = f"{inc.enrollment.student.full_name}'s exit pass expired without a recorded return."
                else:
                    msg = (inc.remarks or "An exit pass expired without a recorded return.").strip()[:120]
            elif inc.teacher_id and inc.teacher:
                who = inc.teacher.full_name
                if inc.incident_type == "TEACHER_SIGNAL_LOST":
                    msg = f"{who}'s phone GPS signal went silent while on duty."
                else:
                    msg = f"{who} was detected outside the school boundary during duty hours."
            elif inc.enrollment_id and inc.enrollment and inc.enrollment.student_id:
                who = inc.enrollment.student.full_name
                subj = (
                    inc.class_period.subject.code
                    if (inc.class_period_id and inc.class_period and inc.class_period.subject_id)
                    else "scheduled class"
                )
                msg = f"{who} was flagged for cutting {subj}."
            else:
                msg = (inc.remarks or "Active campus alert needs review.").strip()[:120]

            items.append(
                _make_item(
                    item_id=f"geofence-open-{inc.id}",
                    category="geofence",
                    kind="ALERT",
                    severity="danger",
                    title=title,
                    message=msg,
                    created_at=ev_dt,
                    is_seen=seen,
                )
            )
    else:
        if own_teacher is not None:
            own_open = list(
                LoafingIncident.objects.filter(
                    teacher=own_teacher,
                    status="OPEN",
                ).order_by("-detected_at")[:15]
            )
            for inc in own_open:
                ev_dt = inc.detected_at
                seen = not _is_unread(seen_map, "geofence", ev_dt)
                if not seen:
                    geofence_unread += 1
                title = INCIDENT_TITLES.get(inc.incident_type, "Campus Duty Alert")
                if inc.incident_type == "TEACHER_SIGNAL_LOST":
                    msg = "Your phone GPS signal has not updated recently while on duty."
                elif inc.incident_type == "EXPIRED_EXIT_PASS":
                    msg = "Your official locator slip expired without a recorded return."
                else:
                    msg = "You were detected outside the campus boundary while timed in."
                items.append(
                    _make_item(
                        item_id=f"geofence-own-open-{inc.id}",
                        category="geofence",
                        kind="ALERT",
                        severity="danger",
                        title=title,
                        message=msg,
                        created_at=ev_dt,
                        is_seen=seen,
                    )
                )

            own_resolved = list(
                LoafingIncident.objects.filter(
                    teacher=own_teacher,
                    status__in=["EXCUSED", "RETURNED", "CONFIRMED_LOAFING"],
                    resolved_at__gte=recent_cutoff,
                )
                .exclude(reviewed_by=user)
                .order_by("-resolved_at")[:10]
            )
            for inc in own_resolved:
                ev_dt = inc.resolved_at or inc.detected_at
                seen = not _is_unread(seen_map, "geofence", ev_dt)
                if not seen:
                    geofence_unread += 1
                is_ok = inc.status in ("EXCUSED", "RETURNED")
                items.append(
                    _make_item(
                        item_id=f"geofence-own-res-{inc.id}-{inc.status.lower()}",
                        category="geofence",
                        kind="UPDATE",
                        severity="success" if is_ok else "warning",
                        title="Campus Alert Excused" if inc.status == "EXCUSED" else "Campus Alert Reviewed",
                        message=(
                            f"Your campus alert was marked as {inc.status.replace('_', ' ').lower()}."
                        ),
                        created_at=ev_dt,
                        is_seen=seen,
                    )
                )

            if can_teach:
                enr_ids = get_teacher_enrollment_ids(own_teacher)
                if enr_ids:
                    cutting_open = list(
                        LoafingIncident.objects.filter(
                            incident_type="STUDENT_CUTTING_CLASS",
                            status="OPEN",
                            enrollment_id__in=enr_ids,
                        )
                        .select_related("enrollment__student", "class_period__subject")
                        .order_by("-detected_at")[:30]
                    )
                    for inc in cutting_open:
                        ev_dt = inc.detected_at
                        seen = not _is_unread(seen_map, "advisory-monitor", ev_dt)
                        if not seen:
                            cutting_unread += 1
                        who = (
                            inc.enrollment.student.full_name
                            if (inc.enrollment_id and inc.enrollment and inc.enrollment.student_id)
                            else "Student"
                        )
                        subj = (
                            inc.class_period.subject.code
                            if (inc.class_period_id and inc.class_period and inc.class_period.subject_id)
                            else "a class period"
                        )
                        items.append(
                            _make_item(
                                item_id=f"cutting-open-{inc.id}",
                                category="advisory-monitor",
                                kind="ALERT",
                                severity="danger",
                                title="Student Cutting Class Alert",
                                message=f"{who} missed {subj} after being scanned earlier today.",
                                created_at=ev_dt,
                                is_seen=seen,
                            )
                        )

    return geofence_unread, cutting_unread, items


def _collect_sardo_impact_notifications(
    *,
    user,
    leader: bool,
    own_teacher,
    seen_map: dict[str, datetime],
    today,
) -> tuple[int, list[dict]]:
    if not leader:
        return 0, []

    window_start = today - timedelta(days=30)
    window_start_dt, _ = local_day_bounds(window_start)
    enr_qs = Enrollment.objects.filter(
        status__in=ACTIVE_ENROLLMENT_STATUSES,
        student__is_active=True,
        section__is_active=True,
        section__school_year__is_active=True,
    )
    if is_department_head(user) and own_teacher is not None:
        enr_qs = enr_qs.filter(section_id__in=get_dept_head_section_ids(own_teacher))
    enr_ids = list(enr_qs.values_list("id", flat=True))
    if not enr_ids:
        return 0, []

    daily_stats = {
        r["enrollment_id"]: r
        for r in DailyAttendance.objects.filter(
            enrollment_id__in=enr_ids,
            attendance_date__gte=window_start,
        )
        .values("enrollment_id")
        .annotate(
            absences=Count("id", filter=Q(status="ABSENT")),
            lates=Count("id", filter=Q(status="LATE")),
            last_risk_at=Max("updated_at", filter=Q(status__in=["ABSENT", "LATE"])),
        )
    }
    cutting_stats = {
        r["enrollment_id"]: r
        for r in LoafingIncident.objects.filter(
            incident_type="STUDENT_CUTTING_CLASS",
            enrollment_id__in=enr_ids,
            detected_at__gte=window_start_dt,
        )
        .exclude(status__in=["EXCUSED", "RETURNED"])
        .values("enrollment_id")
        .annotate(cnt=Count("id"), last_cut_at=Max("detected_at"))
    }
    morning_lates = {
        r["enrollment_id"]: r
        for r in ClassAttendance.objects.filter(
            enrollment_id__in=enr_ids,
            attendance_date__gte=window_start,
            status="LATE",
            class_period__start_time__lte=time(8, 30),
        )
        .values("enrollment_id")
        .annotate(cnt=Count("id"), last_late_at=Max("scanned_at"))
    }

    candidate_ids = set(daily_stats.keys()) | set(cutting_stats.keys()) | set(morning_lates.keys())
    if not candidate_ids:
        return 0, []

    unread_count = 0
    items: list[dict] = []
    at_risk_rows: list[tuple[int, datetime, int, bool, int, int]] = []

    from apps.reports.query_selectors.risk_and_incidents import compute_sardo_score_and_tier

    for enr_id in candidate_ids:
        drow = daily_stats.get(enr_id, {})
        crow = cutting_stats.get(enr_id, {})
        mrow = morning_lates.get(enr_id, {})
        absences = int(drow.get("absences") or 0)
        lates = int(drow.get("lates") or 0)
        cutting = int(crow.get("cnt") or 0)
        m_lates = int(mrow.get("cnt") or 0)
        score, tier, is_crit = compute_sardo_score_and_tier(
            absences=absences,
            cutting=cutting,
            lates=lates,
            morning_lates=m_lates,
        )
        if tier is None:
            continue
        ts_candidates = [
            t
            for t in (
                drow.get("last_risk_at"),
                crow.get("last_cut_at"),
                mrow.get("last_late_at"),
            )
            if t is not None
        ]
        if not ts_candidates:
            continue
        latest_ts = max(ts_candidates)
        at_risk_rows.append((score, latest_ts, enr_id, is_crit, absences, cutting))

    at_risk_rows.sort(key=lambda row: (row[3], row[0], row[1]), reverse=True)

    top_enr_ids = [row[2] for row in at_risk_rows[:20]]
    student_names_by_enr: dict[int, str] = {}
    if top_enr_ids:
        for enr in Enrollment.objects.filter(id__in=top_enr_ids).select_related("student").only(
            "id", "student__id", "student__first_name", "student__middle_name", "student__last_name", "student__suffix"
        ):
            student_names_by_enr[enr.id] = enr.student.full_name if enr.student_id else "Student"

    for idx, (score, latest_ts, enr_id, is_crit, absences, cutting) in enumerate(at_risk_rows):
        seen = not _is_unread(seen_map, "impact", latest_ts)
        if not seen:
            unread_count += 1
        if idx >= 20:
            continue
        st_name = student_names_by_enr.get(enr_id, "Student")
        tier_label = "Critical SARDO Risk" if is_crit else "Early Warning Attendance Risk"
        items.append(
            _make_item(
                item_id=f"sardo-risk-{enr_id}",
                category="impact",
                kind="ALERT",
                severity="danger" if is_crit else "warning",
                title=tier_label,
                message=(
                    f"{st_name} reached risk score {score} "
                    f"({absences} absent, {cutting} cutting in last 30 days)."
                ),
                created_at=latest_ts,
                is_seen=seen,
            )
        )

    return unread_count, items


def _collect_users_notifications(
    *,
    admin_only: bool,
    seen_map: dict[str, datetime],
    now: datetime,
) -> tuple[int, list[dict]]:
    if not admin_only:
        return 0, []

    unread_count = 0
    items: list[dict] = []
    users_seen = seen_map.get("users")
    locked_qs = UserProfile.objects.filter(locked_until__gt=now).select_related("user")
    locked_profiles = list(locked_qs.order_by("-updated_at")[:20])
    if len(locked_profiles) < 20:
        unread_count += sum(
            1 for prof in locked_profiles if _is_unread(seen_map, "users", prof.updated_at or now)
        )
    else:
        unread_count += (
            locked_qs.filter(updated_at__gt=users_seen).count() if users_seen else locked_qs.count()
        )
    for prof in locked_profiles:
        ev_dt = prof.updated_at or now
        seen = not _is_unread(seen_map, "users", ev_dt)
        uname = prof.user.username if prof.user_id else "Account"
        items.append(
            _make_item(
                item_id=f"user-locked-{prof.user_id}",
                category="users",
                kind="ALERT",
                severity="warning",
                title="Locked User Account",
                message=f"Account '{uname}' is temporarily locked due to repeated failed sign-in attempts.",
                created_at=ev_dt,
                is_seen=seen,
            )
        )
    return unread_count, items


def _collect_school_notices(
    *,
    seen_map: dict[str, datetime],
    today,
) -> tuple[int, list[dict]]:
    unread_count = 0
    items: list[dict] = []
    upcoming_end = today + timedelta(days=14)
    holidays = list(
        SchoolHoliday.objects.filter(
            holiday_date__gte=today,
            holiday_date__lte=upcoming_end,
        ).order_by("holiday_date")[:10]
    )
    for hol in holidays:
        ev_dt = hol.created_at
        seen = not _is_unread(seen_map, "dashboard", ev_dt)
        if not seen:
            unread_count += 1
        date_txt = hol.holiday_date.strftime("%b %d, %Y")
        kind_label = (
            "Class Suspension"
            if hol.holiday_type == "SUSPENSION"
            else "School Event"
            if hol.holiday_type == "EVENT"
            else "School Holiday"
        )
        items.append(
            _make_item(
                item_id=f"school-holiday-{hol.id}",
                category="dashboard",
                kind="NOTICE",
                severity="info",
                title=f"Upcoming {kind_label}",
                message=f"{hol.title} on {date_txt}.",
                created_at=ev_dt,
                is_seen=seen,
            )
        )
    return unread_count, items


def _collect_feedback_notifications(
    *,
    user,
    seen_map: dict[str, datetime],
    recent_cutoff: datetime,
) -> tuple[int, list[dict]]:
    unread_count = 0
    items: list[dict] = []

    if is_admin_or_principal(user):
        new_feedback = list(
            SystemFeedback.objects.select_related("submitted_by")
            .filter(status="NEW", created_at__gte=recent_cutoff)
            .exclude(submitted_by=user)
            .order_by("-created_at")[:10]
        )
        for fb in new_feedback:
            ev_dt = fb.created_at
            seen = not _is_unread(seen_map, "dashboard", ev_dt)
            if not seen:
                unread_count += 1
            sender = (
                f"{getattr(fb.submitted_by, 'first_name', '')} {getattr(fb.submitted_by, 'last_name', '')}".strip()
                or getattr(fb.submitted_by, "username", "Staff")
            )
            items.append(
                _make_item(
                    item_id=f"feedback-new-{fb.id}",
                    category="dashboard",
                    kind="NOTICE",
                    severity="info",
                    title=f"New Staff Feedback: {fb.subject[:70]}",
                    message=f"Sent by {sender} ({fb.get_category_display()}). Open About & Feedback to review.",
                    created_at=ev_dt,
                    is_seen=seen,
                )
            )

    reviewed_mine = list(
        SystemFeedback.objects.select_related("reviewed_by")
        .filter(
            submitted_by=user,
            reviewed_at__isnull=False,
            reviewed_at__gte=recent_cutoff,
        )
        .exclude(status="NEW", admin_reply="")
        .order_by("-reviewed_at")[:8]
    )
    for fb in reviewed_mine:
        ev_dt = fb.reviewed_at or fb.updated_at
        seen = not _is_unread(seen_map, "dashboard", ev_dt)
        if not seen:
            unread_count += 1
        status_txt = fb.get_status_display()
        reply_snippet = f" Reply: {fb.admin_reply[:90]}" if fb.admin_reply else ""
        items.append(
            _make_item(
                item_id=f"feedback-reply-{fb.id}",
                category="dashboard",
                kind="NOTICE",
                severity="success" if fb.status == "RESOLVED" else "info",
                title=f"Feedback {status_txt}: {fb.subject[:65]}",
                message=f"Your feedback status is now {status_txt}.{reply_snippet}",
                created_at=ev_dt,
                is_seen=seen,
            )
        )

    return unread_count, items


def _compute_user_notifications_payload(user) -> dict:
    """Compute live role-scoped unread badge counts and recent notification items for the user."""
    now = timezone.now()
    today = timezone.localdate()
    day_start, day_end = local_day_bounds(today)
    recent_cutoff = now - timedelta(days=14)

    role = get_user_role(user)
    leader = is_school_leader(user)
    admin_only = is_system_admin(user)
    own_teacher = resolve_teacher_for_user(user)
    can_teach = bool(
        leader or (own_teacher.can_handle_classes if own_teacher is not None else role == "TEACHER")
    )

    seen_map: dict[str, datetime] = {
        row.category: row.last_seen_at
        for row in UserNotificationReadState.objects.filter(user=user)
    }

    dtr_unread, dtr_items = _collect_dtr_notifications(
        user=user,
        leader=leader,
        own_teacher=own_teacher,
        seen_map=seen_map,
        recent_cutoff=recent_cutoff,
    )
    passes_unread, passes_items = _collect_gate_pass_notifications(
        user=user,
        leader=leader,
        can_teach=can_teach,
        own_teacher=own_teacher,
        seen_map=seen_map,
        day_start=day_start,
        day_end=day_end,
        recent_cutoff=recent_cutoff,
    )
    geofence_unread, cutting_unread, geo_items = _collect_geofence_and_cutting_notifications(
        user=user,
        leader=leader,
        can_teach=can_teach,
        own_teacher=own_teacher,
        seen_map=seen_map,
        recent_cutoff=recent_cutoff,
    )
    impact_unread, impact_items = _collect_sardo_impact_notifications(
        user=user,
        leader=leader,
        own_teacher=own_teacher,
        seen_map=seen_map,
        today=today,
    )
    users_unread, users_items = _collect_users_notifications(
        admin_only=admin_only,
        seen_map=seen_map,
        now=now,
    )
    dashboard_unread, notice_items = _collect_school_notices(
        seen_map=seen_map,
        today=today,
    )
    feedback_unread, feedback_items = _collect_feedback_notifications(
        user=user,
        seen_map=seen_map,
        recent_cutoff=recent_cutoff,
    )

    raw_counts = {
        "dtr": dtr_unread,
        "gate-passes": passes_unread,
        "geofence": geofence_unread,
        "advisory-monitor": cutting_unread,
        "impact": impact_unread,
        "users": users_unread,
        "dashboard": dashboard_unread + feedback_unread,
    }
    badges = {k: v for k, v in raw_counts.items() if v > 0}
    total_unread = sum(badges.values())

    all_items = (
        dtr_items
        + passes_items
        + geo_items
        + impact_items
        + users_items
        + notice_items
        + feedback_items
    )
    unread_items = [it for it in all_items if not it["is_seen"]]
    seen_items = [it for it in all_items if it["is_seen"]]

    unread_items.sort(key=lambda it: it["_sort_ts"], reverse=True)
    seen_items.sort(key=lambda it: it["_sort_ts"], reverse=True)

    # Keep all recent unread items (up to 30) plus up to 6 recently seen items for quick jump-back.
    selected_items = unread_items[:30] + seen_items[:6]
    cleaned_items = []
    for it in selected_items:
        copy = dict(it)
        copy.pop("_sort_ts", None)
        cleaned_items.append(copy)

    return {
        "ok": True,
        "generated_at": timezone.localtime(now).isoformat(),
        "total_unread": total_unread,
        "badges": badges,
        "category_labels": CATEGORY_LABELS,
        "items": cleaned_items,
    }


def get_user_notifications_payload(user) -> dict:
    """Return short-TTL cached role-scoped notifications invalidated immediately on school mutations."""
    today = timezone.localdate()
    role = get_user_role(user)
    admin_only = is_system_admin(user)
    uid = getattr(user, "id", 0) or 0
    cache_key = (
        f"accounts:notifications:u{uid}:r{role}:a{int(admin_only)}:d{today}"
        f":va{get_cache_version('attendance')}:vc{get_cache_version('campus')}"
        f":vd{get_cache_version('dtr')}:vs{get_cache_version('school')}"
        f":vac{get_cache_version('accounts')}"
        f":vn{get_cache_version(f'notif_u{uid}')}"
    )
    return get_or_compute_cached(
        cache_key,
        lambda: _compute_user_notifications_payload(user),
        timeout=15,
    )


@transaction.atomic
def mark_user_notifications_seen(user, categories: list[str]) -> dict:
    """Persist last_seen_at=now for the requested categories and return refreshed counts."""
    now = timezone.now()
    normalized: list[str] = []
    for raw in categories:
        cat = normalize_notification_category(raw)
        if cat == "all":
            normalized = list(ALL_NOTIFICATION_CATEGORIES)
            break
        if cat and cat not in normalized:
            normalized.append(cat)

    if not categories:
        normalized = list(ALL_NOTIFICATION_CATEGORIES)

    for cat in normalized:
        UserNotificationReadState.objects.update_or_create(
            user=user,
            category=cat,
            defaults={"last_seen_at": now},
        )

    uid = getattr(user, "id", 0) or 0
    bump_cache_version(f"notif_u{uid}")
    payload = _compute_user_notifications_payload(user)
    payload["marked_categories"] = normalized
    payload["seen_at"] = timezone.localtime(now).isoformat()
    return payload
