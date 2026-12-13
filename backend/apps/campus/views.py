# AttendSure Backend - Campus API Views
# File: D:\AttendSure\backend\apps\campus\views.py

import time
from rest_framework import permissions, status, viewsets
from rest_framework.decorators import action
from rest_framework.response import Response
from rest_framework.throttling import UserRateThrottle
from rest_framework.views import APIView

from apps.accounts.selectors import resolve_teacher_for_user
from apps.attendance.loafing_detector import detect_daily_student_loafing
from common.cache_utils import get_cache_version, get_or_compute_cached
from common.device_crypto import CHECKIN_CHALLENGE_TTL_SECONDS, issue_checkin_challenge_nonce
from common.exceptions import AppError
from common.validators import parse_positive_int, require_json_object
from common.permissions import (
    IsAdminOrPrincipalOrReadOnly,
    IsSchoolLeader,
    IsTeacherOrLeader,
    is_admin_or_principal,
    is_school_leader,
)
from .selectors import (
    format_loafing_incident,
    format_manual_time_log,
    get_campus_audit_history,
    get_campus_boundary_overview,
    get_emergency_roll_call,
    get_loafing_incidents_queryset,
    get_manual_time_logs_queryset,
)
from .serializers import (
    CampusBoundaryInputSerializer,
    ManualTimeLogInputSerializer,
    ManualTimeLogReviewSerializer,
    TeacherGpsPingSerializer,
)
from .services import (
    approve_manual_time_log,
    cancel_manual_time_log,
    detect_silent_on_duty_teachers,
    record_teacher_gps_ping,
    reject_manual_time_log,
    resolve_loafing_incident,
    submit_manual_time_log,
    sync_offline_teacher_pings,
    update_campus_boundary,
)


class GpsPingThrottle(UserRateThrottle):
    scope = "gps_ping"


class CampusOverviewView(APIView):
    permission_classes = [permissions.IsAuthenticated, IsAdminOrPrincipalOrReadOnly]

    def get(self, request):
        return Response(get_campus_boundary_overview(user=request.user, request=request))

    def put(self, request):
        serializer = CampusBoundaryInputSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        update_campus_boundary(request=request, **serializer.validated_data)
        return Response(get_campus_boundary_overview(user=request.user, request=request))

    def post(self, request):
        return self.put(request)

    def patch(self, request):
        return self.put(request)


CampusBoundaryView = CampusOverviewView


class TeacherGpsPingView(APIView):
    permission_classes = [permissions.IsAuthenticated, IsTeacherOrLeader]
    throttle_classes = [GpsPingThrottle]

    def post(self, request):
        serializer = TeacherGpsPingSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        result = record_teacher_gps_ping(
            user=request.user,
            validated_data=serializer.validated_data,
            header_device_id=(
                request.headers.get("X-Device-UUID")
                or request.headers.get("X-Device-ID")
                or ""
            ),
            is_checkin=False,
            request=request,
        )
        return Response(result, status=status.HTTP_201_CREATED)


class OfflinePingSyncView(APIView):
    """Chronological batch sync for queued offline campus GPS & phone telemetry pings."""

    permission_classes = [permissions.IsAuthenticated, IsTeacherOrLeader]
    throttle_classes = [GpsPingThrottle]

    def post(self, request):
        body = require_json_object(request.data)
        raw_pings = body.get("pings")
        if not isinstance(raw_pings, list) or len(raw_pings) == 0:
            return Response(
                {"error": "A non-empty list of pings is required."},
                status=status.HTTP_400_BAD_REQUEST,
            )
        if len(raw_pings) > 500:
            return Response(
                {"error": "At most 500 offline pings can be synced per request."},
                status=status.HTTP_400_BAD_REQUEST,
            )

        valid_pings: list[dict] = []
        invalid_results: list[dict] = []
        for raw_item in raw_pings:
            item_uuid = None
            if isinstance(raw_item, dict):
                raw_u = raw_item.get("client_ping_uuid")
                if raw_u not in (None, ""):
                    item_uuid = str(raw_u).strip()[:64]
            item_serializer = TeacherGpsPingSerializer(data=raw_item)
            if item_serializer.is_valid():
                valid_pings.append(item_serializer.validated_data)
            else:
                first_reason = "Invalid offline location record format."
                for field_err in item_serializer.errors.values():
                    if isinstance(field_err, list) and field_err:
                        first_reason = str(field_err[0])
                        break
                    if isinstance(field_err, str) and field_err.strip():
                        first_reason = field_err.strip()
                        break
                invalid_results.append(
                    {
                        "client_ping_uuid": item_uuid,
                        "status": "rejected",
                        "error_code": "INVALID_PING",
                        "reason": first_reason,
                    }
                )

        if not valid_pings:
            teacher = resolve_teacher_for_user(request.user)
            if not teacher:
                raise AppError(
                    "NO_TEACHER_PROFILE",
                    "No active teacher profile is linked to this account.",
                    403,
                )
            return Response(
                {
                    "ok": True,
                    "synced_count": 0,
                    "already_synced_count": 0,
                    "rejected_count": len(invalid_results),
                    "is_clocked_in": None,
                    "results": invalid_results,
                },
                status=status.HTTP_200_OK,
            )

        result = sync_offline_teacher_pings(
            user=request.user,
            pings_data=valid_pings,
            header_device_id=(
                request.headers.get("X-Device-UUID")
                or request.headers.get("X-Device-ID")
                or ""
            ),
            request=request,
        )
        if invalid_results:
            result["rejected_count"] = int(result.get("rejected_count", 0)) + len(invalid_results)
            result["results"] = list(result.get("results") or []) + invalid_results
        return Response(result, status=status.HTTP_200_OK)


class TeacherCheckInChallengeView(APIView):
    """Issues a short-lived single-use challenge nonce for asymmetric Teacher Time In / Out signing."""

    permission_classes = [permissions.IsAuthenticated, IsTeacherOrLeader]
    throttle_classes = [GpsPingThrottle]

    def get(self, request):
        teacher = resolve_teacher_for_user(request.user)
        if not teacher:
            raise AppError("NO_TEACHER_PROFILE", "No active teacher profile is linked to this account.", 403)
        nonce = issue_checkin_challenge_nonce(teacher.id)
        return Response(
            {
                "ok": True,
                "nonce": nonce,
                "expires_in_seconds": CHECKIN_CHALLENGE_TTL_SECONDS,
                "server_time_ms": int(time.time() * 1000),
            },
            status=status.HTTP_200_OK,
        )


class TeacherCheckInView(APIView):
    permission_classes = [permissions.IsAuthenticated, IsTeacherOrLeader]
    throttle_classes = [GpsPingThrottle]

    def post(self, request):
        serializer = TeacherGpsPingSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        validated = dict(serializer.validated_data)
        action_val = str(validated.get("action") or "TIME_IN").upper()
        if action_val == "PING":
            action_val = "TIME_IN"
            validated["action"] = "TIME_IN"
        is_checkout = action_val in ("CHECK_OUT", "TIME_OUT", "TIME_OUT_AM", "TIME_OUT_PM")
        result = record_teacher_gps_ping(
            user=request.user,
            validated_data=validated,
            header_device_id=(
                request.headers.get("X-Device-UUID")
                or request.headers.get("X-Device-ID")
                or ""
            ),
            is_checkin=not is_checkout,
            is_checkout=is_checkout,
            request=request,
        )
        return Response(result, status=status.HTTP_201_CREATED)


class BoundaryAuditView(APIView):
    permission_classes = [permissions.IsAuthenticated, IsTeacherOrLeader]

    def get(self, request):
        return Response(get_campus_audit_history(user=request.user, request=request))


class LoafingIncidentViewSet(viewsets.ReadOnlyModelViewSet):
    permission_classes = [permissions.IsAuthenticated, IsTeacherOrLeader]

    def get_queryset(self):
        return get_loafing_incidents_queryset(
            user=self.request.user,
            incident_type=str(self.request.query_params.get("incident_type") or ""),
            status_filter=str(self.request.query_params.get("status") or ""),
            date_str=str(self.request.query_params.get("date") or ""),
            date_from=str(self.request.query_params.get("date_from") or ""),
            date_to=str(self.request.query_params.get("date_to") or ""),
        )

    def list(self, request, *args, **kwargs):
        exec_leader = is_admin_or_principal(request.user)
        scope_key = "leader" if exec_leader else f"u{getattr(request.user, 'id', 0)}"
        incident_type = str(request.query_params.get("incident_type") or "").strip().upper()
        status_filter = str(request.query_params.get("status") or "").strip().upper()
        date_str = str(request.query_params.get("date") or "").strip()
        date_from = str(request.query_params.get("date_from") or "").strip()
        date_to = str(request.query_params.get("date_to") or "").strip()
        cache_key = (
            f"campus:loafing:vc{get_cache_version('campus')}:va{get_cache_version('attendance')}"
            f":vs{get_cache_version('school')}:{scope_key}:{incident_type}:{status_filter}"
            f":{date_str}:{date_from}:{date_to}"
        )

        def _compute():
            items = [format_loafing_incident(inc) for inc in self.get_queryset()[:200]]
            return {"ok": True, "count": len(items), "results": items, "incidents": items}

        return Response(get_or_compute_cached(cache_key, _compute, timeout=15))

    def retrieve(self, request, *args, **kwargs):
        return Response(format_loafing_incident(self.get_object()))

    def update(self, request, *args, **kwargs):
        if not is_school_leader(request.user):
            self.permission_denied(
                request,
                message="Only school leaders can resolve or update loafing incidents.",
            )
        body = require_json_object(request.data)
        incident = self.get_object()
        updated = resolve_loafing_incident(
            request=request,
            incident=incident,
            next_status=str(body.get("status") or ""),
            remarks=str(body.get("remarks") or ""),
        )
        formatted = format_loafing_incident(updated)
        return Response({"ok": True, **formatted, "incident": formatted})

    def partial_update(self, request, *args, **kwargs):
        return self.update(request, *args, **kwargs)

    @action(
        detail=True,
        methods=["post"],
        url_path="resolve",
        permission_classes=[permissions.IsAuthenticated, IsSchoolLeader],
    )
    def resolve(self, request, pk=None):
        body = require_json_object(request.data)
        incident = self.get_object()
        updated = resolve_loafing_incident(
            request=request,
            incident=incident,
            next_status=str(body.get("status") or ""),
            remarks=str(body.get("remarks") or ""),
        )
        return Response({"ok": True, "incident": format_loafing_incident(updated)})

    @action(
        detail=False,
        methods=["post"],
        url_path="run-audit",
        permission_classes=[permissions.IsAuthenticated, IsTeacherOrLeader],
    )
    def run_audit(self, request):
        body = require_json_object(request.data)
        raw_sec = body.get("section_id")
        parsed_sec = None
        if raw_sec not in (None, ""):
            parsed_sec = parse_positive_int(raw_sec)
            if parsed_sec is None:
                raise AppError("INVALID_SECTION_ID", "section_id must be a valid positive number.", 400)
        summary = detect_daily_student_loafing(section_id=parsed_sec, user=request.user)
        created_signal_lost = 0
        if is_school_leader(request.user) and parsed_sec is None:
            sig = detect_silent_on_duty_teachers()
            created_signal_lost = int(sig.get("created_signal_lost_incidents", 0))
        summary = {
            **summary,
            "created_signal_lost_incidents": created_signal_lost,
            "total_created": int(summary.get("total_created", 0)) + created_signal_lost,
        }
        return Response(summary, status=status.HTTP_200_OK)


class CampusAnomalyListView(APIView):
    permission_classes = [permissions.IsAuthenticated, IsTeacherOrLeader]

    def get(self, request):
        leader = is_school_leader(request.user)
        scope_key = "leader" if leader else f"u{getattr(request.user, 'id', 0)}"
        status_filter = str(request.query_params.get("status") or "OPEN").strip().upper()
        cache_key = (
            f"campus:anomalies:vc{get_cache_version('campus')}:va{get_cache_version('attendance')}"
            f":vs{get_cache_version('school')}:{scope_key}:{status_filter}"
        )

        def _compute():
            qs = get_loafing_incidents_queryset(
                user=request.user,
                status_filter=status_filter,
            )
            incidents = [format_loafing_incident(inc) for inc in qs[:100]]
            return {
                "ok": True,
                "total": len(incidents),
                "anomalies": incidents,
                "results": incidents,
            }

        return Response(get_or_compute_cached(cache_key, _compute, timeout=15))


class EmergencyRollCallView(APIView):
    permission_classes = [permissions.IsAuthenticated, IsTeacherOrLeader]

    def get(self, request):
        return Response(get_emergency_roll_call(user=request.user, request=request))


class ManualTimeLogViewSet(viewsets.GenericViewSet):
    """
    Manual teacher Arrival / Departure time logs.
    Teachers submit requests that remain PENDING until a Department Head / school leader
    approves them. Only APPROVED requests are written to TeacherDailyAttendance and reflected on DTR.
    """

    permission_classes = [permissions.IsAuthenticated, IsTeacherOrLeader]

    def _parse_int_param(self, raw) -> int | None:
        return parse_positive_int(raw)

    def _parse_bounded_param(self, raw, *, name: str, min_val: int, max_val: int) -> int | None:
        if raw is None or str(raw).strip() == "":
            return None
        val = parse_positive_int(raw)
        if val is None or val < min_val or val > max_val:
            raise AppError(
                f"INVALID_{name.upper()}",
                f"{name.title()} must be between {min_val} and {max_val}.",
                400,
            )
        return val

    def get_queryset(self):
        return get_manual_time_logs_queryset(
            user=self.request.user,
            status_filter=str(self.request.query_params.get("status") or ""),
            teacher_id=self._parse_int_param(self.request.query_params.get("teacher_id")),
            month=self._parse_bounded_param(
                self.request.query_params.get("month"), name="month", min_val=1, max_val=12
            ),
            year=self._parse_bounded_param(
                self.request.query_params.get("year"), name="year", min_val=1900, max_val=2100
            ),
        )

    def list(self, request):
        status_filter = str(request.query_params.get("status") or "").strip().upper()
        teacher_id = self._parse_int_param(request.query_params.get("teacher_id"))
        month = self._parse_bounded_param(
            request.query_params.get("month"), name="month", min_val=1, max_val=12
        )
        year = self._parse_bounded_param(
            request.query_params.get("year"), name="year", min_val=1900, max_val=2100
        )
        uid = getattr(request.user, "id", 0) or 0
        is_su = int(bool(getattr(request.user, "is_superuser", False)))
        leader = int(is_school_leader(request.user))
        cache_key = (
            f"campus:manual_logs:vc{get_cache_version('campus')}:vd{get_cache_version('dtr')}"
            f":u{uid}:l{leader}:su{is_su}:st{status_filter}:t{teacher_id}:m{month}:y{year}"
        )

        def _compute():
            qs = get_manual_time_logs_queryset(
                user=request.user,
                status_filter=status_filter,
                teacher_id=teacher_id,
                month=month,
                year=year,
            )
            own_teacher = resolve_teacher_for_user(request.user)
            items = [
                format_manual_time_log(req, viewer=request.user, own_teacher=own_teacher)
                for req in qs[:200]
            ]
            # Report total pending approvals across the viewer's full authorized scope
            # (independent of teacher_id/status filter) so leaders never miss pending requests.
            if status_filter == "PENDING" and teacher_id is None and len(items) < 200:
                pending_count = len(items)
            elif not status_filter and teacher_id is None and len(items) < 200:
                pending_count = sum(1 for item in items if item.get("status") == "PENDING")
            else:
                pending_qs = get_manual_time_logs_queryset(
                    user=request.user,
                    status_filter="PENDING",
                    month=month,
                    year=year,
                )
                pending_count = pending_qs.count()
            return {
                "ok": True,
                "count": len(items),
                "pending_count": pending_count,
                "results": items,
            }

        return Response(get_or_compute_cached(cache_key, _compute, timeout=15))

    def create(self, request):
        serializer = ManualTimeLogInputSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        created = submit_manual_time_log(
            request=request,
            attendance_date=serializer.validated_data["attendance_date"],
            time_in=serializer.validated_data.get("time_in"),
            time_out=serializer.validated_data.get("time_out"),
            reason=serializer.validated_data["reason"],
            teacher_id=serializer.validated_data.get("teacher_id"),
        )
        formatted = format_manual_time_log(created, viewer=request.user)
        return Response(
            {
                "ok": True,
                "message": "Manual time log submitted. Waiting for Department Head approval before it reflects on your DTR.",
                "manual_time_log": formatted,
                **formatted,
            },
            status=status.HTTP_201_CREATED,
        )

    def destroy(self, request, pk=None):
        log_req = self.get_object()
        cancel_manual_time_log(request=request, log_request=log_req)
        return Response({"ok": True, "message": "Pending manual time log cancelled."})

    @action(
        detail=True,
        methods=["post"],
        url_path="approve",
        permission_classes=[permissions.IsAuthenticated, IsSchoolLeader],
    )
    def approve(self, request, pk=None):
        log_req = self.get_object()
        serializer = ManualTimeLogReviewSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        updated = approve_manual_time_log(
            request=request,
            log_request=log_req,
            remarks=serializer.validated_data.get("remarks", ""),
        )
        formatted = format_manual_time_log(updated, viewer=request.user)
        return Response(
            {
                "ok": True,
                "message": "Manual time log approved and applied to the teacher's DTR and attendance history.",
                "manual_time_log": formatted,
                **formatted,
            }
        )

    @action(
        detail=True,
        methods=["post"],
        url_path="reject",
        permission_classes=[permissions.IsAuthenticated, IsSchoolLeader],
    )
    def reject(self, request, pk=None):
        log_req = self.get_object()
        serializer = ManualTimeLogReviewSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        updated = reject_manual_time_log(
            request=request,
            log_request=log_req,
            remarks=serializer.validated_data.get("remarks", ""),
        )
        formatted = format_manual_time_log(updated, viewer=request.user)
        return Response(
            {
                "ok": True,
                "message": "Manual time log rejected. It will not reflect on the teacher's DTR.",
                "manual_time_log": formatted,
                **formatted,
            }
        )
