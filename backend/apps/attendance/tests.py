# AttendSure Backend - Attendance Automated Tests
# File: D:\AttendSure\backend\apps\attendance\tests.py

"""
AttendSure - Weekday Schedule Filtering, Cutting-Class Detection & Adviser Matrix Tests
Run: python manage.py test apps.attendance.tests --verbosity=2
"""

from datetime import date, datetime, time, timedelta
from unittest.mock import patch
from django.contrib.auth import get_user_model
from django.core.cache import cache
from django.utils import timezone
from rest_framework.test import APITestCase

from apps.accounts.models import TeacherProfile, UserProfile
from apps.attendance.loafing_detector import detect_daily_student_loafing
from apps.attendance.models import ClassAttendance, DailyAttendance, ExitPass
from apps.attendance.selectors import (
    get_adviser_matrix,
    get_assigned_classes_with_class_lists,
    get_section_class_list,
)
from apps.attendance.services import (
    record_student_qr_scan,
    save_manual_attendance,
    sync_offline_qr_scans,
)
from apps.campus.models import LoafingIncident
from common.qr_signer import sign_student_qr
from common.time_utils import local_day_bounds
from apps.school.models import (
    ClassPeriod,
    GradeLevel,
    SchoolHoliday,
    SchoolYear,
    Section,
    Subject,
    expand_schedule_days,
    period_runs_on_weekday,
)
from apps.school.serializers import ClassPeriodSerializer
from apps.students.models import Enrollment, Student

User = get_user_model()


class WeekdayScheduleFilteringTests(APITestCase):
    def setUp(self):
        cache.clear()
        self.adviser_user = User.objects.create_user(
            username="sched_adviser",
            password="AttendSure2026!",
            first_name="Clara",
            last_name="Reyes",
        )
        UserProfile.objects.create(user=self.adviser_user, role="TEACHER")
        self.adviser = TeacherProfile.objects.create(
            user=self.adviser_user,
            employee_id="EMP-SCHED-01",
            can_handle_classes=True,
        )

        self.sy = SchoolYear.objects.create(
            name="2026-2027",
            start_date=date(2026, 6, 1),
            end_date=date(2027, 3, 31),
            is_active=True,
        )
        self.grade = GradeLevel.objects.create(level_number=8, code="G8", name="Grade 8")
        self.section = Section.objects.create(
            school_year=self.sy,
            grade_level=self.grade,
            name="Rizal",
            adviser=self.adviser,
        )

        self.subj_math = Subject.objects.create(code="MATH8", title="Mathematics 8", grade_level=self.grade)
        self.subj_sci = Subject.objects.create(code="SCI8", title="Science 8", grade_level=self.grade)
        self.subj_pe = Subject.objects.create(code="PE8", title="Physical Education 8", grade_level=self.grade)
        self.subj_tle = Subject.objects.create(code="TLE8", title="Technology & Livelihood 8", grade_level=self.grade)

        self.student = Student.objects.create(
            lrn="127901269501",
            first_name="Mateo",
            last_name="Villanueva",
            gender="Male",
            birth_date=date(2012, 8, 12),
            is_active=True,
        )
        self.enrollment = Enrollment.objects.create(
            student=self.student,
            section=self.section,
            status="ENROLLED",
        )

    def test_expand_schedule_days_and_weekday_matching(self):
        self.assertEqual(expand_schedule_days("ALL_WEEKDAYS"), {1, 2, 3, 4, 5})
        self.assertEqual(expand_schedule_days("MWF"), {1, 3, 5})
        self.assertEqual(expand_schedule_days("TTH"), {2, 4})
        for day_num in range(1, 8):
            self.assertEqual(expand_schedule_days(str(day_num)), {day_num})

        monday = date(2026, 11, 23)  # ISO weekday 1
        tuesday = date(2026, 11, 24)  # ISO weekday 2
        saturday = date(2026, 11, 28)  # ISO weekday 6

        self.assertTrue(period_runs_on_weekday("MWF", monday.isoweekday()))
        self.assertFalse(period_runs_on_weekday("MWF", tuesday.isoweekday()))
        self.assertTrue(period_runs_on_weekday("TTH", tuesday.isoweekday()))
        self.assertFalse(period_runs_on_weekday("TTH", monday.isoweekday()))
        self.assertFalse(period_runs_on_weekday("ALL_WEEKDAYS", saturday.isoweekday()))
        self.assertTrue(period_runs_on_weekday("6", saturday.isoweekday()))

    def test_class_period_serializer_allows_same_time_on_different_weekdays_and_blocks_overlap(self):
        ClassPeriod.objects.create(
            schedule_code="MWF-AM",
            section=self.section,
            subject=self.subj_math,
            teacher=self.adviser,
            day_of_week="MWF",
            start_time=time(8, 0),
            end_time=time(9, 0),
            is_active=True,
        )

        # Same time on TTH has zero weekday overlap -> valid
        tth_serializer = ClassPeriodSerializer(
            data={
                "schedule_code": "TTH-AM",
                "section": self.section.id,
                "subject": self.subj_pe.id,
                "teacher": self.adviser.id,
                "day_of_week": "TTH",
                "start_time": "08:00:00",
                "end_time": "09:00:00",
                "is_active": True,
            }
        )
        self.assertTrue(tth_serializer.is_valid(), tth_serializer.errors)

        # Overlapping time on Monday ("1") intersects MWF -> rejected
        mon_conflict = ClassPeriodSerializer(
            data={
                "schedule_code": "MON-CONFLICT",
                "section": self.section.id,
                "subject": self.subj_sci.id,
                "teacher": self.adviser.id,
                "day_of_week": "1",
                "start_time": "08:30:00",
                "end_time": "09:30:00",
                "is_active": True,
            }
        )
        self.assertFalse(mon_conflict.is_valid())

    def test_mwf_morning_present_not_flagged_for_tth_afternoon_class(self):
        mwf_morning = ClassPeriod.objects.create(
            schedule_code="MWF-M1",
            section=self.section,
            subject=self.subj_math,
            teacher=self.adviser,
            day_of_week="MWF",
            start_time=time(7, 30),
            end_time=time(8, 30),
            is_active=True,
        )
        tth_afternoon = ClassPeriod.objects.create(
            schedule_code="TTH-PM",
            section=self.section,
            subject=self.subj_pe,
            teacher=self.adviser,
            day_of_week="TTH",
            start_time=time(13, 30),
            end_time=time(14, 30),
            is_active=True,
        )

        # Monday, Wednesday, and Friday dates in the same week
        for mwf_date in (date(2026, 11, 23), date(2026, 11, 25), date(2026, 11, 27)):
            scanned_dt = timezone.make_aware(datetime.combine(mwf_date, time(7, 35)))
            ClassAttendance.objects.create(
                enrollment=self.enrollment,
                class_period=mwf_morning,
                attendance_date=mwf_date,
                scanned_at=scanned_dt,
                status="PRESENT",
                recorded_by=self.adviser,
            )
            DailyAttendance.objects.create(
                enrollment=self.enrollment,
                attendance_date=mwf_date,
                time_in=time(7, 35),
                status="PRESENT",
                recorded_by=self.adviser,
            )

            result = detect_daily_student_loafing(
                target_date=mwf_date,
                section_id=self.section.id,
                user=self.adviser_user,
                force_all_periods=True,
            )
            self.assertEqual(result["created_cutting_incidents"], 0)

        self.assertFalse(
            LoafingIncident.objects.filter(
                incident_type="STUDENT_CUTTING_CLASS",
                enrollment=self.enrollment,
                class_period=tth_afternoon,
            ).exists()
        )
        self.assertEqual(LoafingIncident.objects.filter(incident_type="STUDENT_CUTTING_CLASS").count(), 0)

    def test_present_in_period1_missing_scheduled_period2_flags_cutting_only_for_matching_day(self):
        mwf_period1 = ClassPeriod.objects.create(
            schedule_code="MWF-P1",
            section=self.section,
            subject=self.subj_math,
            teacher=self.adviser,
            day_of_week="MWF",
            start_time=time(7, 30),
            end_time=time(8, 30),
            is_active=True,
        )
        mwf_period2 = ClassPeriod.objects.create(
            schedule_code="MWF-P2",
            section=self.section,
            subject=self.subj_sci,
            teacher=self.adviser,
            day_of_week="MWF",
            start_time=time(8, 30),
            end_time=time(9, 30),
            is_active=True,
        )
        tth_afternoon = ClassPeriod.objects.create(
            schedule_code="TTH-PM2",
            section=self.section,
            subject=self.subj_pe,
            teacher=self.adviser,
            day_of_week="TTH",
            start_time=time(13, 30),
            end_time=time(14, 30),
            is_active=True,
        )

        monday = date(2026, 11, 23)
        scanned_dt = timezone.make_aware(datetime.combine(monday, time(7, 35)))
        ClassAttendance.objects.create(
            enrollment=self.enrollment,
            class_period=mwf_period1,
            attendance_date=monday,
            scanned_at=scanned_dt,
            status="PRESENT",
            recorded_by=self.adviser,
        )
        DailyAttendance.objects.create(
            enrollment=self.enrollment,
            attendance_date=monday,
            time_in=time(7, 35),
            status="PRESENT",
            recorded_by=self.adviser,
        )

        result = detect_daily_student_loafing(
            target_date=monday,
            section_id=self.section.id,
            user=self.adviser_user,
        )
        self.assertEqual(result["created_cutting_incidents"], 1)
        self.assertTrue(
            LoafingIncident.objects.filter(
                incident_type="STUDENT_CUTTING_CLASS",
                enrollment=self.enrollment,
                class_period=mwf_period2,
            ).exists()
        )
        self.assertFalse(
            LoafingIncident.objects.filter(
                incident_type="STUDENT_CUTTING_CLASS",
                enrollment=self.enrollment,
                class_period=tth_afternoon,
            ).exists()
        )

        # Verify an active exit pass prevents a cutting alert on another MWF day
        wednesday = date(2026, 11, 25)
        wed_scan_dt = timezone.make_aware(datetime.combine(wednesday, time(7, 35)))
        ClassAttendance.objects.create(
            enrollment=self.enrollment,
            class_period=mwf_period1,
            attendance_date=wednesday,
            scanned_at=wed_scan_dt,
            status="PRESENT",
            recorded_by=self.adviser,
        )
        DailyAttendance.objects.create(
            enrollment=self.enrollment,
            attendance_date=wednesday,
            time_in=time(7, 35),
            status="PRESENT",
            recorded_by=self.adviser,
        )
        ExitPass.objects.create(
            pass_number="EP-CLINIC-WED",
            pass_scope="STUDENT",
            enrollment=self.enrollment,
            reason="School clinic checkup",
            destination="School Clinic",
            issued_by=self.adviser_user,
            issued_at=timezone.make_aware(datetime.combine(wednesday, time(8, 20))),
            valid_until=timezone.make_aware(datetime.combine(wednesday, time(9, 45))),
        )
        wed_result = detect_daily_student_loafing(
            target_date=wednesday,
            section_id=self.section.id,
            user=self.adviser_user,
        )
        self.assertEqual(wed_result["created_cutting_incidents"], 0)

    def test_get_adviser_matrix_filters_subjects_by_target_date_weekday(self):
        ClassPeriod.objects.create(
            schedule_code="MAT-MWF-1",
            section=self.section,
            subject=self.subj_math,
            teacher=self.adviser,
            day_of_week="MWF",
            start_time=time(7, 30),
            end_time=time(8, 30),
            is_active=True,
        )
        ClassPeriod.objects.create(
            schedule_code="MAT-MWF-2",
            section=self.section,
            subject=self.subj_sci,
            teacher=self.adviser,
            day_of_week="MWF",
            start_time=time(8, 30),
            end_time=time(9, 30),
            is_active=True,
        )
        ClassPeriod.objects.create(
            schedule_code="MAT-TTH-1",
            section=self.section,
            subject=self.subj_pe,
            teacher=self.adviser,
            day_of_week="TTH",
            start_time=time(7, 30),
            end_time=time(8, 30),
            is_active=True,
        )
        ClassPeriod.objects.create(
            schedule_code="MAT-TTH-2",
            section=self.section,
            subject=self.subj_tle,
            teacher=self.adviser,
            day_of_week="TTH",
            start_time=time(8, 30),
            end_time=time(9, 30),
            is_active=True,
        )

        monday = date(2026, 11, 23)
        tuesday = date(2026, 11, 24)
        saturday = date(2026, 11, 28)

        mon_data = get_adviser_matrix(
            user=self.adviser_user,
            section_id=self.section.id,
            target_date=monday,
        )
        self.assertEqual([s["subject_code"] for s in mon_data["schedules"]], ["MATH8", "SCI8"])
        self.assertEqual(len(mon_data["matrix"]), 1)
        self.assertEqual([c["subject_code"] for c in mon_data["matrix"][0]["subjects"]], ["MATH8", "SCI8"])
        self.assertEqual(mon_data["matrix"][0]["total_subjects"], 2)

        tue_data = get_adviser_matrix(
            user=self.adviser_user,
            section_id=self.section.id,
            target_date=tuesday,
        )
        self.assertEqual([s["subject_code"] for s in tue_data["schedules"]], ["PE8", "TLE8"])
        self.assertEqual([c["subject_code"] for c in tue_data["matrix"][0]["subjects"]], ["PE8", "TLE8"])
        self.assertEqual(tue_data["matrix"][0]["total_subjects"], 2)

        sat_data = get_adviser_matrix(
            user=self.adviser_user,
            section_id=self.section.id,
            target_date=saturday,
        )
        self.assertEqual(sat_data["schedules"], [])
        self.assertEqual(sat_data["matrix"][0]["total_subjects"], 0)

        # Also verify the API endpoint supports ?date=YYYY-MM-DD
        self.client.force_authenticate(user=self.adviser_user)
        mon_resp = self.client.get(
            f"/api/v1/attendance/adviser-matrix/?section_id={self.section.id}&date={monday.isoformat()}"
        )
        self.assertEqual(mon_resp.status_code, 200)
        self.assertEqual([s["subject_code"] for s in mon_resp.data["schedules"]], ["MATH8", "SCI8"])

        tue_resp = self.client.get(
            f"/api/v1/attendance/adviser-matrix/?section_id={self.section.id}&date={tuesday.isoformat()}"
        )
        self.assertEqual(tue_resp.status_code, 200)
        self.assertEqual([s["subject_code"] for s in tue_resp.data["schedules"]], ["PE8", "TLE8"])

    def test_student_qr_scan_missed_earlier_periods_respects_day_of_week(self):
        ClassPeriod.objects.create(
            schedule_code="SCAN-TTH-EARLY",
            section=self.section,
            subject=self.subj_pe,
            teacher=self.adviser,
            day_of_week="TTH",
            start_time=time(7, 30),
            end_time=time(8, 30),
            is_active=True,
        )
        mwf_early = ClassPeriod.objects.create(
            schedule_code="SCAN-MWF-EARLY",
            section=self.section,
            subject=self.subj_math,
            teacher=self.adviser,
            day_of_week="MWF",
            start_time=time(8, 30),
            end_time=time(9, 30),
            is_active=True,
        )
        mwf_late = ClassPeriod.objects.create(
            schedule_code="SCAN-MWF-LATE",
            section=self.section,
            subject=self.subj_sci,
            teacher=self.adviser,
            day_of_week="MWF",
            start_time=time(10, 0),
            end_time=time(11, 0),
            is_active=True,
        )

        monday = date(2026, 11, 23)  # ISO weekday 1 (Monday)
        monday_scan_dt = timezone.make_aware(
            datetime.combine(monday, time(10, 5)), timezone.get_current_timezone()
        )
        raw_qr = sign_student_qr(self.student.lrn, self.student.qr_token)

        # Student attended the earlier MWF period; the earlier TTH period must NOT count as missed on Monday.
        ClassAttendance.objects.create(
            enrollment=self.enrollment,
            class_period=mwf_early,
            attendance_date=monday,
            scanned_at=timezone.make_aware(
                datetime.combine(monday, time(8, 35)), timezone.get_current_timezone()
            ),
            status="PRESENT",
            recorded_by=self.adviser,
        )
        with patch("apps.attendance.services.timezone.now", return_value=monday_scan_dt):
            scan_ok = record_student_qr_scan(
                user=self.adviser_user,
                raw_qr=raw_qr,
                period_id=mwf_late.id,
            )
        self.assertEqual(scan_ok["attendance_note"], "")

        # When the earlier MWF period was actually missed, count only that 1 Monday period (ignore TTH).
        ClassAttendance.objects.filter(enrollment=self.enrollment, attendance_date=monday).delete()
        DailyAttendance.objects.filter(enrollment=self.enrollment, attendance_date=monday).delete()
        with patch("apps.attendance.services.timezone.now", return_value=monday_scan_dt):
            scan_missed = record_student_qr_scan(
                user=self.adviser_user,
                raw_qr=raw_qr,
                period_id=mwf_late.id,
            )
        self.assertEqual(
            scan_missed["attendance_note"],
            "Cutting class check: missed 1 earlier class period(s) today.",
        )

    def test_assigned_classes_include_day_of_week_in_summary_and_full_payloads(self):
        mwf_period = ClassPeriod.objects.create(
            schedule_code="SUM-MWF-1",
            section=self.section,
            subject=self.subj_math,
            teacher=self.adviser,
            day_of_week="MWF",
            start_time=time(8, 0),
            end_time=time(9, 0),
            is_active=True,
        )
        tth_period = ClassPeriod.objects.create(
            schedule_code="SUM-TTH-1",
            section=self.section,
            subject=self.subj_pe,
            teacher=self.adviser,
            day_of_week="TTH",
            start_time=time(9, 0),
            end_time=time(10, 0),
            is_active=True,
        )

        self.client.force_authenticate(user=self.adviser_user)

        summary_resp = self.client.get("/api/v1/attendance/classes/?summary=1")
        self.assertEqual(summary_resp.status_code, 200)
        summary_days = {item["id"]: item.get("day_of_week") for item in summary_resp.data}
        self.assertEqual(summary_days.get(mwf_period.id), "MWF")
        self.assertEqual(summary_days.get(tth_period.id), "TTH")

        full_resp = self.client.get("/api/v1/attendance/classes/")
        self.assertEqual(full_resp.status_code, 200)
        full_days = {item["id"]: item.get("day_of_week") for item in full_resp.data}
        self.assertEqual(full_days.get(mwf_period.id), "MWF")
        self.assertEqual(full_days.get(tth_period.id), "TTH")

    def test_upcoming_class_not_started_is_never_flagged_as_cutting(self):
        period1 = ClassPeriod.objects.create(
            schedule_code="UP-P1",
            section=self.section,
            subject=self.subj_math,
            teacher=self.adviser,
            day_of_week="ALL_WEEKDAYS",
            start_time=time(7, 30),
            end_time=time(8, 30),
            is_active=True,
        )
        period2 = ClassPeriod.objects.create(
            schedule_code="UP-P2",
            section=self.section,
            subject=self.subj_sci,
            teacher=self.adviser,
            day_of_week="ALL_WEEKDAYS",
            start_time=time(10, 0),
            end_time=time(11, 0),
            is_active=True,
        )

        monday = date(2026, 11, 23)
        current_tz = timezone.get_current_timezone()
        morning_now = timezone.make_aware(datetime.combine(monday, time(8, 0)), current_tz)

        ClassAttendance.objects.create(
            enrollment=self.enrollment,
            class_period=period1,
            attendance_date=monday,
            scanned_at=timezone.make_aware(datetime.combine(monday, time(7, 35)), current_tz),
            status="PRESENT",
            recorded_by=self.adviser,
        )
        DailyAttendance.objects.create(
            enrollment=self.enrollment,
            attendance_date=monday,
            time_in=time(7, 35),
            status="PRESENT",
            recorded_by=self.adviser,
        )

        with patch("apps.attendance.loafing_detector.timezone.now", return_value=morning_now):
            early_result = detect_daily_student_loafing(
                target_date=monday,
                section_id=self.section.id,
                user=self.adviser_user,
            )
        self.assertEqual(early_result["created_cutting_incidents"], 0)
        self.assertFalse(
            LoafingIncident.objects.filter(
                incident_type="STUDENT_CUTTING_CLASS",
                enrollment=self.enrollment,
                class_period=period2,
            ).exists()
        )

        # Even if a classmate scans inside the 15-minute arrival grace (10:05 AM),
        # students who have not scanned yet must NOT be flagged as cutting yet.
        classmate = Student.objects.create(
            lrn="127901269599",
            first_name="Liza",
            last_name="Mendoza",
            gender="Female",
            birth_date=date(2012, 5, 10),
            is_active=True,
        )
        classmate_enr = Enrollment.objects.create(
            student=classmate,
            section=self.section,
            status="ENROLLED",
        )
        ClassAttendance.objects.create(
            enrollment=classmate_enr,
            class_period=period2,
            attendance_date=monday,
            scanned_at=timezone.make_aware(datetime.combine(monday, time(10, 2)), current_tz),
            status="PRESENT",
            recorded_by=self.adviser,
        )
        within_grace_now = timezone.make_aware(datetime.combine(monday, time(10, 5)), current_tz)
        with patch("apps.attendance.loafing_detector.timezone.now", return_value=within_grace_now):
            grace_result = detect_daily_student_loafing(
                target_date=monday,
                section_id=self.section.id,
                user=self.adviser_user,
            )
        self.assertEqual(grace_result["created_cutting_incidents"], 0)

        # Once the 15-minute arrival grace expires (10:15 AM), missing Period 2 should be flagged.
        after_grace_now = timezone.make_aware(datetime.combine(monday, time(10, 15)), current_tz)
        with patch("apps.attendance.loafing_detector.timezone.now", return_value=after_grace_now):
            started_result = detect_daily_student_loafing(
                target_date=monday,
                section_id=self.section.id,
                user=self.adviser_user,
            )
        self.assertEqual(started_result["created_cutting_incidents"], 1)

    def test_past_date_cutting_audit_sets_detected_at_within_audit_date_and_is_idempotent(self):
        period1 = ClassPeriod.objects.create(
            schedule_code="PAST-P1",
            section=self.section,
            subject=self.subj_math,
            teacher=self.adviser,
            day_of_week="ALL_WEEKDAYS",
            start_time=time(7, 30),
            end_time=time(8, 30),
            is_active=True,
        )
        period2 = ClassPeriod.objects.create(
            schedule_code="PAST-P2",
            section=self.section,
            subject=self.subj_sci,
            teacher=self.adviser,
            day_of_week="ALL_WEEKDAYS",
            start_time=time(8, 30),
            end_time=time(9, 30),
            is_active=True,
        )

        past_monday = date(2026, 11, 23)
        current_tz = timezone.get_current_timezone()
        later_wednesday = timezone.make_aware(
            datetime.combine(date(2026, 11, 25), time(14, 0)), current_tz
        )

        ClassAttendance.objects.create(
            enrollment=self.enrollment,
            class_period=period1,
            attendance_date=past_monday,
            scanned_at=timezone.make_aware(datetime.combine(past_monday, time(7, 35)), current_tz),
            status="PRESENT",
            recorded_by=self.adviser,
        )
        DailyAttendance.objects.create(
            enrollment=self.enrollment,
            attendance_date=past_monday,
            time_in=time(7, 35),
            status="PRESENT",
            recorded_by=self.adviser,
        )

        with patch("apps.attendance.loafing_detector.timezone.now", return_value=later_wednesday):
            first_run = detect_daily_student_loafing(
                target_date=past_monday,
                section_id=self.section.id,
                user=self.adviser_user,
            )
            second_run = detect_daily_student_loafing(
                target_date=past_monday,
                section_id=self.section.id,
                user=self.adviser_user,
            )

        self.assertEqual(first_run["created_cutting_incidents"], 1)
        self.assertEqual(second_run["created_cutting_incidents"], 0)
        incidents = list(
            LoafingIncident.objects.filter(
                incident_type="STUDENT_CUTTING_CLASS",
                enrollment=self.enrollment,
                class_period=period2,
            )
        )
        self.assertEqual(len(incidents), 1)
        day_start, day_end = local_day_bounds(past_monday)
        self.assertGreaterEqual(incidents[0].detected_at, day_start)
        self.assertLess(incidents[0].detected_at, day_end)

    def test_transferred_in_student_treated_as_active_across_attendance_and_student_endpoints(self):
        period1 = ClassPeriod.objects.create(
            schedule_code="TR-P1",
            section=self.section,
            subject=self.subj_math,
            teacher=self.adviser,
            day_of_week="ALL_WEEKDAYS",
            start_time=time(7, 30),
            end_time=time(8, 30),
            is_active=True,
        )
        period2 = ClassPeriod.objects.create(
            schedule_code="TR-P2",
            section=self.section,
            subject=self.subj_sci,
            teacher=self.adviser,
            day_of_week="ALL_WEEKDAYS",
            start_time=time(8, 30),
            end_time=time(9, 30),
            is_active=True,
        )

        transferred_student = Student.objects.create(
            lrn="127901269599",
            first_name="Lia",
            last_name="Navarro",
            gender="Female",
            birth_date=date(2012, 5, 20),
            is_active=True,
        )
        Enrollment.objects.create(
            student=transferred_student,
            section=self.section,
            status="TRANSFERRED_IN",
        )

        # 1. Live QR scan works for TRANSFERRED_IN
        raw_qr = sign_student_qr(transferred_student.lrn, transferred_student.qr_token)
        scan_res = record_student_qr_scan(
            user=self.adviser_user,
            raw_qr=raw_qr,
            period_id=period1.id,
        )
        self.assertTrue(scan_res["ok"])
        self.assertEqual(scan_res["student_id"], transferred_student.id)

        # 2. Offline QR sync works for TRANSFERRED_IN
        sync_res = sync_offline_qr_scans(
            user=self.adviser_user,
            raw_scans=[
                {
                    "qr_text": raw_qr,
                    "period_id": period2.id,
                    "scanned_at": timezone.now().isoformat(),
                }
            ],
        )
        self.assertEqual(sync_res["synced_count"], 1)
        self.assertEqual(sync_res["rejected_count"], 0)

        # 3. Manual attendance save works for TRANSFERRED_IN
        manual_log = save_manual_attendance(
            user=self.adviser_user,
            student_id=transferred_student.id,
            status_code="EXCUSED",
            period_id=period2.id,
        )
        self.assertEqual(manual_log.status, "EXCUSED")

        # 4. Class lists, summary counts, and adviser matrix include TRANSFERRED_IN
        summary_classes = get_assigned_classes_with_class_lists(
            user=self.adviser_user, include_students=False
        )
        self.assertEqual(summary_classes[0]["total_students"], 2)

        full_classes = get_assigned_classes_with_class_lists(
            user=self.adviser_user, include_students=True
        )
        full_ids = {s["student_id"] for s in full_classes[0]["students"]}
        self.assertIn(transferred_student.id, full_ids)

        sec_list = get_section_class_list(user=self.adviser_user, section_id=self.section.id)
        self.assertIn(transferred_student.id, {s["student_id"] for s in sec_list})

        matrix = get_adviser_matrix(
            user=self.adviser_user,
            section_id=self.section.id,
            target_date=date(2026, 11, 23),
        )
        self.assertIn(transferred_student.id, {r["student_id"] for r in matrix["matrix"]})

        # 5. Student exit pass creation, section filter, metrics, and QR cards include TRANSFERRED_IN
        self.client.force_authenticate(user=self.adviser_user)
        ep_resp = self.client.post(
            "/api/v1/attendance/exit-passes/",
            {
                "student_id": transferred_student.id,
                "reason": "Clinic checkup",
                "destination": "School Clinic",
            },
            format="json",
        )
        self.assertEqual(ep_resp.status_code, 201, ep_resp.data)

        stu_resp = self.client.get(f"/api/v1/students/?section_id={self.section.id}")
        self.assertEqual(stu_resp.status_code, 200)
        stu_items = stu_resp.data.get("results", stu_resp.data) if isinstance(stu_resp.data, dict) else stu_resp.data
        self.assertIn(transferred_student.id, {s["id"] for s in stu_items})

        metrics_resp = self.client.get("/api/v1/students/metrics/")
        self.assertEqual(metrics_resp.status_code, 200)
        self.assertEqual(metrics_resp.data["enrolled"], 2)
        self.assertEqual(metrics_resp.data["unassigned"], 0)

        qr_resp = self.client.get(f"/api/v1/students/qr-cards/?section_id={self.section.id}")
        self.assertEqual(qr_resp.status_code, 200)
        self.assertIn(transferred_student.id, {c["student_id"] for c in qr_resp.data["cards"]})

    def test_later_period_scan_and_manual_edit_do_not_overwrite_earlier_daily_attendance(self):
        period1 = ClassPeriod.objects.create(
            schedule_code="DA-P1",
            section=self.section,
            subject=self.subj_math,
            teacher=self.adviser,
            day_of_week="ALL_WEEKDAYS",
            start_time=time(7, 30),
            end_time=time(8, 30),
            is_active=True,
        )
        period2 = ClassPeriod.objects.create(
            schedule_code="DA-P2",
            section=self.section,
            subject=self.subj_sci,
            teacher=self.adviser,
            day_of_week="ALL_WEEKDAYS",
            start_time=time(8, 30),
            end_time=time(9, 30),
            is_active=True,
        )

        monday = date(2026, 11, 23)
        tz = timezone.get_current_timezone()
        p1_dt = timezone.make_aware(datetime.combine(monday, time(7, 35)), tz)
        p2_late_dt = timezone.make_aware(datetime.combine(monday, time(8, 55)), tz)
        raw_qr = sign_student_qr(self.student.lrn, self.student.qr_token)

        # Period 1 on-time scan sets DailyAttendance time_in=07:35, status=PRESENT
        with patch("apps.attendance.services.timezone.now", return_value=p1_dt):
            r1 = record_student_qr_scan(user=self.adviser_user, raw_qr=raw_qr, period_id=period1.id)
        self.assertEqual(r1["status"], "PRESENT")
        daily = DailyAttendance.objects.get(enrollment=self.enrollment, attendance_date=monday)
        self.assertEqual(daily.time_in, time(7, 35))
        self.assertEqual(daily.status, "PRESENT")

        # Later Period 2 LATE scan must NOT overwrite earlier DailyAttendance time_in or status
        with patch("apps.attendance.services.timezone.now", return_value=p2_late_dt):
            r2 = record_student_qr_scan(user=self.adviser_user, raw_qr=raw_qr, period_id=period2.id)
        self.assertEqual(r2["status"], "LATE")
        daily.refresh_from_db()
        self.assertEqual(daily.time_in, time(7, 35))
        self.assertEqual(daily.status, "PRESENT")

        # Manual edit marking Period 2 ABSENT must NOT overwrite Period 1's earlier presence
        save_manual_attendance(
            user=self.adviser_user,
            student_id=self.student.id,
            status_code="ABSENT",
            period_id=period2.id,
            date_str=monday.isoformat(),
        )
        daily.refresh_from_db()
        self.assertEqual(daily.time_in, time(7, 35))
        self.assertEqual(daily.status, "PRESENT")

        # Manual edit changing Period 1 itself from PRESENT -> LATE keeps 07:35 time_in and updates status
        save_manual_attendance(
            user=self.adviser_user,
            student_id=self.student.id,
            status_code="LATE",
            period_id=period1.id,
            date_str=monday.isoformat(),
        )
        daily.refresh_from_db()
        self.assertEqual(daily.time_in, time(7, 35))
        self.assertEqual(daily.status, "LATE")

        # When all periods become ABSENT, DailyAttendance safely recomputes to ABSENT with time_in=None
        save_manual_attendance(
            user=self.adviser_user,
            student_id=self.student.id,
            status_code="ABSENT",
            period_id=period1.id,
            date_str=monday.isoformat(),
        )
        daily.refresh_from_db()
        self.assertIsNone(daily.time_in)
        self.assertEqual(daily.status, "ABSENT")

        # When one period is EXCUSED and none are PRESENT/LATE, DailyAttendance recomputes to EXCUSED
        save_manual_attendance(
            user=self.adviser_user,
            student_id=self.student.id,
            status_code="EXCUSED",
            period_id=period2.id,
            date_str=monday.isoformat(),
        )
        daily.refresh_from_db()
        self.assertIsNone(daily.time_in)
        self.assertEqual(daily.status, "EXCUSED")

    def test_teaching_teacher_can_edit_valid_until_cancel_and_delete_own_student_exit_pass(self):
        self.client.force_authenticate(user=self.adviser_user)
        now = timezone.now()
        initial_until = (now + timedelta(hours=2)).replace(microsecond=0)
        extended_until = (now + timedelta(hours=4)).replace(microsecond=0)

        # 1. Teaching teacher creates a student exit pass
        create_res = self.client.post(
            "/api/v1/attendance/exit-passes/",
            {
                "pass_scope": "STUDENT",
                "student_id": self.student.id,
                "pass_type": "Clinic / Medical Clearance",
                "destination": "School Clinic",
                "reason": "Mild headache",
                "valid_until": initial_until.isoformat(),
            },
            format="json",
        )
        self.assertEqual(create_res.status_code, 201, create_res.data)
        pass_id = create_res.data["id"]
        self.assertEqual(create_res.data["issued_by"], self.adviser_user.id)

        # 2. Teaching teacher edits destination and extends valid_until on own pass
        patch_res = self.client.patch(
            f"/api/v1/attendance/exit-passes/{pass_id}/",
            {
                "destination": "City Health Center",
                "reason": "Follow-up nurse check",
                "valid_until": extended_until.isoformat(),
            },
            format="json",
        )
        self.assertEqual(patch_res.status_code, 200, patch_res.data)
        updated = ExitPass.objects.get(id=pass_id)
        self.assertEqual(updated.destination, "City Health Center")
        self.assertEqual(updated.valid_until.replace(microsecond=0), extended_until)

        # 3. Teaching teacher can cancel own student exit pass
        cancel_res = self.client.post(f"/api/v1/attendance/exit-passes/{pass_id}/cancel/")
        self.assertEqual(cancel_res.status_code, 200, cancel_res.data)
        updated.refresh_from_db()
        self.assertTrue(updated.is_cancelled)

        # 4. Teaching teacher can delete own unreturned student exit pass
        del_res = self.client.delete(f"/api/v1/attendance/exit-passes/{pass_id}/")
        self.assertEqual(del_res.status_code, 204)
        self.assertFalse(ExitPass.objects.filter(id=pass_id).exists())

    def test_adviser_matrix_exit_pass_excused_late_arrival_not_cutting_and_holiday_skip(self):
        period1 = ClassPeriod.objects.create(
            schedule_code="MX-P1",
            section=self.section,
            subject=self.subj_math,
            teacher=self.adviser,
            day_of_week="ALL_WEEKDAYS",
            start_time=time(7, 30),
            end_time=time(8, 30),
            is_active=True,
        )
        period2 = ClassPeriod.objects.create(
            schedule_code="MX-P2",
            section=self.section,
            subject=self.subj_sci,
            teacher=self.adviser,
            day_of_week="ALL_WEEKDAYS",
            start_time=time(8, 30),
            end_time=time(9, 30),
            is_active=True,
        )
        period3 = ClassPeriod.objects.create(
            schedule_code="MX-P3",
            section=self.section,
            subject=self.subj_pe,
            teacher=self.adviser,
            day_of_week="ALL_WEEKDAYS",
            start_time=time(9, 30),
            end_time=time(10, 30),
            is_active=True,
        )

        classmate = Student.objects.create(
            lrn="127901269555",
            first_name="Carla",
            last_name="Diaz",
            gender="Female",
            birth_date=date(2012, 6, 15),
            is_active=True,
        )
        classmate_enr = Enrollment.objects.create(
            student=classmate,
            section=self.section,
            status="ENROLLED",
        )

        monday = date(2026, 11, 23)
        tz = timezone.get_current_timezone()

        # Classmate attended Period 1 (so Period 1 is in started_period_ids)
        ClassAttendance.objects.create(
            enrollment=classmate_enr,
            class_period=period1,
            attendance_date=monday,
            scanned_at=timezone.make_aware(datetime.combine(monday, time(7, 35)), tz),
            status="PRESENT",
            recorded_by=self.adviser,
        )
        DailyAttendance.objects.create(
            enrollment=classmate_enr,
            attendance_date=monday,
            time_in=time(7, 35),
            status="PRESENT",
            recorded_by=self.adviser,
        )

        # Target student arrived late at Period 2 (missed Period 1), and has an ExitPass covering Period 3
        ClassAttendance.objects.create(
            enrollment=self.enrollment,
            class_period=period2,
            attendance_date=monday,
            scanned_at=timezone.make_aware(datetime.combine(monday, time(8, 40)), tz),
            status="LATE",
            recorded_by=self.adviser,
        )
        DailyAttendance.objects.create(
            enrollment=self.enrollment,
            attendance_date=monday,
            time_in=time(8, 40),
            status="LATE",
            recorded_by=self.adviser,
        )
        ExitPass.objects.create(
            pass_number="EP-MAT-01",
            pass_scope="STUDENT",
            enrollment=self.enrollment,
            reason="School clinic rest",
            destination="School Clinic",
            issued_by=self.adviser_user,
            issued_at=timezone.make_aware(datetime.combine(monday, time(9, 25)), tz),
            valid_until=timezone.make_aware(datetime.combine(monday, time(10, 45)), tz),
        )

        # 1. Adviser matrix must NOT flag Period 1 as CUTTING and must mark Period 3 as EXCUSED
        matrix_data = get_adviser_matrix(
            user=self.adviser_user,
            section_id=self.section.id,
            target_date=monday,
        )
        student_row = next(r for r in matrix_data["matrix"] if r["student_id"] == self.student.id)
        by_period = {c["schedule_id"]: c["status"] for c in student_row["subjects"]}
        self.assertEqual(by_period[period1.id], "UNSCANNED")
        self.assertEqual(by_period[period2.id], "LATE")
        self.assertEqual(by_period[period3.id], "EXCUSED")
        self.assertEqual(student_row["cutting_count"], 0)
        self.assertEqual(student_row["attended_count"], 2)

        # Even if Period 1 is explicitly marked ABSENT, it must stay ABSENT (not CUTTING)
        ClassAttendance.objects.create(
            enrollment=self.enrollment,
            class_period=period1,
            attendance_date=monday,
            scanned_at=timezone.make_aware(datetime.combine(monday, time(8, 0)), tz),
            status="ABSENT",
            recorded_by=self.adviser,
        )
        matrix_after_absent = get_adviser_matrix(
            user=self.adviser_user,
            section_id=self.section.id,
            target_date=monday,
        )
        student_row2 = next(r for r in matrix_after_absent["matrix"] if r["student_id"] == self.student.id)
        by_period2 = {c["schedule_id"]: c["status"] for c in student_row2["subjects"]}
        self.assertEqual(by_period2[period1.id], "ABSENT")
        self.assertEqual(by_period2[period3.id], "EXCUSED")
        self.assertEqual(student_row2["cutting_count"], 0)

        # 2. Cutting detector must NOT flag Period 1 as cutting for a Period 2 late arrival
        detect_res = detect_daily_student_loafing(
            target_date=monday,
            section_id=self.section.id,
            user=self.adviser_user,
            force_all_periods=True,
        )
        self.assertFalse(
            LoafingIncident.objects.filter(
                incident_type="STUDENT_CUTTING_CLASS",
                enrollment=self.enrollment,
                class_period=period1,
            ).exists()
        )
        self.assertFalse(
            LoafingIncident.objects.filter(
                incident_type="STUDENT_CUTTING_CLASS",
                enrollment=self.enrollment,
                class_period=period3,
            ).exists()
        )
        # Classmate missed Period 2 & Period 3 without an exit pass -> flagged as cutting
        self.assertEqual(detect_res["created_cutting_incidents"], 2)

        # 3. On a SchoolHoliday, cutting detection is skipped and adviser matrix marks zero cutting
        tuesday = date(2026, 11, 24)
        SchoolHoliday.objects.create(
            holiday_date=tuesday,
            holiday_type="HOLIDAY",
            title="Founding Anniversary",
        )
        ClassAttendance.objects.create(
            enrollment=classmate_enr,
            class_period=period1,
            attendance_date=tuesday,
            scanned_at=timezone.make_aware(datetime.combine(tuesday, time(7, 35)), tz),
            status="PRESENT",
            recorded_by=self.adviser,
        )
        hol_detect = detect_daily_student_loafing(
            target_date=tuesday,
            section_id=self.section.id,
            user=self.adviser_user,
            force_all_periods=True,
        )
        self.assertTrue(hol_detect["is_holiday"])
        self.assertEqual(hol_detect["created_cutting_incidents"], 0)

        hol_matrix = get_adviser_matrix(
            user=self.adviser_user,
            section_id=self.section.id,
            target_date=tuesday,
        )
        self.assertTrue(hol_matrix["is_holiday"])
        cm_row = next(r for r in hol_matrix["matrix"] if r["student_id"] == classmate.id)
        self.assertEqual(cm_row["cutting_count"], 0)

    def test_mark_unscanned_students_absent_endpoint_handles_present_excused_and_absent(self):
        period1 = ClassPeriod.objects.create(
            schedule_code="BULK-P1",
            section=self.section,
            subject=self.subj_math,
            teacher=self.adviser,
            day_of_week="ALL_WEEKDAYS",
            start_time=time(7, 30),
            end_time=time(8, 30),
            is_active=True,
        )
        stu_excused = Student.objects.create(
            lrn="127901269566",
            first_name="Nadia",
            last_name="Torres",
            gender="Female",
            birth_date=date(2012, 4, 10),
            is_active=True,
        )
        enr_excused = Enrollment.objects.create(
            student=stu_excused,
            section=self.section,
            status="TRANSFERRED_IN",
        )
        stu_absent = Student.objects.create(
            lrn="127901269567",
            first_name="Gino",
            last_name="Salazar",
            gender="Male",
            birth_date=date(2012, 7, 19),
            is_active=True,
        )
        enr_absent = Enrollment.objects.create(
            student=stu_absent,
            section=self.section,
            status="ENROLLED",
        )

        target_day = date(2026, 11, 23)
        tz = timezone.get_current_timezone()

        # Student 1 already scanned PRESENT
        ClassAttendance.objects.create(
            enrollment=self.enrollment,
            class_period=period1,
            attendance_date=target_day,
            scanned_at=timezone.make_aware(datetime.combine(target_day, time(7, 32)), tz),
            status="PRESENT",
            recorded_by=self.adviser,
        )
        # Student 2 has active ExitPass covering Period 1
        ExitPass.objects.create(
            pass_number="EP-BULK-01",
            pass_scope="STUDENT",
            enrollment=enr_excused,
            reason="Dental appointment",
            destination="School Clinic",
            issued_by=self.adviser_user,
            issued_at=timezone.make_aware(datetime.combine(target_day, time(7, 20)), tz),
            valid_until=timezone.make_aware(datetime.combine(target_day, time(9, 0)), tz),
        )

        self.client.force_authenticate(user=self.adviser_user)
        resp = self.client.post(
            "/api/v1/attendance/mark-unscanned-absent/",
            {"period_id": period1.id, "attendance_date": target_day.isoformat()},
            format="json",
        )
        self.assertEqual(resp.status_code, 200, resp.data)
        self.assertEqual(resp.data["marked_absent_count"], 1)
        self.assertEqual(resp.data["marked_excused_count"], 1)
        self.assertEqual(resp.data["already_recorded_count"], 1)

        self.assertEqual(
            ClassAttendance.objects.get(enrollment=enr_absent, class_period=period1, attendance_date=target_day).status,
            "ABSENT",
        )
        self.assertEqual(
            DailyAttendance.objects.get(enrollment=enr_absent, attendance_date=target_day).status,
            "ABSENT",
        )
        self.assertEqual(
            ClassAttendance.objects.get(enrollment=enr_excused, class_period=period1, attendance_date=target_day).status,
            "EXCUSED",
        )
        self.assertEqual(
            DailyAttendance.objects.get(enrollment=enr_excused, attendance_date=target_day).status,
            "EXCUSED",
        )

    def test_adviser_student_exit_pass_with_hardcopy_proof_clear_and_section_scoping(self):
        from django.core.files.uploadedfile import SimpleUploadedFile

        other_section = Section.objects.create(
            school_year=self.sy,
            grade_level=self.grade,
            name="Bonifacio",
        )
        other_student = Student.objects.create(
            lrn="127901269588",
            first_name="Marco",
            last_name="Ramos",
            gender="Male",
            birth_date=date(2012, 9, 14),
            is_active=True,
        )
        Enrollment.objects.create(
            student=other_student,
            section=other_section,
            status="ENROLLED",
        )

        principal_user = User.objects.create_user(
            username="exitpass_principal",
            password="AttendSure2026!",
            first_name="Elena",
            last_name="Principal",
        )
        UserProfile.objects.create(user=principal_user, role="PRINCIPAL")

        valid_until = (timezone.now() + timedelta(hours=3)).isoformat()

        # 1. Class adviser can issue a Student Exit Pass for their advised student WITHOUT proof
        self.client.force_authenticate(user=self.adviser_user)
        no_proof_res = self.client.post(
            "/api/v1/attendance/exit-passes/",
            {
                "pass_scope": "STUDENT",
                "student_id": self.student.id,
                "pass_type": "Parent Pickup",
                "destination": "Home with Mother",
                "reason": "Hardcopy parent excuse letter verified for family checkup",
                "valid_until": valid_until,
            },
            format="json",
        )
        self.assertEqual(no_proof_res.status_code, 201, no_proof_res.data)
        self.assertTrue(no_proof_res.data["is_approved"])
        self.assertEqual(no_proof_res.data["pass_status"], "ACTIVE")

        # 2. Class adviser can attach a PDF scan of the parent's hardcopy excuse letter and clear it on edit
        sample_pdf = SimpleUploadedFile(
            "excuse_letter.pdf",
            b"%PDF-1.4\n1 0 obj\n<< /Type /Catalog >>\nendobj\n%%EOF",
            content_type="application/pdf",
        )
        with_proof_res = self.client.post(
            "/api/v1/attendance/exit-passes/",
            {
                "pass_scope": "STUDENT",
                "student_id": self.student.id,
                "pass_type": "Clinic / Medical Clearance",
                "destination": "City Health Clinic",
                "reason": "Signed hardcopy excuse letter from parent",
                "valid_until": valid_until,
                "attachment": sample_pdf,
            },
            format="multipart",
        )
        self.assertEqual(with_proof_res.status_code, 201, with_proof_res.data)
        self.assertTrue(with_proof_res.data["attachment_url"])
        proof_pass_id = with_proof_res.data["id"]

        clear_res = self.client.patch(
            f"/api/v1/attendance/exit-passes/{proof_pass_id}/",
            {"clear_proof": True, "destination": "School Clinic"},
            format="json",
        )
        self.assertEqual(clear_res.status_code, 200, clear_res.data)
        self.assertIsNone(clear_res.data["attachment_url"])

        # 3. Class adviser CANNOT issue an exit pass for an unrelated section -> 403
        unrelated_res = self.client.post(
            "/api/v1/attendance/exit-passes/",
            {
                "pass_scope": "STUDENT",
                "student_id": other_student.id,
                "pass_type": "Parent Pickup",
                "destination": "Home",
                "reason": "Unrelated section test",
                "valid_until": valid_until,
            },
            format="json",
        )
        self.assertEqual(unrelated_res.status_code, 403)

        # 4. School leader CAN issue a Student Exit Pass for any active section
        self.client.force_authenticate(user=principal_user)
        leader_res = self.client.post(
            "/api/v1/attendance/exit-passes/",
            {
                "pass_scope": "STUDENT",
                "student_id": other_student.id,
                "pass_type": "Parent Pickup",
                "destination": "Home",
                "reason": "Verified hardcopy excuse letter at Principal office",
                "valid_until": valid_until,
            },
            format="json",
        )
        self.assertEqual(leader_res.status_code, 201, leader_res.data)
        self.assertTrue(leader_res.data["is_approved"])
        self.assertEqual(leader_res.data["pass_status"], "ACTIVE")

    def test_manual_attendance_enforces_period_ownership_and_strict_date_validation(self):
        subj_user_a = User.objects.create_user(
            username="manual_subj_teacher_a",
            password="AttendSure2026!",
            first_name="Paolo",
            last_name="Diaz",
        )
        UserProfile.objects.create(user=subj_user_a, role="TEACHER")
        subj_teacher_a = TeacherProfile.objects.create(
            user=subj_user_a,
            employee_id="EMP-MAN-A",
            can_handle_classes=True,
        )

        subj_user_b = User.objects.create_user(
            username="manual_subj_teacher_b",
            password="AttendSure2026!",
            first_name="Nora",
            last_name="Lim",
        )
        UserProfile.objects.create(user=subj_user_b, role="TEACHER")
        subj_teacher_b = TeacherProfile.objects.create(
            user=subj_user_b,
            employee_id="EMP-MAN-B",
            can_handle_classes=True,
        )

        period_a = ClassPeriod.objects.create(
            schedule_code="MAN-OWN-P1",
            section=self.section,
            subject=self.subj_math,
            teacher=subj_teacher_a,
            day_of_week="ALL_WEEKDAYS",
            start_time=time(7, 30),
            end_time=time(8, 30),
            is_active=True,
        )
        period_b = ClassPeriod.objects.create(
            schedule_code="MAN-OWN-P2",
            section=self.section,
            subject=self.subj_sci,
            teacher=subj_teacher_b,
            day_of_week="ALL_WEEKDAYS",
            start_time=time(8, 30),
            end_time=time(9, 30),
            is_active=True,
        )

        # 1. Subject teacher A CANNOT manually edit subject teacher B's period (403)
        self.client.force_authenticate(user=subj_user_a)
        other_period_res = self.client.post(
            "/api/v1/attendance/records/",
            {
                "student_id": self.student.id,
                "period_id": period_b.id,
                "status": "PRESENT",
            },
            format="json",
        )
        self.assertEqual(other_period_res.status_code, 403, other_period_res.data)

        # 2. Subject teacher A CANNOT omit period_id when not homeroom adviser (403)
        no_period_res = self.client.post(
            "/api/v1/attendance/records/",
            {
                "student_id": self.student.id,
                "status": "PRESENT",
            },
            format="json",
        )
        self.assertEqual(no_period_res.status_code, 403, no_period_res.data)

        # 3. Malformed attendance_date returns 400 INVALID_DATE
        bad_date_res = self.client.post(
            "/api/v1/attendance/records/",
            {
                "student_id": self.student.id,
                "period_id": period_a.id,
                "status": "PRESENT",
                "attendance_date": "2026-99-99",
            },
            format="json",
        )
        self.assertEqual(bad_date_res.status_code, 400, bad_date_res.data)
        self.assertEqual(bad_date_res.data["error_code"], "INVALID_DATE")

        # 4. Future attendance_date returns 400 FUTURE_DATE
        future_day = (timezone.localdate() + timedelta(days=3)).isoformat()
        future_date_res = self.client.post(
            "/api/v1/attendance/records/",
            {
                "student_id": self.student.id,
                "period_id": period_a.id,
                "status": "PRESENT",
                "attendance_date": future_day,
            },
            format="json",
        )
        self.assertEqual(future_date_res.status_code, 400, future_date_res.data)
        self.assertEqual(future_date_res.data["error_code"], "FUTURE_DATE")

        # 5. Subject teacher A CAN edit their own period on today's date (201)
        own_ok_res = self.client.post(
            "/api/v1/attendance/records/",
            {
                "student_id": self.student.id,
                "period_id": period_a.id,
                "status": "LATE",
                "attendance_date": timezone.localdate().isoformat(),
            },
            format="json",
        )
        self.assertEqual(own_ok_res.status_code, 201, own_ok_res.data)
        self.assertEqual(own_ok_res.data["status"], "LATE")

        # 6. Section homeroom adviser CAN edit any period in their advisory section (201)
        self.client.force_authenticate(user=self.adviser_user)
        adviser_ok_res = self.client.post(
            "/api/v1/attendance/records/",
            {
                "student_id": self.student.id,
                "period_id": period_b.id,
                "status": "EXCUSED",
                "attendance_date": timezone.localdate().isoformat(),
            },
            format="json",
        )
        self.assertEqual(adviser_ok_res.status_code, 201, adviser_ok_res.data)
        self.assertEqual(adviser_ok_res.data["status"], "EXCUSED")


class BulkAbsenceRecomputePerformanceTests(APITestCase):
    """Verifies O(1) SQL count and status parity for bulk absence marking."""

    def setUp(self):
        cache.clear()
        self.adviser_user = User.objects.create_user(
            username="bulk_abs_adviser",
            password="AttendSure2026!",
            first_name="Elena",
            last_name="Santos",
        )
        UserProfile.objects.create(user=self.adviser_user, role="TEACHER")
        self.adviser = TeacherProfile.objects.create(
            user=self.adviser_user,
            employee_id="EMP-BULK-01",
            can_handle_classes=True,
        )
        self.sy = SchoolYear.objects.create(
            name="2026-2027",
            start_date=date(2026, 6, 1),
            end_date=date(2027, 3, 31),
            is_active=True,
        )
        self.grade = GradeLevel.objects.create(level_number=9, code="G9", name="Grade 9")
        self.subject_am = Subject.objects.create(code="ENG9", title="English 9", grade_level=self.grade)
        self.subject_pm = Subject.objects.create(code="SCI9", title="Science 9", grade_level=self.grade)

    def _build_section_with_students(self, name: str, count: int, lrn_prefix: str):
        section = Section.objects.create(
            school_year=self.sy,
            grade_level=self.grade,
            name=name,
            adviser=self.adviser,
        )
        period_am = ClassPeriod.objects.create(
            schedule_code=f"{name}-AM",
            section=section,
            subject=self.subject_am,
            teacher=self.adviser,
            day_of_week="ALL_WEEKDAYS",
            start_time=time(7, 30),
            end_time=time(8, 30),
            is_active=True,
        )
        period_pm = ClassPeriod.objects.create(
            schedule_code=f"{name}-PM",
            section=section,
            subject=self.subject_pm,
            teacher=self.adviser,
            day_of_week="ALL_WEEKDAYS",
            start_time=time(9, 0),
            end_time=time(10, 0),
            is_active=True,
        )
        enrollments = []
        for idx in range(count):
            st = Student.objects.create(
                lrn=f"{lrn_prefix}{idx:04d}",
                first_name="Learner",
                last_name=f"{name}{idx:02d}",
                gender="Female" if idx % 2 == 0 else "Male",
                birth_date=date(2011, 5, 10),
                is_active=True,
            )
            enrollments.append(Enrollment.objects.create(student=st, section=section, status="ENROLLED"))
        return section, period_am, period_pm, enrollments

    def _most_recent_weekday(self, ref_date=None):
        day = ref_date or timezone.localdate()
        while day.isoweekday() > 5:
            day -= timedelta(days=1)
        return day

    def test_mark_unscanned_students_absent_uses_constant_queries_for_5_vs_40_students(self):
        from django.db import connection
        from django.test.utils import CaptureQueriesContext
        from apps.attendance.services import mark_unscanned_students_absent

        _, _, period_small, _ = self._build_section_with_students("SmallSec", 5, "12790110")
        _, _, period_large, _ = self._build_section_with_students("LargeSec", 40, "12790120")
        target_day = self._most_recent_weekday().isoformat()

        # Warm up teacher resolution outside CaptureQueriesContext
        with CaptureQueriesContext(connection) as ctx_small:
            res_small = mark_unscanned_students_absent(
                user=self.adviser_user,
                period_id=period_small.id,
                date_str=target_day,
            )
        self.assertEqual(res_small["marked_absent_count"], 5)

        with CaptureQueriesContext(connection) as ctx_large:
            res_large = mark_unscanned_students_absent(
                user=self.adviser_user,
                period_id=period_large.id,
                date_str=target_day,
            )
        self.assertEqual(res_large["marked_absent_count"], 40)

        # Constant O(1) SQL queries whether marking 5 or 40 students absent (zero N+1 growth)
        self.assertLessEqual(len(ctx_large), len(ctx_small))
        self.assertLessEqual(len(ctx_large), 15)

    def test_bulk_absence_daily_recompute_matches_single_student_calculation(self):
        from apps.attendance.services import (
            mark_unscanned_students_absent,
            recompute_daily_attendance,
        )

        _, period_am, period_pm, enrollments = self._build_section_with_students("ParitySec", 5, "12790130")
        today = self._most_recent_weekday()
        tz = timezone.get_current_timezone()

        # Enrollment 0: PRESENT in period 1 (should stay PRESENT with period 1 arrival time)
        scan_present = timezone.make_aware(datetime.combine(today, time(7, 34)), tz)
        ClassAttendance.objects.create(
            enrollment=enrollments[0],
            class_period=period_am,
            attendance_date=today,
            recorded_by=self.adviser,
            status="PRESENT",
            scanned_at=scan_present,
        )
        DailyAttendance.objects.create(
            enrollment=enrollments[0],
            attendance_date=today,
            time_in=time(7, 34),
            status="PRESENT",
            recorded_by=self.adviser,
        )

        # Enrollment 1: LATE in period 1 (should stay LATE with period 1 arrival time)
        scan_late = timezone.make_aware(datetime.combine(today, time(7, 52)), tz)
        ClassAttendance.objects.create(
            enrollment=enrollments[1],
            class_period=period_am,
            attendance_date=today,
            recorded_by=self.adviser,
            status="LATE",
            scanned_at=scan_late,
        )
        DailyAttendance.objects.create(
            enrollment=enrollments[1],
            attendance_date=today,
            time_in=time(7, 52),
            status="LATE",
            recorded_by=self.adviser,
        )

        # Enrollment 2: Active ExitPass covering period_pm (should become EXCUSED)
        ExitPass.objects.create(
            pass_number="EP-BULK-EXCUSED",
            pass_scope="STUDENT",
            enrollment=enrollments[2],
            reason="Clinic visit",
            issued_by=self.adviser_user,
            issued_at=timezone.make_aware(datetime.combine(today, time(8, 45)), tz),
            valid_until=timezone.make_aware(datetime.combine(today, time(10, 30)), tz),
        )

        # Enrollment 3: Had ABSENT in period 1 and now EXCUSED in period 2 -> DailyAttendance should upgrade to EXCUSED
        ClassAttendance.objects.create(
            enrollment=enrollments[3],
            class_period=period_am,
            attendance_date=today,
            recorded_by=self.adviser,
            status="ABSENT",
            scanned_at=timezone.make_aware(datetime.combine(today, time(8, 10)), tz),
        )
        DailyAttendance.objects.create(
            enrollment=enrollments[3],
            attendance_date=today,
            time_in=None,
            status="ABSENT",
            recorded_by=self.adviser,
        )
        ExitPass.objects.create(
            pass_number="EP-BULK-UPGRADE",
            pass_scope="STUDENT",
            enrollment=enrollments[3],
            reason="Guidance office",
            issued_by=self.adviser_user,
            issued_at=timezone.make_aware(datetime.combine(today, time(8, 50)), tz),
            valid_until=timezone.make_aware(datetime.combine(today, time(10, 15)), tz),
        )

        # Enrollment 4: Completely unscanned, no exit pass -> ABSENT
        res = mark_unscanned_students_absent(
            user=self.adviser_user,
            period_id=period_pm.id,
            date_str=today.isoformat(),
        )
        self.assertEqual(res["marked_absent_count"], 3)
        self.assertEqual(res["marked_excused_count"], 2)

        bulk_snapshot = {
            da.enrollment_id: (da.status, da.time_in, da.recorded_by_id)
            for da in DailyAttendance.objects.filter(
                enrollment_id__in=[e.id for e in enrollments],
                attendance_date=today,
            )
        }
        self.assertEqual(bulk_snapshot[enrollments[0].id][:2], ("PRESENT", time(7, 34)))
        self.assertEqual(bulk_snapshot[enrollments[1].id][:2], ("LATE", time(7, 52)))
        self.assertEqual(bulk_snapshot[enrollments[2].id][:2], ("EXCUSED", None))
        self.assertEqual(bulk_snapshot[enrollments[3].id][:2], ("EXCUSED", None))
        self.assertEqual(bulk_snapshot[enrollments[4].id][:2], ("ABSENT", None))

        # Re-run single-student recompute_daily_attendance() for each enrollment and assert exact parity
        for enr in enrollments:
            single = recompute_daily_attendance(
                enrollment_id=enr.id,
                attendance_date=today,
                recorder=self.adviser,
            )
            self.assertIsNotNone(single)
            self.assertEqual(
                (single.status, single.time_in, single.recorded_by_id),
                bulk_snapshot[enr.id],
            )


class SecurityAuditRegressionTests(APITestCase):
    def setUp(self):
        cache.clear()
        self.adviser_user = User.objects.create_user(
            username="sec_audit_adviser",
            password="AttendSure2026!",
            first_name="Clara",
            last_name="Reyes",
        )
        UserProfile.objects.create(user=self.adviser_user, role="TEACHER")
        self.adviser = TeacherProfile.objects.create(
            user=self.adviser_user,
            employee_id="EMP-SEC-01",
            can_handle_classes=True,
        )
        self.sy = SchoolYear.objects.create(
            name="2026-2027",
            start_date=date(2026, 6, 1),
            end_date=date(2027, 3, 31),
            is_active=True,
        )
        self.grade = GradeLevel.objects.create(level_number=8, code="G8", name="Grade 8")
        self.section = Section.objects.create(
            school_year=self.sy,
            grade_level=self.grade,
            name="Rizal",
            adviser=self.adviser,
        )
        self.subj_math = Subject.objects.create(
            code="MATH8",
            title="Mathematics 8",
            grade_level=self.grade,
        )
        self.student = Student.objects.create(
            lrn="127901269001",
            first_name="Juan",
            last_name="Dela Cruz",
            gender="Male",
            birth_date=date(2012, 4, 15),
            is_active=True,
        )
        self.enrollment = Enrollment.objects.create(
            student=self.student,
            section=self.section,
            status="ENROLLED",
        )

    def test_exit_pass_update_blocks_switching_student_scope_to_teacher(self):
        self.client.force_authenticate(user=self.adviser_user)
        valid_until = timezone.now() + timedelta(hours=3)
        create_res = self.client.post(
            "/api/v1/attendance/exit-passes/",
            {
                "pass_scope": "STUDENT",
                "student_id": self.student.id,
                "pass_type": "Clinic",
                "destination": "School Clinic",
                "reason": "Stomach ache",
                "valid_until": valid_until.isoformat(),
            },
            format="json",
        )
        self.assertEqual(create_res.status_code, 201, create_res.data)
        pass_id = create_res.data["id"]

        # Attempt to escalate STUDENT pass into an approved TEACHER locator slip
        patch_res = self.client.patch(
            f"/api/v1/attendance/exit-passes/{pass_id}/",
            {"pass_scope": "TEACHER", "destination": "Off Campus"},
            format="json",
        )
        self.assertEqual(patch_res.status_code, 400)
        obj = ExitPass.objects.get(id=pass_id)
        self.assertEqual(obj.pass_scope, "STUDENT")

    def test_offline_qr_sync_rejects_unowned_other_teacher_period(self):
        other_user = User.objects.create_user(
            username="other_period_teacher",
            password="AttendSure2026!",
            first_name="Lina",
            last_name="Cruz",
        )
        UserProfile.objects.create(user=other_user, role="TEACHER")
        TeacherProfile.objects.create(
            user=other_user,
            employee_id="EMP-OTHER-99",
            can_handle_classes=True,
        )
        period = ClassPeriod.objects.create(
            schedule_code="OWN-P1",
            section=self.section,
            subject=self.subj_math,
            teacher=self.adviser,
            day_of_week="ALL_WEEKDAYS",
            start_time=time(7, 30),
            end_time=time(8, 30),
            is_active=True,
        )
        qr_payload = sign_student_qr(self.student.lrn, self.student.qr_token)
        sync_res = sync_offline_qr_scans(
            user=other_user,
            raw_scans=[
                {
                    "client_scan_uuid": "offline-unowned-001",
                    "qr_token": qr_payload,
                    "period_id": period.id,
                    "scanned_at": timezone.now().isoformat(),
                }
            ],
        )
        self.assertEqual(sync_res["synced_count"], 0)
        self.assertEqual(sync_res["rejected_count"], 1)
        self.assertFalse(ClassAttendance.objects.filter(class_period=period).exists())

    def test_adviser_enrollment_idor_and_dept_head_student_write_blocked(self):
        other_adviser_user = User.objects.create_user(
            username="other_sec_adviser",
            password="AttendSure2026!",
            first_name="Nora",
            last_name="Vega",
        )
        UserProfile.objects.create(user=other_adviser_user, role="TEACHER")
        other_adviser = TeacherProfile.objects.create(
            user=other_adviser_user,
            employee_id="EMP-ADV-OTHER",
            can_handle_classes=True,
        )
        other_section = Section.objects.create(
            school_year=self.sy,
            grade_level=self.grade,
            name="Bonifacio",
            adviser=other_adviser,
        )
        other_student = Student.objects.create(
            lrn="127901269777",
            first_name="Paolo",
            last_name="Gomez",
            gender="Male",
            birth_date=date(2012, 8, 10),
            is_active=True,
        )
        other_enr = Enrollment.objects.create(
            student=other_student,
            section=other_section,
            status="ENROLLED",
        )

        # Adviser of self.section cannot create, edit, or delete enrollments in other_section
        self.client.force_authenticate(user=self.adviser_user)
        create_idor = self.client.post(
            "/api/v1/students/enrollments/",
            {"student": self.student.id, "section": other_section.id, "status": "ENROLLED"},
            format="json",
        )
        self.assertEqual(create_idor.status_code, 403)
        patch_idor = self.client.patch(
            f"/api/v1/students/enrollments/{other_enr.id}/",
            {"status": "DROPPED"},
            format="json",
        )
        self.assertIn(patch_idor.status_code, (403, 404))
        del_idor = self.client.delete(f"/api/v1/students/enrollments/{other_enr.id}/")
        self.assertIn(del_idor.status_code, (403, 404))

        # DEPT_HEAD is view-only for students and enrollments (403 on write)
        dh_user = User.objects.create_user(
            username="dept_head_ro",
            password="AttendSure2026!",
            first_name="Ramon",
            last_name="Diaz",
        )
        UserProfile.objects.create(user=dh_user, role="DEPT_HEAD")
        TeacherProfile.objects.create(
            user=dh_user,
            employee_id="EMP-DH-RO",
            can_handle_classes=True,
        )
        self.client.force_authenticate(user=dh_user)
        dh_student_write = self.client.post(
            "/api/v1/students/",
            {
                "lrn": "127901269888",
                "first_name": "Blocked",
                "last_name": "Student",
                "gender": "Male",
                "birth_date": "2012-05-05",
                "guardian_contact": "09171234567",
                "section_id": self.section.id,
            },
            format="json",
        )
        self.assertEqual(dh_student_write.status_code, 403)
        dh_enr_write = self.client.post(
            "/api/v1/students/enrollments/",
            {"student": other_student.id, "section": self.section.id, "status": "ENROLLED"},
            format="json",
        )
        self.assertEqual(dh_enr_write.status_code, 403)

    def test_leader_without_teacher_profile_cannot_auto_assign_random_teacher_on_locator_slip(self):
        admin_no_profile = User.objects.create_user(
            username="admin_no_tprofile",
            password="AttendSure2026!",
            first_name="System",
            last_name="Admin",
            is_staff=True,
            is_superuser=True,
        )
        UserProfile.objects.create(user=admin_no_profile, role="ADMIN")
        self.client.force_authenticate(user=admin_no_profile)

        valid_until = (timezone.now() + timedelta(hours=3)).isoformat()
        # Missing teacher must return 400 instead of silently assigning to self.adviser
        missing_res = self.client.post(
            "/api/v1/attendance/exit-passes/",
            {
                "pass_scope": "TEACHER",
                "pass_type": "Official Travel Order",
                "destination": "DepEd Division Office",
                "reason": "Submit school reports",
                "valid_until": valid_until,
            },
            format="json",
        )
        self.assertEqual(missing_res.status_code, 400, missing_res.data)
        details = missing_res.data.get("details") or missing_res.data
        self.assertIn("teacher", details)
        self.assertIn("Please select an active teacher for this pass.", str(details["teacher"]))
        self.assertEqual(ExitPass.objects.filter(pass_scope="TEACHER").count(), 0)

        # Explicitly selecting an active teacher succeeds and assigns that teacher
        explicit_res = self.client.post(
            "/api/v1/attendance/exit-passes/",
            {
                "pass_scope": "TEACHER",
                "teacher": self.adviser.id,
                "pass_type": "Official Travel Order",
                "destination": "DepEd Division Office",
                "reason": "Submit school reports",
                "valid_until": valid_until,
            },
            format="json",
        )
        self.assertEqual(explicit_res.status_code, 201, explicit_res.data)
        self.assertEqual(explicit_res.data["teacher"], self.adviser.id)

    def test_homeroom_only_section_auto_creates_homeroom_period_for_manual_and_bulk_absent(self):
        from apps.attendance.services import mark_unscanned_students_absent

        # Confirm self.section has zero ClassPeriod rows initially
        self.assertEqual(ClassPeriod.objects.filter(section=self.section).count(), 0)
        today = timezone.localdate()
        while today.isoweekday() > 5:
            today -= timedelta(days=1)

        # 1. Manual attendance without period_id auto-creates Advisory Homeroom period (HR-{section.id})
        manual_log = save_manual_attendance(
            user=self.adviser_user,
            student_id=self.student.id,
            status_code="PRESENT",
            date_str=today.isoformat(),
        )
        self.assertEqual(manual_log.status, "PRESENT")
        self.assertEqual(manual_log.class_period.schedule_code, f"HR-{self.section.id}")
        self.assertEqual(manual_log.class_period.subject.code, "HOMEROOM")

        # 2. Fresh homeroom-only section with no ClassPeriod yet works for mark_unscanned_students_absent
        sec_hr = Section.objects.create(
            school_year=self.sy,
            grade_level=self.grade,
            name="HomeroomOnly",
            adviser=self.adviser,
            is_active=True,
        )
        stu_hr = Student.objects.create(
            lrn="127901269912",
            first_name="Celia",
            last_name="Navarro",
            gender="Female",
            birth_date=date(2012, 3, 18),
            is_active=True,
        )
        enr_hr = Enrollment.objects.create(student=stu_hr, section=sec_hr, status="ENROLLED")
        self.assertEqual(ClassPeriod.objects.filter(section=sec_hr).count(), 0)

        bulk_res = mark_unscanned_students_absent(
            user=self.adviser_user,
            section_id=sec_hr.id,
            date_str=today.isoformat(),
        )
        self.assertTrue(bulk_res["ok"])
        self.assertEqual(bulk_res["marked_absent_count"], 1)
        created_period = ClassPeriod.objects.get(id=bulk_res["period_id"])
        self.assertEqual(created_period.schedule_code, f"HR-{sec_hr.id}")
        self.assertEqual(created_period.subject.code, "HOMEROOM")
        self.assertEqual(
            DailyAttendance.objects.get(enrollment=enr_hr, attendance_date=today).status,
            "ABSENT",
        )

    def test_require_gps_for_qr_scan_enforces_coordinates_for_teachers_but_allows_leaders(self):
        from decimal import Decimal
        from django.test import override_settings
        from apps.campus.models import CampusBoundary
        from common.exceptions import AppError

        CampusBoundary.objects.create(
            campus_name="QR GPS Campus",
            center_latitude=Decimal("8.485800"),
            center_longitude=Decimal("124.656700"),
            radius_meters=200,
            is_active=True,
        )
        period = ClassPeriod.objects.create(
            schedule_code="GPS-QR-P1",
            section=self.section,
            subject=self.subj_math,
            teacher=self.adviser,
            day_of_week="ALL_WEEKDAYS",
            start_time=time(7, 30),
            end_time=time(8, 30),
            is_active=True,
        )
        raw_qr = sign_student_qr(self.student.lrn, self.student.qr_token)

        admin_user = User.objects.create_user(
            username="qr_gps_admin",
            password="AttendSure2026!",
            first_name="School",
            last_name="Leader",
            is_staff=True,
            is_superuser=True,
        )
        UserProfile.objects.create(user=admin_user, role="ADMIN")

        with override_settings(REQUIRE_GPS_FOR_QR_SCAN=True):
            # 1. Teacher omitting latitude/longitude raises GPS_REQUIRED (400)
            with self.assertRaises(AppError) as ctx:
                record_student_qr_scan(
                    user=self.adviser_user,
                    raw_qr=raw_qr,
                    period_id=period.id,
                )
            self.assertEqual(ctx.exception.error_code, "GPS_REQUIRED")
            self.assertEqual(ctx.exception.status_code, 400)

            # 2. Teacher supplying valid inside-campus coordinates succeeds
            ok_res = record_student_qr_scan(
                user=self.adviser_user,
                raw_qr=raw_qr,
                period_id=period.id,
                latitude=8.4858,
                longitude=124.6567,
                accuracy=10.0,
            )
            self.assertTrue(ok_res["ok"])

            # 3. School leader omitting GPS still succeeds
            leader_res = record_student_qr_scan(
                user=admin_user,
                raw_qr=raw_qr,
                period_id=period.id,
            )
            self.assertTrue(leader_res["ok"])

    def test_cutting_class_auto_resolved_on_attendance_and_excluded_from_sf2_and_sardo(self):
        import uuid as uuid_lib
        from apps.attendance.services import sync_offline_qr_scans
        from apps.reports.query_selectors.risk_and_incidents import get_dropout_risk_report
        from apps.reports.sf2 import MONTH_NAMES, generate_sf2_report
        from apps.reports.sf4 import generate_sf4_report

        period_am = ClassPeriod.objects.create(
            schedule_code="CUT-RES-AM",
            section=self.section,
            subject=self.subj_math,
            teacher=self.adviser,
            day_of_week="ALL_WEEKDAYS",
            start_time=time(7, 30),
            end_time=time(8, 30),
            is_active=True,
        )
        subj_sci = Subject.objects.create(code="SCI7-CUT", title="Science 7", grade_level=self.grade)
        period_pm = ClassPeriod.objects.create(
            schedule_code="CUT-RES-PM",
            section=self.section,
            subject=subj_sci,
            teacher=self.adviser,
            day_of_week="ALL_WEEKDAYS",
            start_time=time(8, 30),
            end_time=time(9, 30),
            is_active=True,
        )
        stu_b = Student.objects.create(
            lrn="127901269921",
            first_name="Marco",
            last_name="Villanueva",
            gender="Male",
            birth_date=date(2012, 5, 11),
            is_active=True,
        )
        enr_b = Enrollment.objects.create(student=stu_b, section=self.section, status="ENROLLED")

        tz = timezone.get_current_timezone()
        today = timezone.localdate()
        weekday_day = today
        while weekday_day.isoweekday() > 5:
            weekday_day -= timedelta(days=1)

        # 1. Live QR scan auto-resolves OPEN STUDENT_CUTTING_CLASS incident as RETURNED
        inc_qr = LoafingIncident.objects.create(
            incident_type="STUDENT_CUTTING_CLASS",
            status="OPEN",
            enrollment=self.enrollment,
            class_period=period_am,
            detected_at=timezone.make_aware(datetime.combine(today, time(7, 50)), tz),
            remarks="Auto-detected cutting class",
        )
        qr_res = record_student_qr_scan(
            user=self.adviser_user,
            raw_qr=sign_student_qr(self.student.lrn, self.student.qr_token),
            period_id=period_am.id,
        )
        self.assertTrue(qr_res["ok"])
        inc_qr.refresh_from_db()
        self.assertEqual(inc_qr.status, "RETURNED")
        self.assertIsNotNone(inc_qr.resolved_at)

        # 2. Manual attendance EXCUSED auto-resolves OPEN cutting alert as EXCUSED
        inc_excused = LoafingIncident.objects.create(
            incident_type="STUDENT_CUTTING_CLASS",
            status="OPEN",
            enrollment=enr_b,
            class_period=period_pm,
            detected_at=timezone.make_aware(datetime.combine(weekday_day, time(8, 55)), tz),
            remarks="Clinic excused",
        )
        save_manual_attendance(
            user=self.adviser_user,
            student_id=stu_b.id,
            status_code="EXCUSED",
            period_id=period_pm.id,
            date_str=weekday_day.isoformat(),
        )
        inc_excused.refresh_from_db()
        self.assertEqual(inc_excused.status, "EXCUSED")
        self.assertIsNotNone(inc_excused.resolved_at)

        # 3. Offline batch QR sync auto-resolves OPEN cutting alert as RETURNED
        inc_offline = LoafingIncident.objects.create(
            incident_type="STUDENT_CUTTING_CLASS",
            status="OPEN",
            enrollment=enr_b,
            class_period=period_am,
            detected_at=timezone.make_aware(datetime.combine(weekday_day, time(7, 55)), tz),
            remarks="Offline scan pending",
        )
        offline_scan_dt = min(
            timezone.make_aware(datetime.combine(weekday_day, time(7, 40)), tz),
            timezone.now(),
        )
        sync_res = sync_offline_qr_scans(
            user=self.adviser_user,
            raw_scans=[
                {
                    "qr_token": sign_student_qr(stu_b.lrn, stu_b.qr_token),
                    "period_id": period_am.id,
                    "scanned_at": offline_scan_dt.isoformat(),
                    "client_scan_uuid": str(uuid_lib.uuid4()),
                }
            ],
        )
        self.assertEqual(sync_res["synced_count"], 1, sync_res)
        inc_offline.refresh_from_db()
        self.assertEqual(inc_offline.status, "RETURNED")
        self.assertIsNotNone(inc_offline.resolved_at)

        # 4. RETURNED cutting incidents must NOT overwrite PRESENT on SF2/SF4 or inflate 30-day SARDO
        if weekday_day != today:
            save_manual_attendance(
                user=self.adviser_user,
                student_id=self.student.id,
                status_code="PRESENT",
                period_id=period_am.id,
                date_str=weekday_day.isoformat(),
            )
            LoafingIncident.objects.create(
                incident_type="STUDENT_CUTTING_CLASS",
                status="RETURNED",
                enrollment=self.enrollment,
                class_period=period_am,
                detected_at=timezone.make_aware(datetime.combine(weekday_day, time(7, 55)), tz),
                resolved_at=timezone.now(),
            )

        month_name = MONTH_NAMES[weekday_day.month - 1]
        sf2 = generate_sf2_report(
            section_id=self.section.id,
            month_name=month_name,
            year=weekday_day.year,
        )
        all_rows = sf2["males"] + sf2["females"]
        stu_b_sf2 = next(r for r in all_rows if r["id"] == stu_b.id)
        self.assertEqual(stu_b_sf2["attendance"].get(weekday_day.day), "present")

        sf4 = generate_sf4_report(month_name=month_name, year=weekday_day.year)
        self.assertTrue(sf4["grade_groups"])

        sardo = get_dropout_risk_report(user=self.adviser_user, section_id=self.section.id)
        sardo_by_id = {r["student_id"]: r for r in sardo["at_risk_students"]}
        self.assertEqual(sardo_by_id.get(stu_b.id, {}).get("cutting_days_30d", 0), 0)
        self.assertEqual(sardo_by_id.get(self.student.id, {}).get("cutting_days_30d", 0), 0)

    def test_mark_unscanned_students_absent_rejects_non_class_days_with_400(self):
        from apps.attendance.services import mark_unscanned_students_absent
        from common.exceptions import AppError

        mwf_period = ClassPeriod.objects.create(
            schedule_code="MWF-ONLY-P1",
            section=self.section,
            subject=self.subj_math,
            teacher=self.adviser,
            day_of_week="MWF",
            start_time=time(7, 30),
            end_time=time(8, 30),
            is_active=True,
        )
        today = timezone.localdate()

        sunday = today
        while sunday.isoweekday() != 7:
            sunday -= timedelta(days=1)
        tuesday = today
        while tuesday.isoweekday() != 2:
            tuesday -= timedelta(days=1)

        for off_day in (sunday, tuesday):
            with self.assertRaises(AppError) as ctx:
                mark_unscanned_students_absent(
                    user=self.adviser_user,
                    period_id=mwf_period.id,
                    date_str=off_day.isoformat(),
                )
            self.assertEqual(ctx.exception.error_code, "NON_CLASS_DAY")
            self.assertEqual(ctx.exception.status_code, 400)

        self.client.force_authenticate(user=self.adviser_user)
        api_res = self.client.post(
            "/api/v1/attendance/mark-unscanned-absent/",
            {"period_id": mwf_period.id, "attendance_date": tuesday.isoformat()},
            format="json",
        )
        self.assertEqual(api_res.status_code, 400, api_res.data)
        self.assertEqual(api_res.data["error_code"], "NON_CLASS_DAY")

    def test_record_student_qr_scan_integrity_error_returns_idempotent_duplicate(self):
        from unittest.mock import patch
        from django.db import IntegrityError

        period = ClassPeriod.objects.create(
            schedule_code="RACE-QR-P1",
            section=self.section,
            subject=self.subj_math,
            teacher=self.adviser,
            day_of_week="ALL_WEEKDAYS",
            start_time=time(7, 30),
            end_time=time(8, 30),
            is_active=True,
        )
        today = timezone.localdate()
        ClassAttendance.objects.create(
            enrollment=self.enrollment,
            class_period=period,
            attendance_date=today,
            recorded_by=self.adviser,
            scanned_at=timezone.now(),
            scan_method="QR",
            status="PRESENT",
        )
        raw_qr = sign_student_qr(self.student.lrn, self.student.qr_token)

        with patch.object(
            ClassAttendance.objects,
            "get_or_create",
            side_effect=IntegrityError("duplicate key value violates unique constraint"),
        ):
            res = record_student_qr_scan(
                user=self.adviser_user,
                raw_qr=raw_qr,
                period_id=period.id,
            )

        self.assertTrue(res["ok"])
        self.assertTrue(res["is_duplicate"])
        self.assertEqual(res["status"], "PRESENT")

    def test_class_attendance_put_updates_historical_record_after_student_transfers_out(self):
        period = ClassPeriod.objects.create(
            schedule_code="HIST-PUT-P1",
            section=self.section,
            subject=self.subj_math,
            teacher=self.adviser,
            day_of_week="ALL_WEEKDAYS",
            start_time=time(7, 30),
            end_time=time(8, 30),
            is_active=True,
        )
        hist_date = timezone.localdate() - timedelta(days=3)
        hist_log = ClassAttendance.objects.create(
            enrollment=self.enrollment,
            class_period=period,
            attendance_date=hist_date,
            recorded_by=self.adviser,
            scanned_at=timezone.now() - timedelta(days=3),
            scan_method="MANUAL",
            status="ABSENT",
        )
        DailyAttendance.objects.create(
            enrollment=self.enrollment,
            attendance_date=hist_date,
            status="ABSENT",
            recorded_by=self.adviser,
        )

        # Student later transfers out (no longer in ACTIVE_ENROLLMENT_STATUSES)
        self.enrollment.status = "TRANSFERRED_OUT"
        self.enrollment.status_date = timezone.localdate()
        self.enrollment.save(update_fields=["status", "status_date"])

        self.client.force_authenticate(user=self.adviser_user)
        put_res = self.client.put(
            "/api/v1/attendance/records/",
            {"id": hist_log.id, "status": "EXCUSED"},
            format="json",
        )
        self.assertEqual(put_res.status_code, 200, put_res.data)
        self.assertEqual(put_res.data["status"], "EXCUSED")

        hist_log.refresh_from_db()
        self.assertEqual(hist_log.status, "EXCUSED")
        daily = DailyAttendance.objects.get(enrollment=self.enrollment, attendance_date=hist_date)
        self.assertEqual(daily.status, "EXCUSED")

    def test_per_period_class_list_does_not_mask_unscanned_students_and_offline_uuid_collision_rejects(self):
        import uuid as uuid_lib

        p1 = ClassPeriod.objects.create(
            schedule_code="MASK-P1",
            section=self.section,
            subject=self.subj_math,
            teacher=self.adviser,
            day_of_week="ALL_WEEKDAYS",
            start_time=time(7, 30),
            end_time=time(8, 30),
            is_active=True,
        )
        subj_sci2 = Subject.objects.create(code="SCI-MASK", title="Science Mask Test")
        p2 = ClassPeriod.objects.create(
            schedule_code="MASK-P2",
            section=self.section,
            subject=subj_sci2,
            teacher=self.adviser,
            day_of_week="ALL_WEEKDAYS",
            start_time=time(8, 30),
            end_time=time(9, 30),
            is_active=True,
        )
        student2 = Student.objects.create(
            lrn="127901269777",
            first_name="Nora",
            last_name="Lim",
            gender="Female",
            birth_date=date(2012, 4, 12),
            is_active=True,
        )
        Enrollment.objects.create(student=student2, section=self.section, status="ENROLLED")

        # Scan self.student in Period 1 today (creates DailyAttendance=PRESENT)
        qr1 = sign_student_qr(self.student.lrn, self.student.qr_token)
        qr2 = sign_student_qr(student2.lrn, student2.qr_token)
        record_student_qr_scan(user=self.adviser_user, raw_qr=qr1, period_id=p1.id)

        # In GET /api/v1/attendance/classes/, Period 1 shows PRESENT while Period 2 MUST show UNSCANNED
        self.client.force_authenticate(user=self.adviser_user)
        classes_res = self.client.get("/api/v1/attendance/classes/")
        self.assertEqual(classes_res.status_code, 200, classes_res.data)
        p1_item = next(c for c in classes_res.data if c["schedule_id"] == p1.id)
        p2_item = next(c for c in classes_res.data if c["schedule_id"] == p2.id)
        p1_stu = next(s for s in p1_item["students"] if s["student_id"] == self.student.id)
        p2_stu = next(s for s in p2_item["students"] if s["student_id"] == self.student.id)
        self.assertIn(p1_stu["attendance_status"], ("PRESENT", "LATE"))
        self.assertEqual(p2_stu["attendance_status"], "UNSCANNED")

        # Offline sync with a colliding client_event_id across two different students MUST reject the 2nd item
        shared_uuid = str(uuid_lib.uuid4())
        now_iso = timezone.now().isoformat()
        sync_res = self.client.post(
            "/api/v1/attendance/offline-sync/",
            {
                "scans": [
                    {"qr_text": qr1, "period_id": p2.id, "scanned_at": now_iso, "client_event_id": shared_uuid},
                    {"qr_text": qr2, "period_id": p2.id, "scanned_at": now_iso, "client_event_id": shared_uuid},
                ]
            },
            format="json",
        )
        self.assertEqual(sync_res.status_code, 200, sync_res.data)
        self.assertEqual(sync_res.data["synced_count"], 1)
        self.assertEqual(sync_res.data["rejected_count"], 1)
        self.assertEqual(sync_res.data["results"][1]["status"], "rejected")


