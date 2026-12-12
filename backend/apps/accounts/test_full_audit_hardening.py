# AttendSure Backend - Full System Audit & Security Hardening Regression Tests
# File: D:\AttendSure\backend\apps\accounts\test_full_audit_hardening.py

"""
Focused regression tests covering all critical, high, and medium backend security
and correctness fixes verified during the full-system audit.
"""

from datetime import date, datetime, time, timedelta

from django.contrib.auth import get_user_model
from django.core.cache import cache
from django.core.files.uploadedfile import SimpleUploadedFile
from django.test import override_settings
from django.utils import timezone
from rest_framework.test import APITestCase

from apps.accounts.models import Department, PositionTitle, TeacherProfile, UserProfile
from apps.attendance.models import ExitPass
from apps.campus.models import (
    CampusBoundary,
    LoafingIncident,
    ManualTimeLogRequest,
    TeacherDailyAttendance,
    TeacherLocationPing,
)
from apps.campus.services import detect_silent_on_duty_teachers, record_teacher_gps_ping
from apps.reports.attendance_history import get_personal_attendance_history
from apps.reports.edfi import _pseudonymize
from apps.reports.exports.risk_and_incident_pdfs import build_loafing_incident_report_pdf
from apps.reports.sf2 import generate_sf2_report
from apps.school.models import (
    Building,
    ClassPeriod,
    GradeLevel,
    Room,
    SchoolSettings,
    SchoolYear,
    Section,
    Subject,
)
from apps.students.models import Enrollment, Student, StudentSubjectRecord
from apps.students.services import bulk_import_students_csv

User = get_user_model()


class FullAuditHardeningRegressionTests(APITestCase):
    def setUp(self):
        cache.clear()
        self.dept, _ = Department.objects.get_or_create(
            code="SCI", defaults={"name": "Science Department"}
        )
        self.pos, _ = PositionTitle.objects.get_or_create(title="Teacher I")
        self.sy = SchoolYear.objects.create(
            name="2026-2027",
            start_date=date(2026, 6, 1),
            end_date=date(2027, 4, 30),
            is_active=True,
        )
        self.grade7 = GradeLevel.objects.create(level_number=7, name="Grade 7")
        self.building = Building.objects.create(name="Main")
        self.room1 = Room.objects.create(name="RM-101", building=self.building)
        self.subj = Subject.objects.create(code="SCI7", title="Science 7", grade_level=self.grade7)
        SchoolSettings.objects.create(
            school_id="304101",
            school_name="Macasandig National High School",
            active_school_year=self.sy,
        )
        self.boundary = CampusBoundary.objects.create(
            campus_name="Main Campus",
            center_latitude=8.4675,
            center_longitude=124.6425,
            radius_meters=120,
            duty_start_time=time(7, 30),
            duty_end_time=time(17, 0),
            loafing_grace_minutes=10,
            is_active=True,
        )

        self.admin_user = User.objects.create_user(
            username="hardening_admin",
            password="StrongPassword2026!",
            first_name="System",
            last_name="Admin",
            email="hardening_admin@school.edu.ph",
            is_staff=True,
            is_superuser=True,
        )
        UserProfile.objects.create(user=self.admin_user, role="ADMIN")
        self.admin_teacher = TeacherProfile.objects.create(
            user=self.admin_user,
            employee_id="EMP-H-001",
            department=self.dept,
            position=self.pos,
            can_handle_classes=False,
        )

        self.principal_user = User.objects.create_user(
            username="hardening_principal",
            password="StrongPassword2026!",
            first_name="Maria",
            last_name="Principal",
            email="hardening_principal@school.edu.ph",
        )
        UserProfile.objects.create(user=self.principal_user, role="PRINCIPAL")
        self.principal_teacher = TeacherProfile.objects.create(
            user=self.principal_user,
            employee_id="EMP-H-002",
            department=self.dept,
            position=self.pos,
            can_handle_classes=False,
        )

        self.dept_head_user = User.objects.create_user(
            username="hardening_dh",
            password="StrongPassword2026!",
            first_name="Carlos",
            last_name="Head",
            email="hardening_dh@school.edu.ph",
        )
        UserProfile.objects.create(user=self.dept_head_user, role="DEPT_HEAD")
        self.dept_head = TeacherProfile.objects.create(
            user=self.dept_head_user,
            employee_id="EMP-H-003",
            department=self.dept,
            position=self.pos,
            can_handle_classes=True,
        )

        self.teacher_user = User.objects.create_user(
            username="hardening_teacher",
            password="StrongPassword2026!",
            first_name="Elena",
            last_name="Santos",
            email="hardening_teacher@school.edu.ph",
        )
        UserProfile.objects.create(user=self.teacher_user, role="TEACHER")
        self.teacher = TeacherProfile.objects.create(
            user=self.teacher_user,
            employee_id="EMP-H-004",
            department=self.dept,
            position=self.pos,
            can_handle_classes=True,
        )

        self.section_a = Section.objects.create(
            name="Rizal",
            grade_level=self.grade7,
            school_year=self.sy,
            adviser=self.teacher,
            is_active=True,
        )
        self.section_b = Section.objects.create(
            name="Bonifacio",
            grade_level=self.grade7,
            school_year=self.sy,
            adviser=self.dept_head,
            is_active=True,
        )

    def test_reset_device_and_change_password_immediately_revoke_existing_access_token(self):
        login1 = self.client.post(
            "/api/v1/accounts/login/",
            {"username": self.teacher_user.username, "password": "StrongPassword2026!"},
            format="json",
        )
        self.assertEqual(login1.status_code, 200)
        access1 = login1.data["access"]

        self.client.credentials(HTTP_AUTHORIZATION=f"Bearer {access1}")
        self.assertEqual(self.client.get("/api/v1/accounts/me/").status_code, 200)

        # Admin resets phone lock -> existing access token is rejected immediately
        self.client.force_authenticate(user=self.admin_user)
        reset_res = self.client.post(
            f"/api/v1/accounts/teachers/{self.teacher.id}/reset-device/",
            format="json",
        )
        self.assertEqual(reset_res.status_code, 200)

        self.client.force_authenticate(user=None)
        self.client.credentials(HTTP_AUTHORIZATION=f"Bearer {access1}")
        self.assertEqual(self.client.get("/api/v1/accounts/me/").status_code, 401)

        # Fresh sign-in in the same second receives a whitelisted JTI that works immediately
        self.client.credentials()
        login2 = self.client.post(
            "/api/v1/accounts/login/",
            {"username": self.teacher_user.username, "password": "StrongPassword2026!"},
            format="json",
        )
        self.assertEqual(login2.status_code, 200)
        access2 = login2.data["access"]

        self.client.credentials(HTTP_AUTHORIZATION=f"Bearer {access2}")
        self.assertEqual(self.client.get("/api/v1/accounts/me/").status_code, 200)

        # Changing password revokes access2 immediately while returned access3 works
        change_res = self.client.post(
            "/api/v1/accounts/change-password/",
            {
                "current_password": "StrongPassword2026!",
                "new_password": "EvenStrongerPass2026!",
            },
            format="json",
        )
        self.assertEqual(change_res.status_code, 200)
        access3 = change_res.data["access"]

        self.client.credentials(HTTP_AUTHORIZATION=f"Bearer {access2}")
        self.assertEqual(self.client.get("/api/v1/accounts/me/").status_code, 401)

        self.client.credentials(HTTP_AUTHORIZATION=f"Bearer {access3}")
        self.assertEqual(self.client.get("/api/v1/accounts/me/").status_code, 200)

    def test_deleted_user_token_refresh_returns_401_not_500(self):
        temp_user = User.objects.create_user(
            username="temp_deleted_user",
            password="StrongPassword2026!",
            first_name="Temp",
            last_name="User",
            email="temp_deleted@school.edu.ph",
        )
        UserProfile.objects.create(user=temp_user, role="TEACHER")
        TeacherProfile.objects.create(
            user=temp_user,
            employee_id="EMP-H-TEMP",
            department=self.dept,
            position=self.pos,
        )

        login_res = self.client.post(
            "/api/v1/accounts/login/",
            {"username": "temp_deleted_user", "password": "StrongPassword2026!"},
            format="json",
        )
        self.assertEqual(login_res.status_code, 200)
        refresh_token = login_res.data["refresh"]

        self.client.force_authenticate(user=self.admin_user)
        del_res = self.client.delete(f"/api/v1/accounts/users/{temp_user.id}/")
        self.assertEqual(del_res.status_code, 204)

        self.client.force_authenticate(user=None)
        ref_res = self.client.post(
            "/api/v1/accounts/token/refresh/",
            {"refresh": refresh_token},
            format="json",
        )
        self.assertEqual(ref_res.status_code, 401)

    def test_invalid_suffix_rejected_by_user_and_teacher_serializers(self):
        self.client.force_authenticate(user=self.admin_user)
        bad_user_res = self.client.patch(
            f"/api/v1/accounts/users/{self.teacher_user.id}/",
            {"suffix": "PhD"},
            format="json",
        )
        self.assertEqual(bad_user_res.status_code, 400)

        bad_teacher_res = self.client.patch(
            f"/api/v1/accounts/teachers/{self.teacher.id}/",
            {"suffix": "PhD"},
            format="json",
        )
        self.assertEqual(bad_teacher_res.status_code, 400)

        ok_res = self.client.patch(
            f"/api/v1/accounts/teachers/{self.teacher.id}/",
            {"suffix": "Jr."},
            format="json",
        )
        self.assertEqual(ok_res.status_code, 200)

    def test_homeroom_adviser_enrollment_idor_blocked_and_inactive_enrollment_rejected(self):
        student_b = Student.objects.create(
            lrn="123456789101",
            first_name="Mateo",
            last_name="Cruz",
            gender="Male",
            birth_date=date(2012, 5, 1),
            is_active=True,
        )
        Enrollment.objects.create(
            student=student_b,
            section=self.section_b,
            status="ENROLLED",
            enrolled_date=date(2026, 6, 5),
        )

        # Adviser of Section A cannot hijack Student B via POST /enrollments/
        self.client.force_authenticate(user=self.teacher_user)
        idor_res = self.client.post(
            "/api/v1/students/enrollments/",
            {"student": student_b.id, "section": self.section_a.id, "status": "ENROLLED"},
            format="json",
        )
        self.assertEqual(idor_res.status_code, 403)

        # Admin cannot enroll inactive students or enroll into inactive sections
        inactive_student = Student.objects.create(
            lrn="123456789102",
            first_name="Inactive",
            last_name="Learner",
            gender="Female",
            birth_date=date(2012, 6, 1),
            is_active=False,
        )
        inactive_section = Section.objects.create(
            name="Archived",
            grade_level=self.grade7,
            school_year=self.sy,
            is_active=False,
        )
        self.client.force_authenticate(user=self.admin_user)
        res_inactive_stu = self.client.post(
            "/api/v1/students/enrollments/",
            {"student": inactive_student.id, "section": self.section_a.id, "status": "ENROLLED"},
            format="json",
        )
        self.assertEqual(res_inactive_stu.status_code, 400)

        res_inactive_sec = self.client.post(
            "/api/v1/students/enrollments/",
            {"student": student_b.id, "section": inactive_section.id, "status": "ENROLLED"},
            format="json",
        )
        self.assertEqual(res_inactive_sec.status_code, 400)

    def test_csv_import_sanitizes_chained_formulas_preserves_phone_and_rejects_bad_grade(self):
        csv_text = (
            "lrn,first_name,last_name,gender,birth_date,grade_level,section,guardian_contact\n"
            "123456789201,= +Ana,Reyes,Female,2012-05-01,7,Rizal,+63 917 123 4567\n"
            "123456789202,Pedro,Garcia,Male,2012-05-02,Twelve,Rizal,09171234568\n"
        )
        csv_file = SimpleUploadedFile(
            "students.csv", csv_text.encode("utf-8"), content_type="text/csv"
        )
        summary = bulk_import_students_csv(
            uploaded_file=csv_file,
            default_section_id=None,
            auto_create_sections=True,
        )
        self.assertEqual(summary["created_count"], 1)
        self.assertGreaterEqual(len(summary["errors"]), 1)

        imported = Student.objects.get(lrn="123456789201")
        self.assertEqual(imported.first_name, "Ana")
        self.assertTrue(imported.guardian_contact.startswith("+63"))
        self.assertIn("9171234567", imported.guardian_contact.replace(" ", ""))
        self.assertFalse(Student.objects.filter(lrn="123456789202").exists())

    def test_inactive_section_class_period_overlap_blocked_and_subject_delete_blocked(self):
        inactive_sec = Section.objects.create(
            name="Mabini",
            grade_level=self.grade7,
            school_year=self.sy,
            is_active=False,
        )
        ClassPeriod.objects.create(
            schedule_code="SC-INACT-1",
            section=inactive_sec,
            subject=self.subj,
            teacher=self.teacher,
            day_of_week="ALL_WEEKDAYS",
            start_time=time(8, 0),
            end_time=time(9, 0),
            is_active=True,
        )
        self.client.force_authenticate(user=self.admin_user)
        overlap_res = self.client.post(
            "/api/v1/school/periods/",
            {
                "schedule_code": "SC-INACT-2",
                "section": inactive_sec.id,
                "subject": self.subj.id,
                "teacher": self.dept_head.id,
                "day_of_week": "ALL_WEEKDAYS",
                "start_time": "08:30:00",
                "end_time": "09:30:00",
                "is_active": True,
            },
            format="json",
        )
        self.assertEqual(overlap_res.status_code, 400)

        # Subject with StudentSubjectRecord cannot be deleted (409)
        subj_used = Subject.objects.create(code="ENG7", title="English 7", grade_level=self.grade7)
        stu = Student.objects.create(
            lrn="123456789301",
            first_name="Liza",
            last_name="Tan",
            gender="Female",
            birth_date=date(2012, 7, 1),
        )
        enr = Enrollment.objects.create(student=stu, section=self.section_a, status="ENROLLED")
        StudentSubjectRecord.objects.create(enrollment=enr, subject=subj_used)

        del_subj = self.client.delete(f"/api/v1/school/subjects/{subj_used.id}/")
        self.assertEqual(del_subj.status_code, 409)

    def test_passive_gps_ping_does_not_bind_unbound_teacher_device(self):
        self.assertIsNone(self.teacher.bound_device_id)
        today = timezone.localdate()
        tz = timezone.get_current_timezone()
        TeacherDailyAttendance.objects.create(
            teacher=self.teacher,
            boundary=self.boundary,
            attendance_date=today,
            time_in=timezone.make_aware(datetime.combine(today, time(7, 30)), tz),
            status="ON_TIME",
            face_verified_on_device=True,
        )
        record_teacher_gps_ping(
            user=self.teacher_user,
            validated_data={
                "latitude": 8.4675,
                "longitude": 124.6425,
                "accuracy_meters": 10.0,
                "device_id": "ROGUE-PHONE-99",
            },
            now_override=timezone.make_aware(datetime.combine(today, time(8, 0)), tz),
        )
        self.teacher.refresh_from_db()
        self.assertIsNone(self.teacher.bound_device_id)

    def test_silent_teacher_signal_lost_not_duplicated_after_excused_resolution(self):
        today = timezone.localdate()
        # Ensure test runs against a school weekday (Mon-Fri) even when executed on weekends
        if today.weekday() >= 5:
            today = today - timedelta(days=today.weekday() - 4)
        tz = timezone.get_current_timezone()
        t_in = timezone.make_aware(datetime.combine(today, time(7, 30)), tz)
        TeacherDailyAttendance.objects.create(
            teacher=self.teacher,
            boundary=self.boundary,
            attendance_date=today,
            time_in=t_in,
            status="ON_TIME",
            face_verified_on_device=True,
        )
        TeacherLocationPing.objects.create(
            teacher=self.teacher,
            boundary=self.boundary,
            latitude=8.4675,
            longitude=124.6425,
            zone_status="INSIDE",
            recorded_at=timezone.make_aware(datetime.combine(today, time(8, 0)), tz),
        )

        check_time = timezone.make_aware(datetime.combine(today, time(9, 0)), tz)
        res1 = detect_silent_on_duty_teachers(now_override=check_time)
        self.assertEqual(res1["created_signal_lost_incidents"], 1)
        inc = LoafingIncident.objects.get(
            teacher=self.teacher, incident_type="TEACHER_SIGNAL_LOST"
        )
        inc.status = "EXCUSED"
        inc.resolved_at = check_time
        inc.save(update_fields=["status", "resolved_at"])

        # Subsequent audit later the same day must NOT recreate another TEACHER_SIGNAL_LOST alert
        later_time = timezone.make_aware(datetime.combine(today, time(10, 0)), tz)
        res2 = detect_silent_on_duty_teachers(now_override=later_time)
        self.assertEqual(res2["created_signal_lost_incidents"], 0)

    def test_offline_gps_ping_duty_window_evaluation_accuracy(self):
        today = timezone.localdate()
        tz = timezone.get_current_timezone()
        self.teacher.bound_device_id = "BOUND-OFFLINE-01"
        self.teacher.save(update_fields=["bound_device_id"])

        TeacherDailyAttendance.objects.create(
            teacher=self.teacher,
            boundary=self.boundary,
            attendance_date=today,
            time_in=timezone.make_aware(datetime.combine(today, time(8, 0)), tz),
            time_out=timezone.make_aware(datetime.combine(today, time(12, 0)), tz),
            status="ON_TIME",
            face_verified_on_device=True,
        )

        # Pre-duty commute ping at 07:30 synced later -> must NOT trigger loafing alert
        pre_duty = record_teacher_gps_ping(
            user=self.teacher_user,
            validated_data={
                "latitude": 8.4905,
                "longitude": 124.6567,
                "accuracy_meters": 10.0,
                "device_id": "BOUND-OFFLINE-01",
                "ping_source": "OFFLINE_QUEUE",
                "recorded_at": timezone.make_aware(datetime.combine(today, time(7, 30)), tz),
            },
            now_override=timezone.make_aware(datetime.combine(today, time(12, 30)), tz),
        )
        self.assertNotEqual(pre_duty["zone_status"], "LOAFING_ALERT")
        self.assertEqual(LoafingIncident.objects.filter(teacher=self.teacher).count(), 0)

        # Mid-duty breach pings at 10:00 and 10:15 synced after Time Out (12:30) -> MUST be caught
        record_teacher_gps_ping(
            user=self.teacher_user,
            validated_data={
                "latitude": 8.4905,
                "longitude": 124.6567,
                "accuracy_meters": 10.0,
                "device_id": "BOUND-OFFLINE-01",
                "ping_source": "OFFLINE_QUEUE",
                "recorded_at": timezone.make_aware(datetime.combine(today, time(10, 0)), tz),
            },
            now_override=timezone.make_aware(datetime.combine(today, time(12, 30)), tz),
        )
        breach = record_teacher_gps_ping(
            user=self.teacher_user,
            validated_data={
                "latitude": 8.4906,
                "longitude": 124.6567,
                "accuracy_meters": 10.0,
                "device_id": "BOUND-OFFLINE-01",
                "ping_source": "OFFLINE_QUEUE",
                "recorded_at": timezone.make_aware(datetime.combine(today, time(10, 15)), tz),
            },
            now_override=timezone.make_aware(datetime.combine(today, time(12, 30)), tz),
        )
        self.assertEqual(breach["zone_status"], "LOAFING_ALERT")
        self.assertEqual(LoafingIncident.objects.filter(teacher=self.teacher).count(), 1)

    def test_manual_time_log_self_approval_message_and_departure_only_preserves_status(self):
        today = timezone.localdate()
        tz = timezone.get_current_timezone()

        own_req = ManualTimeLogRequest.objects.create(
            teacher=self.dept_head,
            attendance_date=today,
            time_in=time(7, 30),
            time_out=time(16, 30),
            reason="Phone battery drained during afternoon classes.",
            submitted_by=self.dept_head_user,
            status="PENDING",
        )
        self.client.force_authenticate(user=self.dept_head_user)
        self_approve = self.client.post(
            f"/api/v1/campus/manual-time-logs/{own_req.id}/approve/",
            {"remarks": "Trying self-approval"},
            format="json",
        )
        self.assertEqual(self_approve.status_code, 403)
        self.assertIn("approve", str(self_approve.data.get("detail") or self_approve.data.get("message") or "").lower())
        self.assertNotIn("reject", str(self_approve.data.get("detail") or self_approve.data.get("message") or "").lower())

        # Departure-only manual time log preserves existing ON_TIME status
        yesterday = today - timedelta(days=1)
        daily = TeacherDailyAttendance.objects.create(
            teacher=self.teacher,
            boundary=self.boundary,
            attendance_date=yesterday,
            time_in=timezone.make_aware(datetime.combine(yesterday, time(7, 20)), tz),
            time_out=None,
            status="ON_TIME",
            face_verified_on_device=True,
        )
        dep_req = ManualTimeLogRequest.objects.create(
            teacher=self.teacher,
            attendance_date=yesterday,
            time_in=None,
            time_out=time(17, 5),
            reason="Forgot to tap Time Out before leaving campus.",
            submitted_by=self.teacher_user,
            status="PENDING",
        )
        self.client.force_authenticate(user=self.dept_head_user)
        ok_approve = self.client.post(
            f"/api/v1/campus/manual-time-logs/{dep_req.id}/approve/",
            {"remarks": "Verified with department logbook."},
            format="json",
        )
        self.assertEqual(ok_approve.status_code, 200)
        daily.refresh_from_db()
        self.assertEqual(daily.status, "ON_TIME")
        self.assertIsNotNone(daily.time_out)

    def test_exit_pass_leader_self_modify_blocked_and_expired_pass_self_close_blocked(self):
        now = timezone.now()
        dh_pass = ExitPass.objects.create(
            pass_number="LOC-H-001",
            pass_scope="TEACHER",
            teacher=self.dept_head,
            reason="Division office meeting",
            destination="DepEd Division Office",
            issued_at=now - timedelta(hours=1),
            valid_until=now + timedelta(hours=2),
            is_approved=True,
            is_cancelled=False,
            issued_by=self.dept_head_user,
            approved_by=self.principal_user,
            approved_at=now - timedelta(minutes=50),
        )
        self.client.force_authenticate(user=self.dept_head_user)
        self.assertEqual(
            self.client.patch(
                f"/api/v1/attendance/exit-passes/{dh_pass.id}/",
                {"destination": "Altered Destination"},
                format="json",
            ).status_code,
            403,
        )
        self.assertEqual(
            self.client.post(f"/api/v1/attendance/exit-passes/{dh_pass.id}/cancel/").status_code,
            403,
        )
        self.assertEqual(
            self.client.delete(f"/api/v1/attendance/exit-passes/{dh_pass.id}/").status_code,
            403,
        )

        # Teacher cannot self-close their own EXPIRED_EXIT_PASS incident via mark-returned
        t_pass = ExitPass.objects.create(
            pass_number="LOC-H-002",
            pass_scope="TEACHER",
            teacher=self.teacher,
            reason="Bank errand",
            destination="Landbank",
            issued_at=now - timedelta(hours=3),
            valid_until=now - timedelta(hours=1),
            is_approved=True,
            is_cancelled=False,
            issued_by=self.teacher_user,
            approved_by=self.principal_user,
            approved_at=now - timedelta(hours=3),
        )
        exp_inc = LoafingIncident.objects.create(
            incident_type="EXPIRED_EXIT_PASS",
            teacher=self.teacher,
            exit_pass=t_pass,
            status="OPEN",
            detected_at=now - timedelta(minutes=30),
        )
        self.client.force_authenticate(user=self.teacher_user)
        ret_res = self.client.post(f"/api/v1/attendance/exit-passes/{t_pass.id}/mark-returned/")
        self.assertEqual(ret_res.status_code, 200)
        exp_inc.refresh_from_db()
        self.assertEqual(exp_inc.status, "OPEN")

        # Non-leader teacher cannot delete a leader-declined (CANCELLED) locator slip
        declined_pass = ExitPass.objects.create(
            pass_number="LOC-H-003",
            pass_scope="TEACHER",
            teacher=self.teacher,
            reason="Personal errand",
            destination="Mall",
            issued_at=now,
            valid_until=now + timedelta(hours=1),
            is_approved=False,
            is_cancelled=True,
            issued_by=self.teacher_user,
        )
        self.assertEqual(
            self.client.delete(f"/api/v1/attendance/exit-passes/{declined_pass.id}/").status_code,
            403,
        )

    def test_report_export_prevents_reflected_xss_and_binary_error_corruption(self):
        self.client.force_authenticate(user=self.admin_user)
        xss_res = self.client.get(
            "/api/v1/reports/export/?report_type=<script>alert(1)</script>&format=html",
            HTTP_ACCEPT="text/html",
        )
        self.assertEqual(xss_res.status_code, 400)
        self.assertIn("application/json", xss_res["Content-Type"])
        self.assertNotIn(b"<script>", xss_res.content)

        pdf_err = self.client.get("/api/v1/reports/dropout-risk/pdf/?section_id=bad")
        self.assertEqual(pdf_err.status_code, 400)
        self.assertIn("application/json", pdf_err["Content-Type"])
        self.assertIn("error_code", pdf_err.json())

        bad_dtr_export = self.client.get("/api/v1/reports/export/?report_type=DTR&teacher_id=abc&format=html")
        self.assertEqual(bad_dtr_export.status_code, 400)
        self.assertIn("application/json", bad_dtr_export["Content-Type"])

    def test_excuse_loafing_invalid_calendar_date_and_invalid_ids_return_400(self):
        self.client.force_authenticate(user=self.admin_user)
        bad_date = self.client.post(
            "/api/v1/reports/dtr/",
            {"action": "EXCUSE_LOAFING", "date": "2026-02-30", "teacher_id": self.teacher.id},
            format="json",
        )
        self.assertEqual(bad_date.status_code, 400)

        self.assertEqual(self.client.get("/api/v1/reports/dtr/?teacher_id=bad").status_code, 400)
        self.assertEqual(self.client.get("/api/v1/reports/dropout-risk/?section_id=bad").status_code, 400)
        self.assertEqual(
            self.client.post(
                "/api/v1/campus/loafing-incidents/run-audit/",
                {"section_id": "bad"},
                format="json",
            ).status_code,
            400,
        )

    def test_edfi_pseudonymize_uses_full_secret_key(self):
        with override_settings(SECRET_KEY="django-insecure-shared-prefix-AAA"):
            hash_a = _pseudonymize("STU", "123456789012")
        with override_settings(SECRET_KEY="django-insecure-shared-prefix-BBB"):
            hash_b = _pseudonymize("STU", "123456789012")
        self.assertNotEqual(hash_a, hash_b)

    def test_sf2_late_enrolment_excludes_prior_month_and_transferred_in(self):
        # Prior-month late enrollee (enrolled in September, checking October SF2)
        s_prior = Student.objects.create(
            lrn="123456789401",
            first_name="Sept",
            last_name="Late",
            gender="Male",
            birth_date=date(2012, 8, 1),
        )
        Enrollment.objects.create(
            student=s_prior,
            section=self.section_a,
            status="ENROLLED",
            enrolled_date=date(2026, 9, 10),
        )
        # Current-month transferee (must be counted as transferred_in, not late_enrolment)
        s_trans = Student.objects.create(
            lrn="123456789402",
            first_name="Oct",
            last_name="Transferee",
            gender="Female",
            birth_date=date(2012, 8, 2),
        )
        Enrollment.objects.create(
            student=s_trans,
            section=self.section_a,
            status="TRANSFERRED_IN",
            enrolled_date=date(2026, 10, 12),
        )
        # Current-month late enrollee (should be counted once as late_enrolment)
        s_oct_late = Student.objects.create(
            lrn="123456789403",
            first_name="Oct",
            last_name="New",
            gender="Male",
            birth_date=date(2012, 8, 3),
        )
        Enrollment.objects.create(
            student=s_oct_late,
            section=self.section_a,
            status="ENROLLED",
            enrolled_date=date(2026, 10, 14),
        )

        sf2 = generate_sf2_report(section_id=self.section_a.id, month_name="October", year=2026)
        metrics = sf2["metrics"]
        self.assertEqual(metrics["late_enrolment"]["total"], 1)
        self.assertEqual(metrics["transferred_in"]["total"], 1)

    def test_post_midnight_overtime_not_early_out_and_audit_allowlist_and_long_pdf_remark(self):
        today = timezone.localdate()
        tz = timezone.get_current_timezone()
        TeacherDailyAttendance.objects.create(
            teacher=self.teacher,
            boundary=self.boundary,
            attendance_date=today,
            time_in=timezone.make_aware(datetime.combine(today, time(7, 30)), tz),
            time_out=timezone.make_aware(datetime.combine(today + timedelta(days=1), time(0, 30)), tz),
            status="ON_TIME",
            face_verified_on_device=True,
        )
        history = get_personal_attendance_history(user=self.teacher_user, range_preset="all_time")
        rec = next(r for r in history["records"] if r["date"] == today.isoformat())
        self.assertNotEqual(rec["status"], "EARLY_OUT")

        self.client.force_authenticate(user=self.admin_user)
        bad_audit = self.client.post(
            "/api/v1/reports/audit-logs/",
            {"action": "DELETE", "form_code": "SF1"},
            format="json",
        )
        self.assertEqual(bad_audit.status_code, 400)

        bad_status = self.client.get("/api/v1/reports/student-academic-records/?status=BOGUS")
        self.assertEqual(bad_status.status_code, 400)

        # Very long remark in loafing PDF must not raise LayoutError
        pdf_bytes = build_loafing_incident_report_pdf(
            {
                "school_name": "Macasandig National High School",
                "school_id": "304101",
                "school_year": "2026-2027",
                "generated_at": "12/10/2026 01:00 PM",
                "summary": {
                    "total_incidents": 1,
                    "open_count": 1,
                    "confirmed_count": 0,
                    "excused_count": 0,
                    "teacher_outside_count": 1,
                    "teacher_signal_lost_count": 0,
                    "student_cutting_count": 0,
                    "expired_pass_count": 0,
                },
                "incidents": [
                    {
                        "detected_at_display": "12/10/2026 09:00 AM",
                        "incident_type_label": "Teacher Outside Campus",
                        "subject_name": "Santos, Elena",
                        "subject_id_label": "EMP-H-004",
                        "context_label": "Science Department",
                        "distance_display": "320m",
                        "status": "OPEN",
                        "remarks": "Detailed incident note. " * 250,
                    }
                ],
            }
        )
        self.assertTrue(pdf_bytes.startswith(b"%PDF-"))
