# AttendSure Backend - Shared Academic Sorting & Grouping Helpers
# File: D:\AttendSure\backend\common\sorting.py

"""
Centralized natural sorting and grouping utilities for DepEd high school data:
- Grade levels: strict numeric order (Grade 7 -> Grade 12), grouped into JHS (7-10) & SHS (11-12).
- Sections: grouped by Grade Level (7-12), sorted strictly A-Z with natural numeric tie-breaking.
- School years: newest-first for filter dropdowns, or chronological oldest-first for academic history.
- Students: strictly A-Z by Last Name, First Name, Middle Name (or DepEd Male A-Z then Female A-Z).
"""

from __future__ import annotations

import re
from typing import Any, Iterable

_NATURAL_CHUNK_RE = re.compile(r"(\d+)")
_YEAR_RE = re.compile(r"(19\d{2}|20\d{2})")
_GRADE_NUM_RE = re.compile(r"(\d+)")


def natural_text_key(value: Any) -> tuple[tuple[int, int | str], ...]:
    """Return a comparison key that sorts strings A-Z with natural numeric tie-breaking."""
    text = str(value or "").strip().lower()
    if not text:
        return ((1, ""),)
    parts: list[tuple[int, int | str]] = []
    for chunk in _NATURAL_CHUNK_RE.split(text):
        if not chunk:
            continue
        if chunk.isascii() and chunk.isdigit():
            parts.append((0, int(chunk)))
        else:
            parts.append((1, chunk))
    return tuple(parts) or ((1, ""),)


def extract_grade_number(grade_or_label: Any) -> int:
    """Extract numeric DepEd grade level (7..12) from a GradeLevel object, dict, or label."""
    if grade_or_label is None:
        return 999
    if isinstance(grade_or_label, int):
        return grade_or_label
    if isinstance(grade_or_label, dict):
        for key in ("level_number", "level_order", "grade_number"):
            val = grade_or_label.get(key)
            raw_s = str(val).strip() if val is not None else ""
            if raw_s and raw_s.isascii() and raw_s.isdigit():
                return int(raw_s)
        label = (
            grade_or_label.get("name")
            or grade_or_label.get("grade_level_name")
            or grade_or_label.get("code")
            or ""
        )
    else:
        lvl = getattr(grade_or_label, "level_number", None)
        if lvl is not None:
            try:
                return int(lvl)
            except (TypeError, ValueError):
                pass
        label = getattr(grade_or_label, "name", None) or str(grade_or_label)

    match = _GRADE_NUM_RE.search(str(label or ""))
    return int(match.group(1)) if match else 999


def get_education_stage(grade_number: int) -> tuple[str, str]:
    """Return (stage_code, stage_group_label) for a DepEd grade number."""
    if 7 <= grade_number <= 10:
        return "JHS", "Junior High School (Grades 7–10)"
    if 11 <= grade_number <= 12:
        return "SHS", "Senior High School (Grades 11–12)"
    if grade_number < 7:
        return "ELEM", "Elementary"
    return "OTHER", "Other Grade Levels"


def get_education_level_label(grade_number: int) -> str:
    """Return 'Senior High School' for Grades 11-12 or 'Junior High School' for Grades 7-10."""
    return "Senior High School" if grade_number >= 11 else "Junior High School"


def format_school_year_label(name: str | None) -> str:
    """Format a school year code like '2026-2027' into 'SY 2026–2027'."""
    clean = str(name or "").strip()
    if not clean:
        return ""
    if clean.upper().startswith("SY "):
        clean = clean[3:].strip()
    clean = clean.replace("-", "–")
    return f"SY {clean}"


def extract_school_year_start(sy_or_label: Any) -> int:
    """Extract the starting calendar year for sorting School Years reliably."""
    if sy_or_label is None:
        return 0
    if isinstance(sy_or_label, dict):
        start_date = sy_or_label.get("start_date")
        if start_date is not None:
            year_attr = getattr(start_date, "year", None)
            if year_attr:
                return int(year_attr)
            m = _YEAR_RE.search(str(start_date))
            if m:
                return int(m.group(1))
        raw = sy_or_label.get("name") or sy_or_label.get("code") or ""
    else:
        start_date = getattr(sy_or_label, "start_date", None)
        if start_date is not None:
            year_attr = getattr(start_date, "year", None)
            if year_attr:
                return int(year_attr)
        raw = getattr(sy_or_label, "name", None) or str(sy_or_label)

    match = _YEAR_RE.search(str(raw or ""))
    return int(match.group(1)) if match else 0


def sort_school_years(school_years: Iterable[Any], *, newest_first: bool = True) -> list[Any]:
    """Sort school years newest-first (default for dropdowns) or chronologically oldest-first."""
    items = list(school_years)
    items.sort(
        key=lambda sy: (
            extract_school_year_start(sy),
            natural_text_key(
                sy.get("name", "") if isinstance(sy, dict) else getattr(sy, "name", str(sy))
            ),
        ),
        reverse=newest_first,
    )
    return items


def sort_grade_levels(grades: Iterable[Any]) -> list[Any]:
    """Sort DepEd grade levels strictly in numeric order (Grade 7 -> Grade 12)."""
    items = list(grades)
    items.sort(
        key=lambda g: (
            extract_grade_number(g),
            natural_text_key(
                g.get("name", "") if isinstance(g, dict) else getattr(g, "name", str(g))
            ),
        )
    )
    return items


def _section_grade_number(sec: Any) -> int:
    if isinstance(sec, dict):
        if sec.get("grade_level_number") is not None:
            return int(sec["grade_level_number"])
        if sec.get("level_number") is not None:
            return int(sec["level_number"])
        if isinstance(sec.get("grade_level"), dict):
            return extract_grade_number(sec["grade_level"])
        return extract_grade_number(sec.get("grade_level_name") or sec.get("grade_level"))
    gl = getattr(sec, "grade_level", None)
    return extract_grade_number(gl)


def _section_name(sec: Any) -> str:
    if isinstance(sec, dict):
        return str(sec.get("name") or sec.get("section_name") or "")
    return str(getattr(sec, "name", "") or "")


def _section_sy_start(sec: Any) -> int:
    if isinstance(sec, dict):
        return extract_school_year_start(sec.get("school_year_name") or sec.get("school_year"))
    sy = getattr(sec, "school_year", None)
    return extract_school_year_start(sy)


def sort_sections(sections: Iterable[Any]) -> list[Any]:
    """Sort sections by numeric Grade Level (7->12), then A-Z with natural numeric tie-breaking."""
    items = list(sections)
    items.sort(
        key=lambda sec: (
            _section_grade_number(sec),
            natural_text_key(_section_name(sec)),
            -_section_sy_start(sec),
            int(sec.get("id", 0) if isinstance(sec, dict) else (getattr(sec, "id", 0) or 0)),
        )
    )
    return items


def group_sections_by_grade(sections: Iterable[dict[str, Any]]) -> list[dict[str, Any]]:
    """
    Group serialized section dicts under numeric Grade Level headers (Grade 7 -> Grade 12),
    with sections inside each grade sorted strictly A-Z (natural numeric tie-breaking).
    """
    ordered = sort_sections(sections)
    groups: dict[tuple[int, int | None, str], dict[str, Any]] = {}
    for sec in ordered:
        grade_num = _section_grade_number(sec)
        grade_id = sec.get("grade_level_id")
        if grade_id is None and isinstance(sec.get("grade_level"), int):
            grade_id = sec.get("grade_level")
        grade_name = str(sec.get("grade_level_name") or f"Grade {grade_num}")
        stage_code, stage_label = get_education_stage(grade_num)
        key = (grade_num, grade_id, grade_name)
        if key not in groups:
            groups[key] = {
                "grade_level_id": grade_id,
                "level_number": grade_num,
                "grade_level_name": grade_name,
                "stage": stage_code,
                "stage_label": stage_label,
                "sections": [],
            }
        groups[key]["sections"].append(sec)

    return [groups[k] for k in sorted(groups.keys(), key=lambda x: (x[0], natural_text_key(x[2])))]


def _student_name_tuple(item: Any) -> tuple[str, str, str, str]:
    if isinstance(item, dict):
        last = str(item.get("last_name") or "").strip().lower()
        first = str(item.get("first_name") or "").strip().lower()
        middle = str(item.get("middle_name") or "").strip().lower()
        lrn = str(item.get("lrn") or "").strip()
        if not last and not first:
            full = str(item.get("full_name") or item.get("student_name") or "").strip().lower()
            return (full, "", "", lrn)
        return (last, first, middle, lrn)

    last = str(getattr(item, "last_name", "") or "").strip().lower()
    first = str(getattr(item, "first_name", "") or "").strip().lower()
    middle = str(getattr(item, "middle_name", "") or "").strip().lower()
    lrn = str(getattr(item, "lrn", "") or "").strip()
    return (last, first, middle, lrn)


def _student_sex_rank(item: Any) -> int:
    raw = (
        item.get("sex") or item.get("gender")
        if isinstance(item, dict)
        else (getattr(item, "gender", None) or getattr(item, "sex", None))
    )
    clean = str(raw or "").strip().lower()
    return 1 if clean.startswith("f") else 0


def sort_students(students: Iterable[Any], *, group_by_sex: bool = False) -> list[Any]:
    """
    Sort students strictly A-Z by Last Name, First Name, Middle Name.
    When group_by_sex=True, uses DepEd standard Male (A-Z) then Female (A-Z).
    """
    items = list(students)
    if group_by_sex:
        items.sort(key=lambda s: (_student_sex_rank(s), _student_name_tuple(s)))
    else:
        items.sort(key=_student_name_tuple)
    return items
