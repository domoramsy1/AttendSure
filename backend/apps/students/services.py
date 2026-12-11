# AttendSure Backend - Students Business Logic Services
# File: D:\AttendSure\backend\apps\students\services.py

import csv
import io
import re
from datetime import date, datetime
from django.db import transaction
from django.db.models import Case, IntegerField, When
from django.utils import timezone

from apps.school.models import GradeLevel, SchoolYear, Section
from apps.school.services import sync_uniform_subjects_for_section
from common.exceptions import AppError
from common.phone import normalize_ph_phone
from .models import ACTIVE_ENROLLMENT_STATUSES, Enrollment, Student

MAX_CSV_BYTES = 5 * 1024 * 1024
MAX_IMPORT_ROWS = 2000
CONTROL_HTML_RE = re.compile(r"[\x00-\x1f\x7f<>]")
_PHONE_LIKE_CELL_RE = re.compile(r"^\+?[\d\s\-().]+$")


def _clean_cell(raw: object, max_len: int = 120) -> str:
    text = CONTROL_HTML_RE.sub("", str(raw or "")).strip()
    while text and text[0] in "=+-@|" and not _PHONE_LIKE_CELL_RE.match(text):
        text = text.lstrip("=+-@|").strip()
    return text[:max_len]


def _parse_csv_birth_date(raw_val: str) -> date | None:
    clean = _clean_cell(raw_val, 30)
    if not clean:
        return None
    for fmt in ("%Y-%m-%d", "%m/%d/%Y", "%d/%m/%Y", "%Y/%m/%d"):
        try:
            return datetime.strptime(clean, fmt).date()
        except ValueError:
            continue
    raise ValueError(f"Invalid birth date '{clean}' (use YYYY-MM-DD or MM/DD/YYYY).")


def _normalize_gender(raw_val: str) -> str:
    val = _clean_cell(raw_val, 15).upper()
    if val in ("F", "FEMALE", "GIRL"):
        return "Female"
    return "Male"


VALID_ENROLLMENT_STATUSES = {"ENROLLED", "TRANSFERRED_IN", "TRANSFERRED_OUT", "DROPPED", "COMPLETED"}


def sync_student_enrollment(
    *,
    student: Student,
    section_id: int | None,
    enrollment_status: str | None = None,
) -> Enrollment | None:
    clean_status = str(enrollment_status or "").strip().upper()
    if clean_status and clean_status not in VALID_ENROLLMENT_STATUSES:
        clean_status = ""

    if section_id:
        sec = Section.objects.select_related("school_year").filter(id=section_id).first()
        if not sec:
            return None
        existing = Enrollment.objects.filter(
            student=student, section__school_year=sec.school_year
        ).first()
        if existing:
            existing.section = sec
            if clean_status:
                status_changed = existing.status != clean_status
                existing.status = clean_status
                if clean_status == "ENROLLED":
                    existing.status_date = None
                elif status_changed or existing.status_date is None:
                    existing.status_date = timezone.localdate()
            existing.save(update_fields=["section", "status", "status_date", "updated_at"])
            return existing
        return Enrollment.objects.create(
            student=student,
            section=sec,
            status=clean_status or "ENROLLED",
            status_date=timezone.localdate() if (clean_status and clean_status != "ENROLLED") else None,
        )

    if clean_status:
        latest = (
            Enrollment.objects.filter(student=student)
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
        if latest:
            status_changed = latest.status != clean_status
            latest.status = clean_status
            if clean_status == "ENROLLED":
                latest.status_date = None
            elif status_changed or latest.status_date is None:
                latest.status_date = timezone.localdate()
            latest.save(update_fields=["status", "status_date", "updated_at"])
            return latest
    return None


def bulk_import_students_csv(
    *,
    uploaded_file,
    default_section_id: int | None = None,
    auto_create_sections: bool = True,
    actor=None,
) -> dict:
    if not uploaded_file:
        raise AppError("MISSING_FILE", "Please choose a CSV file to upload.", 400)

    filename = str(getattr(uploaded_file, "name", "") or "").lower()
    if filename and not filename.endswith(".csv"):
        raise AppError("INVALID_FILE_TYPE", "Only .csv class list files are supported.", 400)

    file_size = getattr(uploaded_file, "size", 0) or 0
    if file_size > MAX_CSV_BYTES:
        raise AppError("FILE_TOO_LARGE", "CSV file must be 5 MB or smaller.", 400)

    raw_bytes = uploaded_file.read(MAX_CSV_BYTES + 1)
    if len(raw_bytes) > MAX_CSV_BYTES:
        raise AppError("FILE_TOO_LARGE", "CSV file must be 5 MB or smaller.", 400)

    try:
        decoded = raw_bytes.decode("utf-8-sig")
    except UnicodeDecodeError:
        decoded = raw_bytes.decode("latin-1", errors="replace")

    reader = csv.DictReader(io.StringIO(decoded))
    if not reader.fieldnames:
        raise AppError("EMPTY_CSV", "The uploaded CSV file has no header row.", 400)

    school_year = SchoolYear.objects.filter(is_active=True).first() or SchoolYear.objects.first()
    if not school_year:
        today = timezone.localdate()
        start_year = today.year if today.month >= 6 else today.year - 1
        sy_name = f"{start_year}-{start_year + 1}"
        school_year = SchoolYear.objects.create(
            name=sy_name,
            start_date=date(start_year, 6, 1),
            baseline_cutoff_date=date(start_year, 6, 5),
            end_date=date(start_year + 1, 3, 31),
            is_active=True,
        )

    sections_by_grade_and_name: dict[tuple[int, str], Section] = {}
    sections_by_name_matches: dict[str, list[Section]] = {}
    for sec in Section.objects.filter(
        school_year=school_year, is_active=True
    ).select_related("grade_level"):
        name_key = sec.name.strip().lower()
        sections_by_grade_and_name[(sec.grade_level_id, name_key)] = sec
        sections_by_name_matches.setdefault(name_key, []).append(sec)

    default_section = (
        Section.objects.filter(id=default_section_id, is_active=True).first()
        if default_section_id
        else None
    )
    grades_by_key: dict[str, GradeLevel] = {}
    grades_by_number: dict[int, GradeLevel] = {}
    for gl in GradeLevel.objects.all():
        grades_by_key[gl.name.strip().lower()] = gl
        grades_by_key[gl.code.strip().lower()] = gl
        grades_by_number[gl.level_number] = gl

    existing_students: dict[str, Student] = {
        st.lrn: st for st in Student.objects.select_related("location").all()
    }

    created_count = 0
    updated_count = 0
    skipped_count = 0
    errors: list[dict] = []

    rows = list(reader)
    if len(rows) > MAX_IMPORT_ROWS:
        raise AppError(
            "TOO_MANY_ROWS",
            f"CSV exceeds the {MAX_IMPORT_ROWS}-row limit per upload.",
            400,
        )

    for idx, raw_row in enumerate(rows, start=2):
        norm = {
            str(k or "").strip().lower().replace(" ", "_"): v
            for k, v in raw_row.items()
            if k is not None
        }

        if not any(str(v or "").strip() for v in norm.values()):
            continue

        raw_lrn = re.sub(r"\D+", "", str(norm.get("lrn") or ""))
        if len(raw_lrn) != 12:
            skipped_count += 1
            errors.append(
                {
                    "row": idx,
                    "lrn": _clean_cell(norm.get("lrn"), 20),
                    "reason": "LRN must be exactly 12 digits.",
                }
            )
            continue

        first_name = _clean_cell(norm.get("first_name") or norm.get("firstname"), 100)
        last_name = _clean_cell(norm.get("last_name") or norm.get("lastname"), 100)
        if not first_name or not last_name:
            skipped_count += 1
            errors.append(
                {
                    "row": idx,
                    "lrn": raw_lrn,
                    "reason": "Both first_name and last_name are required.",
                }
            )
            continue

        raw_phone = _clean_cell(
            norm.get("guardian_contact") or norm.get("contact_number") or norm.get("phone"),
            40,
        )
        normalized_phone = normalize_ph_phone(raw_phone) if raw_phone else ""

        raw_birth_date = str(norm.get("birth_date") or norm.get("birthdate") or "")
        try:
            parsed_birth_date = _parse_csv_birth_date(raw_birth_date)
        except ValueError as exc:
            skipped_count += 1
            errors.append({"row": idx, "lrn": raw_lrn, "reason": str(exc)})
            continue

        raw_gender = _clean_cell(norm.get("gender") or norm.get("sex"), 15)
        has_gender = bool(raw_gender)
        existing_preview = existing_students.get(raw_lrn)
        if not existing_preview and parsed_birth_date is None:
            skipped_count += 1
            errors.append(
                {
                    "row": idx,
                    "lrn": raw_lrn,
                    "reason": "A valid birth_date (YYYY-MM-DD or MM/DD/YYYY) is required for new students.",
                }
            )
            continue

        section_name = _clean_cell(norm.get("section_name") or norm.get("section"), 100)
        grade_raw = _clean_cell(norm.get("grade_level") or norm.get("grade"), 60)

        target_section = default_section
        if section_name:
            sec_key = section_name.lower()
            target_section = None
            if grade_raw:
                grade_obj = grades_by_key.get(grade_raw.lower())
                if not grade_obj:
                    num_match = re.search(r"(\d+)", grade_raw)
                    if num_match:
                        lvl_num = int(num_match.group(1))
                        if 1 <= lvl_num <= 12:
                            grade_obj = grades_by_number.get(lvl_num) or grades_by_key.get(f"g{lvl_num}")
                if grade_obj:
                    target_section = sections_by_grade_and_name.get((grade_obj.id, sec_key))
                if not target_section and auto_create_sections:
                    try:
                        if not grade_obj:
                            num_match = re.search(r"(\d+)", grade_raw)
                            if not num_match:
                                raise ValueError(
                                    f"Invalid grade level '{grade_raw}' (must include a grade number 1-12)."
                                )
                            lvl_num = int(num_match.group(1))
                            if not (1 <= lvl_num <= 12):
                                raise ValueError("Grade level number must be between 1 and 12.")
                            g_code = f"G{lvl_num}"
                            g_name = grade_raw or f"Grade {lvl_num}"
                            grade_obj, _ = GradeLevel.objects.get_or_create(
                                level_number=lvl_num,
                                defaults={
                                    "code": g_code[:20],
                                    "name": g_name[:100],
                                    "stage": "SHS" if lvl_num >= 11 else "JHS",
                                },
                            )
                            grades_by_key[grade_obj.code.strip().lower()] = grade_obj
                            grades_by_key[grade_obj.name.strip().lower()] = grade_obj
                            grades_by_number[grade_obj.level_number] = grade_obj
                        target_section = sections_by_grade_and_name.get((grade_obj.id, sec_key))
                        if not target_section:
                            target_section = Section.objects.filter(
                                school_year=school_year,
                                grade_level=grade_obj,
                                name__iexact=section_name,
                            ).first()
                            if target_section is None:
                                target_section = Section.objects.create(
                                    school_year=school_year,
                                    grade_level=grade_obj,
                                    name=section_name,
                                    is_active=True,
                                    capacity=45,
                                )
                                sync_uniform_subjects_for_section(target_section)
                            elif not target_section.is_active:
                                target_section.is_active = True
                                target_section.save(update_fields=["is_active"])
                            sections_by_grade_and_name[(grade_obj.id, sec_key)] = target_section
                            existing_list = sections_by_name_matches.setdefault(sec_key, [])
                            if all(s.id != target_section.id for s in existing_list):
                                existing_list.append(target_section)
                    except Exception as exc:
                        skipped_count += 1
                        errors.append(
                            {
                                "row": idx,
                                "lrn": raw_lrn,
                                "reason": _clean_cell(str(exc), 140) or "Invalid grade level or section.",
                            }
                        )
                        continue
            else:
                name_matches = sections_by_name_matches.get(sec_key, [])
                if len(name_matches) == 1:
                    target_section = name_matches[0]
                elif len(name_matches) > 1:
                    skipped_count += 1
                    errors.append(
                        {
                            "row": idx,
                            "lrn": raw_lrn,
                            "reason": f"Section '{section_name}' exists in more than one grade level. Please include the grade level in your CSV.",
                        }
                    )
                    continue
                else:
                    skipped_count += 1
                    errors.append(
                        {
                            "row": idx,
                            "lrn": raw_lrn,
                            "reason": f"Please include the grade level for section '{section_name}' so it can be matched to the right grade.",
                        }
                    )
                    continue

        if not target_section:
            skipped_count += 1
            errors.append(
                {
                    "row": idx,
                    "lrn": raw_lrn,
                    "reason": "No target section found (provide section_name or select a default section).",
                }
            )
            continue

        barangay_val = _clean_cell(norm.get("barangay"), 100)
        city_val = _clean_cell(norm.get("municipality_city") or norm.get("city"), 100)
        province_val = _clean_cell(norm.get("province"), 100)

        student_fields = {
            "first_name": first_name,
            "middle_name": _clean_cell(norm.get("middle_name") or norm.get("middlename"), 100),
            "last_name": last_name,
            "suffix": _clean_cell(norm.get("suffix"), 20),
            "mother_tongue": _clean_cell(norm.get("mother_tongue"), 100),
            "ethnic_group": _clean_cell(norm.get("ethnic_group"), 100),
            "religion": _clean_cell(norm.get("religion"), 100),
            "house_street_sitio": _clean_cell(norm.get("house_street_sitio") or norm.get("house_street"), 255),
            "father_name": _clean_cell(norm.get("father_name"), 200),
            "mother_maiden_name": _clean_cell(norm.get("mother_maiden_name"), 200),
            "guardian_name": _clean_cell(norm.get("guardian_name"), 200),
            "guardian_relationship": _clean_cell(norm.get("guardian_relationship"), 50),
            "guardian_contact": normalized_phone,
            "is_active": True,
        }
        if has_gender:
            student_fields["gender"] = _normalize_gender(raw_gender)
        if parsed_birth_date is not None:
            student_fields["birth_date"] = parsed_birth_date

        try:
            was_existing = raw_lrn in existing_students
            with transaction.atomic():
                existing = existing_students.get(raw_lrn)
                if existing:
                    for attr, val in student_fields.items():
                        if val != "" or attr in ("first_name", "last_name", "is_active"):
                            setattr(existing, attr, val)
                    if barangay_val or city_val or province_val:
                        existing.set_address_location(
                            barangay=barangay_val or existing.barangay,
                            municipality_city=city_val or existing.municipality_city,
                            province=province_val or existing.province,
                        )
                    existing.save()
                    student_obj = existing
                else:
                    create_fields = {
                        **student_fields,
                        "gender": student_fields.get("gender") or "Male",
                        "birth_date": parsed_birth_date,
                    }
                    student_obj = Student(lrn=raw_lrn, **create_fields)
                    student_obj.set_address_location(
                        barangay=barangay_val,
                        municipality_city=city_val,
                        province=province_val,
                    )
                    student_obj.save()

                sync_student_enrollment(student=student_obj, section_id=target_section.id)

            if was_existing:
                updated_count += 1
            else:
                existing_students[raw_lrn] = student_obj
                created_count += 1
        except Exception as exc:
            skipped_count += 1
            errors.append(
                {
                    "row": idx,
                    "lrn": raw_lrn,
                    "reason": _clean_cell(str(exc), 140) or "Could not save row.",
                }
            )

    return {
        "ok": True,
        "created_count": created_count,
        "updated_count": updated_count,
        "skipped_count": skipped_count,
        "errors": errors[:50],
    }
