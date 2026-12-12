# AttendSure Backend - Phase 5 Hardening, Accuracy, Export & Query-Bound Regression Tests
# File: D:\AttendSure\backend\apps\accounts\test_phase5_hardening_and_accuracy.py

from datetime import date, datetime, time, timedelta
from decimal import Decimal
import uuid

from django.conf import settings
from django.contrib.auth import get_user_model
from django.core.cache import cache
from django.db import connection
from django.test import TestCase
from django.test.utils import CaptureQueriesContext
from django.utils import timezone
from rest_framework.test import APIClient

from apps.accounts.models import Department, PositionTitle, TeacherProfile, UserProfile
from apps.attendance.models import ClassAttendance, DailyAttendance, ExitPass
from apps.campus.models import CampusBoundary, TeacherDailyAttendance
from apps.school.models import ClassPeriod, GradeLevel, SchoolSettings, SchoolYear, Section, Subject
from apps.students.models import Enrollment, Student
from common.gps import calculate_distance_meters, verify_campus_gps
from common.qr_signer import sign_student_qr

User = get_user_model()


class Phase5HardeningAccuracyAndPerformanceTests(TestCase):
    def setUp(self):
        cache.clear()
        self.admin_user = User.objects.create_user(
            username="p5_admin",
            password="StrongPassword!2026",
            first_name="Alex",
            last_name="Admin",
            is_staff=True,
            is_superuser=True,
        )
        UserProfile.objects.update_or_create(user=self.admin_user, defaults={"role": "ADMIN"})

        self.dept = Department.objects.create(code="SCI_P5", name="Science P5")
        self.pos = PositionTitle.objects.create(title="Teacher III P5")
        self.teacher_user = User.objects.create_user(
            username="p5_teacher",
            password="StrongPassword!2026",
            first_name="Maria",
            last_name="Santos",
        )
        UserProfile.objects.update_or_create(user=self.teacher_user, defaults={"role": "TEACHER"})
        self.teacher = TeacherProfile.objects.create(
            user=self.teacher_user,
            employee_id="EMP-P5-001",
            department=self.dept,
            position=self.pos,
            can_handle_classes=True,
        )

        self.boundary = CampusBoundary.objects.create(
            campus_name="P5 Test Campus",
            center_latitude=Decimal("8.486266"),
            center_longitude=Decimal("124.656780"),
            radius_meters=100,
            loafing_grace_minutes=10,
            duty_start_time=time(7, 30),
            duty_end_time=time(17, 0),
            is_active=True,
        )
        self.sy = SchoolYear.objects.create(
            name="2026-2027",
            start_date=date(2026, 6, 1),
            end_date=date(2027, 4, 30),
            is_active=True,
        )
        SchoolSettings.objects.create(
            school_id="315410",
            school_name="Macasandig National High School",
            active_school_year=self.sy,
            campus_boundary=self.boundary,
        )
        self.gl = GradeLevel.objects.create(level_number=7, code="G7", name="Grade 7")
        self.sec = Section.objects.create(
            name="Newton",
            school_year=self.sy,
            grade_level=self.gl,
            adviser=self.teacher,
            room_name="Room 101",
            is_active=True,
        )
        self.subj_math = Subject.objects.create(code="MATH7", title="Mathematics 7", grade_level=self.gl)
        self.subj_sci = Subject.objects.create(code="SCI7", title="Science 7", grade_level=self.gl)
        self.period_1 = ClassPeriod.objects.create(
            section=self.sec,
            subject=self.subj_math,
            teacher=self.teacher,
            day_of_week="ALL_WEEKDAYS",
            start_time=time(8, 0),
            end_time=time(9, 0),
            is_active=True,
        )
        self.period_2 = ClassPeriod.objects.create(
            section=self.sec,
            subject=self.subj_sci,
            teacher=self.teacher,
            day_of_week="ALL_WEEKDAYS",
            start_time=time(9, 0),
            end_time=time(10, 0),
            is_active=True,
        )

        self.students = []
        self.enrollments = []
        for idx in range(1, 7):
            st = Student.objects.create(
                lrn=f"12790107{idx:04d}",
                first_name=f"Learner{idx}",
                last_name=f"Sample{idx}",
                gender="Male" if idx % 2 else "Female",
                birth_date=date(2013, 5, idx),
                is_active=True,
            )
            status_val = "TRANSFERRED_IN" if idx == 6 else "ENROLLED"
            enr = Enrollment.objects.create(student=st, section=self.sec, status=status_val)
            self.students.append(st)
            self.enrollments.append(enr)

    def _login(self, username: str, password: str = "StrongPassword!2026") -> dict:
        client = APIClient()
        res = client.post(
            "/api/v1/accounts/login/",
            {"username": username, "password": password},
            format="json",
        )
        self.assertEqual(res.status_code, 200)
        return res.data

    def test_persistent_refresh_window_and_single_device_logout_immediate_revocation(self):
        # 1. Persistent session refresh token window >= 30 days
        refresh_lifetime = settings.SIMPLE_JWT["REFRESH_TOKEN_LIFETIME"]
        self.assertGreaterEqual(refresh_lifetime, timedelta(days=30))

        # 2. Sign in on Device A and Device B
        session_a = self._login("p5_teacher")
        session_b = self._login("p5_teacher")

        client_a = APIClient()
        client_a.credentials(HTTP_AUTHORIZATION=f"Bearer {session_a['access']}")
        client_b = APIClient()
        client_b.credentials(HTTP_AUTHORIZATION=f"Bearer {session_b['access']}")

        self.assertEqual(client_a.get("/api/v1/accounts/me/").status_code, 200)
        self.assertEqual(client_b.get("/api/v1/accounts/me/").status_code, 200)

        # 3. Device A explicitly taps Logout -> BOTH Device A's refresh token AND access token revoke immediately
        logout_res = client_a.post(
            "/api/v1/accounts/logout/",
            {"refresh": session_a["refresh"]},
            format="json",
        )
        self.assertEqual(logout_res.status_code, 200)
        self.assertEqual(client_a.get("/api/v1/accounts/me/").status_code, 401)
        self.assertEqual(
            APIClient()
            .post("/api/v1/accounts/token/refresh/", {"refresh": session_a["refresh"]}, format="json")
            .status_code,
            401,
        )

        # 4. Device B stays logged in undisturbed
        self.assertEqual(client_b.get("/api/v1/accounts/me/").status_code, 200)

    def test_security_rbac_and_media_revocation_enforcement(self):
        anon = APIClient()
        self.assertEqual(anon.get("/api/v1/school/settings/").status_code, 401)
        self.assertEqual(anon.get("/api/v1/reports/system-status/").status_code, 401)
        self.assertEqual(anon.get("/media/students/private_photo.jpg").status_code, 401)

        teacher_session = self._login("p5_teacher")
        teacher_client = APIClient()
        teacher_client.credentials(HTTP_AUTHORIZATION=f"Bearer {teacher_session['access']}")

        # Regular teacher cannot query admin/leader system diagnostics or edit school/boundary settings
        self.assertEqual(teacher_client.get("/api/v1/reports/system-status/").status_code, 403)
        self.assertEqual(
            teacher_client.put(
                "/api/v1/campus/boundary/",
                {"center_latitude": 8.486, "center_longitude": 124.656, "radius_meters": 200},
                format="json",
            ).status_code,
            403,
        )
        self.assertEqual(
            teacher_client.put(
                "/api/v1/school/settings/",
                {"school_name": "Unauthorized Change"},
                format="json",
            ).status_code,
            403,
        )

        # After logout, teacher's revoked JWT cannot access protected /media/ either
        teacher_client.post("/api/v1/accounts/logout/", {"refresh": teacher_session["refresh"]}, format="json")
        self.assertEqual(teacher_client.get("/media/students/private_photo.jpg").status_code, 401)

    def test_geofence_haversine_and_35m_drift_buffer_accuracy(self):
        # Exact center distance = 0.0 m
        self.assertEqual(calculate_distance_meters(8.486266, 124.656780, 8.486266, 124.656780), 0.0)

        # ~125m north (~0.001124 deg lat): outside 100m raw radius, inside 100m + 35m capped buffer
        inside_with_buffer = verify_campus_gps(
            latitude=8.486266 + 0.001124,
            longitude=124.656780,
            campus_lat=8.486266,
            campus_lon=124.656780,
            radius_meters=100,
            accuracy_meters=40.0,
        )
        self.assertTrue(inside_with_buffer["is_valid"])
        self.assertEqual(inside_with_buffer["drift_buffer_meters"], 35.0)
        self.assertTrue(inside_with_buffer["is_inside"])

        # ~160m north (~0.00144 deg lat): beyond 100m + 35m even when accuracy is 100m (cap strictly at 35m!)
        outside_cap = verify_campus_gps(
            latitude=8.486266 + 0.00144,
            longitude=124.656780,
            campus_lat=8.486266,
            campus_lon=124.656780,
            radius_meters=100,
            accuracy_meters=100.0,
        )
        self.assertTrue(outside_cap["is_valid"])
        self.assertEqual(outside_cap["drift_buffer_meters"], 35.0)
        self.assertFalse(outside_cap["is_inside"])

        # Mock GPS rejected immediately
        mocked = verify_campus_gps(
            latitude=8.486266,
            longitude=124.656780,
            campus_lat=8.486266,
            campus_lon=124.656780,
            radius_meters=100,
            accuracy_meters=5.0,
            is_mock_location=True,
        )
        self.assertFalse(mocked["is_valid"])
        self.assertFalse(mocked["is_inside"])

    def test_qr_scan_offline_sync_idempotency_and_dashboard_agreement(self):
        teacher_session = self._login("p5_teacher")
        client = APIClient()
        client.credentials(HTTP_AUTHORIZATION=f"Bearer {teacher_session['access']}")

        # Tampered HMAC QR must be rejected
        bad_qr = client.post(
            "/api/v1/attendance/scan/",
            {"qr_text": f"ATTENDSURE:{self.students[0].lrn}:invalid_signature", "period_id": self.period_1.id},
            format="json",
        )
        self.assertIn(bad_qr.status_code, (400, 403, 404))

        # Valid signed QR for TRANSFERRED_IN student (#6) succeeds and duplicate scan never double-counts
        signed_qr = sign_student_qr(self.students[5].lrn, self.students[5].qr_token)
        scan_uuid = str(uuid.uuid4())
        first_scan = client.post(
            "/api/v1/attendance/scan/",
            {"qr_text": signed_qr, "period_id": self.period_1.id, "client_scan_uuid": scan_uuid},
            format="json",
        )
        self.assertEqual(first_scan.status_code, 201)
        self.assertFalse(first_scan.data["is_duplicate"])

        # Replaying the exact same scan via offline sync reports already_synced with zero duplicate rows
        sync_res = client.post(
            "/api/v1/attendance/offline-sync/",
            {
                "scans": [
                    {
                        "qr_token": signed_qr,
                        "period_id": self.period_1.id,
                        "client_event_id": scan_uuid,
                        "scanned_at": timezone.now().isoformat(),
                    }
                ]
            },
            format="json",
        )
        self.assertEqual(sync_res.status_code, 200)
        self.assertEqual(
            ClassAttendance.objects.filter(enrollment=self.enrollments[5], class_period=self.period_1).count(),
            1,
        )

        # Dashboard KPI matches database counts exactly
        admin_session = self._login("p5_admin")
        admin_client = APIClient()
        admin_client.credentials(HTTP_AUTHORIZATION=f"Bearer {admin_session['access']}")
        cache.clear()
        dash = admin_client.get("/api/v1/reports/dashboard/")
        self.assertEqual(dash.status_code, 200)
        self.assertEqual(dash.data["total_students"], 6)
        self.assertEqual(dash.data["students_present"], 1)
        self.assertEqual(dash.data["students_absent"], 5)
        self.assertEqual(dash.data["classroom_scans_today"], 1)

    def test_dtr_undertime_lunch_locator_deduction_and_strict_blank_total_on_incomplete_day(self):
        admin_session = self._login("p5_admin")
        admin_client = APIClient()
        admin_client.credentials(HTTP_AUTHORIZATION=f"Bearer {admin_session['access']}")

        tz = timezone.get_current_timezone()
        # Pick two guaranteed weekdays (Mon & Tue of Oct 2026: Oct 5 & Oct 6)
        day1 = date(2026, 10, 5)
        day2 = date(2026, 10, 6)

        # Day 1: Arrived 8:30 AM (60 min late after 7:30 AM) and left 4:00 PM (60 min early before 5:00 PM)
        # Approved teacher locator slip covers 4:00 PM - 5:00 PM, so only 60 min (1h 0m) undertime!
        TeacherDailyAttendance.objects.create(
            teacher=self.teacher,
            boundary=self.boundary,
            attendance_date=day1,
            time_in=timezone.make_aware(datetime.combine(day1, time(8, 30)), tz),
            time_out=timezone.make_aware(datetime.combine(day1, time(16, 0)), tz),
            status="LATE",
        )
        ExitPass.objects.create(
            pass_scope="TEACHER",
            teacher=self.teacher,
            reason="Division meeting",
            destination="DepEd Division Office",
            issued_by=self.admin_user,
            issued_at=timezone.make_aware(datetime.combine(day1, time(16, 0)), tz),
            valid_until=timezone.make_aware(datetime.combine(day1, time(17, 0)), tz),
            is_approved=True,
        )

        cache.clear()
        dtr_complete = admin_client.get(
            f"/api/v1/reports/dtr/{self.teacher.id}/",
            {"month": 10, "year": 2026},
        )
        self.assertEqual(dtr_complete.status_code, 200)
        self.assertTrue(dtr_complete.data["has_complete_totals"])
        self.assertEqual(dtr_complete.data["total_undertime_hours"], 1)
        self.assertEqual(dtr_complete.data["total_undertime_minutes"], 0)

        # Day 2: Incomplete log (Time In ONLY, no Time Out) -> CSC Form 48 totals MUST remain strictly blank!
        TeacherDailyAttendance.objects.create(
            teacher=self.teacher,
            boundary=self.boundary,
            attendance_date=day2,
            time_in=timezone.make_aware(datetime.combine(day2, time(7, 25)), tz),
            time_out=None,
            status="ON_TIME",
        )
        cache.clear()
        dtr_incomplete = admin_client.get(
            f"/api/v1/reports/dtr/{self.teacher.id}/",
            {"month": 10, "year": 2026},
        )
        self.assertEqual(dtr_incomplete.status_code, 200)
        self.assertFalse(dtr_incomplete.data["has_complete_totals"])
        self.assertEqual(dtr_incomplete.data["incomplete_days"], [6])
        self.assertEqual(dtr_incomplete.data["total_undertime_hours"], "")
        self.assertEqual(dtr_incomplete.data["total_undertime_minutes"], "")

    def test_direct_binary_exports_and_bounded_sql_query_counts(self):
        admin_session = self._login("p5_admin")
        admin_client = APIClient()
        admin_client.credentials(HTTP_AUTHORIZATION=f"Bearer {admin_session['access']}")

        # 1. Verify binary PDF, CSV, XLS, DOC, JSON downloads return valid bytes & Content-Disposition
        for fmt, expected_prefix in [
            ("pdf", b"%PDF-"),
            ("csv", b""),
            ("xls", b""),
            ("doc", b""),
            ("json", b"{"),
        ]:
            res = admin_client.get(
                "/api/v1/reports/export/",
                {"report_type": "sf1", "section_id": self.sec.id, "export_format": fmt},
            )
            self.assertEqual(res.status_code, 200, f"SF1 {fmt} export failed")
            self.assertIn("attachment; filename=", res.get("Content-Disposition", ""))
            self.assertGreater(len(res.content), 20)
            if expected_prefix:
                self.assertTrue(
                    res.content.lstrip().startswith(expected_prefix),
                    f"SF1 {fmt} did not start with expected bytes {expected_prefix!r}",
                )

        # 2. Verify cold-cache SQL query counts stay strictly bounded (zero N+1 queries)
        cache.clear()
        with CaptureQueriesContext(connection) as dash_ctx:
            r_dash = admin_client.get("/api/v1/reports/dashboard/")
        self.assertEqual(r_dash.status_code, 200)
        self.assertLessEqual(len(dash_ctx), 15, f"Dashboard SQL query count too high: {len(dash_ctx)}")

        cache.clear()
        with CaptureQueriesContext(connection) as cls_ctx:
            r_cls = admin_client.get("/api/v1/attendance/classes/?view_all=1")
        self.assertEqual(r_cls.status_code, 200)
        self.assertLessEqual(len(cls_ctx), 12, f"Class list SQL query count too high: {len(cls_ctx)}")

        cache.clear()
        with CaptureQueriesContext(connection) as mat_ctx:
            r_mat = admin_client.get(f"/api/v1/attendance/adviser-matrix/?section_id={self.sec.id}")
        self.assertEqual(r_mat.status_code, 200)
        self.assertLessEqual(len(mat_ctx), 12, f"Adviser matrix SQL query count too high: {len(mat_ctx)}")
