# AttendSure Backend - Reports SF1
# File: D:\AttendSure\backend\apps\reports\sf1.py

from datetime import date, timedelta

from apps.school.models import Section
from apps.school.selectors import get_school_metadata
from apps.students.models import Enrollment
from common import cache_utils
from common.exceptions import AppError


def compute_age(birth_date: date | None, cutoff: date) -> int | str:
    if not birth_date:
        return ""
    return max(
        0,
        cutoff.year
        - birth_date.year
        - ((cutoff.month, cutoff.day) < (birth_date.month, birth_date.day)),
    )


def generate_sf1_report(
    *, section_id: int, school_year: str | None = None, request=None
) -> dict:
    sy_key = str(school_year or "").strip()
    host_key = cache_utils.request_cache_host(request)
    cache_key = (
        f"reports:sf1:vs{cache_utils.get_cache_version('school')}"
        f":va{cache_utils.get_cache_version('attendance')}"
        f":sec{section_id}:sy{sy_key}:{host_key}"
    )
    return cache_utils.get_or_compute_cached(
        cache_key,
        lambda: _compute_sf1_report(
            section_id=section_id, school_year=school_year, request=request
        ),
        timeout=180,
    )


def _compute_sf1_report(
    *, section_id: int, school_year: str | None = None, request=None
) -> dict:
    section = (
        Section.objects.select_related(
            "grade_level", "school_year", "adviser", "adviser__user"
        )
        .filter(id=section_id)
        .first()
    )
    if not section:
        raise AppError("SECTION_NOT_FOUND", f"Section {section_id} not found.", 404)

    sy = section.school_year
    sy_name = str(school_year or (sy.name if sy else "2026-2027")).strip()
    sy_clean = sy_name.upper().removeprefix("SY").strip()
    sy_prefix = sy_clean.split("-")[0].strip() if "-" in sy_clean else sy_clean[:4]
    parsed_yr = int(sy_prefix) if (len(sy_prefix) == 4 and sy_prefix.isascii() and sy_prefix.isdigit()) else 2026
    base_yr = parsed_yr if 1900 <= parsed_yr <= 2100 else 2026
    june_1 = date(base_yr, 6, 1)
    cutoff = (sy.baseline_cutoff_date if sy else None) or (
        june_1 + timedelta(days=(4 - june_1.weekday()) % 7)
    )

    enrollments = (
        Enrollment.objects.filter(
            section=section, status__in=["ENROLLED", "TRANSFERRED_IN"], student__is_active=True
        )
        .select_related("student", "student__location")
        .order_by("student__last_name", "student__first_name")
    )

    males, females, combined = [], [], []
    for enr in enrollments:
        st = enr.student
        is_male = str(st.gender).upper().startswith("M")
        address = ", ".join(
            filter(
                None,
                [st.house_street_sitio, st.barangay, st.municipality_city, st.province],
            )
        )
        row = {
            "id": st.id,
            "lrn": st.lrn,
            "name": st.full_name,
            "sex": "M" if is_male else "F",
            "gender": st.gender,
            "birth_date": st.birth_date.strftime("%m/%d/%Y") if st.birth_date else "",
            "birthdate": st.birth_date.strftime("%m/%d/%Y") if st.birth_date else "",
            "age": compute_age(st.birth_date, cutoff),
            "mother_tongue": st.mother_tongue,
            "ethnic_group": st.ethnic_group,
            "religion": st.religion,
            "address": address,
            "house_street_sitio": st.house_street_sitio,
            "barangay": st.barangay,
            "municipality_city": st.municipality_city,
            "province": st.province,
            "father_name": st.father_name,
            "mother_maiden_name": st.mother_maiden_name,
            "guardian_name": st.guardian_name,
            "guardian_rel": st.guardian_relationship,
            "guardian_relationship": st.guardian_relationship,
            "guardian_contact": st.guardian_contact,
            "remarks": enr.remarks,
        }
        combined.append(row)
        (males if is_male else females).append(row)

    return {
        **get_school_metadata(request),
        "school_year": sy_name,
        "academic_year": sy_name,
        "grade_level": section.grade_level.name if section.grade_level else "",
        "section_name": section.name,
        "adviser_name": section.adviser.full_name if section.adviser else "",
        "students": combined,
        "males": males,
        "females": females,
        "total_male": len(males),
        "total_female": len(females),
        "total_combined": len(combined),
    }
