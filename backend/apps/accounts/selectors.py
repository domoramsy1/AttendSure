# AttendSure Backend - Accounts Read Queries
# File: D:\AttendSure\backend\apps\accounts\selectors.py

from django.contrib.auth import get_user_model

from .models import TeacherProfile

User = get_user_model()


def resolve_teacher_for_user(user) -> TeacherProfile | None:
    """Resolves the active 1-to-1 TeacherProfile linked to a signed-in user in at most 1 SQL query."""
    if not user or not getattr(user, "is_authenticated", False):
        return None

    cached = getattr(user, "_resolved_teacher_profile", None)
    if cached is not None:
        return None if cached is False else cached

    teacher = (
        TeacherProfile.objects.select_related("user", "department", "position")
        .filter(user_id=user.id, user__is_active=True)
        .first()
    )
    setattr(user, "_resolved_teacher_profile", teacher if teacher else False)
    return teacher


def get_adviser_section_ids(
    teacher: TeacherProfile | None, *, include_historical: bool = False
) -> set[int]:
    """Returns Section IDs where this teacher is the assigned Homeroom Class Adviser."""
    if not teacher or not teacher.can_handle_classes:
        return set()

    from apps.school.models import SchoolYear, Section

    qs = Section.objects.filter(adviser_id=teacher.id)
    if not include_historical:
        qs = qs.filter(is_active=True)
        active_sy = SchoolYear.objects.filter(is_active=True).only("id").first()
        if active_sy:
            qs = qs.filter(school_year_id=active_sy.id)
    return set(qs.values_list("id", flat=True))


def get_teacher_assigned_period_ids(teacher: TeacherProfile | None) -> set[int]:
    """Returns active ClassPeriod IDs directly assigned to this teacher."""
    if not teacher or not teacher.can_handle_classes:
        return set()

    from apps.school.models import ClassPeriod, SchoolYear

    qs = ClassPeriod.objects.filter(
        teacher_id=teacher.id, is_active=True, section__is_active=True
    )
    active_sy = SchoolYear.objects.filter(is_active=True).only("id").first()
    if active_sy:
        qs = qs.filter(section__school_year_id=active_sy.id)
    return set(qs.values_list("id", flat=True))


def get_teacher_manageable_period_ids(teacher: TeacherProfile | None) -> set[int]:
    """Returns active ClassPeriod IDs taught by this teacher OR inside their advised homeroom section."""
    if not teacher or not teacher.can_handle_classes:
        return set()

    from django.db.models import Q
    from apps.school.models import ClassPeriod, SchoolYear

    advised_ids = get_adviser_section_ids(teacher)
    qs = ClassPeriod.objects.filter(is_active=True, section__is_active=True)
    active_sy = SchoolYear.objects.filter(is_active=True).only("id").first()
    if active_sy:
        qs = qs.filter(section__school_year_id=active_sy.id)
    if advised_ids:
        qs = qs.filter(Q(teacher_id=teacher.id) | Q(section_id__in=advised_ids))
    else:
        qs = qs.filter(teacher_id=teacher.id)
    return set(qs.values_list("id", flat=True))


def get_teacher_section_ids(teacher: TeacherProfile | None) -> set[int]:
    """Returns all active Section IDs advised or taught by a classroom teacher."""
    if not teacher or not teacher.can_handle_classes:
        return set()

    from apps.school.models import ClassPeriod, SchoolYear, Section

    active_sy = SchoolYear.objects.filter(is_active=True).only("id").first()
    advised_qs = Section.objects.filter(adviser_id=teacher.id, is_active=True)
    scheduled_qs = ClassPeriod.objects.filter(
        teacher_id=teacher.id, is_active=True, section__is_active=True
    )
    if active_sy:
        advised_qs = advised_qs.filter(school_year_id=active_sy.id)
        scheduled_qs = scheduled_qs.filter(section__school_year_id=active_sy.id)

    advised_ids = set(advised_qs.values_list("id", flat=True))
    scheduled_ids = set(scheduled_qs.values_list("section_id", flat=True))
    return advised_ids | scheduled_ids


def get_dept_head_teacher_ids(teacher: TeacherProfile | None) -> set[int]:
    """Returns active TeacherProfile IDs inside a Department Head's department (plus self)."""
    if not teacher:
        return set()
    if not teacher.department_id:
        return {teacher.id}
    ids = set(
        TeacherProfile.objects.filter(
            department_id=teacher.department_id,
            user__is_active=True,
        ).values_list("id", flat=True)
    )
    ids.add(teacher.id)
    return ids


def get_dept_head_section_ids(
    teacher: TeacherProfile | None, *, include_historical: bool = False
) -> set[int]:
    """Returns Section IDs advised or taught by teachers inside a Department Head's department."""
    if not teacher:
        return set()

    from apps.school.models import ClassPeriod, SchoolYear, Section

    dept_teacher_ids = get_dept_head_teacher_ids(teacher)
    if not dept_teacher_ids:
        return set()

    advised_qs = Section.objects.filter(adviser_id__in=dept_teacher_ids)
    scheduled_qs = ClassPeriod.objects.filter(teacher_id__in=dept_teacher_ids)
    if not include_historical:
        advised_qs = advised_qs.filter(is_active=True)
        scheduled_qs = scheduled_qs.filter(is_active=True, section__is_active=True)
        active_sy = SchoolYear.objects.filter(is_active=True).only("id").first()
        if active_sy:
            advised_qs = advised_qs.filter(school_year_id=active_sy.id)
            scheduled_qs = scheduled_qs.filter(section__school_year_id=active_sy.id)
    else:
        from django.db.models import Q

        scheduled_qs = scheduled_qs.filter(Q(is_active=True) | Q(section__school_year__is_active=False))

    return set(advised_qs.values_list("id", flat=True)) | set(
        scheduled_qs.values_list("section_id", flat=True)
    )


def get_dept_head_period_ids(teacher: TeacherProfile | None) -> set[int]:
    """Returns active ClassPeriod IDs taught or advised by teachers in the Department Head's department."""
    if not teacher:
        return set()

    from django.db.models import Q
    from apps.school.models import ClassPeriod, SchoolYear

    dept_teacher_ids = get_dept_head_teacher_ids(teacher)
    if not dept_teacher_ids:
        return set()

    qs = ClassPeriod.objects.filter(is_active=True, section__is_active=True).filter(
        Q(teacher_id__in=dept_teacher_ids) | Q(section__adviser_id__in=dept_teacher_ids)
    )
    active_sy = SchoolYear.objects.filter(is_active=True).only("id").first()
    if active_sy:
        qs = qs.filter(section__school_year_id=active_sy.id)
    return set(qs.values_list("id", flat=True))


def get_scoped_teacher_ids_for_user(user) -> set[int] | None:
    """
    Returns None for school-wide roles (ADMIN, PRINCIPAL), department teacher IDs for DEPT_HEAD,
    or {own_teacher.id} for regular teachers.
    """
    from common.permissions import is_admin_or_principal, is_department_head

    if is_admin_or_principal(user):
        return None
    teacher = resolve_teacher_for_user(user)
    if not teacher:
        return set()
    if is_department_head(user):
        return get_dept_head_teacher_ids(teacher)
    return {teacher.id}


def get_scoped_section_ids_for_user(
    user, *, include_historical: bool = False
) -> set[int] | None:
    """
    Returns None for school-wide roles (ADMIN, PRINCIPAL), department sections for DEPT_HEAD,
    assigned/advised sections for teaching TEACHER, and empty set for non-teaching staff.
    """
    from common.permissions import is_admin_or_principal, is_department_head

    if is_admin_or_principal(user):
        return None
    teacher = resolve_teacher_for_user(user)
    if not teacher:
        return set()
    if is_department_head(user):
        return get_dept_head_section_ids(teacher, include_historical=include_historical)
    if not teacher.can_handle_classes:
        return set()
    if include_historical:
        from django.db.models import Q
        from apps.school.models import ClassPeriod, Section

        advised_ids = set(Section.objects.filter(adviser_id=teacher.id).values_list("id", flat=True))
        taught_ids = set(
            ClassPeriod.objects.filter(teacher_id=teacher.id)
            .filter(Q(is_active=True) | Q(section__school_year__is_active=False))
            .values_list("section_id", flat=True)
        )
        return advised_ids | taught_ids
    return get_teacher_section_ids(teacher)


def get_scoped_period_ids_for_user(user) -> set[int] | None:
    """
    Returns None for school-wide roles (ADMIN, PRINCIPAL), department periods for DEPT_HEAD,
    and own-taught / advised-section periods for teaching TEACHER.
    """
    from common.permissions import is_admin_or_principal, is_department_head

    if is_admin_or_principal(user):
        return None
    teacher = resolve_teacher_for_user(user)
    if not teacher:
        return set()
    if is_department_head(user):
        return get_dept_head_period_ids(teacher)
    return get_teacher_manageable_period_ids(teacher)


def get_scoped_enrollment_ids_for_user(user) -> set[int] | None:
    section_ids = get_scoped_section_ids_for_user(user)
    if section_ids is None:
        return None
    if not section_ids:
        return set()

    from apps.students.models import ACTIVE_ENROLLMENT_STATUSES, Enrollment

    return set(
        Enrollment.objects.filter(
            section_id__in=section_ids,
            status__in=ACTIVE_ENROLLMENT_STATUSES,
            student__is_active=True,
        ).values_list("id", flat=True)
    )


def get_scoped_student_ids_for_user(user) -> set[int] | None:
    section_ids = get_scoped_section_ids_for_user(user)
    if section_ids is None:
        return None
    if not section_ids:
        return set()

    from apps.students.models import ACTIVE_ENROLLMENT_STATUSES, Enrollment

    return set(
        Enrollment.objects.filter(
            section_id__in=section_ids,
            status__in=ACTIVE_ENROLLMENT_STATUSES,
            student__is_active=True,
        ).values_list("student_id", flat=True)
    )


def get_teacher_enrollment_ids(teacher: TeacherProfile | None) -> set[int]:
    """Returns all active Enrollment IDs belonging to sections handled by a teacher."""
    section_ids = get_teacher_section_ids(teacher)
    if not section_ids:
        return set()

    from apps.students.models import ACTIVE_ENROLLMENT_STATUSES, Enrollment

    return set(
        Enrollment.objects.filter(
            section_id__in=section_ids,
            status__in=ACTIVE_ENROLLMENT_STATUSES,
            student__is_active=True,
        ).values_list("id", flat=True)
    )


def get_teacher_student_ids(teacher: TeacherProfile | None) -> set[int]:
    """Returns all enrolled Student IDs belonging to sections handled by a teacher."""
    section_ids = get_teacher_section_ids(teacher)
    if not section_ids:
        return set()

    from apps.students.models import ACTIVE_ENROLLMENT_STATUSES, Enrollment

    return set(
        Enrollment.objects.filter(
            section_id__in=section_ids,
            status__in=ACTIVE_ENROLLMENT_STATUSES,
            student__is_active=True,
        ).values_list("student_id", flat=True)
    )
