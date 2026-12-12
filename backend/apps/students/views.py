# AttendSure Backend - Students API Views
# File: D:\AttendSure\backend\apps\students\views.py

from collections.abc import Mapping
from django.db.models import Case, Count, IntegerField, Q, When
from rest_framework import permissions, status
from rest_framework.decorators import action
from rest_framework.parsers import FormParser, JSONParser, MultiPartParser
from rest_framework.response import Response

from apps.accounts.selectors import get_scoped_section_ids_for_user, resolve_teacher_for_user
from apps.school.models import SchoolYear, Section
from apps.school.selectors import format_section_label, get_sections_for_user
from common.audit import AuditedModelViewSet, record_audit_log
from common.cache_utils import bump_cache_version
from common.exceptions import AppError
from common.permissions import (
    IsAdminOrPrincipal,
    IsTeacherOrLeader,
    get_user_role,
    is_admin_or_principal,
)
from common.validators import parse_positive_int
from .models import ACTIVE_ENROLLMENT_STATUSES, Enrollment
from .selectors import get_enrollments_for_user, get_signed_qr_cards, get_students_for_user
from .serializers import EnrollmentSerializer, StudentSerializer
from .services import bulk_import_students_csv


def _parse_optional_int(raw) -> int | None:
    return parse_positive_int(raw)


def _is_present_value(raw) -> bool:
    if raw is None:
        return False
    return str(raw).strip().lower() not in ("", "null", "none", "undefined")


def _get_advised_section_ids(user) -> set[int]:
    if get_user_role(user) != "TEACHER":
        return set()
    teacher = resolve_teacher_for_user(user)
    if not teacher or not teacher.can_handle_classes:
        return set()
    qs = Section.objects.filter(adviser=teacher, is_active=True)
    active_sy = SchoolYear.objects.filter(is_active=True).only("id").first()
    if active_sy:
        qs = qs.filter(school_year_id=active_sy.id)
    return set(qs.values_list("id", flat=True))


class StudentViewSet(AuditedModelViewSet):
    serializer_class = StudentSerializer
    permission_classes = [permissions.IsAuthenticated, IsTeacherOrLeader]
    parser_classes = [MultiPartParser, FormParser, JSONParser]

    def _assert_can_write_student(self, request, instance=None):
        if is_admin_or_principal(request.user):
            return
        if request.method == "DELETE":
            self.permission_denied(
                request,
                message="Only System Administrators or School Principals can delete learner records.",
            )
        if get_user_role(request.user) != "TEACHER":
            self.permission_denied(
                request,
                message="Only System Administrators, School Principals, or the section's Homeroom Adviser can modify learner records.",
            )
        advised_ids = _get_advised_section_ids(request.user)
        if not advised_ids:
            self.permission_denied(
                request,
                message="Only System Administrators, School Principals, or the section's Homeroom Adviser can modify learner records.",
            )
        data = request.data if isinstance(request.data, Mapping) else {}
        if "is_active" in data:
            self.permission_denied(
                request,
                message="Only System Administrators or School Principals can deactivate or reactivate learner records.",
            )
        raw_sec = data.get("section_id") if "section_id" in data else data.get("section")
        has_raw_sec = _is_present_value(raw_sec)
        req_sec_id = _parse_optional_int(raw_sec)
        if has_raw_sec and req_sec_id is None:
            self.permission_denied(
                request,
                message="Invalid section ID provided.",
            )

        if instance is None:
            if not req_sec_id or req_sec_id not in advised_ids:
                self.permission_denied(
                    request,
                    message="Homeroom advisers can only add learners to their own advised section.",
                )
            return

        current_enr = (
            Enrollment.objects.filter(student=instance)
            .select_related("section__school_year")
            .annotate(
                is_active_status=Case(
                    When(status__in=ACTIVE_ENROLLMENT_STATUSES, then=1),
                    default=0,
                    output_field=IntegerField(),
                )
            )
            .order_by("-section__school_year__is_active", "-is_active_status", "-id")
            .first()
        )
        if not current_enr or current_enr.section_id not in advised_ids:
            self.permission_denied(
                request,
                message="You can only edit learners enrolled in your own advised homeroom section.",
            )
        if req_sec_id is not None and req_sec_id not in advised_ids:
            self.permission_denied(
                request,
                message="Homeroom advisers cannot transfer learners to another adviser's section.",
            )

    def create(self, request, *args, **kwargs):
        self._assert_can_write_student(request, instance=None)
        return super().create(request, *args, **kwargs)

    def update(self, request, *args, **kwargs):
        self._assert_can_write_student(request, instance=self.get_object())
        return super().update(request, *args, **kwargs)

    def partial_update(self, request, *args, **kwargs):
        self._assert_can_write_student(request, instance=self.get_object())
        return super().partial_update(request, *args, **kwargs)

    def destroy(self, request, *args, **kwargs):
        self._assert_can_write_student(request, instance=self.get_object())
        return super().destroy(request, *args, **kwargs)

    def get_queryset(self):
        sec_id = _parse_optional_int(
            self.request.query_params.get("section_id") or self.request.query_params.get("section")
        )
        if sec_id is not None:
            scoped_sec_ids = get_scoped_section_ids_for_user(self.request.user)
            if scoped_sec_ids is not None and sec_id not in scoped_sec_ids:
                raise AppError(
                    "FORBIDDEN",
                    "You do not have access to view students in this section.",
                    403,
                )
        gl_id = _parse_optional_int(
            self.request.query_params.get("grade_level_id") or self.request.query_params.get("grade_level")
        )
        sy_id = _parse_optional_int(
            self.request.query_params.get("school_year_id") or self.request.query_params.get("school_year")
        )
        include_advised_inactive = self.action in ("retrieve", "update", "partial_update", "destroy")
        return get_students_for_user(
            user=self.request.user,
            search=self.request.query_params.get("search", "").strip(),
            section_id=sec_id,
            grade_level_id=gl_id,
            school_year_id=sy_id,
            include_advised_all_statuses=include_advised_inactive,
        )

    @action(detail=False, methods=["get"], url_path="metrics")
    def metrics(self, request):
        base_qs = self.get_queryset()
        sec_id = _parse_optional_int(
            request.query_params.get("section_id") or request.query_params.get("section")
        )
        gl_id = _parse_optional_int(
            request.query_params.get("grade_level_id") or request.query_params.get("grade_level")
        )
        sy_id = _parse_optional_int(
            request.query_params.get("school_year_id") or request.query_params.get("school_year")
        )
        enr_q = Q(
            is_active=True,
            enrollments__status__in=ACTIVE_ENROLLMENT_STATUSES,
            enrollments__section__is_active=True,
        )
        if sec_id:
            enr_q &= Q(enrollments__section_id=sec_id)
        if gl_id:
            enr_q &= Q(enrollments__section__grade_level_id=gl_id)
        if sy_id:
            enr_q &= Q(enrollments__section__school_year_id=sy_id)
            active_sy = None
        else:
            active_sy = SchoolYear.objects.filter(is_active=True).only("id").first()
            if active_sy:
                enr_q &= Q(enrollments__section__school_year_id=active_sy.id)

        agg = base_qs.aggregate(
            total=Count("id", distinct=True),
            active=Count("id", filter=Q(is_active=True), distinct=True),
            male=Count("id", filter=Q(is_active=True, gender="Male"), distinct=True),
            female=Count("id", filter=Q(is_active=True, gender="Female"), distinct=True),
            enrolled=Count("id", filter=enr_q, distinct=True),
            paired=Count(
                "id",
                filter=Q(is_active=True, qr_token__isnull=False) & ~Q(qr_token=""),
                distinct=True,
            ),
        )
        total = agg["total"] or 0
        active = agg["active"] or 0
        enrolled = agg["enrolled"] or 0
        sec_qs = get_sections_for_user(request.user)
        if sec_id:
            sec_qs = sec_qs.filter(id=sec_id)
        if gl_id:
            sec_qs = sec_qs.filter(grade_level_id=gl_id)
        if sy_id:
            sec_qs = sec_qs.filter(school_year_id=sy_id)
        elif active_sy:
            sec_qs = sec_qs.filter(school_year_id=active_sy.id)
        total_sections = sec_qs.count()

        return Response(
            {
                "total_students": active,
                "total": total,
                "active": active,
                "paired": agg["paired"] or 0,
                "total_sections": total_sections,
                "male": agg["male"] or 0,
                "female": agg["female"] or 0,
                "enrolled": enrolled,
                "unassigned": max(0, active - enrolled),
            }
        )

    @action(detail=False, methods=["get"], url_path="dropdown")
    def dropdown(self, request):
        students = list(
            self.get_queryset()
            .select_related(None)
            .prefetch_related(None)
            .filter(is_active=True)
            .only("id", "lrn", "first_name", "middle_name", "last_name", "suffix", "gender")[:500]
        )
        student_ids = [st.id for st in students]
        section_by_student: dict[int, str] = {}
        if student_ids:
            for enr in (
                Enrollment.objects.filter(
                    student_id__in=student_ids,
                    status__in=ACTIVE_ENROLLMENT_STATUSES,
                    section__is_active=True,
                )
                .select_related("section", "section__grade_level")
                .order_by("-section__school_year__is_active", "-id")
            ):
                if enr.student_id not in section_by_student and enr.section:
                    section_by_student[enr.student_id] = format_section_label(
                        enr.section.grade_level.name if enr.section.grade_level else "",
                        enr.section.name,
                    )
        return Response(
            [
                {
                    "id": st.id,
                    "lrn": st.lrn,
                    "first_name": st.first_name,
                    "last_name": st.last_name,
                    "full_name": st.full_name,
                    "gender": st.gender,
                    "sex": st.gender,
                    "section_name": section_by_student.get(st.id, ""),
                }
                for st in students
            ]
        )

    @action(detail=False, methods=["get"], url_path="qr-cards")
    def qr_cards(self, request):
        sec_id = _parse_optional_int(request.query_params.get("section_id"))
        if sec_id is not None:
            scoped_sec_ids = get_scoped_section_ids_for_user(request.user)
            if scoped_sec_ids is not None and sec_id not in scoped_sec_ids:
                raise AppError(
                    "FORBIDDEN",
                    "You do not have access to download student QR cards for this section.",
                    403,
                )
        cards = get_signed_qr_cards(
            user=request.user,
            section_id=sec_id,
            request=request,
        )
        return Response({"cards": cards, "total": len(cards)})

    @action(
        detail=False,
        methods=["post"],
        url_path="bulk-import",
        permission_classes=[permissions.IsAuthenticated, IsAdminOrPrincipal],
        parser_classes=[MultiPartParser, FormParser],
    )
    def bulk_import(self, request):
        uploaded_file = request.FILES.get("file") or request.FILES.get("csv_file")
        default_sec_id = _parse_optional_int(request.data.get("section_id"))
        auto_create = str(request.data.get("auto_create_sections", "true")).strip().lower() in (
            "1",
            "true",
            "yes",
        )

        summary = bulk_import_students_csv(
            uploaded_file=uploaded_file,
            default_section_id=default_sec_id,
            auto_create_sections=auto_create,
            actor=request.user,
        )
        bump_cache_version("school", "attendance", "campus", "dtr")
        record_audit_log(
            request=request,
            table_name="students",
            record_id=0,
            action="IMPORT",
            new_data={
                "created": summary["created_count"],
                "updated": summary["updated_count"],
                "skipped": summary["skipped_count"],
            },
        )
        return Response(summary, status=status.HTTP_200_OK)


class EnrollmentViewSet(AuditedModelViewSet):
    serializer_class = EnrollmentSerializer
    permission_classes = [permissions.IsAuthenticated, IsTeacherOrLeader]

    def _assert_can_write_enrollment(self, request, instance=None):
        if is_admin_or_principal(request.user):
            return
        if request.method == "DELETE":
            self.permission_denied(
                request,
                message="Only System Administrators or School Principals can delete enrollments.",
            )
        if get_user_role(request.user) != "TEACHER":
            self.permission_denied(
                request,
                message="Only System Administrators, School Principals, or the section's Homeroom Adviser can modify enrollments.",
            )
        advised_ids = _get_advised_section_ids(request.user)
        if not advised_ids:
            self.permission_denied(
                request,
                message="Only System Administrators, School Principals, or the section's Homeroom Adviser can modify enrollments.",
            )
        data = request.data if isinstance(request.data, Mapping) else {}
        raw_sec = data.get("section")
        has_raw_sec = _is_present_value(raw_sec)
        req_sec = _parse_optional_int(raw_sec)
        if has_raw_sec and req_sec is None:
            self.permission_denied(
                request,
                message="Invalid section ID provided.",
            )
        if instance is not None:
            if instance.section_id not in advised_ids:
                self.permission_denied(
                    request,
                    message="You can only modify enrollments inside your own advised homeroom section.",
                )
            if req_sec is not None and req_sec not in advised_ids:
                self.permission_denied(
                    request,
                    message="Homeroom advisers cannot transfer learners to another adviser's section.",
                )
            raw_student_val = data.get("student")
            has_raw_student = _is_present_value(raw_student_val)
            parsed_student = _parse_optional_int(raw_student_val)
            if has_raw_student and parsed_student is None:
                self.permission_denied(
                    request,
                    message="Invalid student ID provided.",
                )
            if parsed_student is not None and parsed_student != instance.student_id:
                self.permission_denied(
                    request,
                    message="Homeroom advisers cannot reassign an enrollment to a different learner.",
                )
        else:
            if not req_sec or req_sec not in advised_ids:
                self.permission_denied(
                    request,
                    message="Homeroom advisers can only create enrollments for their own advised section.",
                )
            raw_student_val = data.get("student")
            parsed_student = _parse_optional_int(raw_student_val)
            teacher = resolve_teacher_for_user(request.user)
            if not parsed_student or not teacher:
                self.permission_denied(
                    request,
                    message="Only System Administrators or School Principals can enroll arbitrary existing learners.",
                )
            already_advisee = Enrollment.objects.filter(
                student_id=parsed_student,
                student__is_active=True,
                section__adviser=teacher,
            ).exists()
            if not already_advisee:
                self.permission_denied(
                    request,
                    message="Homeroom advisers can only enroll new learners via Students or re-enroll their own advisees.",
                )

    def create(self, request, *args, **kwargs):
        self._assert_can_write_enrollment(request, instance=None)
        return super().create(request, *args, **kwargs)

    def update(self, request, *args, **kwargs):
        self._assert_can_write_enrollment(request, instance=self.get_object())
        return super().update(request, *args, **kwargs)

    def partial_update(self, request, *args, **kwargs):
        self._assert_can_write_enrollment(request, instance=self.get_object())
        return super().partial_update(request, *args, **kwargs)

    def destroy(self, request, *args, **kwargs):
        self._assert_can_write_enrollment(request, instance=self.get_object())
        return super().destroy(request, *args, **kwargs)

    def get_queryset(self):
        sec_id = _parse_optional_int(
            self.request.query_params.get("section_id") or self.request.query_params.get("section")
        )
        if sec_id is not None:
            scoped_sec_ids = get_scoped_section_ids_for_user(self.request.user)
            if scoped_sec_ids is not None and sec_id not in scoped_sec_ids:
                raise AppError(
                    "FORBIDDEN",
                    "You do not have access to view enrollments for this section.",
                    403,
                )
        return get_enrollments_for_user(
            user=self.request.user,
            section_id=sec_id,
        )
