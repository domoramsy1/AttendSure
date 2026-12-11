# AttendSure Backend - School API Views
# File: D:\AttendSure\backend\apps\school\views.py

from collections.abc import Mapping
from django.core.cache import cache
from django.db import transaction
from rest_framework import permissions, status
from rest_framework.response import Response
from rest_framework.views import APIView

from apps.accounts.models import TeacherProfile
from apps.accounts.views import PublicReadThrottle
from common.audit import AuditedModelViewSet, record_audit_log
from common.cache_utils import bump_cache_version, delete_cache_keys_after_commit
from common.exceptions import AppError
from common.permissions import (
    IsAdminOrPrincipal,
    IsSystemAdminOrReadOnly,
    IsTeacherOrLeader,
    is_system_admin,
)
from common.sorting import sort_sections
from common.validators import parse_positive_int
from .models import GradeLevel, Room, SchoolHoliday, SchoolSettings, SchoolYear, Section, Subject
from .selectors import (
    SCHOOL_META_CACHE_KEY,
    get_class_periods_for_user,
    get_school_metadata,
    get_sections_for_user,
    migrate_inline_logos_to_files,
)
from .serializers import (
    ClassPeriodSerializer,
    GradeLevelSerializer,
    RoomSerializer,
    SchoolHolidaySerializer,
    SchoolSettingsSerializer,
    SchoolYearSerializer,
    SectionSerializer,
    SubjectSerializer,
)
from .services import (
    check_class_period_conflicts,
    check_section_conflicts,
    normalize_day_of_week,
    parse_schedule_time,
)

WEEKEND_REST_CACHE_KEY = "school:calendar:weekend_rest_enabled"
MAX_BIGINT_ID = 9_223_372_036_854_775_807


def _wants_fresh_cache(request) -> bool:
    flag = str(request.query_params.get("nocache", "")).strip().lower()
    return flag in ("1", "true", "yes")


class PublicSchoolBrandingView(APIView):
    """Returns non-sensitive public school letterhead info for Web & Mobile Sign-In screens."""

    authentication_classes = []
    permission_classes = [permissions.AllowAny]
    throttle_classes = [PublicReadThrottle]

    def get(self, request):
        meta = get_school_metadata(request)
        sid = str(meta.get("school_id") or "").strip()

        return Response(
            {
                "school_id": sid,
                "deped_school_id": sid,
                "school_name": meta.get("school_name", ""),
                "region": meta.get("region", ""),
                "division": meta.get("division", ""),
                "district": meta.get("district", ""),
                "address": meta.get("school_address", ""),
                "contact_number": meta.get("school_contact", ""),
                "email": meta.get("school_email", ""),
                "principal_name": meta.get("principal_name", ""),
                "principal_title": meta.get("principal_title", ""),
                "school_year": meta.get("school_year", ""),
                "academic_year": meta.get("academic_year", ""),
                "school_logo": meta.get("school_logo"),
                "left_logo": meta.get("left_logo"),
                "right_logo": meta.get("right_logo"),
                "is_configured": bool(meta.get("is_configured", False)),
            }
        )


class SchoolSettingsView(APIView):
    permission_classes = [permissions.IsAuthenticated, IsSystemAdminOrReadOnly]

    def get(self, request):
        if _wants_fresh_cache(request):
            cache.delete(SCHOOL_META_CACHE_KEY)

        school = SchoolSettings.objects.select_related(
            "division_ref",
            "active_school_year",
            "campus_boundary",
            "principal_teacher",
            "principal_teacher__user",
            "principal_teacher__position",
            "principal_teacher__department",
        ).first()
        if not school:
            meta = get_school_metadata(request)
            meta["deped_school_id"] = meta.get("school_id", "")
            return Response(meta)

        school = migrate_inline_logos_to_files(school)
        serialized = dict(SchoolSettingsSerializer(school, context={"request": request}).data)
        meta = get_school_metadata(request, school=school)
        merged = {**meta, **serialized}
        merged["deped_school_id"] = merged.get("school_id", "")
        for logo_key in ("school_logo", "left_logo", "right_logo"):
            if not getattr(school, logo_key, None):
                merged[logo_key] = None
            elif not merged.get(logo_key) and meta.get(logo_key):
                merged[logo_key] = meta[logo_key]
        return Response(merged)

    def put(self, request):
        if not isinstance(request.data, Mapping):
            return Response(
                {"error": "Request body must be a JSON object."},
                status=status.HTTP_400_BAD_REQUEST,
            )
        with transaction.atomic():
            school = SchoolSettings.objects.select_related(
                "division_ref",
                "active_school_year",
                "campus_boundary",
                "principal_teacher",
                "principal_teacher__user",
            ).first()
            raw_payload = {k: request.data.get(k) for k in request.data.keys()}
            if not raw_payload.get("school_id") and raw_payload.get("deped_school_id"):
                raw_payload["school_id"] = str(raw_payload["deped_school_id"]).strip()[:50]

            if school:
                serializer = SchoolSettingsSerializer(
                    school, data=raw_payload, partial=True, context={"request": request}
                )
            else:
                if not str(raw_payload.get("school_name") or "").strip():
                    return Response(
                        {"error": "School name is required."},
                        status=status.HTTP_400_BAD_REQUEST,
                    )
                serializer = SchoolSettingsSerializer(data=raw_payload, context={"request": request})

            serializer.is_valid(raise_exception=True)
            saved = migrate_inline_logos_to_files(serializer.save())
            delete_cache_keys_after_commit(
                SCHOOL_META_CACHE_KEY,
                WEEKEND_REST_CACHE_KEY,
                "reports:system_status",
                "campus:active_boundary",
            )
            bump_cache_version("school", "campus", "dtr")

            record_audit_log(
                request=request,
                table_name=saved._meta.db_table,
                record_id=saved.pk,
                action="UPDATE" if school else "CREATE",
                changed_fields=list(raw_payload.keys()),
            )
        return self.get(request)

    def post(self, request):
        return self.put(request)

    def patch(self, request):
        return self.put(request)

    def delete(self, request):
        school = SchoolSettings.objects.first()
        body_field = request.data.get("field") if isinstance(request.data, Mapping) else None
        field = str(request.query_params.get("field") or body_field or "").strip()
        if school and field in ("school_logo", "left_logo", "right_logo"):
            setattr(school, field, None)
            school.save(update_fields=[field, "updated_at"])
            cache.delete_many([SCHOOL_META_CACHE_KEY, "reports:system_status"])
            bump_cache_version("school", "dtr")
            record_audit_log(
                request=request,
                table_name=school._meta.db_table,
                record_id=school.pk,
                action="DELETE",
                changed_fields=[field],
            )
            return self.get(request)
        return Response(
            {"error": "Specify school_logo, left_logo, or right_logo."},
            status=status.HTTP_400_BAD_REQUEST,
        )


class SchoolHolidayViewSet(AuditedModelViewSet):
    queryset = SchoolHoliday.objects.order_by("holiday_date")
    serializer_class = SchoolHolidaySerializer
    permission_classes = [permissions.IsAuthenticated, IsSystemAdminOrReadOnly]

    def _get_weekend_rest(self) -> bool:
        cached = cache.get(WEEKEND_REST_CACHE_KEY)
        if cached is not None:
            return bool(cached)
        school = SchoolSettings.objects.only("weekend_rest_enabled").first()
        val = bool(school.weekend_rest_enabled) if school else True
        cache.set(WEEKEND_REST_CACHE_KEY, val, timeout=300)
        return val

    def list(self, request, *args, **kwargs):
        response = super().list(request, *args, **kwargs)
        if isinstance(response.data, dict):
            response.data["weekend_rest_enabled"] = self._get_weekend_rest()
            if "results" in response.data and "exceptions" not in response.data:
                response.data["exceptions"] = response.data["results"]
        return response

    def patch(self, request, *args, **kwargs):
        if "pk" not in kwargs:
            return self.partial_update_settings(request)
        return super().partial_update(request, *args, **kwargs)

    def partial_update_settings(self, request):
        if not is_system_admin(request.user):
            return Response(
                {"error": "System administrator access required."},
                status=status.HTTP_403_FORBIDDEN,
            )
        val = request.data.get("weekend_rest_enabled") if isinstance(request.data, Mapping) else None
        if val is not None:
            enabled = (
                bool(val)
                if isinstance(val, bool)
                else str(val).strip().lower() in ("true", "1", "yes")
            )
            updated_rows = SchoolSettings.objects.all().update(weekend_rest_enabled=enabled)
            if updated_rows == 0:
                return Response(
                    {"error": "Configure School Settings first before changing calendar weekend preferences."},
                    status=status.HTTP_400_BAD_REQUEST,
                )
            cache.set(WEEKEND_REST_CACHE_KEY, enabled, timeout=300)
            cache.delete(SCHOOL_META_CACHE_KEY)
            bump_cache_version("school", "dtr")
            record_audit_log(
                request=request,
                table_name=SchoolHoliday._meta.db_table,
                record_id=0,
                action="UPDATE",
                new_data={"weekend_rest_enabled": enabled},
            )
            return Response({"ok": True, "weekend_rest_enabled": enabled})
        return Response({"ok": True, "weekend_rest_enabled": self._get_weekend_rest()})


class RoomViewSet(AuditedModelViewSet):
    queryset = Room.objects.select_related("building").order_by("name")
    serializer_class = RoomSerializer
    permission_classes = [permissions.IsAuthenticated, IsSystemAdminOrReadOnly]


class GradeLevelViewSet(AuditedModelViewSet):
    queryset = GradeLevel.objects.order_by("level_number")
    serializer_class = GradeLevelSerializer
    permission_classes = [permissions.IsAuthenticated, IsSystemAdminOrReadOnly]

    def destroy(self, request, *args, **kwargs):
        instance = self.get_object()
        if instance.sections.exists():
            raise AppError(
                "GRADE_LEVEL_IN_USE",
                "Cannot delete this grade level because sections are still assigned to it.",
                409,
            )
        if instance.subjects.exists():
            raise AppError(
                "GRADE_LEVEL_IN_USE",
                "Cannot delete this grade level because subjects are still assigned to it.",
                409,
            )
        return super().destroy(request, *args, **kwargs)


class SchoolYearViewSet(AuditedModelViewSet):
    queryset = SchoolYear.objects.order_by("-start_date")
    serializer_class = SchoolYearSerializer
    permission_classes = [permissions.IsAuthenticated, IsSystemAdminOrReadOnly]

    def destroy(self, request, *args, **kwargs):
        instance = self.get_object()
        if instance.sections.exists():
            raise AppError(
                "SCHOOL_YEAR_IN_USE",
                "Cannot delete this school year because sections and student records are still linked to it.",
                409,
            )
        response = super().destroy(request, *args, **kwargs)
        cache.delete(SCHOOL_META_CACHE_KEY)
        bump_cache_version("school", "attendance", "campus", "dtr")
        return response


class SubjectViewSet(AuditedModelViewSet):
    queryset = Subject.objects.select_related("grade_level").order_by("code")
    serializer_class = SubjectSerializer
    permission_classes = [permissions.IsAuthenticated, IsSystemAdminOrReadOnly]

    def destroy(self, request, *args, **kwargs):
        instance = self.get_object()
        if instance.class_periods.exists():
            raise AppError(
                "SUBJECT_IN_USE",
                "Cannot delete this subject because active or saved class schedules still use it.",
                409,
            )
        if instance.student_records.exists():
            raise AppError(
                "SUBJECT_IN_USE",
                "Cannot delete this subject because student academic records still reference it.",
                409,
            )
        return super().destroy(request, *args, **kwargs)


class SectionViewSet(AuditedModelViewSet):
    serializer_class = SectionSerializer
    permission_classes = [permissions.IsAuthenticated, IsSystemAdminOrReadOnly]

    def get_queryset(self):
        include_inactive = (
            self.action in ("retrieve", "update", "partial_update", "destroy")
            or str(self.request.query_params.get("include_inactive", "")).lower() in ("1", "true", "yes")
        )
        qs = get_sections_for_user(self.request.user, include_inactive=include_inactive)
        sy_id = _parse_optional_int(
            self.request.query_params.get("school_year_id") or self.request.query_params.get("school_year")
        )
        if sy_id:
            qs = qs.filter(school_year_id=sy_id)
        gl_id = _parse_optional_int(
            self.request.query_params.get("grade_level_id") or self.request.query_params.get("grade_level")
        )
        if gl_id:
            qs = qs.filter(grade_level_id=gl_id)
        return qs

    def list(self, request, *args, **kwargs):
        ordered = sort_sections(self.filter_queryset(self.get_queryset()))
        page = self.paginate_queryset(ordered)
        if page is not None:
            serializer = self.get_serializer(page, many=True)
            return self.get_paginated_response(serializer.data)
        serializer = self.get_serializer(ordered, many=True)
        return Response(serializer.data)

    def perform_create(self, serializer):
        instance = serializer.save()
        bump_cache_version("school", "attendance", "campus", "dtr")
        extra = {"allow_multiple_advisories": True} if getattr(serializer, "_allow_multiple_advisories_used", False) else None
        record_audit_log(
            request=self.request,
            table_name=instance._meta.db_table,
            record_id=instance.pk or 0,
            action="CREATE",
            changed_fields=list(serializer.validated_data.keys()),
            new_data=extra,
        )

    def perform_update(self, serializer):
        changed = list(serializer.validated_data.keys())
        instance = serializer.save()
        bump_cache_version("school", "attendance", "campus", "dtr")
        extra = {"allow_multiple_advisories": True} if getattr(serializer, "_allow_multiple_advisories_used", False) else None
        record_audit_log(
            request=self.request,
            table_name=instance._meta.db_table,
            record_id=instance.pk or 0,
            action="UPDATE",
            changed_fields=changed,
            new_data=extra,
        )

    def destroy(self, request, *args, **kwargs):
        instance = self.get_object()
        if instance.enrollments.exists():
            raise AppError(
                "SECTION_HAS_STUDENTS",
                "Cannot delete this section while student enrollment records are linked to it. Deactivate the section instead to preserve school history.",
                409,
            )
        from apps.attendance.models import ClassAttendance

        if ClassAttendance.objects.filter(class_period__section=instance).exists():
            raise AppError(
                "SECTION_HAS_ATTENDANCE",
                "Cannot delete this section because attendance logs are linked to its class periods. Deactivate the section instead.",
                409,
            )
        return super().destroy(request, *args, **kwargs)


class ClassPeriodViewSet(AuditedModelViewSet):
    serializer_class = ClassPeriodSerializer
    permission_classes = [permissions.IsAuthenticated, IsSystemAdminOrReadOnly]

    def get_queryset(self):
        is_detail = self.action in ("retrieve", "update", "partial_update", "destroy")
        include_inactive = (
            is_detail
            or str(self.request.query_params.get("include_inactive", "")).strip().lower()
            in ("1", "true", "yes")
        )
        include_all_years = (
            is_detail
            or str(self.request.query_params.get("include_all_years", "")).strip().lower()
            in ("1", "true", "yes")
        )
        sec_id = _parse_optional_int(
            self.request.query_params.get("section_id") or self.request.query_params.get("section")
        )
        sy_id = _parse_optional_int(
            self.request.query_params.get("school_year_id") or self.request.query_params.get("school_year")
        )
        qs = get_class_periods_for_user(
            self.request.user,
            sec_id,
            include_inactive=include_inactive,
            school_year_id=sy_id,
            include_all_years=include_all_years,
        )
        teacher_id = _parse_optional_int(
            self.request.query_params.get("teacher_id") or self.request.query_params.get("teacher")
        )
        if teacher_id:
            qs = qs.filter(teacher_id=teacher_id)
        return qs

    def destroy(self, request, *args, **kwargs):
        instance = self.get_object()
        if instance.attendance_records.exists():
            raise AppError(
                "PERIOD_HAS_ATTENDANCE",
                "Cannot delete this class schedule because student attendance logs are linked to it. Deactivate the class schedule instead to keep school history.",
                409,
            )
        return super().destroy(request, *args, **kwargs)


def _parse_optional_int(raw) -> int | None:
    return parse_positive_int(raw)


class AcademicConflictCheckView(APIView):
    """
    Live conflict preview endpoint for sections, advisers, rooms, and class schedules.
    GET /api/v1/school/check-conflict/?type=section|period&...
    """

    permission_classes = [permissions.IsAuthenticated, IsAdminOrPrincipal]

    def get(self, request):
        mode = str(request.query_params.get("type") or "period").strip().lower()
        exclude_id = _parse_optional_int(request.query_params.get("exclude_id"))

        if mode == "section":
            sy_id = _parse_optional_int(request.query_params.get("school_year"))
            school_year = SchoolYear.objects.filter(id=sy_id).first() if sy_id else None
            grade_level_id = _parse_optional_int(
                request.query_params.get("grade_level") or request.query_params.get("grade_level_id")
            )
            name = str(request.query_params.get("name") or "").strip()[:100]
            room_name = str(
                request.query_params.get("room_name") or request.query_params.get("room_number") or ""
            ).strip()[:100]
            adviser_id = _parse_optional_int(
                request.query_params.get("adviser_id") or request.query_params.get("adviser")
            )
            adviser = (
                TeacherProfile.objects.select_related("user").filter(id=adviser_id).first()
                if adviser_id
                else None
            )
            result = check_section_conflicts(
                school_year=school_year,
                grade_level_id=grade_level_id,
                name=name,
                adviser=adviser,
                room_name=room_name,
                exclude_id=exclude_id,
            )
            return Response(result, status=status.HTTP_200_OK)

        if mode == "period":
            section_id = _parse_optional_int(
                request.query_params.get("section_id") or request.query_params.get("section")
            )
            teacher_id = _parse_optional_int(
                request.query_params.get("teacher_id") or request.query_params.get("teacher")
            )
            section = (
                Section.objects.select_related("grade_level", "school_year").filter(id=section_id).first()
                if section_id
                else None
            )
            teacher = (
                TeacherProfile.objects.select_related("user").filter(id=teacher_id).first()
                if teacher_id
                else None
            )
            raw_dow = request.query_params.get("day_of_week") or request.query_params.get("days_of_week") or "ALL_WEEKDAYS"
            day_of_week = normalize_day_of_week(raw_dow)
            term_semester = str(request.query_params.get("term_semester") or "FULL_YEAR").strip().upper()
            start_time = parse_schedule_time(request.query_params.get("start_time"))
            end_time = parse_schedule_time(request.query_params.get("end_time"))

            result = check_class_period_conflicts(
                section=section,
                teacher=teacher,
                day_of_week=day_of_week,
                start_time=start_time,
                end_time=end_time,
                exclude_id=exclude_id,
                term_semester=term_semester,
            )
            return Response(result, status=status.HTTP_200_OK)

        return Response(
            {"error": "Supported check types are 'section' and 'period'."},
            status=status.HTTP_400_BAD_REQUEST,
        )
