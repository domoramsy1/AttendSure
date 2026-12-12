# AttendSure Backend - Attendance API Views
# File: D:\AttendSure\backend\apps\attendance\views.py

from datetime import datetime
from django.db import transaction
from django.utils import timezone
from rest_framework import permissions, status
from rest_framework.decorators import action
from rest_framework.response import Response
from rest_framework.throttling import UserRateThrottle
from rest_framework.views import APIView

from apps.accounts.selectors import (
    get_dept_head_section_ids,
    get_teacher_enrollment_ids,
    resolve_teacher_for_user,
)
from common.audit import AuditedModelViewSet, record_audit_log
from common.cache_utils import bump_cache_version
from common.exceptions import AppError
from common.permissions import (
    IsSchoolLeader,
    IsTeacherOrLeader,
    is_admin_or_principal,
    is_department_head,
    is_school_leader,
)
from common.validators import parse_positive_int, require_json_object
from .loafing_detector import detect_daily_student_loafing
from .models import ClassAttendance, DailyAttendance
from .selectors import (
    get_adviser_matrix,
    get_assigned_classes_with_class_lists,
    get_attendance_logs,
    get_exit_passes_for_user,
    get_section_class_list,
)
from .serializers import ExitPassSerializer
from .services import (
    _invalidate_live_attendance_caches,
    mark_unscanned_students_absent,
    recompute_daily_attendance,
    record_student_qr_scan,
    save_manual_attendance,
    sync_offline_qr_scans,
    update_exit_pass_lifecycle,
)


_MAX_BIGINT = 9223372036854775807


def _parse_optional_int(raw) -> int | None:
    return parse_positive_int(raw)


def _parse_optional_int_strict(raw, field_name: str = "ID") -> int | None:
    if raw is None or str(raw).strip() == "":
        return None
    val = parse_positive_int(raw)
    if val is None:
        raise AppError("INVALID_ID", f"Valid {field_name} is required.", 400)
    return val


def _parse_bool(raw) -> bool:
    if isinstance(raw, bool):
        return raw
    if isinstance(raw, (int, float)):
        return bool(raw)
    if isinstance(raw, str):
        return raw.strip().lower() in ("1", "true", "yes", "on")
    return False


class ScanThrottle(UserRateThrottle):
    scope = "qr_scan"


class OfflineSyncThrottle(UserRateThrottle):
    scope = "offline_sync"


class ScanStudentQrView(APIView):
    permission_classes = [permissions.IsAuthenticated, IsTeacherOrLeader]
    throttle_classes = [ScanThrottle]

    def post(self, request):
        body = require_json_object(request.data)
        raw_qr = (
            body.get("qr_text")
            or body.get("code")
            or body.get("raw_identifier")
            or body.get("qr_token")
            or ""
        )
        raw_period = body.get("schedule_id") if body.get("schedule_id") not in (None, "") else body.get("period_id")
        period_id = _parse_optional_int_strict(raw_period, "class period ID")
        result = record_student_qr_scan(
            user=request.user,
            raw_qr=str(raw_qr),
            period_id=period_id,
            client_scan_uuid=body.get("client_event_id") or body.get("client_scan_uuid"),
            latitude=body.get("latitude"),
            longitude=body.get("longitude"),
            accuracy=body.get("accuracy"),
            is_mock_location=_parse_bool(body.get("is_mock_location", False)),
            request=request,
        )
        code = status.HTTP_200_OK if result["is_duplicate"] else status.HTTP_201_CREATED
        return Response(result, status=code)


class OfflineQrSyncView(APIView):
    permission_classes = [permissions.IsAuthenticated, IsTeacherOrLeader]
    throttle_classes = [OfflineSyncThrottle]

    def post(self, request):
        body = require_json_object(request.data)
        scans = body.get("scans")
        if not isinstance(scans, list) or len(scans) == 0:
            return Response(
                {"error": "A non-empty list of scans is required."},
                status=status.HTTP_400_BAD_REQUEST,
            )
        if len(scans) > 500:
            return Response(
                {"error": "At most 500 offline scans can be synced per request."},
                status=status.HTTP_400_BAD_REQUEST,
            )
        return Response(sync_offline_qr_scans(user=request.user, raw_scans=scans))


class StudentLoafingAuditView(APIView):
    permission_classes = [permissions.IsAuthenticated, IsTeacherOrLeader]

    def post(self, request):
        body = require_json_object(request.data)
        date_str = body.get("date")
        target_date = None
        if date_str:
            try:
                target_date = datetime.strptime(str(date_str), "%Y-%m-%d").date()
            except ValueError:
                return Response({"error": "Invalid date format (use YYYY-MM-DD)."}, status=status.HTTP_400_BAD_REQUEST)
        parsed_sec = _parse_optional_int_strict(body.get("section_id"), "section_id")
        result = detect_daily_student_loafing(
            target_date=target_date,
            section_id=parsed_sec,
            user=request.user,
        )
        return Response(result, status=status.HTTP_200_OK)


class ClassAttendanceView(APIView):
    permission_classes = [permissions.IsAuthenticated, IsTeacherOrLeader]

    def get(self, request):
        date_str = request.query_params.get("date")
        target_date = timezone.localdate()
        if date_str:
            try:
                target_date = datetime.strptime(date_str, "%Y-%m-%d").date()
            except ValueError:
                pass
        sec_id = _parse_optional_int(request.query_params.get("section_id"))
        per_id = _parse_optional_int(
            request.query_params.get("schedule_id") or request.query_params.get("period_id")
        )
        records = get_attendance_logs(
            user=request.user,
            target_date=target_date,
            section_id=sec_id,
            period_id=per_id,
        )
        return Response({"records": records, "total": len(records)})

    def post(self, request):
        body = require_json_object(request.data)
        student_id = _parse_optional_int(body.get("student_id"))
        if not student_id:
            return Response({"error": "Valid student_id is required."}, status=status.HTTP_400_BAD_REQUEST)
        raw_per = body.get("schedule_id") if body.get("schedule_id") not in (None, "") else body.get("period_id")
        per_id = _parse_optional_int_strict(raw_per, "class period ID")
        log = save_manual_attendance(
            user=request.user,
            student_id=student_id,
            status_code=str(body.get("status", "PRESENT")),
            period_id=per_id,
            date_str=body.get("attendance_date"),
        )
        record_audit_log(
            request=request,
            table_name=log._meta.db_table,
            record_id=log.id,
            action="CREATE",
            new_data={"enrollment_id": log.enrollment_id, "status": log.status},
        )
        return Response({"ok": True, "success": True, "id": log.id, "status": log.status}, status=status.HTTP_201_CREATED)

    def put(self, request):
        body = require_json_object(request.data)
        raw_rec_id = body.get("id") if body.get("id") is not None else request.query_params.get("id")
        if raw_rec_id is not None and str(raw_rec_id).strip() != "":
            rec_id = _parse_optional_int(raw_rec_id)
            if not rec_id:
                return Response({"error": "Valid attendance record id is required."}, status=status.HTTP_400_BAD_REQUEST)
            existing = ClassAttendance.objects.select_related("enrollment").filter(id=rec_id).first()
            if not existing:
                return Response({"error": "Attendance record not found."}, status=status.HTTP_404_NOT_FOUND)
            log = save_manual_attendance(
                user=request.user,
                student_id=existing.enrollment.student_id,
                status_code=str(body.get("status") or existing.status),
                period_id=existing.class_period_id,
                date_str=str(existing.attendance_date),
                enrollment_id=existing.enrollment_id,
            )
            record_audit_log(
                request=request,
                table_name=log._meta.db_table,
                record_id=log.id,
                action="UPDATE",
                new_data={"enrollment_id": log.enrollment_id, "status": log.status},
            )
            return Response({"ok": True, "success": True, "id": log.id, "status": log.status})
        return self.post(request)

    def patch(self, request):
        return self.put(request)

    def delete(self, request):
        body = request.data if isinstance(request.data, dict) else {}
        rec_id = _parse_optional_int(body.get("id") or request.query_params.get("id"))
        if not rec_id:
            return Response({"error": "Valid attendance record id is required."}, status=status.HTTP_400_BAD_REQUEST)

        existing = (
            ClassAttendance.objects.select_related(
                "enrollment__section__adviser",
                "class_period",
            )
            .filter(id=rec_id)
            .first()
        )
        if not existing:
            return Response({"error": "Attendance record not found."}, status=status.HTTP_404_NOT_FOUND)

        if not is_admin_or_principal(request.user):
            teacher = resolve_teacher_for_user(request.user)
            if is_department_head(request.user):
                dept_sec_ids = get_dept_head_section_ids(teacher) if teacher else set()
                enr_sec_id = (
                    existing.enrollment.section_id
                    if (existing.enrollment and existing.enrollment.section_id)
                    else None
                )
                if not teacher or enr_sec_id not in dept_sec_ids:
                    return Response(
                        {"error": "You can only remove attendance for classes inside your department."},
                        status=status.HTTP_403_FORBIDDEN,
                    )
            else:
                is_adviser = bool(
                    teacher
                    and existing.enrollment
                    and existing.enrollment.section
                    and existing.enrollment.section.adviser_id == teacher.id
                )
                is_period_teacher = bool(
                    teacher
                    and existing.class_period
                    and existing.class_period.teacher_id == teacher.id
                )
                if (
                    not teacher
                    or not teacher.can_handle_classes
                    or existing.enrollment_id not in get_teacher_enrollment_ids(teacher)
                    or not (is_adviser or is_period_teacher)
                ):
                    return Response(
                        {"error": "You can only remove attendance for your own class period or advisory section."},
                        status=status.HTTP_403_FORBIDDEN,
                    )

        enr_id = existing.enrollment_id
        att_date = existing.attendance_date
        rec_pk = existing.id
        adviser_uid = (
            existing.enrollment.section.adviser.user_id
            if (
                existing.enrollment
                and existing.enrollment.section
                and existing.enrollment.section.adviser_id
                and existing.enrollment.section.adviser
            )
            else None
        )
        with transaction.atomic():
            existing.delete()
            recompute_daily_attendance(enrollment_id=enr_id, attendance_date=att_date)

        _invalidate_live_attendance_caches(user_id=request.user.id, adviser_user_id=adviser_uid)

        record_audit_log(
            request=request,
            table_name=ClassAttendance._meta.db_table,
            record_id=rec_pk,
            action="DELETE",
            new_data={"enrollment_id": enr_id, "attendance_date": str(att_date)},
        )
        return Response({"ok": True, "success": True, "message": "Attendance record removed."})


class MarkUnscannedAbsentView(APIView):
    permission_classes = [permissions.IsAuthenticated, IsTeacherOrLeader]

    def post(self, request):
        body = require_json_object(request.data)
        raw_per = body.get("schedule_id") if body.get("schedule_id") not in (None, "") else body.get("period_id")
        per_id = _parse_optional_int_strict(raw_per, "class period ID")
        sec_id = _parse_optional_int(
            body.get("section_id") or body.get("section")
        )
        date_str = body.get("attendance_date") or body.get("date")
        result = mark_unscanned_students_absent(
            user=request.user,
            period_id=per_id,
            section_id=sec_id,
            date_str=str(date_str) if date_str else None,
        )
        record_audit_log(
            request=request,
            table_name=ClassAttendance._meta.db_table,
            record_id=result["period_id"],
            action="BULK_ABSENT",
            new_data={
                "period_id": result["period_id"],
                "section_id": result["section_id"],
                "attendance_date": result["attendance_date"],
                "marked_absent_count": result["marked_absent_count"],
                "marked_excused_count": result["marked_excused_count"],
            },
        )
        return Response(result, status=status.HTTP_200_OK)


class AssignedClassListView(APIView):
    permission_classes = [permissions.IsAuthenticated, IsTeacherOrLeader]

    def get(self, request):
        view_all = (
            str(request.query_params.get("mode", "")).strip().lower() == "all"
            or str(request.query_params.get("scope", "")).strip().lower() == "all"
            or str(request.query_params.get("view_all", "")).strip().lower() in ("1", "true", "yes")
        )
        mine_only = str(request.query_params.get("mine_only", "")).strip().lower() in ("1", "true", "yes")
        summary_only = str(request.query_params.get("summary", "")).strip().lower() in ("1", "true", "yes")
        return Response(
            get_assigned_classes_with_class_lists(
                user=request.user,
                view_all=view_all,
                mine_only=mine_only,
                include_students=not summary_only,
                request=request,
            )
        )


class SectionStudentListView(APIView):
    permission_classes = [permissions.IsAuthenticated, IsTeacherOrLeader]

    def get(self, request):
        raw_sec = (
            request.query_params.get("section_id")
            if request.query_params.get("section_id") not in (None, "")
            else request.query_params.get("section")
        )
        parsed_id = _parse_optional_int_strict(raw_sec, "section_id")
        return Response(get_section_class_list(user=request.user, section_id=parsed_id, request=request))


class AdviserMatrixView(APIView):
    permission_classes = [permissions.IsAuthenticated, IsTeacherOrLeader]

    def get(self, request):
        sec_id = _parse_optional_int_strict(request.query_params.get("section_id"), "section_id")
        view_all = (
            str(request.query_params.get("scope", "")).strip().lower() in ("all", "all_sections")
            or str(request.query_params.get("mode", "")).strip().lower() == "all"
            or str(request.query_params.get("view_all", "")).strip().lower() in ("1", "true", "yes")
        )
        date_str = request.query_params.get("date")
        target_date = None
        if date_str:
            try:
                target_date = datetime.strptime(str(date_str), "%Y-%m-%d").date()
            except ValueError:
                return Response(
                    {"error": "Invalid date format (use YYYY-MM-DD)."},
                    status=status.HTTP_400_BAD_REQUEST,
                )
        return Response(
            get_adviser_matrix(
                user=request.user,
                section_id=sec_id,
                target_date=target_date,
                view_all=view_all,
                request=request,
            )
        )


class ExitPassViewSet(AuditedModelViewSet):
    serializer_class = ExitPassSerializer
    permission_classes = [permissions.IsAuthenticated, IsTeacherOrLeader]

    def get_queryset(self):
        return get_exit_passes_for_user(
            user=self.request.user,
            status_filter=self.request.query_params.get("status", "ALL"),
            search=self.request.query_params.get("search", "").strip(),
        )

    def _assert_can_modify_pass(self, instance, *, is_delete: bool = False):
        user = self.request.user
        if instance.returned_at is not None:
            if not is_delete or not getattr(user, "is_superuser", False):
                raise AppError("PASS_LOCKED", "Returned exit passes cannot be modified or deleted.", 400)
        if not is_delete and instance.is_cancelled:
            raise AppError("PASS_LOCKED", "Cancelled exit passes cannot be modified.", 400)
        if (
            instance.pass_scope == "TEACHER"
            and instance.is_approved
            and instance.teacher_id
            and instance.teacher
            and instance.teacher.user_id == getattr(user, "id", None)
            and not getattr(user, "is_superuser", False)
        ):
            raise AppError(
                "SELF_APPROVAL_FORBIDDEN",
                "You cannot edit or remove your own approved official locator slip. Ask another school leader to update it.",
                403,
            )
        if (
            instance.is_cancelled
            and instance.pass_scope == "TEACHER"
            and not getattr(user, "is_superuser", False)
        ):
            raise AppError(
                "PASS_LOCKED",
                "Cancelled or declined official locator slips cannot be deleted.",
                403,
            )
        if is_school_leader(user):
            return
        own_teacher = resolve_teacher_for_user(user)
        if instance.issued_by_id != user.id and (not own_teacher or instance.teacher_id != own_teacher.id):
            raise AppError("FORBIDDEN", "You can only edit or remove exit passes you issued.", 403)
        if instance.is_cancelled and not is_delete:
            raise AppError("PASS_LOCKED", "Cancelled exit passes cannot be modified.", 400)
        if instance.pass_scope == "TEACHER" and instance.is_approved:
            raise AppError(
                "PASS_LOCKED",
                "Approved teacher locator slips can only be changed or removed by a school leader.",
                403,
            )

    def perform_create(self, serializer):
        super().perform_create(serializer)
        bump_cache_version("campus")
        _invalidate_live_attendance_caches(user_id=self.request.user.id)

    def perform_update(self, serializer):
        self._assert_can_modify_pass(serializer.instance, is_delete=False)
        super().perform_update(serializer)
        bump_cache_version("campus")
        _invalidate_live_attendance_caches(user_id=self.request.user.id)

    def perform_destroy(self, instance):
        self._assert_can_modify_pass(instance, is_delete=True)
        super().perform_destroy(instance)
        bump_cache_version("campus")
        _invalidate_live_attendance_caches(user_id=self.request.user.id)

    @action(
        detail=True,
        methods=["post"],
        url_path="approve",
        permission_classes=[permissions.IsAuthenticated, IsSchoolLeader],
    )
    def approve(self, request, pk=None):
        updated = update_exit_pass_lifecycle(user=request.user, exit_pass=self.get_object(), action_name="APPROVE")
        record_audit_log(
            request=request,
            table_name=updated._meta.db_table,
            record_id=updated.id,
            action="APPROVE",
            new_data={"pass_number": updated.pass_number, "pass_scope": updated.pass_scope},
        )
        return Response(
            {
                "ok": True,
                "success": True,
                "approved": True,
                "is_approved": updated.is_approved,
                "approved_by_name": (
                    (updated.approved_by.get_full_name() or updated.approved_by.username).strip()
                    if updated.approved_by
                    else ""
                ),
                "approved_at": updated.approved_at.isoformat() if updated.approved_at else None,
                "pass_status": updated.pass_status,
                "status": updated.pass_status,
                "issued_by_name": (
                    (updated.issued_by.get_full_name() or updated.issued_by.username).strip()
                    if updated.issued_by
                    else "School Staff"
                ),
            }
        )

    @action(detail=True, methods=["post"], url_path="mark-returned")
    def mark_returned(self, request, pk=None):
        updated = update_exit_pass_lifecycle(user=request.user, exit_pass=self.get_object(), action_name="RETURN")
        record_audit_log(
            request=request,
            table_name=updated._meta.db_table,
            record_id=updated.id,
            action="RETURN",
            new_data={"pass_number": updated.pass_number, "pass_scope": updated.pass_scope},
        )
        return Response({"ok": True, "success": True, "pass_status": updated.pass_status, "status": updated.pass_status})

    @action(detail=True, methods=["post"], url_path="mark-used")
    def mark_used(self, request, pk=None):
        return self.mark_returned(request, pk=pk)

    @action(detail=True, methods=["post"], url_path="cancel")
    def cancel(self, request, pk=None):
        updated = update_exit_pass_lifecycle(user=request.user, exit_pass=self.get_object(), action_name="CANCEL")
        record_audit_log(
            request=request,
            table_name=updated._meta.db_table,
            record_id=updated.id,
            action="CANCEL",
            new_data={"pass_number": updated.pass_number, "pass_scope": updated.pass_scope},
        )
        return Response({"ok": True, "success": True, "pass_status": updated.pass_status, "status": updated.pass_status})

    @action(detail=True, methods=["post"], url_path="decline")
    def decline(self, request, pk=None):
        return self.cancel(request, pk=pk)
