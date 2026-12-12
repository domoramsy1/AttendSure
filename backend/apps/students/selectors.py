# AttendSure Backend - Students Read Queries
# File: D:\AttendSure\backend\apps\students\selectors.py

from django.db.models import Count, Prefetch, Q

from apps.accounts.selectors import (
    get_scoped_section_ids_for_user,
    get_scoped_student_ids_for_user,
    get_teacher_section_ids,
    get_teacher_student_ids,
    resolve_teacher_for_user,
)
from apps.school.selectors import format_section_label
from common.media import build_media_url
from common.permissions import is_admin_or_principal, is_department_head, is_school_leader
from common.qr_signer import sign_student_qr
from .models import ACTIVE_ENROLLMENT_STATUSES, Enrollment, Student


def get_students_for_user(
    *,
    user,
    search: str = "",
    section_id: int | None = None,
    grade_level_id: int | None = None,
    school_year_id: int | None = None,
    include_advised_all_statuses: bool = False,
):
    active_enrollments = Prefetch(
        "enrollments",
        queryset=Enrollment.objects.select_related(
            "section",
            "section__grade_level",
            "section__school_year",
        )
        .annotate(
            active_periods_count=Count(
                "section__class_periods",
                filter=Q(section__class_periods__is_active=True),
                distinct=True,
            )
        )
        .order_by("-section__school_year__is_active", "-id"),
    )

    qs = (
        Student.objects.select_related("location")
        .prefetch_related(active_enrollments)
        .order_by("last_name", "first_name", "middle_name", "lrn")
    )

    if search:
        qs = qs.filter(
            Q(lrn__icontains=search)
            | Q(first_name__icontains=search)
            | Q(middle_name__icontains=search)
            | Q(last_name__icontains=search)
        )
    enrollment_q = Q()
    if section_id:
        enrollment_q &= Q(
            enrollments__section_id=section_id,
            enrollments__status__in=ACTIVE_ENROLLMENT_STATUSES,
        )
    if grade_level_id:
        enrollment_q &= Q(
            enrollments__section__grade_level_id=grade_level_id,
            enrollments__status__in=ACTIVE_ENROLLMENT_STATUSES,
        )
    if school_year_id:
        enrollment_q &= Q(enrollments__section__school_year_id=school_year_id)
    if enrollment_q:
        qs = qs.filter(enrollment_q)
    if not is_admin_or_principal(user):
        allowed_ids = get_scoped_student_ids_for_user(user) or set()
        if include_advised_all_statuses and not is_department_head(user):
            teacher = resolve_teacher_for_user(user)
            if teacher and teacher.can_handle_classes:
                from apps.school.models import SchoolYear, Section

                advised_qs = Section.objects.filter(adviser=teacher, is_active=True)
                active_sy = SchoolYear.objects.filter(is_active=True).only("id").first()
                if active_sy:
                    advised_qs = advised_qs.filter(school_year_id=active_sy.id)
                advised_sec_ids = set(advised_qs.values_list("id", flat=True))
                if advised_sec_ids:
                    allowed_ids = allowed_ids | set(
                        Enrollment.objects.filter(section_id__in=advised_sec_ids).values_list(
                            "student_id", flat=True
                        )
                    )
        qs = qs.filter(id__in=allowed_ids)
    return qs.distinct()


def get_enrollments_for_user(*, user, section_id: int | None = None):
    qs = Enrollment.objects.select_related(
        "student",
        "section",
        "section__grade_level",
        "section__school_year",
    ).order_by("-id")
    if section_id:
        qs = qs.filter(section_id=section_id)
    scoped_sec_ids = get_scoped_section_ids_for_user(user)
    if scoped_sec_ids is not None:
        qs = qs.filter(section_id__in=scoped_sec_ids)
    return qs


def get_signed_qr_cards(*, user=None, section_id: int | None = None, request=None) -> list[dict]:
    from apps.school.models import SchoolYear

    enr_qs = Enrollment.objects.filter(
        status__in=ACTIVE_ENROLLMENT_STATUSES,
        student__is_active=True,
        section__is_active=True,
    ).select_related("student", "section", "section__grade_level")
    if user is not None:
        scoped_sec_ids = get_scoped_section_ids_for_user(user)
        if scoped_sec_ids is not None:
            enr_qs = enr_qs.filter(section_id__in=scoped_sec_ids)
    if section_id:
        enr_qs = enr_qs.filter(section_id=section_id)
    else:
        active_sy = SchoolYear.objects.filter(is_active=True).only("id").first()
        if active_sy:
            enr_qs = enr_qs.filter(section__school_year_id=active_sy.id)

    cards = []
    for enr in enr_qs.order_by(
        "section__grade_level__level_number", "section__name", "student__last_name"
    )[:500]:
        st = enr.student
        sec = enr.section
        cards.append(
            {
                "id": st.id,
                "student_id": st.id,
                "enrollment_id": enr.id,
                "lrn": st.lrn,
                "full_name": st.full_name,
                "gender": st.gender,
                "sex": st.gender,
                "section_id": sec.id if sec else None,
                "section_name": sec.name if sec else "",
                "grade_level": sec.grade_level.name if (sec and sec.grade_level) else "",
                "section_label": format_section_label(
                    sec.grade_level.name if (sec and sec.grade_level) else "",
                    sec.name if sec else "",
                ),
                "photo_url": build_media_url(st.photo, request),
                "guardian_contact": st.guardian_contact,
                "qr_token": st.qr_token,
                "qr_payload": sign_student_qr(st.lrn, st.qr_token),
            }
        )
    return cards
