# AttendSure Backend - Duplicate-Safe Offline QR Sync Automated Tests
# File: D:\AttendSure\backend\apps\attendance\test_offline_sync.py

"""
Automated tests verifying:
1. Batch offline QR scans save cleanly preserving original device timestamps and recording synced_at.
2. Resending the exact same client_event_id creates only 1 ClassAttendance row and returns already_synced.
3. Unauthorized teachers cannot sync scans for unassigned class lists, and non-teaching staff are blocked.
4. Malformed timestamps, tampered QR codes, invalid UUIDs, and wrong periods reject cleanly without crashing the batch.
5. /api/v1/health/db/ accepts Cloudflare Tunnel hosts and reports live DB status.
"""

from datetime import date, datetime, time, timedelta
import uuid

from django.contrib.auth import get_user_model
from django.core.cache import cache
from django.utils import timezone
from rest_framework.test import APITestCase

from apps.accounts.models import TeacherProfile, UserProfile
from apps.attendance.models import ClassAttendance, DailyAttendance
from apps.school.models import ClassPeriod, GradeLevel, SchoolYear, Section, Subject
from apps.students.models import Enrollment, Student
from common.qr_signer import sign_student_qr

User = get_user_model()


class OfflineQrSyncEndpointTests(APITestCase):
    def setUp(self):
        cache.clear()
        self.sy = SchoolYear.objects.create(
            name="2026-2027",
            start_date=date(2026, 6, 1),
            end_date=date(2027, 3, 31),
            is_active=True,
        )
        self.grade = GradeLevel.objects.create(level_number=9, code="G9", name="Grade 9")

        # Adviser A (assigned to Section A)
        self.adviser_a_user = User.objects.create_user(
            username="offline_adviser_a",
            password="AttendSure2026!",
            first_name="Elena",
            last_name="Santos",
        )
        UserProfile.objects.create(user=self.adviser_a_user, role="TEACHER")
        self.adviser_a = TeacherProfile.objects.create(
            user=self.adviser_a_user,
            employee_id="EMP-OFF-A",
            can_handle_classes=True,
        )

        # Adviser B (assigned to Section B)
        self.adviser_b_user = User.objects.create_user(
            username="offline_adviser_b",
            password="AttendSure2026!",
            first_name="Marco",
            last_name="Bautista",
        )
        UserProfile.objects.create(user=self.adviser_b_user, role="TEACHER")
        self.adviser_b = TeacherProfile.objects.create(
            user=self.adviser_b_user,
            employee_id="EMP-OFF-B",
            can_handle_classes=True,
        )

        # Non-teaching staff (can_handle_classes=False)
        self.non_teaching_user = User.objects.create_user(
            username="offline_nonteaching",
            password="AttendSure2026!",
            first_name="Lina",
            last_name="Cruz",
        )
        UserProfile.objects.create(user=self.non_teaching_user, role="TEACHER")
        self.non_teaching = TeacherProfile.objects.create(
            user=self.non_teaching_user,
            employee_id="EMP-OFF-NT",
            can_handle_classes=False,
        )

        self.section_a = Section.objects.create(
            school_year=self.sy,
            grade_level=self.grade,
            name="Mabini",
            adviser=self.adviser_a,
        )
        self.section_b = Section.objects.create(
            school_year=self.sy,
            grade_level=self.grade,
            name="Luna",
            adviser=self.adviser_b,
        )

        self.subject_math = Subject.objects.create(code="MATH9", title="Mathematics 9", grade_level=self.grade)
        self.period_a = ClassPeriod.objects.create(
            schedule_code="OFF-SEC-A-1",
            section=self.section_a,
            subject=self.subject_math,
            teacher=self.adviser_a,
            day_of_week="ALL_WEEKDAYS",
            start_time=time(7, 30),
            end_time=time(8, 30),
        )
        self.period_b = ClassPeriod.objects.create(
            schedule_code="OFF-SEC-B-1",
            section=self.section_b,
            subject=self.subject_math,
            teacher=self.adviser_b,
            day_of_week="ALL_WEEKDAYS",
            start_time=time(7, 30),
            end_time=time(8, 30),
        )

        # Two active students in Section A: one ENROLLED, one TRANSFERRED_IN
        self.student_a1 = Student.objects.create(
            lrn="127901260101",
            first_name="Ana",
            last_name="Reyes",
            gender="Female",
            birth_date=date(2011, 4, 15),
            is_active=True,
        )
        self.enrollment_a1 = Enrollment.objects.create(
            student=self.student_a1,
            section=self.section_a,
            status="ENROLLED",
        )
        self.student_a2 = Student.objects.create(
            lrn="127901260102",
            first_name="Paolo",
            last_name="Diaz",
            gender="Male",
            birth_date=date(2011, 7, 22),
            is_active=True,
        )
        self.enrollment_a2 = Enrollment.objects.create(
            student=self.student_a2,
            section=self.section_a,
            status="TRANSFERRED_IN",
        )

        # Student in Adviser B's unassigned section
        self.student_b1 = Student.objects.create(
            lrn="127901260201",
            first_name="Carla",
            last_name="Mendoza",
            gender="Female",
            birth_date=date(2011, 9, 10),
            is_active=True,
        )
        self.enrollment_b1 = Enrollment.objects.create(
            student=self.student_b1,
            section=self.section_b,
            status="ENROLLED",
        )

        self.qr_a1 = sign_student_qr(self.student_a1.lrn, self.student_a1.qr_token)
        self.qr_a2 = sign_student_qr(self.student_a2.lrn, self.student_a2.qr_token)
        self.qr_b1 = sign_student_qr(self.student_b1.lrn, self.student_b1.qr_token)
        self.sync_url = "/api/v1/attendance/offline-sync/"

    def tearDown(self):
        cache.clear()

    def test_batch_offline_qr_scans_preserve_original_timestamps_and_record_synced_at(self):
        self.client.force_authenticate(user=self.adviser_a_user)

        # Build two realistic offline timestamps on yesterday's school date so both are strictly in the past
        target_day = timezone.localdate() - timedelta(days=1)
        tz = timezone.get_current_timezone()
        on_time_dt = timezone.make_aware(datetime.combine(target_day, time(7, 35, 12)), tz)
        late_dt = timezone.make_aware(datetime.combine(target_day, time(7, 52, 40)), tz)

        ev1 = str(uuid.uuid4())
        ev2 = str(uuid.uuid4())

        resp = self.client.post(
            self.sync_url,
            {
                "scans": [
                    {
                        "client_event_id": ev1,
                        "qr_token": self.qr_a1,
                        "student_lrn": self.student_a1.lrn,
                        "period_id": self.period_a.id,
                        "scan_type": "CLASS_QR",
                        "scanned_at": on_time_dt.isoformat(),
                    },
                    {
                        "client_event_id": ev2,
                        "qr_token": self.qr_a2,
                        "student_lrn": self.student_a2.lrn,
                        "period_id": self.period_a.id,
                        "scan_type": "CLASS_QR",
                        "scanned_at": late_dt.isoformat(),
                    },
                ]
            },
            format="json",
        )

        self.assertEqual(resp.status_code, 200)
        data = resp.json()
        self.assertTrue(data["ok"])
        self.assertEqual(data["synced_count"], 2)
        self.assertEqual(data["already_synced_count"], 0)
        self.assertEqual(data["rejected_count"], 0)
        self.assertEqual(len(data["results"]), 2)
        self.assertEqual(data["results"][0]["status"], "synced")
        self.assertEqual(data["results"][0]["attendance_status"], "PRESENT")
        self.assertEqual(data["results"][1]["status"], "synced")
        self.assertEqual(data["results"][1]["attendance_status"], "LATE")

        row1 = ClassAttendance.objects.get(client_scan_uuid=ev1)
        row2 = ClassAttendance.objects.get(client_scan_uuid=ev2)
        self.assertEqual(row1.scanned_at, on_time_dt)
        self.assertEqual(row2.scanned_at, late_dt)
        self.assertIsNotNone(row1.synced_at)
        self.assertIsNotNone(row2.synced_at)
        self.assertGreater(row1.synced_at, row1.scanned_at)
        self.assertEqual(row1.status, "PRESENT")
        self.assertEqual(row2.status, "LATE")
        self.assertEqual(
            DailyAttendance.objects.filter(
                enrollment__in=[self.enrollment_a1, self.enrollment_a2],
                attendance_date=target_day,
            ).count(),
            2,
        )

    def test_duplicate_client_event_id_creates_one_record_and_returns_already_synced(self):
        self.client.force_authenticate(user=self.adviser_a_user)

        ev_id = str(uuid.uuid4())
        offline_dt = timezone.now() - timedelta(minutes=12)
        payload = {
            "client_event_id": ev_id,
            "qr_token": self.qr_a1,
            "period_id": self.period_a.id,
            "scanned_at": offline_dt.isoformat(),
        }

        # 1. Duplicate within the same batch
        first_resp = self.client.post(self.sync_url, {"scans": [payload, payload]}, format="json")
        self.assertEqual(first_resp.status_code, 200)
        first_data = first_resp.json()
        self.assertEqual(first_data["synced_count"], 1)
        self.assertEqual(first_data["already_synced_count"], 1)
        self.assertEqual(first_data["rejected_count"], 0)
        self.assertEqual(first_data["results"][0]["status"], "synced")
        self.assertEqual(first_data["results"][1]["status"], "already_synced")
        self.assertEqual(ClassAttendance.objects.filter(client_scan_uuid=ev_id).count(), 1)

        # 2. Resending exact same client_event_id in a subsequent reconnect retry
        second_resp = self.client.post(self.sync_url, {"scans": [payload]}, format="json")
        self.assertEqual(second_resp.status_code, 200)
        second_data = second_resp.json()
        self.assertEqual(second_data["synced_count"], 0)
        self.assertEqual(second_data["already_synced_count"], 1)
        self.assertEqual(second_data["duplicate_count"], 1)
        self.assertEqual(second_data["rejected_count"], 0)
        self.assertEqual(second_data["results"][0]["client_event_id"], ev_id)
        self.assertEqual(second_data["results"][0]["status"], "already_synced")
        self.assertEqual(ClassAttendance.objects.filter(client_scan_uuid=ev_id).count(), 1)

    def test_unauthorized_users_and_unassigned_sections_are_blocked(self):
        offline_dt = (timezone.now() - timedelta(minutes=5)).isoformat()

        # 1. Unauthenticated request is rejected with 401
        unauth_resp = self.client.post(
            self.sync_url,
            {"scans": [{"client_event_id": str(uuid.uuid4()), "qr_token": self.qr_a1, "scanned_at": offline_dt}]},
            format="json",
        )
        self.assertEqual(unauth_resp.status_code, 401)

        # 2. Non-teaching staff (can_handle_classes=False) is rejected with 403
        self.client.force_authenticate(user=self.non_teaching_user)
        nt_resp = self.client.post(
            self.sync_url,
            {"scans": [{"client_event_id": str(uuid.uuid4()), "qr_token": self.qr_a1, "scanned_at": offline_dt}]},
            format="json",
        )
        self.assertEqual(nt_resp.status_code, 403)

        # 3. Adviser A cannot sync a student from Adviser B's unassigned section
        self.client.force_authenticate(user=self.adviser_a_user)
        ev_unassigned = str(uuid.uuid4())
        cross_resp = self.client.post(
            self.sync_url,
            {
                "scans": [
                    {
                        "client_event_id": ev_unassigned,
                        "qr_token": self.qr_b1,
                        "period_id": self.period_b.id,
                        "scanned_at": offline_dt,
                    }
                ]
            },
            format="json",
        )
        self.assertEqual(cross_resp.status_code, 200)
        cross_data = cross_resp.json()
        self.assertEqual(cross_data["synced_count"], 0)
        self.assertEqual(cross_data["rejected_count"], 1)
        self.assertEqual(cross_data["results"][0]["status"], "rejected")
        self.assertIn("not assigned", cross_data["results"][0]["reason"].lower())
        self.assertEqual(ClassAttendance.objects.filter(enrollment=self.enrollment_b1).count(), 0)

    def test_malformed_timestamps_invalid_qr_and_wrong_period_rejected_without_crashing_batch(self):
        self.client.force_authenticate(user=self.adviser_a_user)
        valid_dt = (timezone.now() - timedelta(minutes=8)).isoformat()
        future_dt = (timezone.now() + timedelta(hours=2)).isoformat()
        valid_ev = str(uuid.uuid4())

        resp = self.client.post(
            self.sync_url,
            {
                "scans": [
                    {
                        "client_event_id": valid_ev,
                        "qr_token": self.qr_a1,
                        "period_id": self.period_a.id,
                        "scanned_at": valid_dt,
                    },
                    {
                        "client_event_id": str(uuid.uuid4()),
                        "qr_token": self.qr_a2,
                        "period_id": self.period_a.id,
                        "scanned_at": "not-a-valid-timestamp",
                    },
                    {
                        "client_event_id": str(uuid.uuid4()),
                        "qr_token": self.qr_a2,
                        "period_id": self.period_a.id,
                        "scanned_at": future_dt,
                    },
                    {
                        "client_event_id": str(uuid.uuid4()),
                        "qr_token": "UNSIGNED-127901260102",
                        "period_id": self.period_a.id,
                        "scanned_at": valid_dt,
                    },
                    {
                        "client_event_id": "invalid-uuid-value",
                        "qr_token": self.qr_a2,
                        "period_id": self.period_a.id,
                        "scanned_at": valid_dt,
                    },
                    {
                        "client_event_id": str(uuid.uuid4()),
                        "qr_token": self.qr_a2,
                        "period_id": self.period_b.id,  # Wrong section's period
                        "scanned_at": valid_dt,
                    },
                ]
            },
            format="json",
        )

        self.assertEqual(resp.status_code, 200)
        data = resp.json()
        self.assertEqual(data["synced_count"], 1)
        self.assertEqual(data["rejected_count"], 5)
        self.assertEqual(len(data["results"]), 6)
        self.assertEqual(data["results"][0]["status"], "synced")
        for idx in range(1, 6):
            self.assertEqual(data["results"][idx]["status"], "rejected")
            self.assertTrue(bool(data["results"][idx]["reason"]))
        self.assertEqual(ClassAttendance.objects.filter(client_scan_uuid=valid_ev).count(), 1)

    def test_offline_scan_upgrades_existing_absent_row_to_present_or_late(self):
        self.client.force_authenticate(user=self.adviser_a_user)
        target_day = timezone.localdate() - timedelta(days=1)
        tz = timezone.get_current_timezone()
        late_dt = timezone.make_aware(datetime.combine(target_day, time(7, 55, 0)), tz)

        # Student was marked ABSENT earlier before offline QR queue uploaded
        absent_row = ClassAttendance.objects.create(
            enrollment=self.enrollment_a1,
            class_period=self.period_a,
            attendance_date=target_day,
            status="ABSENT",
            scan_method="MANUAL",
        )
        DailyAttendance.objects.create(
            enrollment=self.enrollment_a1,
            attendance_date=target_day,
            status="ABSENT",
        )

        ev_id = str(uuid.uuid4())
        resp = self.client.post(
            self.sync_url,
            {
                "scans": [
                    {
                        "client_event_id": ev_id,
                        "qr_token": self.qr_a1,
                        "period_id": self.period_a.id,
                        "scanned_at": late_dt.isoformat(),
                    }
                ]
            },
            format="json",
        )
        self.assertEqual(resp.status_code, 200)
        data = resp.json()
        self.assertEqual(data["synced_count"], 1)
        self.assertEqual(data["already_synced_count"], 0)
        self.assertEqual(data["results"][0]["status"], "synced")
        self.assertEqual(data["results"][0]["attendance_status"], "LATE")

        absent_row.refresh_from_db()
        self.assertEqual(absent_row.status, "LATE")
        self.assertEqual(absent_row.scan_method, "QR")
        self.assertEqual(str(absent_row.client_scan_uuid), ev_id)
        self.assertEqual(absent_row.scanned_at, late_dt)
        self.assertIsNotNone(absent_row.synced_at)

        daily = DailyAttendance.objects.get(enrollment=self.enrollment_a1, attendance_date=target_day)
        self.assertEqual(daily.status, "LATE")

    def test_health_db_endpoint_accepts_cloudflare_tunnel_hosts(self):
        for host in ("macasandig.attendsure.com.ph", "school-campus.trycloudflare.com"):
            resp = self.client.get("/api/v1/health/db/", HTTP_HOST=host)
            self.assertEqual(resp.status_code, 200, host)
            data = resp.json()
            self.assertTrue(data["ok"])
            self.assertEqual(data["database"], "CONNECTED")
