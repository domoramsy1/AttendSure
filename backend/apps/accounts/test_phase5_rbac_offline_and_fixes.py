# AttendSure Backend - Phase 5 Verification: Strict RBAC, Offline Batch Sync & Phase 4 Regressions
# File: D:\AttendSure\backend\apps\accounts\test_phase5_rbac_offline_and_fixes.py

from datetime import date, datetime, time, timedelta
from decimal import Decimal
import tempfile
from pathlib import Path
import time as time_module
import uuid

from django.contrib.auth import get_user_model
from django.core.cache import cache
from django.db import IntegrityError, transaction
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
from apps.school.models import ClassPeriod, GradeLevel, SchoolSettings, SchoolYear, Section, Subject
from apps.students.models import Enrollment, Student
from common.auth import revoke_user_access_tokens
from common.device_crypto import generate_ed25519_keypair, sign_checkin_payload_ed25519
from common.media import sign_media_path
from common.qr_signer import sign_student_qr

User = get_user_model()


class Phase5RbacOfflineAndFixesTests(APITestCase):
    def setUp(self):
        cache.clear()
        self.dept_math, _ = Department.objects.get_or_create(code="P5-MATH", defaults={"name": "Mathematics"})
        self.dept_sci, _ = Department.objects.get_or_create(code="P5-SCI", defaults={"name": "Science"})
        self.pos, _ = PositionTitle.objects.get_or_create(title="Teacher II")

        self.admin_user = User.objects.create_user(
            username="p5v_admin", password="Password2026!", first_name="Alex", last_name="Admin",
            is_staff=True, is_superuser=True,
        )
        UserProfile.objects.create(user=self.admin_user, role="ADMIN")
        self.admin_teacher = TeacherProfile.objects.create(
            user=self.admin_user, employee_id="EMP-P5V-ADM", department=self.dept_math, can_handle_classes=True
        )

        self.dh_math_user = User.objects.create_user(
            username="p5v_dh_math", password="Password2026!", first_name="Marta", last_name="Head"
        )
        UserProfile.objects.create(user=self.dh_math_user, role="DEPT_HEAD")
        self.dh_math = TeacherProfile.objects.create(
            user=self.dh_math_user, employee_id="EMP-P5V-DHM", department=self.dept_math, can_handle_classes=False
        )

        # Subject teacher A (Math dept, teaches sec_a Math ONLY, NOT an adviser)
        self.teacher_a_user = User.objects.create_user(
            username="p5v_teacher_a", password="Password2026!", first_name="Anna", last_name="Cruz"
        )
        UserProfile.objects.create(user=self.teacher_a_user, role="TEACHER")
        self.teacher_a = TeacherProfile.objects.create(
            user=self.teacher_a_user, employee_id="EMP-P5V-TA", department=self.dept_math,
            position=self.pos, can_handle_classes=True,
        )

        # Adviser B (Science dept, advises sec_b ONLY, teaches sec_b Science ONLY)
        self.adviser_b_user = User.objects.create_user(
            username="p5v_adviser_b", password="Password2026!", first_name="Ben", last_name="Reyes"
        )
        UserProfile.objects.create(user=self.adviser_b_user, role="TEACHER")
        self.adviser_b = TeacherProfile.objects.create(
            user=self.adviser_b_user, employee_id="EMP-P5V-AB", department=self.dept_sci,
            position=self.pos, can_handle_classes=True,
        )

        self.sy = SchoolYear.objects.create(
            name="2026-2027", start_date=date(2026, 6, 1), end_date=date(2027, 3, 31), is_active=True
        )
        self.grade7 = GradeLevel.objects.create(level_number=7, code="G7", name="Grade 7")
        self.subj_math = Subject.objects.create(code="MATH7", title="Mathematics 7", grade_level=self.grade7)
        self.subj_sci = Subject.objects.create(code="SCI7", title="Science 7", grade_level=self.grade7)

        self.sec_a = Section.objects.create(
            school_year=self.sy, grade_level=self.grade7, name="Alpha", adviser=None, is_active=True
        )
        self.sec_b = Section.objects.create(
            school_year=self.sy, grade_level=self.grade7, name="Beta", adviser=self.adviser_b, is_active=True
        )

        self.period_a = ClassPeriod.objects.create(
            schedule_code="P5-A1", section=self.sec_a, subject=self.subj_math, teacher=self.teacher_a,
            day_of_week="ALL_WEEKDAYS", start_time=time(8, 0), end_time=time(9, 0), is_active=True,
        )
        self.period_b = ClassPeriod.objects.create(
            schedule_code="P5-B1", section=self.sec_b, subject=self.subj_sci, teacher=self.adviser_b,
            day_of_week="ALL_WEEKDAYS", start_time=time(9, 0), end_time=time(10, 0), is_active=True,
        )

        self.student_a = Student.objects.create(
            lrn="127901900001", first_name="Leo", last_name="Alvarez", gender="Male", birth_date=date(2013, 4, 1)
        )
        self.enr_a = Enrollment.objects.create(student=self.student_a, section=self.sec_a, status="ENROLLED")

        self.student_b = Student.objects.create(
            lrn="127901900002", first_name="Mia", last_name="Bautista", gender="Female", birth_date=date(2013, 5, 2)
        )
        self.enr_b = Enrollment.objects.create(student=self.student_b, section=self.sec_b, status="ENROLLED")

        self.boundary = CampusBoundary.objects.create(
            campus_name="Phase 5 Campus",
            center_latitude=Decimal("8.485800"),
            center_longitude=Decimal("124.656700"),
            radius_meters=150,
            loafing_grace_minutes=10,
            duty_start_time=time(0, 0),
            duty_end_time=time(23, 59),
            is_active=True,
        )

    def test_subject_teacher_adviser_and_dept_head_strict_anti_idor_boundaries(self):
        # 1. Subject teacher A (teaches sec_a only, not an adviser)
        self.client.force_authenticate(user=self.teacher_a_user)

        classes_res = self.client.get("/api/v1/attendance/classes/")
        self.assertEqual(classes_res.status_code, 200)
        sec_ids = {c["section_id"] for c in classes_res.data}
        self.assertEqual(sec_ids, {self.sec_a.id})

        # Anti-IDOR: teacher_a cannot view sec_b students, class list, advisory, SF1, SF2, or SARDO
        self.assertEqual(
            self.client.get(f"/api/v1/students/{self.student_b.id}/").status_code, 404
        )
        self.assertEqual(
            self.client.get("/api/v1/students/", {"section_id": self.sec_b.id}).status_code, 403
        )
        self.assertEqual(
            self.client.get("/api/v1/attendance/class-list/", {"section_id": self.sec_b.id}).status_code, 403
        )
        self.assertEqual(
            self.client.get("/api/v1/attendance/adviser-matrix/", {"section_id": self.sec_b.id}).status_code, 403
        )
        # Non-adviser cannot access SF1, SF2, or SARDO even for a section they only teach as subject teacher
        self.assertEqual(
            self.client.get("/api/v1/reports/sf1/", {"section_id": self.sec_a.id}).status_code, 403
        )
        self.assertEqual(
            self.client.get("/api/v1/reports/sf2/", {"section_id": self.sec_a.id}).status_code, 403
        )
        self.assertEqual(
            self.client.get("/api/v1/reports/dropout-risk/", {"section_id": self.sec_a.id}).status_code, 403
        )

        # Subject teacher A cannot scan student_b (not enrolled in teacher_a's assigned class)
        qr_b = sign_student_qr(self.student_b.lrn, self.student_b.qr_token)
        bad_scan = self.client.post(
            "/api/v1/attendance/scan/",
            {"qr_token": qr_b, "period_id": self.period_a.id},
            format="json",
        )
        self.assertIn(bad_scan.status_code, (400, 403))

        # 2. Homeroom adviser B can access sec_b Advisory/SF1/SF2/SARDO, blocked on sec_a
        self.client.force_authenticate(user=self.adviser_b_user)
        self.assertEqual(
            self.client.get("/api/v1/attendance/adviser-matrix/", {"section_id": self.sec_b.id}).status_code, 200
        )
        self.assertEqual(
            self.client.get("/api/v1/attendance/adviser-matrix/", {"section_id": self.sec_a.id}).status_code, 403
        )
        self.assertEqual(
            self.client.get("/api/v1/reports/sf1/", {"section_id": self.sec_b.id}).status_code, 200
        )
        self.assertEqual(
            self.client.get("/api/v1/reports/sf1/", {"section_id": self.sec_a.id}).status_code, 403
        )

        # 3. Department Head (Math) sees Math teachers/sections ONLY, blocked on Science teacher DTR & sec_b
        self.client.force_authenticate(user=self.dh_math_user)
        today = timezone.localdate()
        self.assertEqual(
            self.client.get(
                "/api/v1/reports/dtr/",
                {"teacher_id": self.teacher_a.id, "month": today.month, "year": today.year},
            ).status_code,
            200,
        )
        self.assertEqual(
            self.client.get(
                "/api/v1/reports/dtr/",
                {"teacher_id": self.adviser_b.id, "month": today.month, "year": today.year},
            ).status_code,
            403,
        )
        self.assertEqual(
            self.client.get("/api/v1/reports/sf1/", {"section_id": self.sec_b.id}).status_code, 403
        )

    def test_chronological_offline_geofence_batch_sync_dedup_and_loafing_evaluation(self):
        self.teacher_a.bound_device_id = "DEV-OFF-BATCH-1"
        self.teacher_a.save(update_fields=["bound_device_id"])

        now = timezone.now()
        today = timezone.localtime(now).date()
        t_in = now - timedelta(hours=2)
        TeacherDailyAttendance.objects.create(
            teacher=self.teacher_a,
            boundary=self.boundary,
            attendance_date=today,
            time_in=t_in,
            status="ON_TIME",
            device_id="DEV-OFF-BATCH-1",
            face_verified_on_device=True,
        )

        # Intentionally submit out-of-order offline pings (plus a future clock-tampered ping)
        u1 = str(uuid.uuid4())  # T-40m: outside campus (starts 10-min grace window)
        u2 = str(uuid.uuid4())  # T-25m: still outside (15m > 10m grace -> triggers LOAFING_ALERT!)
        u3 = str(uuid.uuid4())  # T-10m: returned inside campus -> auto-resolves incident to RETURNED!
        u_future = str(uuid.uuid4())  # +20m in future -> rejected as STALE_GPS_FIX

        payload = {
            "pings": [
                {
                    "client_ping_uuid": u3,
                    "latitude": 8.4858,
                    "longitude": 124.6567,
                    "accuracy_meters": 10.0,
                    "device_id": "DEV-OFF-BATCH-1",
                    "network_type": "NONE",
                    "app_state": "CLOSED",
                    "ping_source": "OFFLINE_QUEUE",
                    "recorded_at": (now - timedelta(minutes=10)).isoformat(),
                },
                {
                    "client_ping_uuid": u1,
                    "latitude": 8.4920,
                    "longitude": 124.6567,
                    "accuracy_meters": 10.0,
                    "device_id": "DEV-OFF-BATCH-1",
                    "network_type": "NONE",
                    "app_state": "CLOSED",
                    "ping_source": "OFFLINE_QUEUE",
                    "recorded_at": (now - timedelta(minutes=40)).isoformat(),
                },
                {
                    "client_ping_uuid": u_future,
                    "latitude": 8.4858,
                    "longitude": 124.6567,
                    "accuracy_meters": 10.0,
                    "device_id": "DEV-OFF-BATCH-1",
                    "network_type": "NONE",
                    "app_state": "BACKGROUND",
                    "ping_source": "OFFLINE_QUEUE",
                    "recorded_at": (now + timedelta(minutes=20)).isoformat(),
                },
                {
                    "client_ping_uuid": u2,
                    "latitude": 8.4925,
                    "longitude": 124.6567,
                    "accuracy_meters": 10.0,
                    "device_id": "DEV-OFF-BATCH-1",
                    "network_type": "NONE",
                    "app_state": "CLOSED",
                    "ping_source": "OFFLINE_QUEUE",
                    "recorded_at": (now - timedelta(minutes=25)).isoformat(),
                },
            ]
        }

        self.client.force_authenticate(user=self.teacher_a_user)
        res1 = self.client.post("/api/v1/campus/pings/offline-sync/", payload, format="json")
        self.assertEqual(res1.status_code, 200, res1.data)
        self.assertEqual(res1.data["synced_count"], 3)
        self.assertEqual(res1.data["rejected_count"], 1)

        # Verify exact chronological loafing creation + auto-return on the synced offline timeline
        self.assertEqual(TeacherLocationPing.objects.filter(teacher=self.teacher_a).count(), 3)
        inc = LoafingIncident.objects.filter(
            teacher=self.teacher_a, incident_type="TEACHER_OUTSIDE_GEOFENCE"
        ).first()
        self.assertIsNotNone(inc)
        self.assertEqual(inc.status, "RETURNED")
        self.assertIsNotNone(inc.resolved_at)

        # Re-submitting the exact same batch is 100% idempotent (zero duplicate rows!)
        res2 = self.client.post("/api/v1/campus/pings/offline-sync/", payload, format="json")
        self.assertEqual(res2.status_code, 200, res2.data)
        self.assertEqual(res2.data["synced_count"], 0)
        self.assertEqual(res2.data["already_synced_count"], 3)
        self.assertEqual(TeacherLocationPing.objects.filter(teacher=self.teacher_a).count(), 3)

        # One malformed ping in a batch must NOT reject valid pings with HTTP 400
        u4 = str(uuid.uuid4())
        u_bad = str(uuid.uuid4())
        mixed_payload = {
            "pings": [
                {
                    "client_ping_uuid": u_bad,
                    "latitude": "not-a-number",
                    "longitude": 124.6567,
                    "device_id": "DEV-OFF-BATCH-1",
                    "device_model": "X" * 150,
                    "ping_source": "OFFLINE_QUEUE",
                    "recorded_at": (now - timedelta(minutes=8)).isoformat(),
                },
                {
                    "client_ping_uuid": u4,
                    "latitude": 8.4858,
                    "longitude": 124.6567,
                    "accuracy_meters": 10.0,
                    "device_id": "DEV-OFF-BATCH-1",
                    "network_type": "NONE",
                    "app_state": "CLOSED",
                    "ping_source": "OFFLINE_QUEUE",
                    "recorded_at": (now - timedelta(minutes=5)).isoformat(),
                },
            ]
        }
        res3 = self.client.post("/api/v1/campus/pings/offline-sync/", mixed_payload, format="json")
        self.assertEqual(res3.status_code, 200, res3.data)
        self.assertEqual(res3.data["synced_count"], 1)
        self.assertEqual(res3.data["rejected_count"], 1)
        statuses_by_uuid = {r["client_ping_uuid"]: r["status"] for r in res3.data["results"]}
        self.assertEqual(statuses_by_uuid.get(u4), "synced")
        self.assertEqual(statuses_by_uuid.get(u_bad), "rejected")

    def test_phase4_my_attendance_history_xls_and_doc_show_on_leave_count(self):
        today = timezone.localdate()
        TeacherDailyAttendance.objects.create(
            teacher=self.teacher_a,
            boundary=self.boundary,
            attendance_date=today,
            status="ON_LEAVE",
        )
        self.client.force_authenticate(user=self.teacher_a_user)

        xls_res = self.client.get("/api/v1/reports/my-attendance-history/", {"export_format": "xls"})
        self.assertEqual(xls_res.status_code, 200)
        self.assertIn("On Leave: 1", xls_res.content.decode("utf-8", errors="ignore"))

        doc_res = self.client.get("/api/v1/reports/my-attendance-history/", {"export_format": "doc"})
        self.assertEqual(doc_res.status_code, 200)
        doc_html = doc_res.content.decode("utf-8", errors="ignore")
        self.assertIn("On Leave: 1", doc_html)
        self.assertNotIn("On Leave: 0", doc_html)

    def test_phase4_teacher_and_user_hard_delete_blocked_with_409_when_history_exists(self):
        self.client.force_authenticate(user=self.admin_user)
        # teacher_a has a ClassPeriod (period_a) -> hard delete blocked with 409
        res_teacher = self.client.delete(f"/api/v1/accounts/teachers/{self.teacher_a.id}/")
        self.assertEqual(res_teacher.status_code, 409)
        self.assertEqual(res_teacher.data["error_code"], "TEACHER_HAS_HISTORY")

        res_user = self.client.delete(f"/api/v1/accounts/users/{self.teacher_a_user.id}/")
        self.assertEqual(res_user.status_code, 409)
        self.assertEqual(res_user.data["error_code"], "TEACHER_HAS_HISTORY")

    def test_phase4_mobile_signin_preserves_active_web_session_and_demo_jti_works(self):
        login_url = "/api/v1/accounts/login/"
        refresh_url = "/api/v1/accounts/token/refresh/"

        # 1. Teacher signs in on Classroom Laptop Web Portal
        web_res = self.client.post(
            login_url,
            {"username": "p5v_teacher_a", "password": "Password2026!"},
            format="json",
        )
        self.assertEqual(web_res.status_code, 200)
        web_access = web_res.data["access"]
        web_refresh = web_res.data["refresh"]

        # 2. Same teacher signs in on Mobile Phone A
        mob_res_1 = self.client.post(
            login_url,
            {
                "username": "p5v_teacher_a",
                "password": "Password2026!",
                "device_id": "PHONE-WEB-KEEP-1",
                "client_platform": "android",
            },
            format="json",
        )
        self.assertEqual(mob_res_1.status_code, 200)
        mob_refresh_1 = mob_res_1.data["refresh"]

        # Classroom Laptop Web session MUST stay alive!
        me_web = self.client.get(
            "/api/v1/accounts/me/", HTTP_AUTHORIZATION=f"Bearer {web_access}"
        )
        self.assertEqual(me_web.status_code, 200)
        ref_web = self.client.post(refresh_url, {"refresh": web_refresh}, format="json")
        self.assertEqual(ref_web.status_code, 200)

        # 3. Second mobile login rotates ONLY prior mobile refresh token, still preserving Web!
        mob_res_2 = self.client.post(
            login_url,
            {
                "username": "p5v_teacher_a",
                "password": "Password2026!",
                "device_id": "PHONE-WEB-KEEP-1",
                "client_platform": "android",
            },
            format="json",
        )
        self.assertEqual(mob_res_2.status_code, 200)
        self.assertEqual(
            self.client.post(refresh_url, {"refresh": mob_refresh_1}, format="json").status_code, 401
        )
        self.assertEqual(
            self.client.get("/api/v1/accounts/me/", HTTP_AUTHORIZATION=f"Bearer {web_access}").status_code,
            200,
        )

        # 4. DemoLoginView whitelists freshly issued access JTI even right after revocation
        revoke_user_access_tokens(self.admin_user.id)
        with override_settings(ENABLE_JUDGE_DEMO=True):
            demo_res = self.client.post("/api/v1/accounts/demo-login/", {"role": "ADMIN"}, format="json")
            self.assertEqual(demo_res.status_code, 200)
            demo_me = self.client.get(
                "/api/v1/accounts/me/", HTTP_AUTHORIZATION=f"Bearer {demo_res.data['access']}"
            )
            self.assertEqual(demo_me.status_code, 200)

    def test_phase4_biometric_nonce_required_and_exit_pass_media_csp_sandbox(self):
        priv, pub_hex, key_id = generate_ed25519_keypair()
        ts_ms = int(time_module.time() * 1000)
        sig = sign_checkin_payload_ed25519(
            private_key=priv,
            user_id=self.teacher_a_user.id,
            device_id="DEV-NONCE-REQ-1",
            timestamp_ms=ts_ms,
            action="TIME_IN",
        )
        self.client.force_authenticate(user=self.teacher_a_user)
        missing_nonce = self.client.post(
            "/api/v1/campus/check-in/",
            {
                "action": "TIME_IN",
                "latitude": 8.4858,
                "longitude": 124.6567,
                "accuracy_meters": 10.0,
                "device_id": "DEV-NONCE-REQ-1",
                "biometric_key_id": key_id,
                "biometric_public_key": pub_hex,
                "biometric_key_algorithm": "ED25519",
                "biometric_signature": sig,
                "biometric_timestamp_ms": ts_ms,
            },
            format="json",
        )
        self.assertEqual(missing_nonce.status_code, 400)
        self.assertEqual(missing_nonce.data["error_code"], "BIOMETRIC_NONCE_REQUIRED")

        # exit_passes/ media responses carry sandbox CSP header
        with tempfile.TemporaryDirectory() as tmpdir:
            ep_dir = Path(tmpdir) / "exit_passes"
            ep_dir.mkdir(parents=True, exist_ok=True)
            pdf_file = ep_dir / "proof.pdf"
            pdf_file.write_bytes(b"%PDF-1.4 test")
            with override_settings(MEDIA_ROOT=tmpdir, USE_NGINX_X_ACCEL_REDIRECT=False):
                sig_param = sign_media_path("exit_passes/proof.pdf")
                self.client.force_authenticate(user=None)
                res = self.client.get(f"/media/exit_passes/proof.pdf?sig={sig_param}")
                try:
                    self.assertEqual(res.status_code, 200)
                    self.assertEqual(res["Content-Security-Policy"], "default-src 'none'; sandbox")
                    self.assertEqual(res["Cache-Control"], "private, no-store")
                finally:
                    res.close()

    def test_phase4_governance_declined_locator_slip_and_owner_only_manual_log_delete(self):
        now = timezone.now()
        declined_slip = ExitPass.objects.create(
            pass_number="EP-DECLINED-DH",
            pass_scope="TEACHER",
            teacher=self.dh_math,
            reason="Personal errand",
            destination="Town",
            issued_by=self.dh_math_user,
            issued_at=now,
            valid_until=now + timedelta(hours=2),
            is_approved=False,
            is_cancelled=True,
        )
        self.client.force_authenticate(user=self.dh_math_user)
        del_slip = self.client.delete(f"/api/v1/attendance/exit-passes/{declined_slip.id}/")
        self.assertEqual(del_slip.status_code, 403)
        self.assertEqual(del_slip.data["error_code"], "PASS_LOCKED")

        # Non-owner leader cannot DELETE another teacher's pending manual time log
        past_day = timezone.localdate() - timedelta(days=5)
        while past_day.weekday() >= 5:
            past_day -= timedelta(days=1)
        req = ManualTimeLogRequest.objects.create(
            teacher=self.teacher_a,
            attendance_date=past_day,
            time_in=time(7, 30),
            time_out=time(16, 30),
            reason="Phone battery died during dismissal.",
            submitted_by=self.teacher_a_user,
        )
        del_log = self.client.delete(f"/api/v1/campus/manual-time-logs/{req.id}/")
        self.assertEqual(del_log.status_code, 403)

    def test_phase4_loafing_incident_check_constraint_and_school_settings_singleton(self):
        with self.assertRaises(IntegrityError):
            with transaction.atomic():
                LoafingIncident.objects.create(
                    incident_type="INVALID_NON_CHOICE",
                    teacher=self.teacher_a,
                    status="OPEN",
                )

        SchoolSettings.objects.all().delete()
        s1 = SchoolSettings.objects.create(school_id="315410", school_name="First School Name")
        s2 = SchoolSettings(school_id="315410", school_name="Updated Singleton School")
        s2.save()
        self.assertEqual(SchoolSettings.objects.count(), 1)
        self.assertEqual(s2.pk, s1.pk)
        self.assertEqual(SchoolSettings.objects.get(pk=s1.pk).school_name, "Updated Singleton School")
