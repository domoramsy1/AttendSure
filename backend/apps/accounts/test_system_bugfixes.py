# AttendSure Backend - System-Wide Bugfix Regression Tests
# File: D:\AttendSure\backend\apps\accounts\test_system_bugfixes.py

"""
Comprehensive regression suite covering verified fixes across:
- accounts (Notifications Center, mark-seen safety, CurrentUserView JSON guard, TeacherProfile aggregates)
- students (Homeroom Adviser RBAC hardening, >4300-digit int guard, active-SY adviser detail scope)
- school (SHS stage auto-derivation, semester-aware uniform subject sync)
- common (Signed media URLs with percent-encoded filenames & external URL pass-through)
- reports (DTR self-excuse/self-approve/post-approval lock, AuditLog RBAC, non-teaching CLASS_SCHEDULE block)
- campus (OFFLINE_QUEUE recorded_at freshness check, future manual time log rejection, boundary partial duty update)
- attendance (STUDENT pass validation, locator slip self-approval block + EXPIRED_EXIT_PASS auto-resolve,
  reused client_scan_uuid period-mismatch guard, adviser matrix 15-minute cutting grace window)
"""

from datetime import date, datetime, time, timedelta
import uuid
from urllib.parse import parse_qs, urlsplit
from unittest.mock import patch

from django.contrib.auth import get_user_model
from django.core.cache import cache
from django.test import override_settings
from django.utils import timezone
from rest_framework.test import APITestCase

from apps.accounts.models import (
    AuditLog,
    Department,
    PositionTitle,
    TeacherProfile,
    UserNotificationReadState,
    UserProfile,
)
from apps.attendance.loafing_detector import detect_daily_student_cutting
from apps.attendance.models import ClassAttendance, DailyAttendance, ExitPass
from apps.attendance.selectors import get_adviser_matrix
from apps.campus.models import CampusBoundary, LoafingIncident, ManualTimeLogRequest, TeacherDailyAttendance
from apps.campus.services import detect_silent_on_duty_teachers
from apps.school.models import (
    ClassPeriod,
    GradeLevel,
    Room,
    SchoolHoliday,
    SchoolSettings,
    SchoolYear,
    Section,
    Subject,
)
from apps.school.services import sync_uniform_subjects_for_section
from apps.students.models import Enrollment, Student
from common.media import build_media_url, verify_media_signature
from common.qr_signer import sign_student_qr
from common.time_utils import format_datetime_12h, format_time_12h, parse_local_date_bounds

User = get_user_model()


class SystemWideBugfixRegressionTests(APITestCase):
    def setUp(self):
        cache.clear()
        self.dept_math = Department.objects.create(code="MATH-BF", name="Mathematics")
        self.dept_sci = Department.objects.create(code="SCI-BF", name="Science")
        self.pos_teacher = PositionTitle.objects.create(title="Teacher I")
        self.pos_head = PositionTitle.objects.create(title="Head Teacher III")
        self.pos_principal = PositionTitle.objects.create(title="School Principal II")
        self.pos_clerk = PositionTitle.objects.create(title="Administrative Assistant")

        self.admin_user = User.objects.create_user(
            username="bf_admin",
            password="StrongPassword2026!",
            first_name="System",
            last_name="Admin",
            email="bf.admin@school.edu.ph",
            is_staff=True,
            is_superuser=True,
        )
        UserProfile.objects.create(user=self.admin_user, role="ADMIN")
        self.admin_teacher = TeacherProfile.objects.create(
            user=self.admin_user,
            employee_id="EMP-BF-001",
            department=self.dept_math,
            position=self.pos_teacher,
            contact_number="+639170001001",
            can_handle_classes=True,
        )

        self.principal_user = User.objects.create_user(
            username="bf_principal",
            password="StrongPassword2026!",
            first_name="Lourdes",
            last_name="Mendoza",
            email="bf.principal@school.edu.ph",
        )
        UserProfile.objects.create(user=self.principal_user, role="PRINCIPAL")
        self.principal_teacher = TeacherProfile.objects.create(
            user=self.principal_user,
            employee_id="EMP-BF-002",
            department=self.dept_math,
            position=self.pos_principal,
            contact_number="+639170001002",
            can_handle_classes=False,
        )

        self.dept_head_user = User.objects.create_user(
            username="bf_depthead",
            password="StrongPassword2026!",
            first_name="Ramon",
            last_name="Villanueva",
            email="bf.depthead@school.edu.ph",
        )
        UserProfile.objects.create(user=self.dept_head_user, role="DEPT_HEAD")
        self.dept_head = TeacherProfile.objects.create(
            user=self.dept_head_user,
            employee_id="EMP-BF-003",
            department=self.dept_math,
            position=self.pos_head,
            contact_number="+639170001003",
            can_handle_classes=True,
        )

        self.adviser_user = User.objects.create_user(
            username="bf_adviser",
            password="StrongPassword2026!",
            first_name="Clara",
            last_name="Bautista",
            email="bf.adviser@school.edu.ph",
        )
        UserProfile.objects.create(user=self.adviser_user, role="TEACHER")
        self.adviser_teacher = TeacherProfile.objects.create(
            user=self.adviser_user,
            employee_id="EMP-BF-004",
            department=self.dept_math,
            position=self.pos_teacher,
            contact_number="+639170001004",
            can_handle_classes=True,
        )

        self.nonteaching_user = User.objects.create_user(
            username="bf_clerk",
            password="StrongPassword2026!",
            first_name="Dante",
            last_name="Navarro",
            email="bf.clerk@school.edu.ph",
        )
        UserProfile.objects.create(user=self.nonteaching_user, role="TEACHER")
        self.nonteaching_teacher = TeacherProfile.objects.create(
            user=self.nonteaching_user,
            employee_id="EMP-BF-005",
            department=self.dept_sci,
            position=self.pos_clerk,
            contact_number="+639170001005",
            can_handle_classes=False,
        )

        self.prev_sy = SchoolYear.objects.create(
            name="2025-2026",
            start_date=date(2025, 6, 1),
            end_date=date(2026, 3, 31),
            is_active=False,
        )
        self.active_sy = SchoolYear.objects.create(
            name="2026-2027",
            start_date=date(2026, 6, 1),
            end_date=date(2027, 3, 31),
            is_active=True,
        )
        self.grade7 = GradeLevel.objects.create(level_number=7, code="G7-BF", name="Grade 7", stage="JHS")
        self.grade11 = GradeLevel.objects.create(level_number=11, code="G11-BF", name="Grade 11", stage="SHS")
        self.room1 = Room.objects.create(name="BF Room 101", capacity=45)
        self.room2 = Room.objects.create(name="BF Room 102", capacity=45)
        self.subj_math = Subject.objects.create(code="MATH7-BF", title="Mathematics 7", grade_level=self.grade7)
        self.subj_eng = Subject.objects.create(code="ENG7-BF", title="English 7", grade_level=self.grade7)

        self.sec_a = Section.objects.create(
            school_year=self.active_sy,
            grade_level=self.grade7,
            name="Rizal",
            adviser=self.adviser_teacher,
            room_name="BF Room 101",
            is_active=True,
        )
        self.sec_b = Section.objects.create(
            school_year=self.active_sy,
            grade_level=self.grade7,
            name="Bonifacio",
            adviser=self.dept_head,
            room_name="BF Room 102",
            is_active=True,
        )
        self.sec_prev = Section.objects.create(
            school_year=self.prev_sy,
            grade_level=self.grade7,
            name="Mabini",
            adviser=self.adviser_teacher,
            room_name="BF Room 101",
            is_active=True,
        )

        self.student_a = Student.objects.create(
            lrn="127999000001",
            first_name="Miguel",
            last_name="Santos",
            gender="M",
            birth_date=date(2013, 5, 12),
            is_active=True,
        )
        self.enrollment_a = Enrollment.objects.create(
            student=self.student_a, section=self.sec_a, status="ENROLLED"
        )

        self.student_prev = Student.objects.create(
            lrn="127999000002",
            first_name="Liza",
            last_name="Cruz",
            gender="F",
            birth_date=date(2013, 8, 20),
            is_active=True,
        )
        self.enrollment_prev = Enrollment.objects.create(
            student=self.student_prev, section=self.sec_prev, status="ENROLLED"
        )

        self.boundary = CampusBoundary.objects.create(
            campus_name="Bugfix Main Campus",
            center_latitude=8.4800,
            center_longitude=124.6500,
            radius_meters=150,
            duty_start_time=time(7, 30),
            duty_end_time=time(16, 30),
            is_active=True,
        )

    # ------------------------------------------------------------------
    # 1. Notifications Center & Mark-Seen Safety
    # ------------------------------------------------------------------
    def test_notifications_endpoint_wording_event_label_inactive_sardo_and_mark_seen(self):
        today = timezone.localdate()
        SchoolHoliday.objects.create(
            holiday_date=today,
            holiday_type="EVENT",
            title="Brigada Eskwela Kickoff",
        )
        # Create an EXPIRED_EXIT_PASS incident for adviser_teacher
        LoafingIncident.objects.create(
            teacher=self.adviser_teacher,
            incident_type="EXPIRED_EXIT_PASS",
            status="OPEN",
            remarks="Teacher exit pass overdue by 25 mins.",
        )
        # Create an inactive student with 5 absences — must NOT trigger SARDO alert
        inactive_student = Student.objects.create(
            lrn="127999000099",
            first_name="Retired",
            last_name="Learner",
            gender="M",
            birth_date=date(2013, 1, 1),
            is_active=False,
        )
        inactive_enr = Enrollment.objects.create(
            student=inactive_student, section=self.sec_a, status="ENROLLED"
        )
        period = ClassPeriod.objects.create(
            section=self.sec_a,
            subject=self.subj_math,
            teacher=self.adviser_teacher,
            day_of_week="ALL_WEEKDAYS",
            start_time=time(8, 0),
            end_time=time(9, 0),
        )
        for offset in range(1, 6):
            ClassAttendance.objects.create(
                enrollment=inactive_enr,
                class_period=period,
                attendance_date=today - timedelta(days=offset),
                status="ABSENT",
            )

        # Leader view of notifications
        self.client.force_authenticate(user=self.principal_user)
        res = self.client.get("/api/v1/accounts/notifications/")
        self.assertEqual(res.status_code, 200)
        data = res.json()
        self.assertTrue(data["ok"])
        items = data["items"]

        # EXPIRED_EXIT_PASS wording must reference exit pass (not cutting/outside boundary)
        geo_items = [it for it in items if it["category"] == "geofence"]
        self.assertTrue(geo_items)
        self.assertIn("exit pass", geo_items[0]["title"].lower() + " " + geo_items[0]["message"].lower())
        self.assertNotIn("cutting class", geo_items[0]["message"].lower())

        # EVENT holiday label must say School Event
        dash_items = [it for it in items if it["category"] == "dashboard"]
        self.assertTrue(dash_items)
        self.assertIn("School Event", dash_items[0]["title"])

        # Inactive student must be excluded from SARDO notifications
        sardo_items = [it for it in items if it["category"] == "impact"]
        self.assertEqual(sardo_items, [])

        # Unrecognized category in mark-seen must NOT wipe existing badges
        before_total = data["total_unread"]
        self.assertGreater(before_total, 0)
        res_unknown = self.client.post(
            "/api/v1/accounts/notifications/mark-seen/",
            {"category": "students"},
            format="json",
        )
        self.assertEqual(res_unknown.status_code, 200)
        self.assertEqual(res_unknown.json()["total_unread"], before_total)
        self.assertEqual(UserNotificationReadState.objects.filter(user=self.principal_user).count(), 0)

        # Valid category marks only that category seen
        res_geo = self.client.post(
            "/api/v1/accounts/notifications/mark-seen/",
            {"category": "geofence"},
            format="json",
        )
        self.assertEqual(res_geo.status_code, 200)
        self.assertNotIn("geofence", res_geo.json()["badges"])
        self.assertGreater(res_geo.json()["total_unread"], 0)

        # "all" clears every category
        res_all = self.client.post(
            "/api/v1/accounts/notifications/mark-seen/",
            {"category": "all"},
            format="json",
        )
        self.assertEqual(res_all.status_code, 200)
        self.assertEqual(res_all.json()["total_unread"], 0)

        # Non-leader teacher also gets accurate EXPIRED_EXIT_PASS wording
        self.client.force_authenticate(user=self.adviser_user)
        res_teacher = self.client.get("/api/v1/accounts/notifications/")
        self.assertEqual(res_teacher.status_code, 200)
        t_geo = [it for it in res_teacher.json()["items"] if it["category"] == "geofence"]
        self.assertTrue(t_geo)
        self.assertIn("exit pass", t_geo[0]["title"].lower() + " " + t_geo[0]["message"].lower())

    # ------------------------------------------------------------------
    # 2. Accounts: Non-object JSON guard & TeacherProfile aggregates
    # ------------------------------------------------------------------
    def test_current_user_put_rejects_non_object_json_with_400(self):
        self.client.force_authenticate(user=self.adviser_user)
        res = self.client.put("/api/v1/accounts/me/", ["not", "an", "object"], format="json")
        self.assertEqual(res.status_code, 400)

    def test_teacher_profile_list_aggregates_computed_before_status_filter(self):
        inactive_user = User.objects.create_user(
            username="bf_inactive_teacher",
            password="StrongPassword2026!",
            first_name="Former",
            last_name="Teacher",
            is_active=False,
        )
        UserProfile.objects.create(user=inactive_user, role="TEACHER")
        TeacherProfile.objects.create(
            user=inactive_user,
            employee_id="EMP-BF-099",
            department=self.dept_math,
            position=self.pos_teacher,
            bound_device_id="",
        )
        self.adviser_teacher.bound_device_id = "DEV-BOUND-001"
        self.adviser_teacher.save(update_fields=["bound_device_id"])

        self.client.force_authenticate(user=self.admin_user)
        res = self.client.get("/api/v1/accounts/teachers/", {"status": "INACTIVE"})
        self.assertEqual(res.status_code, 200)
        body = res.json()
        self.assertEqual(body["count"], 1)
        self.assertGreaterEqual(body["total_unfiltered_count"], 6)
        self.assertGreaterEqual(body["active_count"], 5)
        self.assertGreaterEqual(body["bound_count"], 1)

    # ------------------------------------------------------------------
    # 3. Students RBAC Bypass, Oversized Int Guard, & Active SY Detail Scope
    # ------------------------------------------------------------------
    def test_adviser_cannot_bypass_section_rbac_with_signed_or_float_ids(self):
        self.client.force_authenticate(user=self.adviser_user)

        for bad_sec in (f"+{self.sec_b.id}", f"{self.sec_b.id}.0", "not-an-id"):
            res = self.client.patch(
                f"/api/v1/students/{self.student_a.id}/",
                {"section_id": bad_sec},
                format="json",
            )
            self.assertEqual(res.status_code, 403, f"Expected 403 for section_id={bad_sec!r}, got {res.status_code}")

            res_enr = self.client.patch(
                f"/api/v1/students/enrollments/{self.enrollment_a.id}/",
                {"section": bad_sec},
                format="json",
            )
            self.assertEqual(res_enr.status_code, 403, f"Expected 403 for enrollment section={bad_sec!r}")

    def test_students_oversized_integer_query_param_never_500s(self):
        self.client.force_authenticate(user=self.admin_user)
        huge_digits = "9" * 4500
        res = self.client.get("/api/v1/students/", {"section_id": huge_digits})
        self.assertNotEqual(res.status_code, 500)
        self.assertIn(res.status_code, (200, 400))

    def test_former_school_year_adviser_cannot_retrieve_past_year_student(self):
        self.client.force_authenticate(user=self.adviser_user)
        res = self.client.get(f"/api/v1/students/{self.student_prev.id}/")
        self.assertEqual(res.status_code, 404)

    # ------------------------------------------------------------------
    # 4. School Setup: SHS Stage Auto-Derive & Semester-Aware Sync
    # ------------------------------------------------------------------
    def test_grade_level_auto_derives_shs_stage_for_grade_12(self):
        self.client.force_authenticate(user=self.admin_user)
        res = self.client.post(
            "/api/v1/school/grade-levels/",
            {"level_number": 12, "code": "G12-AUTO", "name": "Grade 12"},
            format="json",
        )
        self.assertEqual(res.status_code, 201, res.json())
        self.assertEqual(res.json()["stage"], "SHS")

    def test_sync_uniform_subjects_respects_section_term_semester(self):
        subj_shs = Subject.objects.create(code="ORALCOM11", title="Oral Communication", grade_level=self.grade11)
        sec_sem1 = Section.objects.create(
            school_year=self.active_sy,
            grade_level=self.grade11,
            name="STEM-A",
            adviser=self.adviser_teacher,
            room_name="BF Room 101",
            term_semester="SEM_1",
            is_active=True,
        )
        sec_sem2 = Section.objects.create(
            school_year=self.active_sy,
            grade_level=self.grade11,
            name="STEM-B",
            adviser=self.dept_head,
            room_name="BF Room 101",
            term_semester="SEM_2",
            is_active=True,
        )
        sync_uniform_subjects_for_section(sec_sem1)
        sync_uniform_subjects_for_section(sec_sem2)

        p1 = ClassPeriod.objects.get(section=sec_sem1, subject=subj_shs)
        p2 = ClassPeriod.objects.get(section=sec_sem2, subject=subj_shs)
        self.assertEqual(p1.term_semester, "SEM_1")
        self.assertEqual(p2.term_semester, "SEM_2")
        # Both non-overlapping semesters can share the same starting room & slot
        self.assertEqual(p1.start_time, p2.start_time)

    # ------------------------------------------------------------------
    # 5. Common Signed Media URLs (Percent-Encoded Filenames & External Pass-Through)
    # ------------------------------------------------------------------
    def test_signed_media_url_handles_percent_encoded_filenames_and_external_urls(self):
        external = "https://cdn.example.org/photos/teacher.png"
        self.assertEqual(build_media_url(external), external)

        signed_url = build_media_url("/media/teachers/maria santos 2026.png")
        sig_token = parse_qs(urlsplit(signed_url).query).get("sig", [""])[0]
        self.assertTrue(sig_token)
        self.assertTrue(verify_media_signature("teachers/maria santos 2026.png", sig_token))

        # Percent-encoded input URL should normalize and sign cleanly
        signed_encoded = build_media_url("/media/teachers/maria%20santos%202026.png")
        sig_token_2 = parse_qs(urlsplit(signed_encoded).query).get("sig", [""])[0]
        self.assertTrue(sig_token_2)
        self.assertTrue(verify_media_signature("teachers/maria santos 2026.png", sig_token_2))

    # ------------------------------------------------------------------
    # 6. Reports: DTR Self-Excuse/Self-Approve/Post-Approval Lock, AuditLog RBAC, Print Pack
    # ------------------------------------------------------------------
    def test_dtr_self_governance_expired_exit_pass_excuse_and_approved_lock(self):
        today = timezone.localdate()
        # Give principal and dept_head open EXPIRED_EXIT_PASS incidents today
        principal_inc = LoafingIncident.objects.create(
            teacher=self.principal_teacher,
            incident_type="EXPIRED_EXIT_PASS",
            status="OPEN",
            remarks="Principal locator slip overdue.",
        )
        own_inc = LoafingIncident.objects.create(
            teacher=self.dept_head,
            incident_type="EXPIRED_EXIT_PASS",
            status="OPEN",
            remarks="Locator slip overdue.",
        )
        # Non-superuser DEPT_HEAD viewing own DTR must NOT see self-approval or self-excuse permissions
        self.client.force_authenticate(user=self.dept_head_user)
        res_get = self.client.get("/api/v1/reports/dtr/", {"month": today.month, "year": today.year})
        self.assertEqual(res_get.status_code, 200)
        body = res_get.json()
        self.assertFalse(body["can_approve_dept"])
        self.assertFalse(body["can_clear_loafing"])

        # Non-superuser PRINCIPAL viewing own DTR also must NOT see self-approval or self-excuse
        self.client.force_authenticate(user=self.principal_user)
        res_prin_own = self.client.get("/api/v1/reports/dtr/", {"month": today.month, "year": today.year})
        self.assertEqual(res_prin_own.status_code, 200)
        self.assertFalse(res_prin_own.json()["can_approve_dept"])
        self.assertFalse(res_prin_own.json()["can_clear_loafing"])

        # Non-superuser PRINCIPAL attempting to self-excuse via EXCUSE_LOAFING returns 403 SELF_RESOLUTION_FORBIDDEN
        res_self_excuse = self.client.post(
            f"/api/v1/reports/dtr/{self.principal_teacher.id}/",
            {
                "action": "EXCUSE_LOAFING",
                "teacher_id": self.principal_teacher.id,
                "date_str": today.isoformat(),
                "remarks": "Self pardon attempt",
            },
            format="json",
        )
        self.assertEqual(res_self_excuse.status_code, 403)
        self.assertEqual(res_self_excuse.json().get("error_code"), "SELF_RESOLUTION_FORBIDDEN")
        principal_inc.refresh_from_db()
        self.assertEqual(principal_inc.status, "OPEN")

        # Principal can excuse dept_head's EXPIRED_EXIT_PASS incident via DTR EXCUSE_LOAFING
        res_pardon = self.client.post(
            f"/api/v1/reports/dtr/{self.dept_head.id}/",
            {
                "action": "EXCUSE_LOAFING",
                "teacher_id": self.dept_head.id,
                "date_str": today.isoformat(),
                "remarks": "Approved Division Office delay",
            },
            format="json",
        )
        self.assertEqual(res_pardon.status_code, 200)
        own_inc.refresh_from_db()
        self.assertEqual(own_inc.status, "EXCUSED")

        # Approve dept_head's DTR by principal
        res_approve = self.client.post(
            f"/api/v1/reports/dtr/{self.dept_head.id}/",
            {
                "action": "APPROVE_DEPT_HEAD",
                "teacher_id": self.dept_head.id,
                "month": today.month,
                "year": today.year,
            },
            format="json",
        )
        self.assertEqual(res_approve.status_code, 200)

        # Once approved, non-superuser DEPT_HEAD cannot modify via SUBMIT_DTR
        self.client.force_authenticate(user=self.dept_head_user)
        res_resubmit = self.client.post(
            f"/api/v1/reports/dtr/{self.dept_head.id}/",
            {
                "action": "SUBMIT_DTR",
                "teacher_id": self.dept_head.id,
                "month": today.month,
                "year": today.year,
                "regular_days_hours": "9:00 AM - 3:00 PM",
            },
            format="json",
        )
        self.assertEqual(res_resubmit.status_code, 400)

    def test_audit_log_views_restricted_to_admin_and_principal_and_nonteaching_print_pack_blocked(self):
        AuditLog.objects.create(
            performed_by=self.admin_user,
            action="UPDATE",
            table_name="campus_boundaries",
            record_id=self.boundary.id,
            new_data={"radius_meters": 150},
        )
        AuditLog.objects.create(
            performed_by=self.admin_user,
            action="EXPORT",
            table_name="deped_reports",
            record_id=self.sec_a.id,
            new_data={"report_name": "SF1"},
        )

        # DEPT_HEAD only sees their own report audit logs (never admin's)
        self.client.force_authenticate(user=self.dept_head_user)
        res_dh = self.client.get("/api/v1/reports/audit-logs/")
        self.assertEqual(res_dh.status_code, 200)
        self.assertEqual(res_dh.json().get("count"), 0)

        # DEPT_HEAD campus/audit excludes system AuditLog rows
        res_campus_audit = self.client.get("/api/v1/campus/audit/")
        self.assertEqual(res_campus_audit.status_code, 200)
        audit_records = res_campus_audit.json().get("records", [])
        self.assertFalse(any(str(r.get("id", "")).startswith("audit_") for r in audit_records))

        # PRINCIPAL can view school-wide /api/v1/reports/audit-logs/
        self.client.force_authenticate(user=self.principal_user)
        res_prin = self.client.get("/api/v1/reports/audit-logs/")
        self.assertEqual(res_prin.status_code, 200)
        self.assertGreaterEqual(res_prin.json().get("count", 0), 1)

        # Non-teaching staff blocked from CLASS_SCHEDULE print pack
        self.client.force_authenticate(user=self.nonteaching_user)
        res_pack = self.client.post(
            "/api/v1/reports/print-pack/",
            {"pack_type": "CLASS_SCHEDULE", "scope": "ALL", "export_format": "json"},
            format="json",
        )
        self.assertEqual(res_pack.status_code, 403)

    # ------------------------------------------------------------------
    # 7. Campus GPS Freshness, Future Manual Time Log, & Boundary Update
    # ------------------------------------------------------------------
    def test_offline_queue_ping_rejects_backdated_recorded_at_even_with_fresh_gps_timestamp(self):
        self.adviser_teacher.bound_device_id = "DEV-PING-TEST-01"
        self.adviser_teacher.save(update_fields=["bound_device_id"])
        now_dt = timezone.now()
        stale_recorded_at = (now_dt - timedelta(hours=26)).isoformat()

        self.client.force_authenticate(user=self.adviser_user)
        res = self.client.post(
            "/api/v1/campus/ping/",
            {
                "latitude": 8.4800,
                "longitude": 124.6500,
                "accuracy_meters": 10.0,
                "device_id": "DEV-PING-TEST-01",
                "ping_source": "OFFLINE_QUEUE",
                "gps_timestamp_ms": int(now_dt.timestamp() * 1000),
                "recorded_at": stale_recorded_at,
            },
            format="json",
        )
        self.assertEqual(res.status_code, 400)
        self.assertEqual(res.json().get("error_code"), "STALE_GPS_FIX")

    def test_manual_time_log_rejects_future_time_on_today(self):
        # Fix local time to 09:00 AM Manila so 16:00 is strictly in the future
        local_tz = timezone.get_current_timezone()
        fixed_now = timezone.make_aware(datetime(2026, 12, 9, 9, 0, 0), local_tz)

        self.client.force_authenticate(user=self.adviser_user)
        with patch("apps.campus.services.timezone.now", return_value=fixed_now), patch(
            "apps.campus.services.timezone.localdate", return_value=date(2026, 12, 9)
        ):
            res = self.client.post(
                "/api/v1/campus/manual-time-logs/",
                {
                    "attendance_date": "2026-12-09",
                    "time_in": "08:00",
                    "time_out": "16:00",
                    "reason": "Testing future time out guard on today",
                },
                format="json",
            )
        self.assertEqual(res.status_code, 400)
        self.assertEqual(res.json().get("error_code"), "INVALID_TIME_FUTURE")

    def test_boundary_update_validates_against_target_named_boundary_duty_hours(self):
        other = CampusBoundary.objects.create(
            campus_name="Annex Campus",
            center_latitude=8.4900,
            center_longitude=124.6600,
            radius_meters=120,
            duty_start_time=time(10, 0),
            duty_end_time=time(18, 0),
            is_active=False,
        )
        self.client.force_authenticate(user=self.admin_user)
        # Updating Annex Campus's duty_end_time to 09:00 must fail against Annex Campus's 10:00 start (not active 07:30)
        res = self.client.put(
            "/api/v1/campus/boundary/",
            {
                "campus_name": other.campus_name,
                "latitude": 8.4900,
                "longitude": 124.6600,
                "radius_meters": 120,
                "duty_end_time": "09:00",
            },
            format="json",
        )
        self.assertEqual(res.status_code, 400)

    # ------------------------------------------------------------------
    # 8. Attendance: Exit Pass Scope/Self-Approval/Auto-Resolve, Scan UUID, Matrix Grace
    # ------------------------------------------------------------------
    def test_exit_pass_student_scope_validation_self_approval_block_and_expired_auto_resolve(self):
        self.client.force_authenticate(user=self.dept_head_user)

        # STUDENT pass without enrollment/student_id must be rejected (400), never silently turned into TEACHER pass
        res_bad = self.client.post(
            "/api/v1/attendance/exit-passes/",
            {
                "pass_scope": "STUDENT",
                "reason": "Clinic Visit",
                "expected_return_at": (timezone.now() + timedelta(hours=1)).isoformat(),
            },
            format="json",
        )
        self.assertEqual(res_bad.status_code, 400)

        # Non-superuser DEPT_HEAD creating own TEACHER locator slip -> pending (is_approved=False)
        res_create = self.client.post(
            "/api/v1/attendance/exit-passes/",
            {
                "pass_scope": "TEACHER",
                "reason": "Division Office Meeting",
                "destination": "DepEd Division Office",
                "expected_return_at": (timezone.now() + timedelta(hours=2)).isoformat(),
            },
            format="json",
        )
        self.assertEqual(res_create.status_code, 201, res_create.json())
        pass_id = res_create.json()["id"]
        self.assertFalse(res_create.json()["is_approved"])

        # Self-approval must return 403 SELF_APPROVAL_FORBIDDEN
        res_self_app = self.client.post(
            f"/api/v1/attendance/exit-passes/{pass_id}/approve/",
            {},
            format="json",
        )
        self.assertEqual(res_self_app.status_code, 403)
        self.assertEqual(res_self_app.json().get("error_code"), "SELF_APPROVAL_FORBIDDEN")

        # Principal approves, then simulate an open EXPIRED_EXIT_PASS incident linked to this pass
        self.client.force_authenticate(user=self.principal_user)
        res_app = self.client.post(
            f"/api/v1/attendance/exit-passes/{pass_id}/approve/",
            {},
            format="json",
        )
        self.assertEqual(res_app.status_code, 200)
        ep = ExitPass.objects.get(pk=pass_id)
        inc = LoafingIncident.objects.create(
            teacher=self.dept_head,
            exit_pass=ep,
            incident_type="EXPIRED_EXIT_PASS",
            status="OPEN",
            remarks="Overdue return",
        )

        # Marking RETURN auto-resolves the open EXPIRED_EXIT_PASS incident
        res_ret = self.client.post(
            f"/api/v1/attendance/exit-passes/{pass_id}/mark-returned/",
            {},
            format="json",
        )
        self.assertEqual(res_ret.status_code, 200)
        inc.refresh_from_db()
        self.assertEqual(inc.status, "RETURNED")

    def test_reused_client_scan_uuid_for_different_period_is_rejected_and_preserves_cutting_alert(self):
        today = timezone.localdate()
        period1 = ClassPeriod.objects.create(
            section=self.sec_a,
            subject=self.subj_math,
            teacher=self.adviser_teacher,
            day_of_week="ALL_WEEKDAYS",
            start_time=time(8, 0),
            end_time=time(9, 0),
        )
        period2 = ClassPeriod.objects.create(
            section=self.sec_a,
            subject=self.subj_eng,
            teacher=self.adviser_teacher,
            day_of_week="ALL_WEEKDAYS",
            start_time=time(9, 0),
            end_time=time(10, 0),
        )
        cutting_inc = LoafingIncident.objects.create(
            enrollment=self.enrollment_a,
            class_period=period2,
            incident_type="STUDENT_CUTTING_CLASS",
            status="OPEN",
            remarks="Missing Period 2",
        )

        qr_token = sign_student_qr(self.student_a.lrn, self.student_a.qr_token)
        shared_uuid = str(uuid.uuid4())
        self.client.force_authenticate(user=self.adviser_user)

        # First scan succeeds for Period 1
        res1 = self.client.post(
            "/api/v1/attendance/scan/",
            {
                "qr_token": qr_token,
                "period_id": period1.id,
                "client_scan_uuid": shared_uuid,
            },
            format="json",
        )
        self.assertIn(res1.status_code, (200, 201), res1.json())

        # Reusing the exact same UUID for Period 2 must return 409 Conflict and NOT clear Period 2's cutting alert
        res2 = self.client.post(
            "/api/v1/attendance/scan/",
            {
                "qr_token": qr_token,
                "period_id": period2.id,
                "client_scan_uuid": shared_uuid,
            },
            format="json",
        )
        self.assertEqual(res2.status_code, 409)
        cutting_inc.refresh_from_db()
        self.assertEqual(cutting_inc.status, "OPEN")

        # Offline sync with the same reused UUID for Period 2 must also reject and preserve cutting alert
        res_sync = self.client.post(
            "/api/v1/attendance/offline-sync/",
            {
                "scans": [
                    {
                        "qr_token": qr_token,
                        "period_id": period2.id,
                        "client_scan_uuid": shared_uuid,
                        "scanned_at": timezone.now().isoformat(),
                    }
                ]
            },
            format="json",
        )
        self.assertEqual(res_sync.status_code, 200)
        self.assertEqual(res_sync.json().get("rejected_count"), 1)
        cutting_inc.refresh_from_db()
        self.assertEqual(cutting_inc.status, "OPEN")

    def test_adviser_matrix_respects_15_minute_grace_window_before_cutting(self):
        # Wednesday 2026-12-09 (weekday)
        local_tz = timezone.get_current_timezone()
        period1 = ClassPeriod.objects.create(
            section=self.sec_a,
            subject=self.subj_math,
            teacher=self.adviser_teacher,
            day_of_week="ALL_WEEKDAYS",
            start_time=time(8, 0),
            end_time=time(9, 0),
        )
        period2 = ClassPeriod.objects.create(
            section=self.sec_a,
            subject=self.subj_eng,
            teacher=self.adviser_teacher,
            day_of_week="ALL_WEEKDAYS",
            start_time=time(9, 0),
            end_time=time(10, 0),
        )
        # Student attended Period 1
        ClassAttendance.objects.create(
            enrollment=self.enrollment_a,
            class_period=period1,
            attendance_date=date(2026, 12, 9),
            status="PRESENT",
            scanned_at=timezone.make_aware(datetime(2026, 12, 9, 8, 2, 0), local_tz),
        )

        # At 9:05 AM (only 5 mins into Period 2, inside 15-min grace): must NOT be CUTTING
        now_in_grace = timezone.make_aware(datetime(2026, 12, 9, 9, 5, 0), local_tz)
        with patch("apps.attendance.selectors.timezone.now", return_value=now_in_grace), patch(
            "apps.attendance.selectors.timezone.localdate", return_value=date(2026, 12, 9)
        ):
            cache.clear()
            data_grace = get_adviser_matrix(user=self.adviser_user, section_id=self.sec_a.id)
        row_grace = data_grace["matrix"][0]
        p2_grace = next(c for c in row_grace["subjects"] if c["schedule_id"] == period2.id)
        self.assertEqual(p2_grace["status"], "UNSCANNED")
        self.assertEqual(row_grace["cutting_count"], 0)

        # At 9:20 AM (20 mins into Period 2, past 15-min grace): MUST be flagged CUTTING
        now_after_grace = timezone.make_aware(datetime(2026, 12, 9, 9, 20, 0), local_tz)
        with patch("apps.attendance.selectors.timezone.now", return_value=now_after_grace), patch(
            "apps.attendance.selectors.timezone.localdate", return_value=date(2026, 12, 9)
        ):
            cache.clear()
            data_after = get_adviser_matrix(user=self.adviser_user, section_id=self.sec_a.id)
        row_after = data_after["matrix"][0]
        p2_after = next(c for c in row_after["subjects"] if c["schedule_id"] == period2.id)
        self.assertEqual(p2_after["status"], "CUTTING")
        self.assertEqual(row_after["cutting_count"], 1)

    # ------------------------------------------------------------------
    # 9. Defense-Readiness Deep Audit Regressions
    # ------------------------------------------------------------------
    def test_offline_sync_invalid_calendar_timestamp_rejects_item_without_500(self):
        period = ClassPeriod.objects.create(
            section=self.sec_a,
            subject=self.subj_math,
            teacher=self.adviser_teacher,
            day_of_week="ALL_WEEKDAYS",
            start_time=time(7, 30),
            end_time=time(8, 30),
        )
        qr_token = sign_student_qr(self.student_a.lrn, self.student_a.qr_token)
        self.client.force_authenticate(user=self.adviser_user)
        res = self.client.post(
            "/api/v1/attendance/offline-sync/",
            {
                "scans": [
                    {
                        "client_event_id": str(uuid.uuid4()),
                        "qr_token": qr_token,
                        "period_id": period.id,
                        "scanned_at": "2026-02-30T08:00:00Z",
                    },
                    {
                        "client_event_id": str(uuid.uuid4()),
                        "qr_token": qr_token,
                        "period_id": period.id,
                        "scanned_at": timezone.now().isoformat(),
                    },
                ]
            },
            format="json",
        )
        self.assertEqual(res.status_code, 200, res.content)
        body = res.json()
        self.assertEqual(body["rejected_count"], 1)
        self.assertEqual(body["synced_count"], 1)

    def test_time_utils_and_audit_log_date_filter_handle_invalid_dates_without_500(self):
        self.assertIsNone(parse_local_date_bounds("2026-02-30"))
        self.assertIsNone(parse_local_date_bounds("9999-12-31"))
        self.assertEqual(format_time_12h("25:00:00", fallback="—"), "—")
        self.assertEqual(format_datetime_12h("2026-02-30T08:00:00Z", fallback="—"), "—")

        self.client.force_authenticate(user=self.admin_user)
        res = self.client.get("/api/v1/accounts/audit-logs/?date=2026-02-30")
        self.assertEqual(res.status_code, 200)
        self.assertEqual(res.json().get("count"), 0)

    def test_security_headers_no_store_on_auth_and_profile_endpoints(self):
        self.client.force_authenticate(user=self.adviser_user)
        prof_res = self.client.get("/api/v1/accounts/profile/")
        self.assertEqual(prof_res.status_code, 200)
        self.assertIn("no-store", prof_res.headers.get("Cache-Control", ""))

        refresh_res = self.client.post("/api/v1/accounts/token/refresh/", {}, format="json")
        self.assertIn("no-store", refresh_res.headers.get("Cache-Control", ""))

    def test_exit_pass_patch_blocks_leader_self_approval_bypass_and_returned_edit(self):
        self.client.force_authenticate(user=self.dept_head_user)
        valid_until = (timezone.now() + timedelta(hours=3)).isoformat()
        create_res = self.client.post(
            "/api/v1/attendance/exit-passes/",
            {
                "pass_scope": "TEACHER",
                "teacher": self.adviser_teacher.id,
                "pass_type": "Official Travel Order",
                "destination": "Division Office",
                "reason": "Submit SF4 forms",
                "valid_until": valid_until,
            },
            format="json",
        )
        self.assertEqual(create_res.status_code, 201, create_res.content)
        pass_id = create_res.json()["id"]
        self.assertTrue(create_res.json()["is_approved"])

        # Non-superuser leader cannot reassign an approved slip to themselves
        hijack_res = self.client.patch(
            f"/api/v1/attendance/exit-passes/{pass_id}/",
            {"teacher": self.dept_head.id},
            format="json",
        )
        self.assertEqual(hijack_res.status_code, 403, hijack_res.content)

        # Returned exit passes cannot be edited even by a leader
        ret_res = self.client.post(f"/api/v1/attendance/exit-passes/{pass_id}/mark-returned/")
        self.assertEqual(ret_res.status_code, 200)
        edit_returned = self.client.patch(
            f"/api/v1/attendance/exit-passes/{pass_id}/",
            {"reason": "Tampered historical reason"},
            format="json",
        )
        self.assertEqual(edit_returned.status_code, 400, edit_returned.content)

    def test_adviser_matrix_two_students_respects_grace_window_when_peer_already_scanned(self):
        local_tz = timezone.get_current_timezone()
        student_b = Student.objects.create(
            lrn="127999000099",
            first_name="Paolo",
            last_name="Reyes",
            gender="M",
            birth_date=date(2013, 6, 15),
            is_active=True,
        )
        enr_b = Enrollment.objects.create(student=student_b, section=self.sec_a, status="ENROLLED")
        period1 = ClassPeriod.objects.create(
            section=self.sec_a,
            subject=self.subj_math,
            teacher=self.adviser_teacher,
            day_of_week="ALL_WEEKDAYS",
            start_time=time(8, 0),
            end_time=time(9, 0),
        )
        period2 = ClassPeriod.objects.create(
            section=self.sec_a,
            subject=self.subj_eng,
            teacher=self.adviser_teacher,
            day_of_week="ALL_WEEKDAYS",
            start_time=time(9, 0),
            end_time=time(10, 0),
        )
        # Both students attend Period 1; student_a scans Period 2 early at 9:01 AM
        for enr in (self.enrollment_a, enr_b):
            ClassAttendance.objects.create(
                enrollment=enr,
                class_period=period1,
                attendance_date=date(2026, 12, 9),
                status="PRESENT",
                scanned_at=timezone.make_aware(datetime(2026, 12, 9, 8, 2, 0), local_tz),
            )
        ClassAttendance.objects.create(
            enrollment=self.enrollment_a,
            class_period=period2,
            attendance_date=date(2026, 12, 9),
            status="PRESENT",
            scanned_at=timezone.make_aware(datetime(2026, 12, 9, 9, 1, 0), local_tz),
        )

        # At 9:05 AM (inside 15-min grace), student_b must still be UNSCANNED, NOT CUTTING
        now_in_grace = timezone.make_aware(datetime(2026, 12, 9, 9, 5, 0), local_tz)
        with patch("apps.attendance.selectors.timezone.now", return_value=now_in_grace), patch(
            "apps.attendance.selectors.timezone.localdate", return_value=date(2026, 12, 9)
        ):
            cache.clear()
            data = get_adviser_matrix(user=self.adviser_user, section_id=self.sec_a.id)
        row_b = next(r for r in data["matrix"] if r["enrollment_id"] == enr_b.id)
        p2_cell = next(c for c in row_b["subjects"] if c["schedule_id"] == period2.id)
        self.assertEqual(p2_cell["status"], "UNSCANNED")
        self.assertEqual(row_b["cutting_count"], 0)

    def test_attendance_views_reject_malformed_period_and_section_ids(self):
        qr_token = sign_student_qr(self.student_a.lrn, self.student_a.qr_token)
        self.client.force_authenticate(user=self.admin_user)

        scan_res = self.client.post(
            "/api/v1/attendance/scan/",
            {"qr_token": qr_token, "schedule_id": "invalid"},
            format="json",
        )
        self.assertEqual(scan_res.status_code, 400)

        audit_res = self.client.post(
            "/api/v1/attendance/loafing-audit/",
            {"section_id": "invalid"},
            format="json",
        )
        self.assertEqual(audit_res.status_code, 400)

        cls_res = self.client.get("/api/v1/attendance/class-list/?section_id=invalid")
        self.assertEqual(cls_res.status_code, 400)

    def test_offline_sync_and_manual_attendance_respect_weekday_on_fallback_period(self):
        local_tz = timezone.get_current_timezone()
        mwf_period = ClassPeriod.objects.create(
            section=self.sec_a,
            subject=self.subj_math,
            teacher=self.adviser_teacher,
            day_of_week="MWF",
            start_time=time(7, 30),
            end_time=time(8, 30),
        )
        tth_period = ClassPeriod.objects.create(
            section=self.sec_a,
            subject=self.subj_eng,
            teacher=self.adviser_teacher,
            day_of_week="TTH",
            start_time=time(8, 30),
            end_time=time(9, 30),
        )
        # Tuesday 2026-12-08 at 8:35 AM (on time for TTH 8:30 AM, would be LATE for MWF 7:30 AM)
        tuesday_dt = timezone.make_aware(datetime(2026, 12, 8, 8, 35, 0), local_tz)
        qr_token = sign_student_qr(self.student_a.lrn, self.student_a.qr_token)

        self.client.force_authenticate(user=self.adviser_user)
        with patch("apps.attendance.services.timezone.now", return_value=tuesday_dt):
            res = self.client.post(
                "/api/v1/attendance/offline-sync/",
                {
                    "scans": [
                        {
                            "client_event_id": str(uuid.uuid4()),
                            "qr_token": qr_token,
                            "scanned_at": tuesday_dt.isoformat(),
                        }
                    ]
                },
                format="json",
            )
        self.assertEqual(res.status_code, 200, res.content)
        self.assertEqual(res.json()["synced_count"], 1)
        saved = ClassAttendance.objects.get(enrollment=self.enrollment_a, attendance_date=date(2026, 12, 8))
        self.assertEqual(saved.class_period_id, tth_period.id)
        self.assertNotEqual(saved.class_period_id, mwf_period.id)
        self.assertEqual(saved.status, "PRESENT")

    def test_manual_time_log_safety_signal_lost_excuse_and_dtr_consistency(self):
        local_tz = timezone.get_current_timezone()
        # Pin to a deterministic weekday midday (Thu 2026-12-10 10:30 AM Manila) so the test
        # passes reliably regardless of wall-clock hour (e.g., past midnight) or weekend.
        today = date(2026, 12, 10)
        fixed_now = timezone.make_aware(datetime.combine(today, time(10, 30)), local_tz)
        with patch("django.utils.timezone.now", return_value=fixed_now):
            self.client.force_authenticate(user=self.adviser_user)

            # 1. Departure-only without prior Arrival is rejected with 400 MISSING_TIME_IN
            dep_only = self.client.post(
                "/api/v1/campus/manual-time-logs/",
                {
                    "attendance_date": str(today - timedelta(days=1)),
                    "time_out": "17:00",
                    "reason": "Phone ran out of battery before dismissal",
                },
                format="json",
            )
            self.assertEqual(dep_only.status_code, 400, dep_only.content)
            self.assertEqual(dep_only.json().get("error_code"), "MISSING_TIME_IN")

            # 2. Submit Arrival-only manual log for today and have Principal approve it
            # Also simulate an open TEACHER_SIGNAL_LOST alert earlier today
            open_sig = LoafingIncident.objects.create(
                incident_type="TEACHER_SIGNAL_LOST",
                status="OPEN",
                teacher=self.adviser_teacher,
                detected_at=fixed_now - timedelta(minutes=20),
                remarks="Phone battery died during class",
            )
            arr_res = self.client.post(
                "/api/v1/campus/manual-time-logs/",
                {
                    "attendance_date": str(today),
                    "time_in": "07:30",
                    "reason": "Phone died on arrival at school gate",
                },
                format="json",
            )
            self.assertEqual(arr_res.status_code, 201, arr_res.content)
            log_id = arr_res.json()["id"]

            self.client.force_authenticate(user=self.principal_user)
            app_res = self.client.post(
                f"/api/v1/campus/manual-time-logs/{log_id}/approve/",
                {"remarks": "Verified teacher present in classroom"},
                format="json",
            )
            self.assertEqual(app_res.status_code, 200, app_res.content)

            # Open signal-lost incident must now be EXCUSED so DTR clears the red violation mark
            open_sig.refresh_from_db()
            self.assertEqual(open_sig.status, "EXCUSED")

            # Silent-teacher audit during duty hours must NOT re-flag this approved manual-log teacher
            sig_audit = detect_silent_on_duty_teachers(now_override=fixed_now)
            self.assertEqual(sig_audit["created_signal_lost_incidents"], 0)

            # Emergency Roll Call must include the teacher who arrived via approved manual time log
            rc_res = self.client.get("/api/v1/campus/roll-call/")
            self.assertEqual(rc_res.status_code, 200)
            rc_teacher_ids = [t["teacher_id"] for t in rc_res.json().get("teachers", [])]
            self.assertIn(self.adviser_teacher.id, rc_teacher_ids)

            # 3. Non-superuser leader cannot reject their own pending manual time log
            self.client.force_authenticate(user=self.dept_head_user)
            own_log = self.client.post(
                "/api/v1/campus/manual-time-logs/",
                {
                    "attendance_date": str(today - timedelta(days=1)),
                    "time_in": "07:30",
                    "time_out": "16:30",
                    "reason": "Forgot phone during teacher workshop",
                },
                format="json",
            )
            self.assertEqual(own_log.status_code, 201, own_log.content)
            own_log_id = own_log.json()["id"]
            self_reject = self.client.post(
                f"/api/v1/campus/manual-time-logs/{own_log_id}/reject/",
                {"remarks": "Self reject attempt"},
                format="json",
            )
            self.assertEqual(self_reject.status_code, 403, self_reject.content)

    def test_weekend_rest_enabled_skips_silent_teacher_and_cutting_audits_on_saturday(self):
        SchoolSettings.objects.create(
            school_id="304999",
            school_name="Weekend Test High School",
            weekend_rest_enabled=True,
        )
        local_tz = timezone.get_current_timezone()
        # Saturday 2026-12-12 at 10:30 AM
        sat_date = date(2026, 12, 12)
        sat_now = timezone.make_aware(datetime(2026, 12, 12, 10, 30, 0), local_tz)
        TeacherDailyAttendance.objects.create(
            teacher=self.adviser_teacher,
            boundary=self.boundary,
            attendance_date=sat_date,
            time_in=timezone.make_aware(datetime(2026, 12, 12, 7, 30, 0), local_tz),
            face_verified_on_device=True,
            status="ON_TIME",
        )
        sig_res = detect_silent_on_duty_teachers(now_override=sat_now)
        self.assertEqual(sig_res["created_signal_lost_incidents"], 0)

        p1 = ClassPeriod.objects.create(
            section=self.sec_a,
            subject=self.subj_math,
            teacher=self.adviser_teacher,
            day_of_week="6",
            start_time=time(8, 0),
            end_time=time(9, 0),
        )
        ClassPeriod.objects.create(
            section=self.sec_a,
            subject=self.subj_eng,
            teacher=self.adviser_teacher,
            day_of_week="6",
            start_time=time(9, 0),
            end_time=time(10, 0),
        )
        ClassAttendance.objects.create(
            enrollment=self.enrollment_a,
            class_period=p1,
            attendance_date=sat_date,
            status="PRESENT",
            scanned_at=timezone.make_aware(datetime(2026, 12, 12, 8, 5, 0), local_tz),
        )
        with patch("apps.attendance.loafing_detector.timezone.now", return_value=sat_now):
            cut_res = detect_daily_student_cutting(target_date=sat_date)
        self.assertEqual(cut_res["created_cutting_incidents"], 0)

    def test_oversized_int_query_params_campus_audit_and_check_conflict_never_500(self):
        huge = "9" * 4500
        self.client.force_authenticate(user=self.admin_user)

        audit_res = self.client.get(f"/api/v1/campus/audit/?teacher_id={huge}")
        self.assertEqual(audit_res.status_code, 200)
        self.assertEqual(audit_res.json().get("count"), 0)

        conflict_res = self.client.get(
            f"/api/v1/school/check-conflict/?type=period&section_id={self.sec_a.id}&day_of_week={'1' * 4500}&start_time=08:00&end_time=09:00"
        )
        self.assertEqual(conflict_res.status_code, 200)

    def test_sf2_june_baseline_stays_constant_after_prior_month_dropouts_and_enrollment_patch_sets_status_date(self):
        # EnrollmentSerializer auto-populates and clears status_date on PATCH
        self.client.force_authenticate(user=self.admin_user)
        drop_patch = self.client.patch(
            f"/api/v1/students/enrollments/{self.enrollment_a.id}/",
            {"status": "DROPPED"},
            format="json",
        )
        self.assertEqual(drop_patch.status_code, 200, drop_patch.content)
        self.enrollment_a.refresh_from_db()
        self.assertIsNotNone(self.enrollment_a.status_date)

        reenroll_patch = self.client.patch(
            f"/api/v1/students/enrollments/{self.enrollment_a.id}/",
            {"status": "ENROLLED"},
            format="json",
        )
        self.assertEqual(reenroll_patch.status_code, 200)
        self.enrollment_a.refresh_from_db()
        self.assertIsNone(self.enrollment_a.status_date)

        # Two learners enrolled June 2, 2026; one drops out July 15, 2026
        self.enrollment_a.enrolled_date = date(2026, 6, 2)
        self.enrollment_a.save(update_fields=["enrolled_date"])
        dropped_stu = Student.objects.create(
            lrn="127999000088",
            first_name="Elena",
            last_name="Diaz",
            gender="F",
            birth_date=date(2013, 4, 10),
            is_active=True,
        )
        Enrollment.objects.create(
            student=dropped_stu,
            section=self.sec_a,
            status="DROPPED",
            enrolled_date=date(2026, 6, 2),
            status_date=date(2026, 7, 15),
        )

        sf2_aug = self.client.get(
            f"/api/v1/reports/sf2/{self.sec_a.id}/?month=August&year=2026"
        )
        self.assertEqual(sf2_aug.status_code, 200, sf2_aug.content)
        metrics = sf2_aug.json()["metrics"]
        self.assertEqual(metrics["enrolment_june"]["total"], 2)
        self.assertEqual(metrics["registered_end"]["total"], 1)
        self.assertEqual(metrics["percentage_enrolment"]["total"], 50.0)

    def test_dtr_submit_preserves_boundary_duty_hours_and_history_honors_approved_locator_pass(self):
        local_tz = timezone.get_current_timezone()
        # Submit DTR without passing regular_days_hours -> must preserve active boundary 7:30 AM - 4:30 PM
        self.client.force_authenticate(user=self.adviser_user)
        sub_res = self.client.post(
            f"/api/v1/reports/dtr/{self.adviser_teacher.id}/",
            {"action": "SUBMIT_DTR", "month": 12, "year": 2026},
            format="json",
        )
        self.assertEqual(sub_res.status_code, 200, sub_res.content)
        dtr_res = self.client.get(
            f"/api/v1/reports/dtr/{self.adviser_teacher.id}/?month=12&year=2026"
        )
        self.assertEqual(dtr_res.status_code, 200)
        self.assertIn("7:30 AM", dtr_res.json()["regular_days_hours"])
        self.assertIn("4:30 PM", dtr_res.json()["regular_days_hours"])

        # Teacher checks out at 2:00 PM with approved Official Locator Slip 2:00 PM - 5:00 PM -> NOT EARLY_OUT
        work_day = date(2026, 12, 9)  # Wednesday
        TeacherDailyAttendance.objects.create(
            teacher=self.adviser_teacher,
            boundary=self.boundary,
            attendance_date=work_day,
            time_in=timezone.make_aware(datetime(2026, 12, 9, 7, 30, 0), local_tz),
            time_out=timezone.make_aware(datetime(2026, 12, 9, 14, 0, 0), local_tz),
            status="ON_TIME",
        )
        ExitPass.objects.create(
            pass_scope="TEACHER",
            teacher=self.adviser_teacher,
            issued_by=self.principal_user,
            is_approved=True,
            approved_by=self.principal_user,
            approved_at=timezone.make_aware(datetime(2026, 12, 9, 13, 30, 0), local_tz),
            pass_type="Official Travel Order",
            destination="DepEd Division Office",
            reason="Submit monthly school forms",
            issued_at=timezone.make_aware(datetime(2026, 12, 9, 14, 0, 0), local_tz),
            valid_until=timezone.make_aware(datetime(2026, 12, 9, 17, 0, 0), local_tz),
        )
        hist_res = self.client.get("/api/v1/reports/my-attendance-history/?range=all")
        self.assertEqual(hist_res.status_code, 200, hist_res.content)
        row = next(r for r in hist_res.json()["records"] if r["date"] == "2026-12-09")
        self.assertEqual(row["status"], "PRESENT")
        self.assertFalse(row["is_early_out"])

    def test_impact_gender_parity_and_leader_dashboard_exclude_dropped_enrollments(self):
        today = timezone.localdate()
        # Female student active and present today; male student_a marked DROPPED after scanning
        female_stu = Student.objects.create(
            lrn="127999000077",
            first_name="Ana",
            last_name="Lopez",
            gender="F",
            birth_date=date(2013, 2, 10),
            is_active=True,
        )
        female_enr = Enrollment.objects.create(student=female_stu, section=self.sec_a, status="ENROLLED")
        DailyAttendance.objects.create(enrollment=female_enr, attendance_date=today, status="PRESENT")
        self.enrollment_a.status = "DROPPED"
        self.enrollment_a.status_date = today
        self.enrollment_a.save(update_fields=["status", "status_date"])
        DailyAttendance.objects.create(enrollment=self.enrollment_a, attendance_date=today, status="PRESENT")

        self.client.force_authenticate(user=self.admin_user)
        impact_res = self.client.get("/api/v1/reports/sdg-impact/")
        self.assertEqual(impact_res.status_code, 200, impact_res.content)
        inc_metrics = impact_res.json()["sdg_metrics"]["sdg_5_and_10_equality_and_inclusion"]
        self.assertEqual(inc_metrics["gender_parity_index"], 0.0)

        dash_res = self.client.get("/api/v1/reports/dashboard/")
        self.assertEqual(dash_res.status_code, 200, dash_res.content)
        self.assertEqual(dash_res.json()["students_present"], 1)

    def test_missing_media_file_on_disk_returns_null_instead_of_broken_404_url(self):
        now = timezone.now()
        ep = ExitPass.objects.create(
            pass_scope="STUDENT",
            enrollment=self.enrollment_a,
            issued_by=self.admin_user,
            is_approved=True,
            approved_by=self.admin_user,
            approved_at=now,
            pass_type="Clinic / Medical Clearance",
            destination="School Clinic",
            reason="Imported record whose attachment file is not on local disk",
            attachment="exit_passes/missing_fixture_file_does_not_exist.pdf",
            issued_at=now,
            valid_until=now + timedelta(hours=1),
        )
        self.client.force_authenticate(user=self.admin_user)
        res = self.client.get(f"/api/v1/attendance/exit-passes/{ep.id}/")
        self.assertEqual(res.status_code, 200, res.content)
        body = res.json()
        self.assertIsNone(body["attachment"])
        self.assertIsNone(body["attachment_url"])
