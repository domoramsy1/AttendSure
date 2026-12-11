# AttendSure Backend - Automated Tests for 30-Day SARDO & Loafing Incident PDF Downloads
# File: D:\AttendSure\backend\apps\reports\test_sardo_and_loafing_pdfs.py

import base64
from datetime import date, datetime, time, timedelta
from decimal import Decimal
import zlib

from django.contrib.auth.models import User
from django.core.cache import cache
from django.test import TestCase
from django.utils import timezone
from rest_framework.test import APIClient

from apps.accounts.models import AuditLog, Department, PositionTitle, TeacherProfile, UserProfile
from apps.attendance.models import ClassAttendance, DailyAttendance, ExitPass
from apps.campus.models import CampusBoundary, LoafingIncident, TeacherLocationPing
from apps.reports.selectors import (
    get_loafing_incident_pdf_payload,
    get_sardo_risk_pdf_payload,
)
from apps.school.models import (
    AdministrativeDivision,
    ClassPeriod,
    GradeLevel,
    SchoolSettings,
    SchoolYear,
    Section,
    Subject,
)
from apps.students.models import Enrollment, Student


def _extract_pdf_text_streams(pdf_bytes: bytes) -> str:
    """Decode ASCII85 + FlateDecode streams inside a ReportLab PDF to inspect rendered labels."""
    chunks: list[str] = []
    pos = 0
    while True:
        start = pdf_bytes.find(b"stream", pos)
        if start == -1:
            break
        stream_start = start + len(b"stream")
        if pdf_bytes[stream_start : stream_start + 2] == b"\r\n":
            stream_start += 2
        elif pdf_bytes[stream_start : stream_start + 1] == b"\n":
            stream_start += 1
        end = pdf_bytes.find(b"endstream", stream_start)
        if end == -1:
            break
        raw_stream = pdf_bytes[stream_start:end].strip()
        decoded_bytes = raw_stream
        if decoded_bytes.endswith(b"~>"):
            try:
                decoded_bytes = base64.a85decode(decoded_bytes, adobe=True)
            except Exception:
                pass
        try:
            chunks.append(zlib.decompress(decoded_bytes).decode("latin-1", errors="ignore"))
        except zlib.error:
            chunks.append(decoded_bytes.decode("latin-1", errors="ignore"))
        pos = end + len(b"endstream")
    return "\n".join(chunks)


class SardoAndLoafingPdfExportTests(TestCase):
    """Covers RBAC, filters, validation, escaping, empty states, and valid PDF bytes for both new endpoints."""

    def setUp(self):
        cache.clear()
        self.today = timezone.localdate()
        self.tz = timezone.get_current_timezone()

        self.sy = SchoolYear.objects.create(
            name="2026-2027",
            start_date=self.today - timedelta(days=120),
            end_date=self.today + timedelta(days=180),
            is_active=True,
        )
        self.division = AdministrativeDivision.objects.create(
            region="Region X",
            division="Division of Cagayan de Oro City",
            district="East District",
        )
        self.grade7 = GradeLevel.objects.create(level_number=7, code="G7", name="Grade 7", stage="JHS")
        self.grade8 = GradeLevel.objects.create(level_number=8, code="G8", name="Grade 8", stage="JHS")
        self.dept_math = Department.objects.create(name="Mathematics")
        self.dept_sci = Department.objects.create(name="Science")
        self.pos_teacher = PositionTitle.objects.create(title="Teacher I")
        self.pos_head = PositionTitle.objects.create(title="Head Teacher III")
        self.pos_principal = PositionTitle.objects.create(title="School Principal II")

        # 1. System Administrator
        self.admin_user = User.objects.create_user(
            username="pdf_admin",
            password="Password!123",
            first_name="System",
            last_name="Admin",
            is_staff=True,
        )
        UserProfile.objects.update_or_create(user=self.admin_user, defaults={"role": "ADMIN"})

        # 2. School Principal (can_handle_classes=False, still allowed as leader)
        self.principal_user = User.objects.create_user(
            username="pdf_principal",
            password="Password!123",
            first_name="Elena",
            last_name="Santos",
        )
        UserProfile.objects.update_or_create(user=self.principal_user, defaults={"role": "PRINCIPAL"})
        self.principal_profile = TeacherProfile.objects.create(
            user=self.principal_user,
            employee_id="EMP-PDF-PRIN",
            department=self.dept_math,
            position=self.pos_principal,
            can_handle_classes=False,
        )

        # 3. Department Head
        self.dept_head_user = User.objects.create_user(
            username="pdf_dept_head",
            password="Password!123",
            first_name="Roberto",
            last_name="Navarro",
        )
        UserProfile.objects.update_or_create(user=self.dept_head_user, defaults={"role": "DEPT_HEAD"})
        self.dept_head_profile = TeacherProfile.objects.create(
            user=self.dept_head_user,
            employee_id="EMP-PDF-DH",
            department=self.dept_math,
            position=self.pos_head,
            can_handle_classes=True,
        )

        # 4. Classroom Teacher / Adviser A (Grade 7 - Rizal, Math Dept)
        self.teacher_a_user = User.objects.create_user(
            username="pdf_teacher_a",
            password="Password!123",
            first_name="Maria",
            last_name="Clara",
        )
        UserProfile.objects.update_or_create(user=self.teacher_a_user, defaults={"role": "TEACHER"})
        self.teacher_a = TeacherProfile.objects.create(
            user=self.teacher_a_user,
            employee_id="EMP-PDF-TA",
            department=self.dept_math,
            position=self.pos_teacher,
            can_handle_classes=True,
        )

        # 4b. Classroom Teacher / Adviser B (Grade 8 - Bonifacio, Science Dept)
        self.teacher_b_user = User.objects.create_user(
            username="pdf_teacher_b",
            password="Password!123",
            first_name="Jose",
            last_name="Rizal",
        )
        UserProfile.objects.update_or_create(user=self.teacher_b_user, defaults={"role": "TEACHER"})
        self.teacher_b = TeacherProfile.objects.create(
            user=self.teacher_b_user,
            employee_id="EMP-PDF-TB",
            department=self.dept_sci,
            position=self.pos_teacher,
            can_handle_classes=True,
        )

        # 5. Non-Teaching Staff (can_handle_classes=False -> HTTP 403)
        self.non_teaching_user = User.objects.create_user(
            username="pdf_nonteaching",
            password="Password!123",
            first_name="Pedro",
            last_name="Penduko",
        )
        UserProfile.objects.update_or_create(user=self.non_teaching_user, defaults={"role": "TEACHER"})
        self.non_teaching_profile = TeacherProfile.objects.create(
            user=self.non_teaching_user,
            employee_id="EMP-PDF-NT",
            department=self.dept_math,
            position=self.pos_teacher,
            can_handle_classes=False,
        )

        # Unprofiled non-leader user -> HTTP 403
        self.unprofiled_user = User.objects.create_user(
            username="pdf_unprofiled",
            password="Password!123",
            first_name="No",
            last_name="Profile",
        )
        UserProfile.objects.update_or_create(user=self.unprofiled_user, defaults={"role": "TEACHER"})

        self.boundary = CampusBoundary.objects.create(
            campus_name="Main School Campus",
            center_latitude=Decimal("8.485800"),
            center_longitude=Decimal("124.656700"),
            radius_meters=150,
            is_active=True,
        )
        SchoolSettings.objects.create(
            school_id="304199",
            school_name="Macasandig National High School",
            division_ref=self.division,
            active_school_year=self.sy,
            campus_boundary=self.boundary,
            address="Brgy. Macasandig, Cagayan de Oro City",
            principal_teacher=self.principal_profile,
        )

        # Sections & Class Periods
        self.sec_a = Section.objects.create(
            name="Rizal",
            code="G7-RIZAL",
            school_year=self.sy,
            grade_level=self.grade7,
            adviser=self.teacher_a,
            room_name="Room 101",
        )
        self.sec_b = Section.objects.create(
            name="Bonifacio",
            code="G8-BONI",
            school_year=self.sy,
            grade_level=self.grade8,
            adviser=self.teacher_b,
            room_name="Room 202",
        )
        self.subj_math = Subject.objects.create(code="MATH7", title="Mathematics 7", grade_level=self.grade7)
        self.subj_sci = Subject.objects.create(code="SCI8", title="Science 8", grade_level=self.grade8)
        self.period_a = ClassPeriod.objects.create(
            schedule_code="G7-MATH7",
            section=self.sec_a,
            subject=self.subj_math,
            teacher=self.teacher_a,
            day_of_week="ALL_WEEKDAYS",
            start_time=time(7, 30),
            end_time=time(8, 30),
        )
        self.period_b = ClassPeriod.objects.create(
            schedule_code="G8-SCI8",
            section=self.sec_b,
            subject=self.subj_sci,
            teacher=self.teacher_b,
            day_of_week="ALL_WEEKDAYS",
            start_time=time(8, 30),
            end_time=time(9, 30),
        )

        # Students:
        # 1) Critical SARDO in sec_a (5 absences + XML special chars in name -> score >= 75)
        self.stu_crit = Student.objects.create(
            lrn="120000000001",
            first_name="Juan <script>alert(1)</script>",
            last_name="Dela Cruz & Sons",
            gender="Male",
            birth_date=date(2013, 5, 10),
        )
        self.enr_crit = Enrollment.objects.create(
            student=self.stu_crit,
            section=self.sec_a,
            status="ENROLLED",
        )
        for offset in range(1, 6):
            DailyAttendance.objects.create(
                enrollment=self.enr_crit,
                attendance_date=self.today - timedelta(days=offset),
                status="ABSENT",
            )
        ClassAttendance.objects.create(
            enrollment=self.enr_crit,
            class_period=self.period_a,
            attendance_date=self.today - timedelta(days=6),
            status="LATE",
        )

        # 2) Early Warning student in sec_b with TRANSFERRED_IN status (2 absences -> score = 30)
        self.stu_warn = Student.objects.create(
            lrn="120000000002",
            first_name="Ana",
            last_name="<b>Reyes</b>",
            gender="Female",
            birth_date=date(2012, 8, 14),
        )
        self.enr_warn = Enrollment.objects.create(
            student=self.stu_warn,
            section=self.sec_b,
            status="TRANSFERRED_IN",
        )
        for offset in range(1, 3):
            DailyAttendance.objects.create(
                enrollment=self.enr_warn,
                attendance_date=self.today - timedelta(days=offset),
                status="ABSENT",
            )

        # 3) Healthy student in sec_a (0 absences -> score = 0, should not be flagged)
        self.stu_ok = Student.objects.create(
            lrn="120000000003",
            first_name="Carla",
            last_name="Diaz",
            gender="Female",
            birth_date=date(2013, 2, 12),
        )
        self.enr_ok = Enrollment.objects.create(
            student=self.stu_ok,
            section=self.sec_a,
            status="ENROLLED",
        )
        DailyAttendance.objects.create(
            enrollment=self.enr_ok,
            attendance_date=self.today - timedelta(days=1),
            status="PRESENT",
        )

        # Loafing incidents covering all 4 types across different dates & statuses
        self.ping_outside = TeacherLocationPing.objects.create(
            teacher=self.teacher_a,
            boundary=self.boundary,
            latitude=Decimal("8.489500"),
            longitude=Decimal("124.656700"),
            zone_status="LOAFING_ALERT",
            recorded_at=timezone.make_aware(datetime.combine(self.today, time(9, 15)), self.tz),
        )
        self.inc_outside = LoafingIncident.objects.create(
            incident_type="TEACHER_OUTSIDE_GEOFENCE",
            status="OPEN",
            teacher=self.teacher_a,
            trigger_ping=self.ping_outside,
            detected_at=timezone.make_aware(datetime.combine(self.today, time(9, 15)), self.tz),
            remarks="Outside boundary <tag> & unexcused",
        )
        self.inc_signal = LoafingIncident.objects.create(
            incident_type="TEACHER_SIGNAL_LOST",
            status="EXCUSED",
            teacher=self.teacher_b,
            detected_at=timezone.make_aware(
                datetime.combine(self.today - timedelta(days=2), time(10, 30)), self.tz
            ),
            resolved_at=timezone.make_aware(
                datetime.combine(self.today - timedelta(days=2), time(11, 5)), self.tz
            ),
            reviewed_by=self.principal_user,
            remarks="Power outage in science wing",
        )
        self.inc_cutting = LoafingIncident.objects.create(
            incident_type="STUDENT_CUTTING_CLASS",
            status="CONFIRMED_LOAFING",
            enrollment=self.enr_crit,
            class_period=self.period_a,
            detected_at=timezone.make_aware(
                datetime.combine(self.today - timedelta(days=1), time(8, 10)), self.tz
            ),
            resolved_at=timezone.make_aware(
                datetime.combine(self.today - timedelta(days=1), time(14, 0)), self.tz
            ),
            reviewed_by=self.dept_head_user,
            remarks="Missed Math 7 after morning arrival",
        )
        self.exit_pass = ExitPass.objects.create(
            pass_number="EP-2026-TEST01",
            pass_scope="STUDENT",
            enrollment=self.enr_warn,
            reason="Clinic visit",
            issued_by=self.teacher_b_user,
            issued_at=timezone.make_aware(
                datetime.combine(self.today - timedelta(days=3), time(9, 0)), self.tz
            ),
            valid_until=timezone.make_aware(
                datetime.combine(self.today - timedelta(days=3), time(10, 0)), self.tz
            ),
        )
        self.inc_expired = LoafingIncident.objects.create(
            incident_type="EXPIRED_EXIT_PASS",
            status="RETURNED",
            enrollment=self.enr_warn,
            exit_pass=self.exit_pass,
            detected_at=timezone.make_aware(
                datetime.combine(self.today - timedelta(days=3), time(10, 20)), self.tz
            ),
            resolved_at=timezone.make_aware(
                datetime.combine(self.today - timedelta(days=3), time(10, 45)), self.tz
            ),
            reviewed_by=self.dept_head_user,
            remarks="Returned late from clinic",
        )

    def tearDown(self):
        cache.clear()
        super().tearDown()

    def _client(self, user: User | None = None) -> APIClient:
        c = APIClient()
        if user is not None:
            c.force_authenticate(user=user)
        return c

    def _assert_valid_pdf_response(self, res, expected_prefix: str):
        self.assertEqual(res.status_code, 200, getattr(res, "content", b""))
        self.assertEqual(res["Content-Type"], "application/pdf")
        disposition = res["Content-Disposition"]
        self.assertIn("attachment;", disposition)
        self.assertIn(expected_prefix, disposition)
        self.assertIn(self.today.strftime("%Y-%m-%d"), disposition)
        self.assertTrue(disposition.endswith('.pdf"'))
        self.assertEqual(res["X-Content-Type-Options"], "nosniff")
        self.assertTrue(res.content.startswith(b"%PDF"), "Response body must start with %PDF")
        self.assertGreater(len(res.content), 800)

    # ------------------------------------------------------------------
    # 1. Authorized PDF responses & headers across all allowed roles
    # ------------------------------------------------------------------

    def test_sardo_pdf_authorized_roles_return_valid_pdf_and_headers(self):
        for user in (
            self.admin_user,
            self.principal_user,
            self.dept_head_user,
            self.teacher_a_user,
        ):
            res = self._client(user).get(
                "/api/v1/reports/dropout-risk/pdf/",
                HTTP_ACCEPT="application/pdf",
            )
            self._assert_valid_pdf_response(res, "AttendSure_30Day_SARDO_Risk_List_")
            decoded = _extract_pdf_text_streams(res.content)
            self.assertIn("30-Day SARDO Risk List", decoded)
            self.assertIn("Page 1 of", decoded)
            self.assertIn("Prepared by:", decoded)
            self.assertIn("Noted by:", decoded)

        self.assertGreaterEqual(
            AuditLog.objects.filter(table_name="deped_reports", action="EXPORT").count(), 4
        )

    def test_loafing_pdf_authorized_roles_return_valid_pdf_and_headers(self):
        for user in (
            self.admin_user,
            self.principal_user,
            self.dept_head_user,
            self.teacher_a_user,
        ):
            res = self._client(user).get(
                "/api/v1/reports/loafing-incidents/pdf/",
                HTTP_ACCEPT="application/pdf",
            )
            self._assert_valid_pdf_response(res, "AttendSure_Loafing_Incident_Report_")
            decoded = _extract_pdf_text_streams(res.content)
            self.assertIn("Loafing and Campus Monitoring Incident Report", decoded)
            self.assertIn("Page 1 of", decoded)
            self.assertIn("Prepared by:", decoded)
            self.assertIn("Noted by:", decoded)

        self.assertGreaterEqual(
            AuditLog.objects.filter(table_name="loafing_incidents", action="EXPORT").count(), 4
        )

    # ------------------------------------------------------------------
    # 2. Filters & strict input validation (HTTP 400)
    # ------------------------------------------------------------------

    def test_sardo_pdf_filters_and_invalid_params_return_400(self):
        # Admin unfiltered includes both ENROLLED critical & TRANSFERRED_IN early warning (excludes healthy student)
        full_payload = get_sardo_risk_pdf_payload(user=self.admin_user)
        lrns = {s["lrn"] for s in full_payload["students"]}
        self.assertEqual(lrns, {"120000000001", "120000000002"})
        self.assertEqual(full_payload["summary"]["critical_sardo_count"], 1)
        self.assertEqual(full_payload["summary"]["early_warning_count"], 1)

        # Risk level filter
        crit_payload = get_sardo_risk_pdf_payload(user=self.admin_user, risk_level="CRITICAL_SARDO")
        self.assertEqual([s["lrn"] for s in crit_payload["students"]], ["120000000001"])

        warn_payload = get_sardo_risk_pdf_payload(user=self.admin_user, risk_level="EARLY_WARNING")
        self.assertEqual([s["lrn"] for s in warn_payload["students"]], ["120000000002"])

        # Grade & Section & Search filters
        sec_payload = get_sardo_risk_pdf_payload(user=self.admin_user, section_id=self.sec_a.id)
        self.assertEqual([s["lrn"] for s in sec_payload["students"]], ["120000000001"])

        gl_payload = get_sardo_risk_pdf_payload(user=self.admin_user, grade_level_id=self.grade8.id)
        self.assertEqual([s["lrn"] for s in gl_payload["students"]], ["120000000002"])

        search_payload = get_sardo_risk_pdf_payload(user=self.admin_user, search="120000000002")
        self.assertEqual([s["lrn"] for s in search_payload["students"]], ["120000000002"])

        # Valid filtered API request returns 200 PDF
        client = self._client(self.admin_user)
        res_ok = client.get(
            f"/api/v1/reports/dropout-risk/pdf/?section_id={self.sec_a.id}&grade_level_id={self.grade7.id}&risk_level=CRITICAL_SARDO&search=Dela"
        )
        self._assert_valid_pdf_response(res_ok, "AttendSure_30Day_SARDO_Risk_List_")

        # Invalid parameters return HTTP 400
        for bad_qs in (
            "section_id=abc",
            "section_id=0",
            "grade_level_id=-5",
            "grade_level_id=xyz",
            "risk_level=SUPER_HIGH",
            f"search={'a' * 121}",
        ):
            res_bad = client.get(f"/api/v1/reports/dropout-risk/pdf/?{bad_qs}")
            self.assertEqual(res_bad.status_code, 400, f"Expected 400 for {bad_qs}, got {res_bad.status_code}")

    def test_loafing_pdf_filters_manila_bounds_and_invalid_params_return_400(self):
        # Full admin payload has all 4 incident types
        full = get_loafing_incident_pdf_payload(user=self.admin_user)
        self.assertEqual(full["summary"]["total_incidents"], 4)
        self.assertEqual(full["summary"]["open_count"], 1)
        self.assertEqual(full["summary"]["resolved_count"], 3)
        self.assertEqual(full["summary"]["by_type"]["TEACHER_OUTSIDE_GEOFENCE"], 1)
        self.assertEqual(full["summary"]["by_type"]["TEACHER_SIGNAL_LOST"], 1)
        self.assertEqual(full["summary"]["by_type"]["STUDENT_CUTTING_CLASS"], 1)
        self.assertEqual(full["summary"]["by_type"]["EXPIRED_EXIT_PASS"], 1)

        # Early-morning Manila timestamp (12:30 AM PHT = previous UTC day) must match today's Manila date!
        early_am_inc = LoafingIncident.objects.create(
            incident_type="TEACHER_OUTSIDE_GEOFENCE",
            status="OPEN",
            teacher=self.teacher_a,
            detected_at=timezone.make_aware(datetime.combine(self.today, time(0, 30)), self.tz),
            remarks="Early morning PHT event",
        )
        today_only = get_loafing_incident_pdf_payload(
            user=self.admin_user, date_from=self.today, date_to=self.today
        )
        today_ids = {r["id"] for r in today_only["incidents"]}
        self.assertIn(early_am_inc.id, today_ids)
        self.assertIn(self.inc_outside.id, today_ids)
        self.assertNotIn(self.inc_cutting.id, today_ids)

        # Filter by incident_type, status, department_id, section_id
        by_type = get_loafing_incident_pdf_payload(
            user=self.admin_user, incident_type="STUDENT_CUTTING_CLASS"
        )
        self.assertEqual([r["id"] for r in by_type["incidents"]], [self.inc_cutting.id])

        by_status = get_loafing_incident_pdf_payload(user=self.admin_user, status_filter="EXCUSED")
        self.assertEqual([r["id"] for r in by_status["incidents"]], [self.inc_signal.id])

        by_dept = get_loafing_incident_pdf_payload(
            user=self.admin_user, department_id=self.dept_sci.id
        )
        self.assertEqual({r["id"] for r in by_dept["incidents"]}, {self.inc_signal.id, self.inc_expired.id})

        by_sec = get_loafing_incident_pdf_payload(user=self.admin_user, section_id=self.sec_a.id)
        self.assertEqual([r["id"] for r in by_sec["incidents"]], [self.inc_cutting.id])

        # Valid filtered API request returns 200 PDF
        client = self._client(self.admin_user)
        d_from = (self.today - timedelta(days=5)).isoformat()
        d_to = self.today.isoformat()
        res_ok = client.get(
            f"/api/v1/reports/loafing-incidents/pdf/?date_from={d_from}&date_to={d_to}&incident_type=STUDENT_CUTTING_CLASS&status=CONFIRMED_LOAFING&section_id={self.sec_a.id}"
        )
        self._assert_valid_pdf_response(res_ok, "AttendSure_Loafing_Incident_Report_")

        # Invalid parameters return HTTP 400
        for bad_qs in (
            "date_from=not-a-date",
            "date_to=2026-02-31",
            "date_from=2026/12/01",
            f"date_from={self.today.isoformat()}&date_to={(self.today - timedelta(days=2)).isoformat()}",
            "incident_type=UNKNOWN_ALERT",
            "status=UNKNOWN_STATUS",
            "department_id=abc",
            "department_id=0",
            "section_id=-1",
        ):
            res_bad = client.get(f"/api/v1/reports/loafing-incidents/pdf/?{bad_qs}")
            self.assertEqual(res_bad.status_code, 400, f"Expected 400 for {bad_qs}, got {res_bad.status_code}")

    # ------------------------------------------------------------------
    # 3. Empty filter results still return valid %PDF
    # ------------------------------------------------------------------

    def test_empty_filter_results_return_clean_valid_pdfs(self):
        client = self._client(self.admin_user)

        res_sardo_empty = client.get("/api/v1/reports/dropout-risk/pdf/?search=ZZZ_NO_MATCH_999")
        self._assert_valid_pdf_response(res_sardo_empty, "AttendSure_30Day_SARDO_Risk_List_")
        sardo_text = _extract_pdf_text_streams(res_sardo_empty.content)
        self.assertIn("No students flagged under the selected filters.", sardo_text)

        res_loaf_empty = client.get(
            "/api/v1/reports/loafing-incidents/pdf/?date_from=2020-01-01&date_to=2020-01-31"
        )
        self._assert_valid_pdf_response(res_loaf_empty, "AttendSure_Loafing_Incident_Report_")
        loaf_text = _extract_pdf_text_streams(res_loaf_empty.content)
        self.assertIn("No loafing incidents recorded for the selected filters.", loaf_text)

    # ------------------------------------------------------------------
    # 4. Unauthorized roles & cross-scope requests return 403 / 401
    # ------------------------------------------------------------------

    def test_unauthorized_roles_and_cross_scope_requests_return_403_and_401(self):
        # Unauthenticated -> 401
        anon = self._client(None)
        self.assertEqual(anon.get("/api/v1/reports/dropout-risk/pdf/").status_code, 401)
        self.assertEqual(anon.get("/api/v1/reports/loafing-incidents/pdf/").status_code, 401)

        # Non-Teaching Staff (can_handle_classes=False) -> 403 on BOTH endpoints
        nt_client = self._client(self.non_teaching_user)
        self.assertEqual(nt_client.get("/api/v1/reports/dropout-risk/pdf/").status_code, 403)
        self.assertEqual(nt_client.get("/api/v1/reports/loafing-incidents/pdf/").status_code, 403)

        # Unprofiled non-leader user -> 403 on BOTH endpoints
        unp_client = self._client(self.unprofiled_user)
        self.assertEqual(unp_client.get("/api/v1/reports/dropout-risk/pdf/").status_code, 403)
        self.assertEqual(unp_client.get("/api/v1/reports/loafing-incidents/pdf/").status_code, 403)

        # Teaching Teacher A is strictly scoped to sec_a and own teacher incidents
        teacher_a_sardo = get_sardo_risk_pdf_payload(user=self.teacher_a_user)
        self.assertEqual([s["lrn"] for s in teacher_a_sardo["students"]], ["120000000001"])

        teacher_a_loafing = get_loafing_incident_pdf_payload(user=self.teacher_a_user)
        self.assertEqual(
            {r["id"] for r in teacher_a_loafing["incidents"]},
            {self.inc_outside.id, self.inc_cutting.id},
        )

        # Teaching Teacher A requesting Teacher B's section or department -> 403
        ta_client = self._client(self.teacher_a_user)
        self.assertEqual(
            ta_client.get(f"/api/v1/reports/dropout-risk/pdf/?section_id={self.sec_b.id}").status_code,
            403,
        )
        self.assertEqual(
            ta_client.get(f"/api/v1/reports/loafing-incidents/pdf/?section_id={self.sec_b.id}").status_code,
            403,
        )
        self.assertEqual(
            ta_client.get(
                f"/api/v1/reports/loafing-incidents/pdf/?department_id={self.dept_sci.id}"
            ).status_code,
            403,
        )

    def test_multi_page_pdfs_render_repeating_headers_and_page_numbers(self):
        # Create 32 additional flagged students to force multi-page SARDO PDF
        for i in range(32):
            st = Student.objects.create(
                lrn=f"13000000{i:04d}",
                first_name=f"Learner {i}",
                last_name=f"Batch {i}",
                gender="Male" if i % 2 == 0 else "Female",
                birth_date=date(2013, 1, 15),
            )
            enr = Enrollment.objects.create(student=st, section=self.sec_a, status="ENROLLED")
            DailyAttendance.objects.create(
                enrollment=enr, attendance_date=self.today - timedelta(days=1), status="ABSENT"
            )
            DailyAttendance.objects.create(
                enrollment=enr, attendance_date=self.today - timedelta(days=2), status="ABSENT"
            )

        res = self._client(self.admin_user).get("/api/v1/reports/dropout-risk/pdf/")
        self._assert_valid_pdf_response(res, "AttendSure_30Day_SARDO_Risk_List_")
        text = _extract_pdf_text_streams(res.content)
        self.assertIn("Page 1 of 2", text)
        self.assertIn("Page 2 of 2", text)
