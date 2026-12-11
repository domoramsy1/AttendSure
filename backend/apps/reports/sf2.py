# AttendSure Backend - Reports SF2
# File: D:\AttendSure\backend\apps\reports\sf2.py

import calendar
from datetime import date, datetime, timedelta
from django.utils import timezone

from apps.attendance.models import ClassAttendance, DailyAttendance
from apps.campus.models import LoafingIncident
from apps.school.models import SchoolHoliday, Section
from apps.school.selectors import get_school_metadata
from apps.students.models import Enrollment
from common import cache_utils
from common.exceptions import AppError
from common.time_utils import local_month_bounds

MONTH_NAMES = [
    "January", "February", "March", "April", "May", "June",
    "July", "August", "September", "October", "November", "December",
]
MONTH_ABBR = {name[:3].lower(): idx + 1 for idx, name in enumerate(MONTH_NAMES)}


def resolve_month(raw_month) -> tuple[int, str]:
    clean = str(raw_month or "").strip()
    if not clean:
        return 10, "October"
    if clean.isascii() and clean.isdigit():
        if len(clean) <= 2:
            num = int(clean)
            if 1 <= num <= 12:
                return num, MONTH_NAMES[num - 1]
        raise AppError("INVALID_MONTH", "Month must be between 1 and 12.", 400)
    cap = clean.capitalize()
    if cap in MONTH_NAMES:
        return MONTH_NAMES.index(cap) + 1, cap
    abbr_num = MONTH_ABBR.get(clean[:3].lower())
    if abbr_num:
        return abbr_num, MONTH_NAMES[abbr_num - 1]
    raise AppError("INVALID_MONTH", f"Invalid month '{raw_month}'.", 400)


def _as_date(val) -> date | None:
    if isinstance(val, datetime):
        return val.date()
    return val


def make_metric(m=0, f=0) -> dict:
    return {"m": m, "f": f, "total": m + f}


def has_five_consecutive_absences(att_map: dict, school_day_nums: list[int]) -> bool:
    streak = 0
    for d in school_day_nums:
        if att_map.get(d, "") in ("absent", "x", "a"):
            streak += 1
            if streak >= 5:
                return True
        else:
            streak = 0
    return False


def generate_sf2_report(
    *, section_id: int, month_name: str = "October", year: int = 2026, request=None
) -> dict:
    year_int = int(year)
    if not (1900 <= year_int <= 2100):
        raise AppError("INVALID_YEAR", "Year must be between 1900 and 2100.", 400)
    _, clean_month = resolve_month(month_name)
    today = timezone.localdate()
    host_key = cache_utils.request_cache_host(request)
    cache_key = (
        f"reports:sf2:vs{cache_utils.get_cache_version('school')}"
        f":va{cache_utils.get_cache_version('attendance')}"
        f":vc{cache_utils.get_cache_version('campus')}"
        f":sec{section_id}:{clean_month}:{year_int}:{today}:{host_key}"
    )
    return cache_utils.get_or_compute_cached(
        cache_key,
        lambda: _compute_sf2_report(
            section_id=section_id, month_name=clean_month, year=year_int, request=request
        ),
        timeout=120,
    )


def _compute_sf2_report(
    *, section_id: int, month_name: str = "October", year: int = 2026, request=None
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

    year = int(year)
    if not (1900 <= year <= 2100):
        raise AppError("INVALID_YEAR", "Year must be between 1900 and 2100.", 400)
    month_num, clean_month = resolve_month(month_name)
    _, num_days = calendar.monthrange(year, month_num)
    month_start, month_end = date(year, month_num, 1), date(year, month_num, num_days)
    today = timezone.localdate()

    holiday_dates = set(
        SchoolHoliday.objects.filter(
            holiday_date__range=(month_start, month_end)
        ).values_list("holiday_date", flat=True)
    )
    abbr = {0: "M", 1: "T", 2: "W", 3: "TH", 4: "F"}
    school_days, day_nums = [], []
    for d in range(1, num_days + 1):
        dt = date(year, month_num, d)
        if dt.weekday() < 5 and dt not in holiday_dates:
            day_nums.append(d)
            school_days.append(
                {
                    "dateNumber": d,
                    "dayOfWeek": abbr[dt.weekday()],
                    "fullDate": str(dt),
                    "isFuture": dt > today,
                }
            )
    school_day_set = set(day_nums)
    elapsed_day_nums = [d for d in day_nums if date(year, month_num, d) <= today]

    enrollments = list(
        Enrollment.objects.filter(section=section, student__is_active=True)
        .select_related("student")
        .order_by("student__last_name", "student__first_name")
    )
    enrollment_ids = [e.id for e in enrollments]

    records_by_enr: dict[int, dict[int, str]] = {}
    if enrollment_ids:
        daily_recorded_pairs: set[tuple[int, int]] = set()
        for row in DailyAttendance.objects.filter(
            enrollment_id__in=enrollment_ids,
            attendance_date__range=(month_start, month_end),
        ).values("enrollment_id", "attendance_date", "status"):
            day_val = row["attendance_date"].day
            if day_val in school_day_set:
                records_by_enr.setdefault(row["enrollment_id"], {})[day_val] = row[
                    "status"
                ].lower()
                daily_recorded_pairs.add((row["enrollment_id"], day_val))

        fallback_priority = {"present": 4, "late": 3, "excused": 2, "absent": 1}
        for row in (
            ClassAttendance.objects.filter(
                class_period__section=section,
                enrollment_id__in=enrollment_ids,
                attendance_date__range=(month_start, month_end),
            )
            .order_by("scanned_at")
            .values("enrollment_id", "attendance_date", "status")
        ):
            day_val = row["attendance_date"].day
            enr_id = row["enrollment_id"]
            if day_val in school_day_set and (enr_id, day_val) not in daily_recorded_pairs:
                st_low = row["status"].lower()
                day_map = records_by_enr.setdefault(enr_id, {})
                prev_st = day_map.get(day_val)
                if prev_st is None or fallback_priority.get(st_low, 0) > fallback_priority.get(prev_st, 0):
                    day_map[day_val] = st_low

        month_start_dt, month_end_dt = local_month_bounds(year, month_num)
        for enr_id, det_at in (
            LoafingIncident.objects.filter(
                incident_type="STUDENT_CUTTING_CLASS",
                enrollment_id__in=enrollment_ids,
                detected_at__gte=month_start_dt,
                detected_at__lt=month_end_dt,
            )
            .exclude(status__in=["EXCUSED", "RETURNED"])
            .values_list("enrollment_id", "detected_at")
        ):
            if det_at is None:
                continue
            day_val = timezone.localtime(det_at).day
            if day_val in school_day_set:
                records_by_enr.setdefault(enr_id, {})[day_val] = "cutting"

    sy = section.school_year
    sy_start_year = year
    sy_prefix = sy.name.split("-")[0].strip() if (sy and sy.name and "-" in sy.name) else ""
    if sy_prefix and sy_prefix.isascii() and sy_prefix.isdigit() and 1900 <= int(sy_prefix) <= 2100:
        sy_start_year = int(sy_prefix)
    elif sy and sy.start_date:
        sy_start_year = sy.start_date.year
    june_1 = date(sy_start_year, 6, 1)
    cutoff = (
        sy.baseline_cutoff_date
        if (sy and sy.baseline_cutoff_date)
        else (june_1 + timedelta(days=(4 - june_1.weekday()) % 7))
    )

    males, females = [], []
    reg_m = reg_f = 0
    consec_m = consec_f = 0
    june_m = june_f = late_m = late_f = 0
    drop_m = drop_f = tout_m = tout_f = tin_m = tin_f = 0

    for enr in enrollments:
        st = enr.student
        is_m = str(st.gender or "").upper().startswith("M")
        enr_date = _as_date(enr.enrolled_date) or month_start
        exit_dt = _as_date(enr.status_date)
        st_code = str(enr.status or "").upper()

        if enr_date > month_end:
            continue

        # Keep the 1st-Friday-of-June baseline constant for the entire school year,
        # even after learners drop out or transfer out in earlier months.
        if enr_date <= cutoff:
            if is_m:
                june_m += 1
            else:
                june_f += 1

        if st_code in ("DROPPED", "TRANSFERRED_OUT") and exit_dt and exit_dt < month_start:
            continue

        att = {
            d: v
            for d, v in records_by_enr.get(enr.id, {}).items()
            if d in school_day_set
        }
        rec = {
            "id": st.id,
            "lrn": st.lrn,
            "name": st.full_name,
            "sex": "M" if is_m else "F",
            "attendance": att,
            "total_absent": sum(
                1 for d in elapsed_day_nums if att.get(d, "") in ("absent", "x", "a")
            ),
            "total_tardy": sum(
                1
                for d in elapsed_day_nums
                if att.get(d, "") in ("late", "tardy", "t", "cutting", "cc", "c")
            ),
            "remarks": enr.remarks,
        }
        if is_m:
            males.append(rec)
            consec_m += int(has_five_consecutive_absences(att, elapsed_day_nums))
        else:
            females.append(rec)
            consec_f += int(has_five_consecutive_absences(att, elapsed_day_nums))

        if st_code != "TRANSFERRED_IN" and enr_date > cutoff and (month_start <= enr_date <= month_end):
            if is_m:
                late_m += 1
            else:
                late_f += 1

        exited_this_month = False
        if st_code == "DROPPED" and (
            not exit_dt or (month_start <= exit_dt <= month_end)
        ):
            exited_this_month = True
            if is_m:
                drop_m += 1
            else:
                drop_f += 1
        elif st_code == "TRANSFERRED_OUT" and (
            not exit_dt or (month_start <= exit_dt <= month_end)
        ):
            exited_this_month = True
            if is_m:
                tout_m += 1
            else:
                tout_f += 1
        elif st_code == "TRANSFERRED_IN" and (month_start <= enr_date <= month_end):
            if is_m:
                tin_m += 1
            else:
                tin_f += 1

        if not exited_this_month:
            if is_m:
                reg_m += 1
            else:
                reg_f += 1

    n_days = len(elapsed_day_nums) or 1
    present_vals = {"present", "late", "tardy", "excused", "cutting"}
    ada_m = round(
        sum(
            1
            for m in males
            for d in elapsed_day_nums
            if m["attendance"].get(d, "") in present_vals
        )
        / n_days,
        1,
    )
    ada_f = round(
        sum(
            1
            for f in females
            for d in elapsed_day_nums
            if f["attendance"].get(d, "") in present_vals
        )
        / n_days,
        1,
    )
    ada_tot = round(ada_m + ada_f, 1)

    reg_all = reg_m + reg_f
    tot_june = june_m + june_f

    def _enrolment_pct(reg_count: int, june_count: int) -> float | None:
        if june_count > 0:
            return round((reg_count / june_count) * 100, 1)
        return None

    section_sy_name = section.school_year.name if section.school_year else ""
    meta = get_school_metadata(request)
    return {
        **meta,
        "school_year": section_sy_name or meta.get("school_year", ""),
        "academic_year": section_sy_name or meta.get("school_year", ""),
        "grade_level": section.grade_level.name if section.grade_level else "",
        "section_name": section.name,
        "month": clean_month,
        "year": year,
        "adviser_name": section.adviser.full_name if section.adviser else "",
        "school_days": school_days,
        "elapsed_school_days_count": len(elapsed_day_nums),
        "total_school_days_count": len(school_days),
        "has_enrolled_students": len(males) + len(females) > 0,
        "males": males,
        "females": females,
        "metrics": {
            "enrolment_june": make_metric(june_m, june_f),
            "late_enrolment": make_metric(late_m, late_f),
            "registered_end": make_metric(reg_m, reg_f),
            "percentage_enrolment": {
                "m": _enrolment_pct(reg_m, june_m),
                "f": _enrolment_pct(reg_f, june_f),
                "total": _enrolment_pct(reg_all, tot_june),
            },
            "average_daily_attendance": {"m": ada_m, "f": ada_f, "total": ada_tot},
            "percentage_attendance": {
                "m": round((ada_m / reg_m) * 100, 1) if reg_m else 0.0,
                "f": round((ada_f / reg_f) * 100, 1) if reg_f else 0.0,
                "total": round((ada_tot / reg_all) * 100, 1) if reg_all else 0.0,
            },
            "consecutive_5_absent_count": make_metric(consec_m, consec_f),
            "consecutive_5": make_metric(consec_m, consec_f),
            "drop_out": make_metric(drop_m, drop_f),
            "transferred_out": make_metric(tout_m, tout_f),
            "transferred_in": make_metric(tin_m, tin_f),
        },
    }
