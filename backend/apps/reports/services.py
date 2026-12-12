# AttendSure Backend - Reports Business Logic Services
# File: D:\AttendSure\backend\apps\reports\services.py

from django.core.cache import cache
from django.db import transaction
from django.utils import timezone

from apps.accounts.models import TeacherProfile
from apps.accounts.selectors import get_dept_head_teacher_ids, resolve_teacher_for_user
from apps.campus.models import LoafingIncident, MonthlyTimeRecord
from apps.reports.query_selectors.dtr import format_default_dtr_regular_hours
from common.audit import record_audit_log
from common.cache_utils import bump_cache_version
from common.exceptions import AppError
from common.permissions import get_user_role, is_department_head, is_school_leader
from common.time_utils import local_day_bounds, parse_local_date
from common.validators import clean_text as _clean_text, parse_positive_int


@transaction.atomic
def process_monthly_dtr_action(
    *,
    request,
    action: str,
    month: int,
    year: int,
    teacher_id: int | None = None,
    data: dict | None = None,
) -> dict:
    payload = data or {}
    user = request.user
    role = get_user_role(user)
    leader = is_school_leader(user)
    own_teacher = resolve_teacher_for_user(user)

    raw_target = teacher_id if teacher_id is not None else payload.get("teacher_id")
    if raw_target is not None and str(raw_target).strip() != "":
        parsed_tid = parse_positive_int(raw_target)
        if parsed_tid is None:
            raise AppError("INVALID_TEACHER_ID", "Teacher ID must be a valid positive number.", 400)
        teacher = TeacherProfile.objects.select_related("user").filter(id=parsed_tid).first()
    else:
        teacher = own_teacher
    if not teacher:
        raise AppError("TEACHER_NOT_FOUND", "Teacher profile not found.", 404)

    if is_department_head(user):
        dept_teacher_ids = get_dept_head_teacher_ids(own_teacher) if own_teacher else set()
        if teacher.id not in dept_teacher_ids:
            raise AppError(
                "FORBIDDEN",
                "You can only manage Daily Time Records for teachers inside your own department.",
                403,
            )

    clean_action = str(action or "").strip().upper()

    if clean_action == "SUBMIT_DTR":
        if not leader and (not own_teacher or own_teacher.id != teacher.id):
            raise AppError(
                "FORBIDDEN", "You can only submit your own Daily Time Record.", 403
            )

        dtr, _ = MonthlyTimeRecord.objects.get_or_create(
            teacher=teacher,
            month=month,
            year=year,
            defaults={"regular_hours": format_default_dtr_regular_hours()},
        )
        if dtr.is_dept_head_approved and not user.is_superuser:
            raise AppError(
                "ALREADY_APPROVED", "Approved DTRs are locked against edits.", 400
            )

        reg = _clean_text(
            payload.get("regular_days_hours") or payload.get("regular_hours"), 100
        )
        sat = _clean_text(
            payload.get("saturdays_hours") or payload.get("saturday_hours"), 100
        )
        if reg:
            dtr.regular_hours = reg
        if sat:
            dtr.saturday_hours = sat
        dtr.is_submitted = True
        dtr.submitted_at = timezone.now()
        dtr.save()
        bump_cache_version("dtr")

        record_audit_log(
            request=request,
            table_name=dtr._meta.db_table,
            record_id=dtr.id,
            action="SUBMIT",
            new_data={"month": month, "year": year, "teacher_id": teacher.id},
        )
        return {"ok": True, "message": "Daily Time Record certified and submitted."}

    if clean_action == "APPROVE_DEPT_HEAD":
        if not leader:
            raise AppError(
                "FORBIDDEN",
                "Only Department Heads, Principals, or Admins can approve DTRs.",
                403,
            )
        if teacher.user_id == user.id and not user.is_superuser:
            raise AppError(
                "SELF_APPROVAL_FORBIDDEN",
                "You cannot approve your own Daily Time Record. Another Department Head or Principal must approve it.",
                403,
            )

        dtr, _ = MonthlyTimeRecord.objects.get_or_create(
            teacher=teacher,
            month=month,
            year=year,
            defaults={"regular_hours": format_default_dtr_regular_hours()},
        )
        if "regular_days_hours" in payload or "regular_hours" in payload:
            reg = _clean_text(
                payload.get("regular_days_hours") or payload.get("regular_hours"), 100
            )
            if reg:
                dtr.regular_hours = reg
        if "saturdays_hours" in payload or "saturday_hours" in payload:
            sat = _clean_text(
                payload.get("saturdays_hours") or payload.get("saturday_hours"), 100
            )
            if sat:
                dtr.saturday_hours = sat

        dtr.is_submitted = True
        dtr.is_dept_head_approved = True
        dtr.approved_by = user
        dtr.dept_head_approved_at = timezone.now()
        dtr.save()
        bump_cache_version("dtr")

        record_audit_log(
            request=request,
            table_name=dtr._meta.db_table,
            record_id=dtr.id,
            action="APPROVE",
            new_data={"month": month, "year": year, "teacher_id": teacher.id},
        )
        return {
            "ok": True,
            "message": f"Official DTR approved for {teacher.full_name}.",
        }

    if clean_action == "EXCUSE_LOAFING":
        if not (user.is_superuser or role in ("ADMIN", "PRINCIPAL")):
            raise AppError(
                "FORBIDDEN",
                "Only the School Principal or System Admin can excuse teacher loafing alerts.",
                403,
            )
        if teacher.user_id == user.id and not user.is_superuser:
            raise AppError(
                "SELF_RESOLUTION_FORBIDDEN",
                "You cannot excuse your own campus alert. Another school leader must review it.",
                403,
            )

        raw_date = str(payload.get("date_str") or "").strip()
        remarks = _clean_text(payload.get("remarks"), 240)
        if not remarks:
            raise AppError(
                "REMARKS_REQUIRED",
                "Official remarks are required to excuse an alert.",
                400,
            )

        incident_dt = parse_local_date(raw_date)
        if not incident_dt:
            raise AppError(
                "INVALID_DATE", "Valid incident date (YYYY-MM-DD) is required.", 400
            )

        inc_start, inc_end = local_day_bounds(incident_dt)
        updated_count = LoafingIncident.objects.filter(
            teacher=teacher,
            incident_type__in=[
                "TEACHER_OUTSIDE_GEOFENCE",
                "TEACHER_SIGNAL_LOST",
                "EXPIRED_EXIT_PASS",
            ],
            detected_at__gte=inc_start,
            detected_at__lt=inc_end,
        ).update(
            status="EXCUSED",
            remarks=remarks,
            resolved_at=timezone.now(),
            reviewed_by=user,
        )
        cache_keys = ["dashboard:leader", "reports:system_status"]
        if teacher.user_id:
            cache_keys.append(f"dashboard:teacher:{teacher.user_id}")
        cache.delete_many(cache_keys)
        bump_cache_version("dtr", "campus")

        record_audit_log(
            request=request,
            table_name=LoafingIncident._meta.db_table,
            record_id=teacher.id,
            action="EXCUSE",
            new_data={
                "date": str(incident_dt),
                "remarks": remarks,
                "updated": updated_count,
            },
        )
        return {
            "ok": True,
            "message": f"Teacher loafing alert on {incident_dt} marked as excused.",
        }

    raise AppError("INVALID_ACTION", f"Unsupported DTR action: {clean_action}", 400)
