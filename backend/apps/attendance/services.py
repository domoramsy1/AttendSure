# AttendSure Backend - Attendance Business Logic Services
# File: D:\AttendSure\backend\apps\attendance\services.py

# D:\AttendSure\backend\apps\attendance\services.py
from datetime import datetime, time as dt_time, timedelta
import uuid as uuid_lib
from django.conf import settings
from django.core.cache import cache
from django.db import IntegrityError, connection, transaction
from django.db.models import Q as DbQ
from django.utils import timezone
from django.utils.dateparse import parse_datetime

from apps.accounts.models import TeacherProfile
from apps.accounts.selectors import (
    get_dept_head_section_ids,
    get_scoped_section_ids_for_user,
    get_teacher_section_ids,
    get_teacher_student_ids,
    resolve_teacher_for_user,
)
from apps.campus.selectors import get_active_campus_coords
from apps.school.models import ClassPeriod, SchoolHoliday, Section, Subject, period_runs_on_weekday
from apps.school.selectors import format_section_label
from apps.students.models import ACTIVE_ENROLLMENT_STATUSES, Enrollment, Student
from common.cache_utils import bump_cache_version
from common.exceptions import AppError
from common.gps import verify_campus_gps
from common.media import build_media_url
from common.permissions import is_admin_or_principal, is_department_head, is_school_leader
from common.qr_signer import verify_student_qr
from common.time_utils import format_time_12h, local_day_bounds
from common.validators import parse_positive_int
from .models import ClassAttendance, DailyAttendance, ExitPass


def _invalidate_live_attendance_caches(user_id: int | None = None, adviser_user_id: int | None = None) -> None:
    keys = ["dashboard:leader", "reports:system_status"]
    if user_id:
        keys.append(f"dashboard:teacher:{user_id}")
    if adviser_user_id:
        keys.append(f"dashboard:teacher:{adviser_user_id}")
    cache.delete_many(keys)
    bump_cache_version("attendance")


def determine_arrival_status(period: ClassPeriod | None, scanned_at, grace_minutes: int = 15) -> str:
    if not period or not period.start_time:
        return "PRESENT"
    local_dt = timezone.localtime(scanned_at)
    cutoff = timezone.make_aware(
        datetime.combine(local_dt.date(), period.start_time),
        timezone.get_current_timezone(),
    ) + timedelta(minutes=grace_minutes)
    return "LATE" if local_dt > cutoff else "PRESENT"


def _parse_uuid(raw_val) -> uuid_lib.UUID | None:
    if not raw_val:
        return None
    try:
        return uuid_lib.UUID(str(raw_val).strip())
    except (ValueError, TypeError):
        return None


def _resolve_open_cutting_incidents(
    pairs_and_statuses: list[tuple[int, int, object, str]],
    resolved_at,
) -> int:
    """
    Auto-resolves OPEN STUDENT_CUTTING_CLASS alerts when attendance is recorded as
    PRESENT, LATE, or EXCUSED for the same (enrollment, class_period, attendance_date).
    """
    from apps.campus.models import LoafingIncident

    buckets: dict[str, dict[tuple[object, int], set[int]]] = {
        "EXCUSED": {},
        "RETURNED": {},
    }
    for enr_id, period_id, att_date, status_code in pairs_and_statuses:
        clean_st = str(status_code or "").upper().strip()
        if clean_st == "EXCUSED":
            target_resolution = "EXCUSED"
        elif clean_st in ("PRESENT", "LATE"):
            target_resolution = "RETURNED"
        else:
            continue
        if enr_id and period_id and att_date:
            buckets[target_resolution].setdefault((att_date, period_id), set()).add(enr_id)

    total_updated = 0
    for target_resolution, grouped in buckets.items():
        if not grouped:
            continue
        cond = DbQ()
        for (att_date, period_id), enr_ids in grouped.items():
            day_start, day_end = local_day_bounds(att_date)
            cond |= DbQ(
                enrollment_id__in=enr_ids,
                class_period_id=period_id,
                detected_at__gte=day_start,
                detected_at__lt=day_end,
            )
        total_updated += (
            LoafingIncident.objects.filter(
                incident_type="STUDENT_CUTTING_CLASS",
                status="OPEN",
            )
            .filter(cond)
            .update(status=target_resolution, resolved_at=resolved_at)
        )
    return total_updated


def _get_or_create_homeroom_period(section: Section, fallback_teacher=None) -> ClassPeriod:
    Section.objects.select_for_update().filter(pk=section.id).only("id").first()
    existing = (
        ClassPeriod.objects.select_related("section", "section__adviser", "subject", "teacher")
        .filter(section=section, schedule_code=f"HR-{section.id}", is_active=True)
        .first()
    )
    if existing:
        return existing

    try:
        with transaction.atomic():
            homeroom_subj, _ = Subject.objects.get_or_create(
                code="HOMEROOM",
                defaults={
                    "title": "Advisory Homeroom",
                    "grade_level": section.grade_level,
                    "units": 1,
                },
            )
    except IntegrityError:
        homeroom_subj = Subject.objects.filter(code="HOMEROOM").first()
        if homeroom_subj is None:
            raise
    return ClassPeriod.objects.create(
        schedule_code=f"HR-{section.id}",
        section=section,
        subject=homeroom_subj,
        teacher=section.adviser or fallback_teacher,
        day_of_week="ALL_WEEKDAYS",
        start_time=dt_time(7, 30),
        end_time=dt_time(8, 30),
        is_active=True,
    )


def _compute_daily_attendance_values(
    class_records: list[ClassAttendance],
    *,
    recorder=None,
) -> tuple[str, dt_time | None, int | None]:
    """
    Computes `(status, time_in, recorded_by_id)` from all ClassAttendance rows for a single
    (enrollment_id, attendance_date) pair so single-student and bulk recomputes always agree.
    """
    recorder_id = getattr(recorder, "id", recorder)
    present_or_late = [r for r in class_records if r.status in ("PRESENT", "LATE")]
    if present_or_late:
        present_or_late.sort(
            key=lambda r: (
                timezone.localtime(r.scanned_at) if r.scanned_at else timezone.now(),
                (
                    r.class_period.start_time
                    if (r.class_period_id and r.class_period and r.class_period.start_time)
                    else dt_time.max
                ),
                r.id,
            )
        )
        earliest = present_or_late[0]
        computed_status = earliest.status
        computed_time_in = timezone.localtime(earliest.scanned_at).time() if earliest.scanned_at else None
        computed_recorder_id = earliest.recorded_by_id or recorder_id
    elif any(r.status == "EXCUSED" for r in class_records):
        computed_status = "EXCUSED"
        computed_time_in = None
        computed_recorder_id = class_records[0].recorded_by_id or recorder_id
    else:
        computed_status = "ABSENT"
        computed_time_in = None
        computed_recorder_id = class_records[0].recorded_by_id or recorder_id

    return computed_status, computed_time_in, computed_recorder_id


def recompute_daily_attendance(
    *,
    enrollment_id: int,
    attendance_date,
    recorder=None,
    remarks: str | None = None,
) -> DailyAttendance | None:
    """
    Recomputes DailyAttendance safely from all ClassAttendance records for the given
    (enrollment_id, attendance_date), so later period scans or manual edits never
    overwrite an earlier valid arrival time_in or daily status.
    """
    class_records = list(
        ClassAttendance.objects.filter(
            enrollment_id=enrollment_id,
            attendance_date=attendance_date,
        )
        .select_related("class_period")
        .order_by("scanned_at", "class_period__start_time", "id")
    )
    existing = DailyAttendance.objects.filter(
        enrollment_id=enrollment_id,
        attendance_date=attendance_date,
    ).first()

    if not class_records:
        if existing:
            existing.delete()
        return None

    computed_status, computed_time_in, computed_recorder_id = _compute_daily_attendance_values(
        class_records, recorder=recorder
    )

    if existing:
        update_fields = []
        if existing.status != computed_status:
            existing.status = computed_status
            update_fields.append("status")
        if existing.time_in != computed_time_in:
            existing.time_in = computed_time_in
            update_fields.append("time_in")
        if computed_recorder_id and not existing.recorded_by_id:
            existing.recorded_by_id = computed_recorder_id
            update_fields.append("recorded_by_id")
        if remarks and not existing.remarks:
            existing.remarks = remarks[:255]
            update_fields.append("remarks")
        if update_fields:
            update_fields.append("updated_at")
            existing.save(update_fields=update_fields)
        return existing

    try:
        with transaction.atomic():
            return DailyAttendance.objects.create(
                enrollment_id=enrollment_id,
                attendance_date=attendance_date,
                time_in=computed_time_in,
                status=computed_status,
                recorded_by_id=computed_recorder_id,
                remarks=(remarks or "Attendance log")[:255],
            )
    except IntegrityError:
        existing = DailyAttendance.objects.filter(
            enrollment_id=enrollment_id,
            attendance_date=attendance_date,
        ).first()
        if not existing:
            raise
        existing.status = computed_status
        existing.time_in = computed_time_in
        if computed_recorder_id and not existing.recorded_by_id:
            existing.recorded_by_id = computed_recorder_id
        if remarks and not existing.remarks:
            existing.remarks = remarks[:255]
        existing.save(update_fields=["status", "time_in", "recorded_by_id", "remarks", "updated_at"])
        return existing


def recompute_daily_attendance_bulk(
    *,
    enrollment_ids: list[int] | set[int],
    attendance_date,
    recorder=None,
    remarks_by_enrollment: dict[int, str] | None = None,
    default_remarks: str = "Attendance log",
) -> None:
    """
    Recomputes DailyAttendance for a batch of enrollments on a single date in constant
    O(1) SQL queries using bulk_create and bulk_update, matching recompute_daily_attendance().
    """
    unique_enr_ids = list(dict.fromkeys(enrollment_ids))
    if not unique_enr_ids:
        return

    records_by_enr: dict[int, list[ClassAttendance]] = {eid: [] for eid in unique_enr_ids}
    for row in (
        ClassAttendance.objects.filter(
            enrollment_id__in=unique_enr_ids,
            attendance_date=attendance_date,
        )
        .select_related("class_period")
        .order_by("scanned_at", "class_period__start_time", "id")
    ):
        records_by_enr.setdefault(row.enrollment_id, []).append(row)

    existing_by_enr: dict[int, DailyAttendance] = {
        da.enrollment_id: da
        for da in DailyAttendance.objects.filter(
            enrollment_id__in=unique_enr_ids,
            attendance_date=attendance_date,
        )
    }

    now = timezone.now()
    remarks_map = remarks_by_enrollment or {}
    to_create: list[DailyAttendance] = []
    to_update: list[DailyAttendance] = []
    to_delete_ids: list[int] = []

    for eid in unique_enr_ids:
        class_records = records_by_enr.get(eid) or []
        existing = existing_by_enr.get(eid)

        if not class_records:
            if existing:
                to_delete_ids.append(existing.id)
            continue

        computed_status, computed_time_in, computed_recorder_id = _compute_daily_attendance_values(
            class_records, recorder=recorder
        )
        specific_remark = remarks_map.get(eid)
        row_remark = (specific_remark or default_remarks or "Attendance log")[:255]

        if existing:
            changed = False
            if existing.status != computed_status:
                existing.status = computed_status
                changed = True
            if existing.time_in != computed_time_in:
                existing.time_in = computed_time_in
                changed = True
            if computed_recorder_id and not existing.recorded_by_id:
                existing.recorded_by_id = computed_recorder_id
                changed = True
            if specific_remark and not existing.remarks:
                existing.remarks = row_remark
                changed = True
            if changed:
                existing.updated_at = now
                to_update.append(existing)
        else:
            to_create.append(
                DailyAttendance(
                    enrollment_id=eid,
                    attendance_date=attendance_date,
                    time_in=computed_time_in,
                    status=computed_status,
                    recorded_by_id=computed_recorder_id,
                    remarks=row_remark,
                )
            )

    if to_delete_ids:
        DailyAttendance.objects.filter(id__in=to_delete_ids).delete()
    if to_create:
        DailyAttendance.objects.bulk_create(to_create, ignore_conflicts=True)
    if to_update:
        DailyAttendance.objects.bulk_update(
            to_update,
            ["status", "time_in", "recorded_by_id", "remarks", "updated_at"],
        )


@transaction.atomic
def record_student_qr_scan(
    *,
    user,
    raw_qr: str,
    period_id: int | None = None,
    client_scan_uuid=None,
    latitude=None,
    longitude=None,
    accuracy=None,
    is_mock_location: bool = False,
    request=None,
) -> dict:
    teacher = resolve_teacher_for_user(user)
    leader = is_school_leader(user)
    if not leader and (not teacher or not teacher.can_handle_classes):
        raise AppError(
            "FORBIDDEN",
            "Only assigned classroom teachers and school leaders can scan student QR cards.",
            403,
        )

    if is_mock_location:
        raise AppError(
            "INVALID_GPS",
            "A mock location setting appears to be turned on. Please disable mock locations in your phone settings and try again.",
            400,
        )

    has_lat = latitude not in (None, "")
    has_lon = longitude not in (None, "")
    if getattr(settings, "REQUIRE_GPS_FOR_QR_SCAN", False) and not leader:
        if not (has_lat and has_lon):
            raise AppError(
                "GPS_REQUIRED",
                "Campus GPS location is required to scan student QR cards.",
                400,
            )

    if has_lat and has_lon and not leader:
        c_lat, c_lon, radius, _ = get_active_campus_coords()
        gps = verify_campus_gps(
            latitude=latitude,
            longitude=longitude,
            campus_lat=c_lat,
            campus_lon=c_lon,
            radius_meters=radius,
            accuracy_meters=accuracy,
            is_mock_location=is_mock_location,
        )
        if not gps["is_valid"]:
            raise AppError("INVALID_GPS", gps["reason"], 400)
        if not gps["is_inside"]:
            raise AppError("OUTSIDE_CAMPUS", gps["reason"], 403)

    clean_raw = str(raw_qr or "").strip()
    if clean_raw.upper().startswith("ATTENDSURE:TEACHER:") or "ATTENDSURE_TEACHER_PASS" in clean_raw.upper():
        raise AppError(
            "TEACHER_QR_SCANNED",
            "That is a Teacher ID Pass. Please scan a Student QR card.",
            400,
        )

    qr_data = verify_student_qr(clean_raw)
    if not qr_data:
        raise AppError(
            "INVALID_QR",
            "We could not verify this QR card. Please ask the student to present their official AttendSure QR ID.",
            400,
        )

    student = Student.objects.filter(
        qr_token=qr_data.qr_token,
        lrn__iexact=qr_data.lrn,
        is_active=True,
    ).first()
    if not student:
        raise AppError(
            "STUDENT_NOT_FOUND",
            "This QR card is not linked to an active student yet. Please check with the class adviser or school admin.",
            404,
        )

    enrollment = (
        Enrollment.objects.filter(
            student=student,
            status__in=ACTIVE_ENROLLMENT_STATUSES,
            section__is_active=True,
        )
        .select_related("section", "section__grade_level", "section__adviser")
        .order_by("-section__school_year__is_active", "-id")
        .first()
    )
    if not enrollment or not enrollment.section:
        raise AppError(
            "NOT_ENROLLED",
            f"{student.full_name} is not enrolled in an active section yet. Assign a section under Students first.",
            400,
        )

    section = enrollment.section
    section_label = format_section_label(
        section.grade_level.name if section.grade_level else "", section.name
    )

    period_qs = ClassPeriod.objects.filter(section=section, is_active=True).select_related(
        "subject", "teacher"
    )
    active_period = None
    if period_id:
        active_period = period_qs.filter(id=period_id).first()
        if not active_period:
            other_period = ClassPeriod.objects.filter(id=period_id, is_active=True).only("id", "section_id").first()
            if other_period:
                raise AppError(
                    "WRONG_SECTION_PERIOD",
                    f"{student.full_name} ({section_label}) does not belong to the selected class period.",
                    400,
                )
            if period_qs.exists() or period_id != section.id:
                raise AppError(
                    "PERIOD_NOT_FOUND",
                    "Selected class period was not found or is inactive.",
                    400,
                )
    now = timezone.now()
    local_now = timezone.localtime(now)
    today = local_now.date()
    today_weekday = today.isoweekday()

    if not active_period and teacher:
        teacher_periods = list(period_qs.filter(teacher=teacher).order_by("start_time"))
        active_period = (
            next((p for p in teacher_periods if period_runs_on_weekday(p.day_of_week, today_weekday)), None)
            or (teacher_periods[0] if teacher_periods else None)
        )

    is_adviser = bool(teacher and section.adviser_id == teacher.id)
    exec_leader = is_admin_or_principal(user)
    dept_in_scope = bool(
        is_department_head(user) and teacher and section.id in get_dept_head_section_ids(teacher)
    )
    if not (
        exec_leader
        or dept_in_scope
        or is_adviser
        or (active_period and teacher and active_period.teacher_id == teacher.id)
    ):
        raise AppError(
            "FORBIDDEN_SECTION",
            f"You are not listed as a teacher or adviser for {section_label}. Switch to one of your assigned classes to scan.",
            403,
        )

    if active_period:
        target_period = active_period
    else:
        ordered_periods = list(period_qs.order_by("start_time"))
        target_period = (
            next((p for p in ordered_periods if period_runs_on_weekday(p.day_of_week, today_weekday)), None)
            or (ordered_periods[0] if ordered_periods else None)
        )
    if not target_period:
        target_period = _get_or_create_homeroom_period(section, fallback_teacher=teacher)

    earlier_period_ids = [
        p.id
        for p in ClassPeriod.objects.filter(
            section=section, is_active=True, start_time__lt=target_period.start_time
        ).only("id", "day_of_week")
        if period_runs_on_weekday(p.day_of_week, today_weekday)
    ]
    if earlier_period_ids:
        attended_earlier_ids = set(
            ClassAttendance.objects.filter(
                enrollment=enrollment,
                attendance_date=today,
                class_period_id__in=earlier_period_ids,
                status__in=["PRESENT", "LATE", "EXCUSED"],
            ).values_list("class_period_id", flat=True)
        )
        missed_count = sum(1 for pid in earlier_period_ids if pid not in attended_earlier_ids)
    else:
        missed_count = 0
    note = (
        f"Cutting class check: missed {missed_count} earlier class period(s) today."
        if missed_count > 0
        else ""
    )

    arrival_status = determine_arrival_status(target_period, now)
    recorder = teacher or target_period.teacher
    parsed_uuid = _parse_uuid(client_scan_uuid)

    existing_by_uuid = (
        ClassAttendance.objects.select_related("class_period")
        .filter(client_scan_uuid=parsed_uuid)
        .first()
        if parsed_uuid
        else None
    )
    if existing_by_uuid:
        if existing_by_uuid.enrollment_id != enrollment.id:
            raise AppError(
                "DUPLICATE_EVENT_ID",
                "This scan event ID was already recorded for another student.",
                409,
            )
        if (
            existing_by_uuid.class_period_id != target_period.id
            or existing_by_uuid.attendance_date != today
        ):
            raise AppError(
                "DUPLICATE_EVENT_ID",
                "This scan event ID was already recorded for a different class period or date.",
                409,
            )
        record = existing_by_uuid
        created = False
        upgraded_from_absent = False
    else:
        try:
            with transaction.atomic():
                record, created = ClassAttendance.objects.get_or_create(
                    enrollment=enrollment,
                    class_period=target_period,
                    attendance_date=today,
                    defaults={
                        "recorded_by": recorder,
                        "scanned_at": now,
                        "scan_method": "QR",
                        "status": arrival_status,
                        "client_scan_uuid": parsed_uuid,
                    },
                )
        except IntegrityError:
            record = ClassAttendance.objects.filter(
                enrollment=enrollment,
                class_period=target_period,
                attendance_date=today,
            ).first()
            if record is None and parsed_uuid:
                record = ClassAttendance.objects.filter(client_scan_uuid=parsed_uuid).first()
                if record is not None and (
                    record.enrollment_id != enrollment.id
                    or record.class_period_id != target_period.id
                    or record.attendance_date != today
                ):
                    raise AppError(
                        "DUPLICATE_EVENT_ID",
                        "This scan event ID was already recorded for another student, class period, or date.",
                        409,
                    )
            if record is None:
                raise
            created = False

        upgraded_from_absent = False
        if not created and record.status == "ABSENT":
            record.recorded_by = recorder
            record.scanned_at = now
            record.scan_method = "QR"
            record.status = arrival_status
            if parsed_uuid:
                record.client_scan_uuid = parsed_uuid
            record.save(
                update_fields=[
                    "recorded_by",
                    "scanned_at",
                    "scan_method",
                    "status",
                    "client_scan_uuid",
                ]
            )
            upgraded_from_absent = True

    if record.status in ("PRESENT", "LATE", "EXCUSED"):
        if _resolve_open_cutting_incidents(
            [(enrollment.id, record.class_period_id, record.attendance_date, record.status)],
            resolved_at=now,
        ):
            bump_cache_version("campus")

    if created or upgraded_from_absent:
        recompute_daily_attendance(
            enrollment_id=enrollment.id,
            attendance_date=today,
            recorder=recorder,
            remarks=(note or "QR attendance")[:255],
        )

    adviser_uid = section.adviser.user_id if (section.adviser_id and section.adviser) else None
    _invalidate_live_attendance_caches(user_id=user.id, adviser_user_id=adviser_uid)

    local_scan_dt = timezone.localtime(record.scanned_at)
    return {
        "ok": True,
        "success": True,
        "is_duplicate": not (created or upgraded_from_absent),
        "student_id": student.id,
        "enrollment_id": enrollment.id,
        "period_id": record.class_period_id,
        "student_name": student.full_name,
        "lrn": student.lrn,
        "section": section_label,
        "status": record.status,
        "scanned_at": format_time_12h(local_scan_dt, include_seconds=True),
        "scanned_at_iso": local_scan_dt.isoformat(),
        "attendance_note": note,
        "photo_url": build_media_url(student.photo, request),
    }


@transaction.atomic
def sync_offline_qr_scans(*, user, raw_scans: list[dict]) -> dict:
    """
    Duplicate-safe O(1) SQL batch processor for offline camera QR queues.
    - Uses client_event_id (or legacy client_scan_uuid) as a unique idempotency key.
    - Preserves original device scanned_at timestamps while recording server synced_at.
    - Strictly validates QR signatures, timestamps, active enrollment, and teacher section scope.
    - Returns clear per-item results ("synced", "already_synced", or "rejected") so clients
      only remove confirmed items from their local offline queue.
    """
    teacher = resolve_teacher_for_user(user)
    leader = is_school_leader(user)
    if not leader and (not teacher or not teacher.can_handle_classes):
        raise AppError(
            "FORBIDDEN",
            "Only assigned classroom teachers and school leaders can sync offline scans.",
            403,
        )

    server_sync_time = timezone.now()
    max_future_dt = server_sync_time + timedelta(minutes=30)
    min_past_dt = server_sync_time - timedelta(days=365)

    allowed_section_ids = get_scoped_section_ids_for_user(user)
    exec_leader = is_admin_or_principal(user)
    is_dh = is_department_head(user)

    batch = list(raw_scans[:500])
    results: list[dict | None] = [None] * len(batch)
    parsed_entries: list[dict] = []
    tokens: set[str] = set()
    lrns: set[str] = set()
    client_uuids: set[uuid_lib.UUID] = set()

    def _reject_item(
        idx: int,
        reason: str,
        *,
        event_id_str: str | None = None,
        student_lrn: str | None = None,
        student_name: str | None = None,
    ) -> None:
        results[idx] = {
            "index": idx,
            "client_event_id": event_id_str,
            "client_scan_uuid": event_id_str,
            "student_lrn": student_lrn,
            "student_name": student_name,
            "status": "rejected",
            "reason": reason,
        }

    for idx, item in enumerate(batch):
        if not isinstance(item, dict):
            _reject_item(idx, "Invalid scan entry format.")
            continue

        raw_event_id = item.get("client_event_id")
        if raw_event_id in (None, ""):
            raw_event_id = item.get("client_scan_uuid")

        scan_uuid = None
        event_id_str = None
        if raw_event_id not in (None, ""):
            scan_uuid = _parse_uuid(raw_event_id)
            if scan_uuid is None:
                _reject_item(idx, "Invalid scan event ID format.", event_id_str=str(raw_event_id)[:64])
                continue
            event_id_str = str(scan_uuid)

        raw_ts = item.get("scanned_at")
        if raw_ts not in (None, ""):
            try:
                scan_dt = parse_datetime(str(raw_ts).strip())
            except (ValueError, TypeError, OverflowError):
                scan_dt = None
            if scan_dt is None:
                _reject_item(idx, "Invalid scan timestamp format.", event_id_str=event_id_str)
                continue
            try:
                if timezone.is_naive(scan_dt):
                    scan_dt = timezone.make_aware(scan_dt, timezone.get_current_timezone())
                local_scan_date = timezone.localtime(scan_dt).date()
            except (ValueError, OverflowError):
                _reject_item(idx, "Invalid scan timestamp format.", event_id_str=event_id_str)
                continue
            if scan_dt > max_future_dt:
                _reject_item(idx, "Scan timestamp is too far in the future.", event_id_str=event_id_str)
                continue
            if scan_dt < min_past_dt:
                _reject_item(idx, "Scan timestamp is too old to sync.", event_id_str=event_id_str)
                continue
        else:
            scan_dt = server_sync_time
            local_scan_date = timezone.localtime(scan_dt).date()

        qr_data = verify_student_qr(item.get("qr_token") or item.get("qr_text") or item.get("code") or "")
        if not qr_data:
            _reject_item(idx, "Invalid or tampered student QR ID.", event_id_str=event_id_str)
            continue

        raw_lrn = str(item.get("student_lrn") or "").strip()
        if raw_lrn and raw_lrn.lower() != qr_data.lrn.lower():
            _reject_item(
                idx,
                "Student LRN does not match the signed QR ID.",
                event_id_str=event_id_str,
                student_lrn=raw_lrn,
            )
            continue

        raw_pid = item.get("schedule_id") if item.get("schedule_id") not in (None, "") else item.get("period_id")
        pid = None
        if raw_pid not in (None, ""):
            pid = parse_positive_int(raw_pid)
            if pid is None:
                _reject_item(
                    idx,
                    "Invalid class period ID.",
                    event_id_str=event_id_str,
                    student_lrn=qr_data.lrn,
                )
                continue

        if scan_uuid:
            client_uuids.add(scan_uuid)
        tokens.add(qr_data.qr_token)
        lrns.add(qr_data.lrn)
        parsed_entries.append(
            {
                "idx": idx,
                "qr": qr_data,
                "period_id": pid,
                "scanned_at": scan_dt,
                "scan_date": local_scan_date,
                "client_scan_uuid": scan_uuid,
                "event_id_str": event_id_str,
            }
        )

    if not parsed_entries:
        final_results = [r for r in results if r is not None]
        return {
            "ok": True,
            "success": True,
            "synced_count": 0,
            "already_synced_count": 0,
            "duplicate_count": 0,
            "rejected_count": len(final_results),
            "synced_at": server_sync_time.isoformat(),
            "results": final_results,
        }

    student_by_pair: dict[tuple[str, str], Student] = {
        (st.lrn.lower(), st.qr_token): st
        for st in Student.objects.filter(qr_token__in=tokens, is_active=True)
    }
    student_ids = [st.id for st in student_by_pair.values()]

    enrollment_by_student: dict[int, Enrollment] = {}
    for enr in (
        Enrollment.objects.filter(
            student_id__in=student_ids,
            section__is_active=True,
            status__in=ACTIVE_ENROLLMENT_STATUSES,
        )
        .select_related("section", "section__adviser", "section__grade_level")
        .order_by("-section__school_year__is_active", "-id")
    ):
        enrollment_by_student.setdefault(enr.student_id, enr)

    section_ids = {enr.section_id for enr in enrollment_by_student.values()}
    requested_pids = {e["period_id"] for e in parsed_entries if e["period_id"] is not None}

    period_by_id: dict[int, ClassPeriod] = {}
    periods_by_sec: dict[int, list[ClassPeriod]] = {}
    teacher_periods_by_sec: dict[int, list[ClassPeriod]] = {}
    period_qs = ClassPeriod.objects.filter(is_active=True)
    if section_ids or requested_pids:
        period_qs = period_qs.filter(DbQ(section_id__in=section_ids) | DbQ(id__in=requested_pids))
    else:
        period_qs = ClassPeriod.objects.none()

    for cp in period_qs.order_by("section_id", "start_time", "id"):
        period_by_id[cp.id] = cp
        if cp.section_id in section_ids:
            periods_by_sec.setdefault(cp.section_id, []).append(cp)
            if teacher and cp.teacher_id == teacher.id:
                teacher_periods_by_sec.setdefault(cp.section_id, []).append(cp)

    enr_ids = [enr.id for enr in enrollment_by_student.values()]
    scan_dates = sorted({e["scan_date"] for e in parsed_entries})

    if connection.vendor == "postgresql":
        with connection.cursor() as cursor:
            for d in scan_dates:
                cursor.execute("SELECT pg_advisory_xact_lock(%s, %s)", [4043, d.toordinal()])

    existing_qs_cond = DbQ(enrollment_id__in=enr_ids, attendance_date__in=scan_dates)
    if client_uuids:
        existing_qs_cond |= DbQ(client_scan_uuid__in=client_uuids)
    enr_id_set = set(enr_ids)
    scan_date_set = set(scan_dates)
    existing_class_rows_map: dict[tuple[int, int, object], ClassAttendance] = {}
    existing_uuid_map: dict[uuid_lib.UUID, tuple[int, int, object, str]] = {}
    for row in ClassAttendance.objects.select_for_update().filter(existing_qs_cond):
        if row.enrollment_id in enr_id_set and row.attendance_date in scan_date_set:
            existing_class_rows_map[(row.enrollment_id, row.class_period_id, row.attendance_date)] = row
        if row.client_scan_uuid and row.client_scan_uuid in client_uuids:
            existing_uuid_map[row.client_scan_uuid] = (
                row.enrollment_id,
                row.class_period_id,
                row.attendance_date,
                row.status,
            )
    existing_class_map: dict[tuple[int, int, object], str] = {
        key: row.status for key, row in existing_class_rows_map.items()
    }

    existing_daily_map: dict[tuple[int, object], DailyAttendance] = {
        (da.enrollment_id, da.attendance_date): da
        for da in DailyAttendance.objects.filter(
            enrollment_id__in=enr_ids,
            attendance_date__in=scan_dates,
        )
    }

    parsed_entries.sort(key=lambda e: (e["scanned_at"], e["idx"]))

    new_class_rows: list[ClassAttendance] = []
    new_class_meta: list[tuple[int, tuple[int, int, object], uuid_lib.UUID | None, str]] = []
    updated_class_rows: list[ClassAttendance] = []
    resolved_cutting_entries: list[tuple[int, int, object, str]] = []
    touched_enr_ids_by_date: dict[object, set[int]] = {}
    seen_batch_class_keys = set(existing_class_map.keys())
    seen_batch_uuids = set(existing_uuid_map.keys())
    already_synced_count = 0
    synced_count = 0

    for entry in parsed_entries:
        idx = entry["idx"]
        event_id_str = entry["event_id_str"]
        qr_lrn = entry["qr"].lrn

        st = student_by_pair.get((qr_lrn.lower(), entry["qr"].qr_token))
        if not st:
            _reject_item(
                idx,
                "Student record is inactive or could not be found.",
                event_id_str=event_id_str,
                student_lrn=qr_lrn,
            )
            continue

        enr = enrollment_by_student.get(st.id)
        if not enr:
            _reject_item(
                idx,
                "Student does not have an active school enrollment.",
                event_id_str=event_id_str,
                student_lrn=st.lrn,
                student_name=st.full_name,
            )
            continue

        if allowed_section_ids is not None and enr.section_id not in allowed_section_ids:
            _reject_item(
                idx,
                "You are not assigned to this student's class list.",
                event_id_str=event_id_str,
                student_lrn=st.lrn,
                student_name=st.full_name,
            )
            continue

        pid = entry["period_id"]
        is_adviser = bool(teacher and enr.section.adviser_id == teacher.id)
        if pid is not None:
            period = period_by_id.get(pid)
            if not period or period.section_id != enr.section_id:
                _reject_item(
                    idx,
                    "Student does not belong to the selected class period.",
                    event_id_str=event_id_str,
                    student_lrn=st.lrn,
                    student_name=st.full_name,
                )
                continue
        else:
            scan_weekday = entry["scan_date"].isoweekday()
            t_periods = teacher_periods_by_sec.get(enr.section_id) or []
            s_periods = periods_by_sec.get(enr.section_id) or []
            period = (
                next((p for p in t_periods if period_runs_on_weekday(p.day_of_week, scan_weekday)), None)
                or (t_periods[0] if t_periods else None)
                or next((p for p in s_periods if period_runs_on_weekday(p.day_of_week, scan_weekday)), None)
                or (s_periods[0] if s_periods else None)
            )
            if not period and (leader or is_adviser):
                period = _get_or_create_homeroom_period(enr.section, fallback_teacher=teacher)
                period_by_id[period.id] = period
                periods_by_sec.setdefault(enr.section_id, []).append(period)
                if teacher and period.teacher_id == teacher.id:
                    teacher_periods_by_sec.setdefault(enr.section_id, []).append(period)
            if not period:
                _reject_item(
                    idx,
                    "No active class period is set up for this section.",
                    event_id_str=event_id_str,
                    student_lrn=st.lrn,
                    student_name=st.full_name,
                )
                continue

        is_period_teacher = bool(teacher and period.teacher_id == teacher.id)
        dept_allowed = bool(is_dh and allowed_section_ids is not None and enr.section_id in allowed_section_ids)
        if not (exec_leader or dept_allowed or is_adviser or is_period_teacher):
            _reject_item(
                idx,
                "You can only sync scans for your own class period or advisory section.",
                event_id_str=event_id_str,
                student_lrn=st.lrn,
                student_name=st.full_name,
            )
            continue

        scan_uuid = entry["client_scan_uuid"]
        class_key = (enr.id, period.id, entry["scan_date"])

        if scan_uuid and scan_uuid in seen_batch_uuids:
            prior_enr_id, prior_pid, prior_date, prior_status = existing_uuid_map.get(
                scan_uuid, (enr.id, period.id, entry["scan_date"], "PRESENT")
            )
            if prior_enr_id != enr.id:
                _reject_item(
                    idx,
                    "This scan event ID was already recorded for another student.",
                    event_id_str=event_id_str,
                    student_lrn=st.lrn,
                    student_name=st.full_name,
                )
                continue
            if prior_pid != period.id or prior_date != entry["scan_date"]:
                _reject_item(
                    idx,
                    "This scan event ID was already recorded for a different class period or date.",
                    event_id_str=event_id_str,
                    student_lrn=st.lrn,
                    student_name=st.full_name,
                )
                continue
            already_synced_count += 1
            results[idx] = {
                "index": idx,
                "client_event_id": event_id_str,
                "client_scan_uuid": event_id_str,
                "student_id": st.id,
                "student_lrn": st.lrn,
                "student_name": st.full_name,
                "status": "already_synced",
                "attendance_status": prior_status,
                "scanned_at": entry["scanned_at"].isoformat(),
                "reason": "Attendance scan was already synced earlier.",
            }
            continue

        existing_row = existing_class_rows_map.get(class_key)
        if class_key in seen_batch_class_keys and not (existing_row and existing_row.status == "ABSENT"):
            already_synced_count += 1
            prior_status = existing_class_map.get(class_key, "PRESENT")
            results[idx] = {
                "index": idx,
                "client_event_id": event_id_str,
                "client_scan_uuid": event_id_str,
                "student_id": st.id,
                "student_lrn": st.lrn,
                "student_name": st.full_name,
                "status": "already_synced",
                "attendance_status": prior_status,
                "scanned_at": entry["scanned_at"].isoformat(),
                "reason": "Attendance scan was already synced earlier.",
            }
            continue

        status_val = determine_arrival_status(period, entry["scanned_at"])
        recorder_id = teacher.id if teacher else period.teacher_id
        local_scan_time = timezone.localtime(entry["scanned_at"]).time()

        if existing_row and existing_row.status == "ABSENT":
            # Upgrade an earlier ABSENT placeholder when a real offline QR scan arrives
            existing_row.scanned_at = entry["scanned_at"]
            existing_row.synced_at = server_sync_time
            existing_row.scan_method = "QR"
            existing_row.status = status_val
            existing_row.recorded_by_id = recorder_id
            if scan_uuid:
                existing_row.client_scan_uuid = scan_uuid
            updated_class_rows.append(existing_row)
            existing_class_rows_map.pop(class_key, None)
            touched_enr_ids_by_date.setdefault(entry["scan_date"], set()).add(enr.id)
            if status_val in ("PRESENT", "LATE", "EXCUSED"):
                resolved_cutting_entries.append((enr.id, period.id, entry["scan_date"], status_val))
        else:
            new_class_rows.append(
                ClassAttendance(
                    enrollment_id=enr.id,
                    class_period_id=period.id,
                    attendance_date=entry["scan_date"],
                    scanned_at=entry["scanned_at"],
                    synced_at=server_sync_time,
                    scan_method="QR",
                    status=status_val,
                    recorded_by_id=recorder_id,
                    client_scan_uuid=scan_uuid,
                )
            )
            new_class_meta.append((idx, class_key, scan_uuid, status_val))

        synced_count += 1
        seen_batch_class_keys.add(class_key)
        existing_class_map[class_key] = status_val
        if scan_uuid:
            seen_batch_uuids.add(scan_uuid)
            existing_uuid_map[scan_uuid] = (enr.id, period.id, entry["scan_date"], status_val)

        results[idx] = {
            "index": idx,
            "client_event_id": event_id_str,
            "client_scan_uuid": event_id_str,
            "student_id": st.id,
            "student_lrn": st.lrn,
            "student_name": st.full_name,
            "status": "synced",
            "attendance_status": status_val,
            "scanned_at": entry["scanned_at"].isoformat(),
            "synced_at": server_sync_time.isoformat(),
            "reason": "",
        }

    if new_class_rows:
        ClassAttendance.objects.bulk_create(new_class_rows, ignore_conflicts=True)
    if updated_class_rows:
        ClassAttendance.objects.bulk_update(
            updated_class_rows,
            ["scanned_at", "synced_at", "scan_method", "status", "recorded_by_id", "client_scan_uuid"],
        )

    if new_class_rows or updated_class_rows:
        persisted_class_rows = list(
            ClassAttendance.objects.filter(
                enrollment_id__in=enr_ids,
                attendance_date__in=scan_dates,
            ).select_related("class_period")
        )
        persisted_by_key: dict[tuple[int, int, object], ClassAttendance] = {
            (row.enrollment_id, row.class_period_id, row.attendance_date): row
            for row in persisted_class_rows
        }
        persisted_uuid_rows: dict[uuid_lib.UUID, tuple[int, int, object, str]] = {
            row.client_scan_uuid: (
                row.enrollment_id,
                row.class_period_id,
                row.attendance_date,
                row.status,
            )
            for row in persisted_class_rows
            if row.client_scan_uuid is not None
        }

        if new_class_meta:
            missing_uuids = [
                c_uuid
                for _, c_key, c_uuid, _ in new_class_meta
                if c_uuid is not None and c_key not in persisted_by_key and c_uuid not in persisted_uuid_rows
            ]
            if missing_uuids:
                for u, eid, pid_val, att_dt, st_val in ClassAttendance.objects.filter(
                    client_scan_uuid__in=missing_uuids
                ).values_list(
                    "client_scan_uuid",
                    "enrollment_id",
                    "class_period_id",
                    "attendance_date",
                    "status",
                ):
                    persisted_uuid_rows[u] = (eid, pid_val, att_dt, st_val)

            for item_idx, c_key, c_uuid, c_status in new_class_meta:
                enr_id_val, period_id_val, att_dt_val = c_key
                persisted_row = persisted_by_key.get(c_key)
                if persisted_row is not None:
                    if c_uuid is not None and persisted_row.client_scan_uuid != c_uuid:
                        synced_count = max(0, synced_count - 1)
                        if c_uuid in persisted_uuid_rows and persisted_uuid_rows[c_uuid][:3] != c_key:
                            results[item_idx]["status"] = "rejected"
                            results[item_idx]["reason"] = (
                                "This scan event ID was already recorded for another student, class period, or date."
                            )
                        else:
                            already_synced_count += 1
                            results[item_idx]["status"] = "already_synced"
                            results[item_idx]["attendance_status"] = persisted_row.status
                            results[item_idx]["reason"] = "Attendance scan was already synced earlier."
                        continue
                    touched_enr_ids_by_date.setdefault(att_dt_val, set()).add(enr_id_val)
                    if c_status in ("PRESENT", "LATE", "EXCUSED"):
                        resolved_cutting_entries.append((enr_id_val, period_id_val, att_dt_val, c_status))
                else:
                    synced_count = max(0, synced_count - 1)
                    if c_uuid is not None and c_uuid in persisted_uuid_rows:
                        p_enr, p_pid, p_dt, p_st = persisted_uuid_rows[c_uuid]
                        if (p_enr, p_pid, p_dt) == c_key:
                            already_synced_count += 1
                            results[item_idx]["status"] = "already_synced"
                            results[item_idx]["attendance_status"] = p_st
                            results[item_idx]["reason"] = "Attendance scan was already synced earlier."
                        else:
                            results[item_idx]["status"] = "rejected"
                            results[item_idx]["reason"] = (
                                "This scan event ID was already recorded for another student, class period, or date."
                            )
                    else:
                        results[item_idx]["status"] = "rejected"
                        results[item_idx]["reason"] = "Scan conflicted with a concurrent update and was not saved."

        if touched_enr_ids_by_date:
            rows_by_pair: dict[tuple[int, object], list[ClassAttendance]] = {}
            for row in persisted_class_rows:
                pair_enr_ids = touched_enr_ids_by_date.get(row.attendance_date)
                if pair_enr_ids and row.enrollment_id in pair_enr_ids:
                    rows_by_pair.setdefault((row.enrollment_id, row.attendance_date), []).append(row)

            new_daily_rows: list[DailyAttendance] = []
            updated_daily_rows: list[DailyAttendance] = []
            for att_dt_val, touched_enr_ids in touched_enr_ids_by_date.items():
                for enr_id_val in touched_enr_ids:
                    group_rows = rows_by_pair.get((enr_id_val, att_dt_val), [])
                    if not group_rows:
                        continue
                    computed_status, computed_time_in, computed_recorder_id = _compute_daily_attendance_values(
                        group_rows, recorder=teacher
                    )
                    existing_da = existing_daily_map.get((enr_id_val, att_dt_val))
                    if existing_da is not None:
                        if (
                            existing_da.status != computed_status
                            or existing_da.time_in != computed_time_in
                            or (computed_recorder_id and existing_da.recorded_by_id != computed_recorder_id)
                        ):
                            existing_da.status = computed_status
                            existing_da.time_in = computed_time_in
                            if computed_recorder_id:
                                existing_da.recorded_by_id = computed_recorder_id
                            updated_daily_rows.append(existing_da)
                    else:
                        new_daily_rows.append(
                            DailyAttendance(
                                enrollment_id=enr_id_val,
                                attendance_date=att_dt_val,
                                status=computed_status,
                                time_in=computed_time_in,
                                recorded_by_id=computed_recorder_id,
                                remarks="Synced from offline camera QR queue.",
                            )
                        )
            if new_daily_rows:
                DailyAttendance.objects.bulk_create(new_daily_rows, ignore_conflicts=True)
            if updated_daily_rows:
                DailyAttendance.objects.bulk_update(
                    updated_daily_rows,
                    ["status", "time_in", "recorded_by_id"],
                )
    if resolved_cutting_entries:
        if _resolve_open_cutting_incidents(resolved_cutting_entries, resolved_at=server_sync_time):
            bump_cache_version("campus")

    adviser_user_ids = {
        enr.section.adviser.user_id
        for enr in enrollment_by_student.values()
        if enr.section and enr.section.adviser_id and enr.section.adviser and enr.section.adviser.user_id
    }
    cache_keys = ["dashboard:leader", f"dashboard:teacher:{user.id}", "reports:system_status"]
    cache_keys.extend(f"dashboard:teacher:{uid}" for uid in adviser_user_ids)
    cache.delete_many(cache_keys)
    bump_cache_version("attendance")

    final_results = [r for r in results if r is not None]
    rejected_count = sum(1 for r in final_results if r["status"] == "rejected")

    return {
        "ok": True,
        "success": True,
        "synced_count": synced_count,
        "already_synced_count": already_synced_count,
        "duplicate_count": already_synced_count,
        "rejected_count": rejected_count,
        "synced_at": server_sync_time.isoformat(),
        "results": final_results,
    }


@transaction.atomic
def save_manual_attendance(
    *,
    user,
    student_id: int,
    status_code: str,
    period_id: int | None = None,
    date_str: str | None = None,
    enrollment_id: int | None = None,
) -> ClassAttendance:
    clean_status = status_code.upper().strip()
    if clean_status not in {"PRESENT", "LATE", "ABSENT", "EXCUSED"}:
        raise AppError("INVALID_STATUS", "Status must be PRESENT, LATE, ABSENT, or EXCUSED.", 400)

    leader = is_school_leader(user)
    exec_leader = is_admin_or_principal(user)
    is_dh = is_department_head(user)
    teacher = resolve_teacher_for_user(user)
    dept_sec_ids = get_dept_head_section_ids(teacher) if (is_dh and teacher) else set()

    if enrollment_id is not None:
        enr = (
            Enrollment.objects.filter(id=enrollment_id, student_id=student_id)
            .select_related("student", "section", "section__grade_level", "section__adviser")
            .first()
        )
        if not enr:
            raise AppError("NOT_ENROLLED", "Student enrollment record was not found.", 404)
        student = enr.student
        if not leader and (not teacher or not teacher.can_handle_classes):
            raise AppError(
                "FORBIDDEN",
                "You can only update attendance for students in your assigned classes.",
                403,
            )
    else:
        student = Student.objects.filter(id=student_id, is_active=True).first()
        if not student:
            raise AppError("STUDENT_NOT_FOUND", "Student not found.", 404)

        if not leader and (
            not teacher
            or not teacher.can_handle_classes
            or student.id not in get_teacher_student_ids(teacher)
        ):
            raise AppError(
                "FORBIDDEN",
                "You can only update attendance for students in your assigned classes.",
                403,
            )

        enr = (
            Enrollment.objects.filter(
                student=student,
                status__in=ACTIVE_ENROLLMENT_STATUSES,
                section__is_active=True,
            )
            .select_related("section", "section__grade_level", "section__adviser")
            .order_by("-section__school_year__is_active", "-id")
            .first()
        )
        if not enr:
            raise AppError("NOT_ENROLLED", "Student has no active section enrollment.", 400)

    if is_dh and enr.section_id not in dept_sec_ids:
        raise AppError(
            "FORBIDDEN",
            "You can only update attendance for students in your department.",
            403,
        )

    today = timezone.localdate()
    target_date = today
    if date_str is not None and str(date_str).strip() != "":
        try:
            target_date = datetime.strptime(str(date_str).strip(), "%Y-%m-%d").date()
        except ValueError:
            raise AppError(
                "INVALID_DATE",
                "Please choose a valid date in YYYY-MM-DD format.",
                400,
            )
        if target_date > today:
            raise AppError(
                "FUTURE_DATE",
                "You cannot record attendance for a future date.",
                400,
            )

    is_adviser = bool(teacher and enr.section and enr.section.adviser_id == teacher.id)
    if period_id:
        period_qs = ClassPeriod.objects.filter(id=period_id, section=enr.section)
        if enrollment_id is None:
            period_qs = period_qs.filter(is_active=True)
        period = period_qs.first()
        if not period:
            raise AppError("NO_SCHEDULE", "No active class period found.", 400)
        is_period_teacher = bool(teacher and period.teacher_id == teacher.id)
        if not (leader or is_adviser or is_period_teacher):
            raise AppError(
                "FORBIDDEN",
                "You can only update attendance for your own class period or advisory section.",
                403,
            )
    else:
        if not (leader or is_adviser):
            raise AppError(
                "FORBIDDEN",
                "Please select your own class period, or ask the homeroom adviser to update attendance.",
                403,
            )
        target_weekday = target_date.isoweekday()
        sec_periods = list(
            ClassPeriod.objects.filter(section=enr.section, is_active=True).order_by("start_time", "id")
        )
        period = (
            next((p for p in sec_periods if period_runs_on_weekday(p.day_of_week, target_weekday)), None)
            or (sec_periods[0] if sec_periods else None)
        )
        if not period:
            period = _get_or_create_homeroom_period(enr.section, fallback_teacher=teacher)

    recorder = teacher or period.teacher or TeacherProfile.objects.filter(user__is_active=True).order_by("id").first()
    now = timezone.now()
    if target_date == today:
        effective_scanned_at = now
    else:
        base_time = period.start_time or dt_time(7, 30)
        base_dt = timezone.make_aware(
            datetime.combine(target_date, base_time), timezone.get_current_timezone()
        )
        effective_scanned_at = (
            base_dt + timedelta(minutes=16) if clean_status == "LATE" else base_dt
        )

    existing_log = ClassAttendance.objects.filter(
        enrollment=enr,
        class_period=period,
        attendance_date=target_date,
    ).first()
    if not existing_log:
        try:
            with transaction.atomic():
                log = ClassAttendance.objects.create(
                    enrollment=enr,
                    class_period=period,
                    attendance_date=target_date,
                    recorded_by=recorder,
                    status=clean_status,
                    scan_method="MANUAL",
                    scanned_at=effective_scanned_at,
                )
        except IntegrityError:
            existing_log = ClassAttendance.objects.filter(
                enrollment=enr,
                class_period=period,
                attendance_date=target_date,
            ).first()
            if not existing_log:
                raise
    if existing_log:
        preserve_scanned_at = (
            existing_log.status in ("PRESENT", "LATE")
            and clean_status in ("PRESENT", "LATE")
            and existing_log.scanned_at is not None
        )
        existing_log.recorded_by = recorder
        existing_log.status = clean_status
        existing_log.scan_method = "MANUAL"
        if not preserve_scanned_at:
            existing_log.scanned_at = effective_scanned_at
        existing_log.save(update_fields=["recorded_by", "status", "scan_method", "scanned_at"])
        log = existing_log

    if clean_status in ("PRESENT", "LATE", "EXCUSED"):
        if _resolve_open_cutting_incidents(
            [(enr.id, period.id, target_date, clean_status)],
            resolved_at=now,
        ):
            bump_cache_version("campus")

    recompute_daily_attendance(
        enrollment_id=enr.id,
        attendance_date=target_date,
        recorder=recorder,
        remarks="Manual teacher update.",
    )
    adviser_uid = enr.section.adviser.user_id if (enr.section and enr.section.adviser_id and enr.section.adviser) else None
    _invalidate_live_attendance_caches(user_id=user.id, adviser_user_id=adviser_uid)
    return log


@transaction.atomic
def mark_unscanned_students_absent(
    *,
    user,
    period_id: int | None = None,
    section_id: int | None = None,
    date_str: str | None = None,
) -> dict:
    """
    Marks every unscanned active student in an assigned class period as ABSENT
    (or EXCUSED if covered by an active student ExitPass for that period) so
    DepEd SF2 and 30-day dropout warning reports stay complete without manual one-by-one clicks.
    """
    teacher = resolve_teacher_for_user(user)
    leader = is_school_leader(user)
    if not leader and (not teacher or not teacher.can_handle_classes):
        raise AppError(
            "FORBIDDEN",
            "Only assigned classroom teachers and school leaders can mark unscanned students absent.",
            403,
        )

    today = timezone.localdate()
    target_date = today
    if date_str:
        try:
            target_date = datetime.strptime(str(date_str).strip(), "%Y-%m-%d").date()
        except ValueError:
            raise AppError("INVALID_DATE", "Invalid date format (use YYYY-MM-DD).", 400)
    if target_date > today:
        raise AppError("FUTURE_DATE", "You cannot mark absences for a future date.", 400)
    target_weekday = target_date.isoweekday()

    period = None
    if period_id:
        period = (
            ClassPeriod.objects.select_related("section", "section__adviser", "subject")
            .filter(id=period_id, is_active=True, section__is_active=True)
            .first()
        )
        if not period:
            raise AppError("PERIOD_NOT_FOUND", "Selected class period was not found.", 404)
    elif section_id:
        base_qs = ClassPeriod.objects.select_related("section", "section__adviser", "subject").filter(
            section_id=section_id, is_active=True, section__is_active=True
        )
        if teacher:
            teacher_periods = list(base_qs.filter(teacher=teacher).order_by("start_time"))
            period = (
                next((p for p in teacher_periods if period_runs_on_weekday(p.day_of_week, target_weekday)), None)
                or (teacher_periods[0] if teacher_periods else None)
            )
        if not period:
            all_sec_periods = list(base_qs.order_by("start_time"))
            period = (
                next((p for p in all_sec_periods if period_runs_on_weekday(p.day_of_week, target_weekday)), None)
                or (all_sec_periods[0] if all_sec_periods else None)
            )
        if not period:
            target_section = (
                Section.objects.select_related("grade_level", "adviser")
                .filter(id=section_id, is_active=True)
                .first()
            )
            if not target_section:
                raise AppError("NO_SCHEDULE", "No active class period found for this section.", 400)
            is_sec_adviser = bool(teacher and target_section.adviser_id == teacher.id)
            if leader or is_sec_adviser:
                period = _get_or_create_homeroom_period(target_section, fallback_teacher=teacher)
            else:
                raise AppError(
                    "FORBIDDEN_SECTION",
                    "You can only mark attendance for your assigned classes or advisory section.",
                    403,
                )
    else:
        raise AppError("PERIOD_REQUIRED", "Select a class period or section first.", 400)

    section = period.section
    is_adviser = bool(teacher and section.adviser_id == teacher.id)
    is_period_teacher = bool(teacher and period.teacher_id == teacher.id)
    exec_leader = is_admin_or_principal(user)
    dept_allowed = bool(
        is_department_head(user) and teacher and section.id in get_dept_head_section_ids(teacher)
    )
    if not (exec_leader or dept_allowed or is_adviser or is_period_teacher):
        raise AppError(
            "FORBIDDEN_SECTION",
            "You can only mark attendance for your assigned classes or advisory section.",
            403,
        )

    if SchoolHoliday.objects.filter(holiday_date=target_date).exists():
        raise AppError(
            "HOLIDAY_DATE",
            "This date is marked as a school holiday or suspension, so absences were not recorded.",
            400,
        )
    if not period_runs_on_weekday(period.day_of_week, target_date.isoweekday()):
        raise AppError(
            "NON_CLASS_DAY",
            "This class period does not meet on the selected date, so absences were not recorded.",
            400,
        )

    enrollments = list(
        Enrollment.objects.filter(
            section=section,
            status__in=ACTIVE_ENROLLMENT_STATUSES,
            student__is_active=True,
        ).only("id")
    )
    all_enr_ids = [e.id for e in enrollments]
    if not all_enr_ids:
        return {
            "ok": True,
            "success": True,
            "period_id": period.id,
            "section_id": section.id,
            "attendance_date": str(target_date),
            "marked_absent_count": 0,
            "marked_excused_count": 0,
            "already_recorded_count": 0,
            "total_students": 0,
            "message": "No active enrolled students found in this class.",
        }

    existing_enr_ids = set(
        ClassAttendance.objects.filter(
            class_period=period,
            attendance_date=target_date,
            enrollment_id__in=all_enr_ids,
        ).values_list("enrollment_id", flat=True)
    )
    unscanned_enr_ids = [eid for eid in all_enr_ids if eid not in existing_enr_ids]

    if not unscanned_enr_ids:
        return {
            "ok": True,
            "success": True,
            "period_id": period.id,
            "section_id": section.id,
            "attendance_date": str(target_date),
            "marked_absent_count": 0,
            "marked_excused_count": 0,
            "already_recorded_count": len(existing_enr_ids),
            "total_students": len(all_enr_ids),
            "message": "Every student in this class already has an attendance record for this period.",
        }

    day_start, day_end = local_day_bounds(target_date)
    current_tz = timezone.get_current_timezone()
    period_start_dt = (
        timezone.make_aware(datetime.combine(target_date, period.start_time), current_tz)
        if period.start_time
        else day_start
    )
    period_end_dt = (
        timezone.make_aware(datetime.combine(target_date, period.end_time), current_tz)
        if period.end_time
        else day_end
    )

    excused_enr_ids: set[int] = set()
    for ep in ExitPass.objects.filter(
        pass_scope="STUDENT",
        enrollment_id__in=unscanned_enr_ids,
        is_cancelled=False,
        issued_at__lt=day_end,
        valid_until__gte=day_start,
    ):
        if (
            ep.issued_at <= period_end_dt
            and ep.valid_until >= period_start_dt
            and (ep.returned_at is None or ep.returned_at >= period_start_dt)
        ):
            excused_enr_ids.add(ep.enrollment_id)

    recorder = (
        teacher
        or period.teacher
        or section.adviser
        or TeacherProfile.objects.filter(user__is_active=True).order_by("id").first()
    )
    now = timezone.now()

    new_rows: list[ClassAttendance] = []
    absent_count = 0
    excused_count = 0
    for eid in unscanned_enr_ids:
        next_status = "EXCUSED" if eid in excused_enr_ids else "ABSENT"
        if next_status == "EXCUSED":
            excused_count += 1
        else:
            absent_count += 1
        new_rows.append(
            ClassAttendance(
                enrollment_id=eid,
                class_period=period,
                attendance_date=target_date,
                recorded_by=recorder,
                status=next_status,
                scan_method="MANUAL",
                scanned_at=now,
            )
        )

    ClassAttendance.objects.bulk_create(new_rows, ignore_conflicts=True)

    if excused_enr_ids:
        if _resolve_open_cutting_incidents(
            [(eid, period.id, target_date, "EXCUSED") for eid in excused_enr_ids],
            resolved_at=now,
        ):
            bump_cache_version("campus")

    recompute_daily_attendance_bulk(
        enrollment_ids=unscanned_enr_ids,
        attendance_date=target_date,
        recorder=recorder,
        remarks_by_enrollment={
            eid: (
                "Excused by active exit pass"
                if eid in excused_enr_ids
                else "Marked absent (unscanned)"
            )
            for eid in unscanned_enr_ids
        },
    )

    adviser_uid = section.adviser.user_id if (section.adviser_id and section.adviser) else None
    _invalidate_live_attendance_caches(user_id=user.id, adviser_user_id=adviser_uid)

    parts = []
    if absent_count:
        parts.append(f"Marked {absent_count} unscanned student(s) as Absent")
    if excused_count:
        parts.append(f"{excused_count} student(s) with an active exit pass as Excused")
    summary_msg = " and ".join(parts) + "." if parts else "Attendance updated."

    return {
        "ok": True,
        "success": True,
        "period_id": period.id,
        "section_id": section.id,
        "attendance_date": str(target_date),
        "marked_absent_count": absent_count,
        "marked_excused_count": excused_count,
        "already_recorded_count": len(existing_enr_ids),
        "total_students": len(all_enr_ids),
        "message": summary_msg,
    }


@transaction.atomic
def update_exit_pass_lifecycle(*, user, exit_pass: ExitPass, action_name: str) -> ExitPass:
    from apps.campus.models import LoafingIncident

    exit_pass = (
        ExitPass.objects.select_for_update(of=("self",))
        .select_related("teacher", "enrollment", "issued_by", "approved_by")
        .get(pk=exit_pass.pk)
    )
    bearer_teacher_uid = (
        exit_pass.teacher.user_id
        if (exit_pass.teacher_id and exit_pass.teacher and exit_pass.teacher.user_id)
        else None
    )
    is_own_teacher_pass = bool(
        exit_pass.pass_scope == "TEACHER"
        and bearer_teacher_uid is not None
        and bearer_teacher_uid == getattr(user, "id", None)
        and not getattr(user, "is_superuser", False)
    )

    clean_action = action_name.upper().strip()
    if clean_action == "APPROVE":
        if not is_school_leader(user):
            raise AppError("FORBIDDEN", "Only school leaders can approve official locator slips.", 403)
        if exit_pass.is_cancelled:
            raise AppError("PASS_CANCELLED", "Cancelled passes cannot be approved.", 400)
        if exit_pass.returned_at is not None:
            raise AppError("PASS_RETURNED", "Returned exit passes cannot be approved.", 400)
        if exit_pass.is_approved:
            raise AppError("PASS_ALREADY_APPROVED", "This exit pass is already approved.", 400)
        if (
            exit_pass.pass_scope == "TEACHER"
            and exit_pass.teacher_id
            and exit_pass.teacher
            and exit_pass.teacher.user_id == getattr(user, "id", None)
            and not getattr(user, "is_superuser", False)
        ):
            raise AppError(
                "SELF_APPROVAL_FORBIDDEN",
                "You cannot approve your own official locator slip. Another school leader must approve it.",
                403,
            )
        exit_pass.is_approved = True
        exit_pass.approved_by = user
        exit_pass.approved_at = timezone.now()
        exit_pass.save(update_fields=["is_approved", "approved_by", "approved_at"])
        bump_cache_version("campus", "dtr")
        _invalidate_live_attendance_caches(user_id=user.id, adviser_user_id=bearer_teacher_uid)
        return exit_pass

    if clean_action == "RETURN":
        if exit_pass.is_cancelled:
            raise AppError("PASS_CANCELLED", "Cancelled exit passes cannot be marked returned.", 400)
        if exit_pass.returned_at is not None:
            raise AppError("PASS_ALREADY_RETURNED", "This exit pass is already marked returned.", 400)
        if exit_pass.pass_scope == "TEACHER" and not exit_pass.is_approved:
            raise AppError(
                "PASS_NOT_APPROVED",
                "Pending locator slips must be approved by a school leader before marking returned.",
                400,
            )
        if not is_school_leader(user):
            own_teacher = resolve_teacher_for_user(user)
            if exit_pass.pass_scope == "TEACHER":
                if not own_teacher or exit_pass.teacher_id != own_teacher.id:
                    raise AppError("FORBIDDEN", "You can only mark your own locator slip as returned.", 403)
            else:
                allowed_sections = (
                    get_teacher_section_ids(own_teacher)
                    if (own_teacher and own_teacher.can_handle_classes)
                    else set()
                )
                enr_sec_id = (
                    exit_pass.enrollment.section_id
                    if (exit_pass.enrollment_id and exit_pass.enrollment)
                    else None
                )
                if exit_pass.issued_by_id != user.id and enr_sec_id not in allowed_sections:
                    raise AppError(
                        "FORBIDDEN",
                        "You can only mark student exit passes returned for your assigned classes.",
                        403,
                    )
        now = timezone.now()
        exit_pass.returned_at = now
        exit_pass.save(update_fields=["returned_at"])
        if not is_own_teacher_pass:
            LoafingIncident.objects.filter(
                incident_type="EXPIRED_EXIT_PASS",
                exit_pass=exit_pass,
                status="OPEN",
            ).update(
                status="RETURNED",
                resolved_at=now,
                reviewed_by=user,
                remarks=f"Resolved when exit pass #{exit_pass.pass_number} was marked returned.",
            )
        bump_cache_version("campus", "dtr")
        _invalidate_live_attendance_caches(user_id=user.id, adviser_user_id=bearer_teacher_uid)
        return exit_pass

    if clean_action == "CANCEL":
        if exit_pass.is_cancelled:
            raise AppError("PASS_ALREADY_CANCELLED", "This exit pass is already cancelled.", 400)
        if exit_pass.returned_at is not None:
            raise AppError("PASS_RETURNED", "Returned exit passes cannot be cancelled.", 400)
        if exit_pass.pass_scope == "TEACHER" and not is_school_leader(user):
            raise AppError(
                "FORBIDDEN",
                "Only school leaders can cancel a teacher official locator slip.",
                403,
            )
        if is_own_teacher_pass and exit_pass.is_approved:
            raise AppError(
                "SELF_RESOLUTION_FORBIDDEN",
                "You cannot cancel your own approved official locator slip. Another school leader must review it.",
                403,
            )
        if not is_school_leader(user) and exit_pass.issued_by_id != user.id:
            raise AppError("FORBIDDEN", "Only school leaders or the issuer can cancel an exit pass.", 403)
        now = timezone.now()
        exit_pass.is_cancelled = True
        exit_pass.save(update_fields=["is_cancelled"])
        if not is_own_teacher_pass and is_school_leader(user):
            LoafingIncident.objects.filter(
                incident_type="EXPIRED_EXIT_PASS",
                exit_pass=exit_pass,
                status="OPEN",
            ).update(
                status="EXCUSED",
                resolved_at=now,
                reviewed_by=user,
                remarks=f"Resolved when exit pass #{exit_pass.pass_number} was cancelled.",
            )
        bump_cache_version("campus", "dtr")
        _invalidate_live_attendance_caches(user_id=user.id, adviser_user_id=bearer_teacher_uid)
        return exit_pass

    raise AppError("INVALID_ACTION", "Unsupported exit pass action.", 400)
