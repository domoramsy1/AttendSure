# AttendSure Backend - Unified 5-Format Exports (.pdf, .xls, .csv, .doc, .json) & DMOS 3-Logo Consistency Tests
# File: D:\AttendSure\backend\apps\reports\test_unified_exports_and_logos.py

import base64
import io
import json
import os
import tempfile
from datetime import date, datetime, time, timedelta
from decimal import Decimal
from unittest.mock import patch

from django.contrib.auth.models import User
from django.core.cache import cache
from django.test import TestCase, override_settings
from django.utils import timezone
from rest_framework.test import APIClient

from apps.accounts.models import AuditLog, Department, PositionTitle, TeacherProfile, UserProfile
from apps.attendance.models import DailyAttendance
from apps.campus.models import CampusBoundary, LoafingIncident, TeacherDailyAttendance, TeacherLocationPing
from apps.campus.selectors import get_campus_audit_history
from apps.reports.exports.pdf_base import (
    clear_export_asset_caches,
    logo_to_data_uri,
    resolve_dmos_logo_data_uris,
)
from apps.reports import views as reports_views
from common.cache_utils import bump_cache_version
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


# Three distinct valid 1x1 PNGs (red, green, blue) so base64 data URIs are distinguishable per logo slot
_PNG_LEFT = base64.b64decode(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=="
)
_PNG_RIGHT = base64.b64decode(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=="
)
_PNG_SCHOOL = base64.b64decode(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPj/HwADBwIAMCbHYQAAAABJRU5ErkJggg=="
)


class UnifiedExportsAndDmosLogosTests(TestCase):
    """
    Verifies across every report & export endpoint:
    1. Only the 5 canonical download formats (.pdf, .xls, .csv, .doc, .json) are accepted; .xlsx is rejected (400).
    2. All 3 DepEd DMOS logo slots (top-left left_logo, top-right right_logo, bottom-left school_logo)
       are consistently resolved, embedded as offline base64 data URIs, and never mixed up.
    3. Exported results are complete and accurate (SF1 totals, SF2 daily/monthly totals, SF4 39 columns,
       DTR strict approval + 0 undertime totals, Academic Record full section, formula neutralization).
    """

    def setUp(self):
        cache.clear()
        self._tmpdir = tempfile.TemporaryDirectory()
        self._media_override = override_settings(MEDIA_ROOT=self._tmpdir.name)
        self._media_override.enable()

        self.sy = SchoolYear.objects.create(
            name="2026-2027",
            start_date=date(2026, 6, 1),
            end_date=date(2027, 3, 31),
            is_active=True,
        )
        self.g7 = GradeLevel.objects.create(level_number=7, code="G7", name="Grade 7", stage="JHS")
        self.dept = Department.objects.create(name="Mathematics")
        self.pos_t1 = PositionTitle.objects.create(title="Teacher I")
        self.pos_prin = PositionTitle.objects.create(title="School Principal")

        self.admin_user = User.objects.create_user(
            username="export_admin", password="Password!123", first_name="System", last_name="Admin", is_staff=True
        )
        UserProfile.objects.update_or_create(user=self.admin_user, defaults={"role": "ADMIN"})

        self.principal_user = User.objects.create_user(
            username="export_principal", password="Password!123", first_name="Elena", last_name="Santos"
        )
        UserProfile.objects.update_or_create(user=self.principal_user, defaults={"role": "PRINCIPAL"})
        self.principal_profile = TeacherProfile.objects.create(
            user=self.principal_user,
            employee_id="EXP-PRIN-01",
            department=self.dept,
            position=self.pos_prin,
            can_handle_classes=False,
        )

        self.teacher_user = User.objects.create_user(
            username="export_teacher", password="Password!123", first_name="Juan", last_name="Dela Cruz"
        )
        UserProfile.objects.update_or_create(user=self.teacher_user, defaults={"role": "TEACHER"})
        self.teacher = TeacherProfile.objects.create(
            user=self.teacher_user,
            employee_id="EXP-T-01",
            department=self.dept,
            position=self.pos_t1,
            can_handle_classes=True,
        )

        logos_dir = os.path.join(self._tmpdir.name, "school_logos")
        os.makedirs(logos_dir, exist_ok=True)
        with open(os.path.join(logos_dir, "left_seal.png"), "wb") as f:
            f.write(_PNG_LEFT)
        with open(os.path.join(logos_dir, "right_deped.png"), "wb") as f:
            f.write(_PNG_RIGHT)
        with open(os.path.join(logos_dir, "school_emblem.png"), "wb") as f:
            f.write(_PNG_SCHOOL)

        self.div_ref = AdministrativeDivision.objects.create(
            region="Region VII",
            division="Cebu Province",
            district="Consolacion",
        )
        self.school = SchoolSettings.objects.create(
            school_id="304999",
            school_name="AttendSure Demo National High School",
            division_ref=self.div_ref,
            address="Poblacion Oriental, Consolacion, Cebu",
            contact_number="(032) 555-0199",
            email="demo@attendsure.edu.ph",
            active_school_year=self.sy,
            principal_teacher=self.principal_profile,
            left_logo="/media/school_logos/left_seal.png",
            right_logo="/media/school_logos/right_deped.png",
            school_logo="/media/school_logos/school_emblem.png",
        )

        self.section = Section.objects.create(
            name="Rizal",
            grade_level=self.g7,
            school_year=self.sy,
            adviser=self.teacher,
            room_name="Room 101",
        )
        self.subject = Subject.objects.create(
            code="MATH7", title="Mathematics 7", grade_level=self.g7
        )
        self.period = ClassPeriod.objects.create(
            section=self.section,
            subject=self.subject,
            teacher=self.teacher,
            day_of_week="ALL_WEEKDAYS",
            start_time=time(7, 30),
            end_time=time(8, 30),
            is_active=True,
        )

        self.stu_m = Student.objects.create(
            lrn="129900000001",
            first_name="Pedro",
            last_name="Mendoza",
            gender="Male",
            birth_date=date(2013, 4, 15),
        )
        self.stu_f = Student.objects.create(
            lrn="129900000002",
            first_name="=EVIL",
            last_name="Reyes",
            gender="Female",
            birth_date=date(2013, 8, 22),
        )
        self.enr_m = Enrollment.objects.create(
            student=self.stu_m,
            section=self.section,
            status="ENROLLED",
            enrolled_date=date(2026, 6, 5),
        )
        self.enr_f = Enrollment.objects.create(
            student=self.stu_f,
            section=self.section,
            status="TRANSFERRED_IN",
            enrolled_date=date(2026, 6, 5),
        )

        # Student attendance logs (within October 2026 + recent days for SARDO/Division exports)
        tz = timezone.get_current_timezone()
        DailyAttendance.objects.create(
            enrollment=self.enr_m,
            attendance_date=date(2026, 10, 5),
            status="PRESENT",
            time_in=time(7, 25),
        )
        DailyAttendance.objects.create(
            enrollment=self.enr_f,
            attendance_date=date(2026, 10, 5),
            status="ABSENT",
        )
        today = timezone.localdate()
        DailyAttendance.objects.create(
            enrollment=self.enr_m,
            attendance_date=today,
            status="PRESENT",
            time_in=time(7, 20),
        )

        # Complete DTR log for October 2026 (0 undertime) + approve via official endpoint
        self.boundary = CampusBoundary.objects.create(
            campus_name="Export Test Campus",
            center_latitude=Decimal("10.377000"),
            center_longitude=Decimal("123.956000"),
            radius_meters=150,
            duty_start_time=time(7, 30),
            duty_end_time=time(17, 0),
            is_active=True,
        )
        TeacherDailyAttendance.objects.create(
            teacher=self.teacher,
            boundary=self.boundary,
            attendance_date=date(2026, 10, 5),
            time_in=timezone.make_aware(datetime(2026, 10, 5, 7, 20), tz),
            time_out=timezone.make_aware(datetime(2026, 10, 5, 17, 5), tz),
            status="ON_TIME",
            face_verified_on_device=True,
        )

        LoafingIncident.objects.create(
            teacher=self.teacher,
            incident_type="TEACHER_OUTSIDE_GEOFENCE",
            status="OPEN",
            detected_at=timezone.now(),
            remarks="Exited campus during duty hours",
        )

        self.client_admin = APIClient()
        self.client_admin.force_authenticate(user=self.admin_user)
        self.client_admin.post(
            f"/api/v1/reports/dtr/{self.teacher.id}/",
            {"action": "APPROVE_DEPT_HEAD", "teacher_id": self.teacher.id, "month": 10, "year": 2026},
            format="json",
        )

    def tearDown(self):
        cache.clear()
        self._media_override.disable()
        self._tmpdir.cleanup()

    def _assert_five_formats(self, request_fn, *, expect_text=None):
        """Asserts all 5 canonical formats succeed with valid signatures and .xlsx fails with 400."""
        # 1. PDF
        r_pdf = request_fn("pdf")
        self.assertEqual(r_pdf.status_code, 200, f"PDF failed: {r_pdf.status_code}")
        self.assertTrue(r_pdf.content.startswith(b"%PDF-"), "PDF missing %PDF- header")
        self.assertIn(".pdf", r_pdf.get("Content-Disposition", "").lower())

        # 2. XLS
        r_xls = request_fn("xls")
        self.assertEqual(r_xls.status_code, 200, f"XLS failed: {r_xls.status_code}")
        xls_text = r_xls.content.decode("utf-8-sig")
        self.assertIn("ExcelWorkbook", xls_text)
        self.assertIn(".xls", r_xls.get("Content-Disposition", "").lower())
        if expect_text:
            self.assertIn(expect_text, xls_text)

        # 3. CSV
        r_csv = request_fn("csv")
        self.assertEqual(r_csv.status_code, 200, f"CSV failed: {r_csv.status_code}")
        self.assertTrue(r_csv.content.startswith(b"\xef\xbb\xbf"), "CSV missing UTF-8 BOM")
        self.assertIn(".csv", r_csv.get("Content-Disposition", "").lower())
        csv_text = r_csv.content.decode("utf-8-sig")
        if expect_text:
            self.assertIn(expect_text, csv_text)

        # 4. DOC
        r_doc = request_fn("doc")
        self.assertEqual(r_doc.status_code, 200, f"DOC failed: {r_doc.status_code}")
        doc_text = r_doc.content.decode("utf-8-sig")
        self.assertIn("WordDocument", doc_text)
        self.assertIn(".doc", r_doc.get("Content-Disposition", "").lower())
        if expect_text:
            self.assertIn(expect_text, doc_text)

        # 5. JSON
        r_json = request_fn("json")
        self.assertEqual(r_json.status_code, 200, f"JSON failed: {r_json.status_code}")
        parsed = json.loads(r_json.content.decode("utf-8"))
        self.assertIsNotNone(parsed)

        # Forbidden legacy XLSX must return 400
        r_xlsx = request_fn("xlsx")
        self.assertEqual(r_xlsx.status_code, 400, f"XLSX should return 400, got {r_xlsx.status_code}")

        return {"pdf": r_pdf, "xls": xls_text, "csv": csv_text, "doc": doc_text, "json": parsed}

    def test_dmos_three_logo_resolution_and_security(self):
        uris = resolve_dmos_logo_data_uris(self.school)
        left_b64 = base64.b64encode(_PNG_LEFT).decode("ascii")
        right_b64 = base64.b64encode(_PNG_RIGHT).decode("ascii")
        school_b64 = base64.b64encode(_PNG_SCHOOL).decode("ascii")

        self.assertTrue(uris["left"].endswith(left_b64))
        self.assertTrue(uris["right"].endswith(right_b64))
        self.assertTrue(uris["footer"].endswith(school_b64))
        # Ensure slots are distinct and never cross-wired
        self.assertNotEqual(uris["left"], uris["footer"])
        self.assertNotEqual(uris["right"], uris["footer"])

        # Traversal outside MEDIA_ROOT must be blocked
        self.assertEqual(logo_to_data_uri("/media/../../settings.py"), "")
        self.assertEqual(logo_to_data_uri(os.path.join(self._tmpdir.name, "..", "secret.png")), "")

        # When left_logo is absent, left falls back to school_logo; when school_logo is absent, footer stays empty (never right_logo)
        self.school.left_logo = None
        self.school.save(update_fields=["left_logo"])
        uris_fallback = resolve_dmos_logo_data_uris(self.school)
        self.assertTrue(uris_fallback["left"].endswith(school_b64))
        self.assertTrue(uris_fallback["footer"].endswith(school_b64))

        self.school.school_logo = None
        self.school.save(update_fields=["school_logo"])
        uris_no_school = resolve_dmos_logo_data_uris(self.school)
        self.assertEqual(uris_no_school["footer"], "")
        self.assertTrue(uris_no_school["right"].endswith(right_b64))

    def test_report_export_sf1_sf2_sf4_dtr_all_five_formats_and_accuracy(self):
        left_b64 = base64.b64encode(_PNG_LEFT).decode("ascii")
        right_b64 = base64.b64encode(_PNG_RIGHT).decode("ascii")
        school_b64 = base64.b64encode(_PNG_SCHOOL).decode("ascii")

        # SF1 — verify all 19 official DepEd SF1 columns + BoSY/EoSY summary + 3 DMOS logos
        sf1_res = self._assert_five_formats(
            lambda fmt: self.client_admin.post(
                "/api/v1/reports/export/",
                {"report_type": "SF1", "section_id": self.section.id, "export_format": fmt},
                format="json",
            ),
            expect_text="129900000001",
        )
        sf1_header_cols = sf1_res["csv"].splitlines()[0].split(",")
        self.assertEqual(len(sf1_header_cols), 19)
        # All 3 distinct base64 DMOS logos embedded in DOC and XLS
        self.assertIn(left_b64, sf1_res["doc"])
        self.assertIn(right_b64, sf1_res["doc"])
        self.assertIn(school_b64, sf1_res["doc"])
        self.assertIn(school_b64, sf1_res["xls"])
        # Formula neutralization in CSV (student first_name "=EVIL")
        self.assertNotIn(",=EVIL", sf1_res["csv"])
        # Official totals + BoSY/EoSY registered summary present
        self.assertIn("TOTAL MALE", sf1_res["csv"].upper())
        self.assertIn("TOTAL COMBINED", sf1_res["csv"].upper())
        self.assertIn("BOSY", sf1_res["csv"].upper())

        # SF1 Print endpoint (HTML embeds all 3 DMOS logos + supports 5 export_format params)
        r_sf1_html = self.client_admin.get(f"/api/v1/reports/sf1/print/?section_id={self.section.id}")
        self.assertEqual(r_sf1_html.status_code, 200)
        html_body = r_sf1_html.content.decode("utf-8")
        self.assertIn(left_b64, html_body)
        self.assertIn(right_b64, html_body)
        self.assertIn(school_b64, html_body)
        self._assert_five_formats(
            lambda fmt: self.client_admin.get(
                f"/api/v1/reports/sf1/print/?section_id={self.section.id}&export_format={fmt}"
            ),
            expect_text="129900000001",
        )

        # SF2
        sf2_res = self._assert_five_formats(
            lambda fmt: self.client_admin.post(
                "/api/v1/reports/export/",
                {
                    "report_type": "SF2",
                    "section_id": self.section.id,
                    "month": "October",
                    "year": 2026,
                    "export_format": fmt,
                },
                format="json",
            ),
            expect_text="129900000001",
        )
        self.assertIn("MALE | TOTAL PER DAY", sf2_res["csv"].upper())
        self.assertIn("PERCENTAGE OF ATTENDANCE", sf2_res["csv"].upper())
        self.assertIn(left_b64, sf2_res["doc"])
        self.assertIn(school_b64, sf2_res["doc"])

        # SF4 — verify all 39 official movement/attendance columns + grade subtotals + grand total
        sf4_res = self._assert_five_formats(
            lambda fmt: self.client_admin.post(
                "/api/v1/reports/export/",
                {"report_type": "SF4", "month": "October", "year": 2026, "export_format": fmt},
                format="json",
            ),
            expect_text="Rizal",
        )
        sf4_header_cols = sf4_res["csv"].splitlines()[0].split(",")
        self.assertEqual(len(sf4_header_cols), 39)
        self.assertIn("GRADE 7 SUBTOTAL", sf4_res["csv"].upper())
        self.assertIn("GRAND TOTAL", sf4_res["csv"].upper())
        self.assertIn("DO CUM T", sf4_res["csv"].upper())
        self.assertIn("TO CUM T", sf4_res["csv"].upper())
        self.assertIn("TI CUM T", sf4_res["csv"].upper())
        self.assertIn(school_b64, sf4_res["doc"])

        # DTR (pure statutory Civil Service Form No. 48 — approved, complete totals -> 0 undertime,
        # NO unauthorized DepEd DMOS header/footer added to CSC Form No. 48!)
        dtr_res = self._assert_five_formats(
            lambda fmt: self.client_admin.post(
                "/api/v1/reports/export/",
                {
                    "report_type": "DTR",
                    "teacher_id": self.teacher.id,
                    "month": 10,
                    "year": 2026,
                    "export_format": fmt,
                },
                format="json",
            ),
            expect_text="07:20",
        )
        self.assertIn("Civil Service Form No. 48", dtr_res["doc"])
        self.assertIn("DAILY TIME RECORD", dtr_res["doc"])
        self.assertIn("-----o0o-----", dtr_res["doc"])
        self.assertIn("Juan Dela Cruz", dtr_res["doc"])
        self.assertIn("INSTRUCTIONS", dtr_res["doc"])
        self.assertIn("TOTAL,,,,,0,0", dtr_res["csv"])
        self.assertIn(">TOTAL</td><td>0</td><td>0</td></tr>", dtr_res["doc"])
        self.assertIn("Civil Service Form No. 48", dtr_res["xls"])
        # Statutory CSC Form No. 48 must NOT have unauthorized DepEd DMOS letterheads/logos injected
        self.assertNotIn(left_b64, dtr_res["doc"])
        self.assertNotIn(school_b64, dtr_res["doc"])
        self.assertNotIn(left_b64, dtr_res["xls"])
        self.assertNotIn(school_b64, dtr_res["xls"])

    def test_print_pack_all_five_pack_types_and_formats(self):
        left_b64 = base64.b64encode(_PNG_LEFT).decode("ascii")
        school_b64 = base64.b64encode(_PNG_SCHOOL).decode("ascii")

        for pack_type in (
            "CLASS_SCHEDULE",
            "CLASS_LIST",
            "QR_ID_CARDS",
            "TEACHER_DIRECTORY",
            "COMPLETE_TEACHER_PACKET",
        ):
            res_map = self._assert_five_formats(
                lambda fmt, pt=pack_type: self.client_admin.post(
                    "/api/v1/reports/print-pack/",
                    {
                        "pack_type": pt,
                        "scope": "ALL",
                        "export_format": fmt,
                        "download": 1,
                        "attendance_date": "2026-10-05",
                    },
                    format="json",
                )
            )
            self.assertIn(left_b64, res_map["doc"], f"{pack_type} .doc missing left logo")
            self.assertIn(school_b64, res_map["doc"], f"{pack_type} .doc missing footer school logo")

        # Verify attendance_date on CLASS_LIST accurately reflects Oct 5, 2026 attendance
        r_cl_json = self.client_admin.post(
            "/api/v1/reports/print-pack/",
            {
                "pack_type": "CLASS_LIST",
                "scope": "ALL",
                "export_format": "json",
                "attendance_date": "2026-10-05",
            },
            format="json",
        )
        self.assertEqual(r_cl_json.status_code, 200)
        students = r_cl_json.data["class_lists"][0]["students"]
        by_lrn = {s["lrn"]: s["today_status"] for s in students}
        self.assertEqual(by_lrn["129900000001"], "PRESENT")
        self.assertEqual(by_lrn["129900000002"], "ABSENT")

    def test_division_sardo_loafing_and_history_endpoints_all_five_formats(self):
        # DepEd Division Export + legacy Ed-Fi alias
        self._assert_five_formats(
            lambda fmt: self.client_admin.get(
                f"/api/v1/reports/division-export/?days=30&anonymize=1&export_format={fmt}"
            )
        )
        self._assert_five_formats(
            lambda fmt: self.client_admin.get(
                f"/api/v1/reports/edfi-export/?days=30&anonymize=0&export_format={fmt}"
            )
        )

        # SARDO Dropout Risk & Loafing Incident Reports
        self._assert_five_formats(
            lambda fmt: self.client_admin.get(f"/api/v1/reports/dropout-risk/pdf/?export_format={fmt}")
        )
        self._assert_five_formats(
            lambda fmt: self.client_admin.get(
                f"/api/v1/reports/loafing-incidents/pdf/?export_format={fmt}"
            )
        )

        # Student Academic Records (Directory + Individual full section)
        self._assert_five_formats(
            lambda fmt: self.client_admin.get(
                f"/api/v1/reports/student-academic-records/?export_format={fmt}"
            ),
            expect_text="129900000001",
        )
        full_acad = self._assert_five_formats(
            lambda fmt: self.client_admin.get(
                f"/api/v1/reports/student-academic-records/{self.stu_m.id}/?section=full&export_format={fmt}"
            ),
            expect_text="MATH7",
        )
        # section=full must include BOTH Current Class Load Slip AND Multi-Year Academic History
        self.assertIn("CURRENT CLASS LOAD", full_acad["csv"].upper())
        self.assertIn("ACADEMIC HISTORY", full_acad["csv"].upper())

        # Student Attendance History (Summary + Individual Timeline)
        self._assert_five_formats(
            lambda fmt: self.client_admin.get(
                f"/api/v1/reports/student-attendance-history/?export_format={fmt}"
            ),
            expect_text="129900000001",
        )
        self._assert_five_formats(
            lambda fmt: self.client_admin.get(
                f"/api/v1/reports/student-attendance-history/{self.stu_m.id}/?export_format={fmt}"
            ),
            expect_text="Grade 7 - Rizal",
        )


class ExportCachingAndIsolationTests(TestCase):
    """
    Verifies high-speed versioned export caching, ETag/304 conditional responses,
    guaranteed AuditLog tracking on cache hits, immediate invalidation after mutations,
    strict RBAC & signatory isolation, and mtime-keyed logo LRU caching/downscaling.
    """

    def setUp(self):
        cache.clear()
        clear_export_asset_caches()
        self._tmpdir = tempfile.TemporaryDirectory()
        self._media_override = override_settings(MEDIA_ROOT=self._tmpdir.name)
        self._media_override.enable()

        self.sy = SchoolYear.objects.create(
            name="2026-2027",
            start_date=date(2026, 6, 1),
            end_date=date(2027, 3, 31),
            is_active=True,
        )
        self.g7 = GradeLevel.objects.create(name="Grade 7", code="G7", level_number=7)
        self.dept = Department.objects.create(name="Mathematics", code="MATH")
        self.pos = PositionTitle.objects.create(title="Teacher I")

        self.admin_user = User.objects.create_user(
            username="cache_admin",
            password="Password123!",
            first_name="Alicia",
            last_name="AdminSignatory",
            is_staff=True,
            is_superuser=True,
        )
        UserProfile.objects.create(user=self.admin_user, role="ADMIN")

        self.principal_user = User.objects.create_user(
            username="cache_principal",
            password="Password123!",
            first_name="Roberto",
            last_name="PrincipalSignatory",
        )
        UserProfile.objects.create(user=self.principal_user, role="PRINCIPAL")

        self.teacher_a_user = User.objects.create_user(
            username="cache_teacher_a",
            password="Password123!",
            first_name="Elena",
            last_name="AdviserAlpha",
        )
        UserProfile.objects.create(user=self.teacher_a_user, role="TEACHER")
        self.teacher_a = TeacherProfile.objects.create(
            user=self.teacher_a_user,
            employee_id="CACHE-T-001",
            department=self.dept,
            position=self.pos,
            can_handle_classes=True,
        )

        self.teacher_b_user = User.objects.create_user(
            username="cache_teacher_b",
            password="Password123!",
            first_name="Marco",
            last_name="AdviserBeta",
        )
        UserProfile.objects.create(user=self.teacher_b_user, role="TEACHER")
        self.teacher_b = TeacherProfile.objects.create(
            user=self.teacher_b_user,
            employee_id="CACHE-T-002",
            department=self.dept,
            position=self.pos,
            can_handle_classes=True,
        )

        self.section_a = Section.objects.create(
            grade_level=self.g7,
            school_year=self.sy,
            name="Rizal",
            code="G7-RIZAL",
            adviser=self.teacher_a,
        )
        self.section_b = Section.objects.create(
            grade_level=self.g7,
            school_year=self.sy,
            name="Bonifacio",
            code="G7-BONI",
            adviser=self.teacher_b,
        )

        self.stu_a = Student.objects.create(
            lrn="128800000001",
            first_name="Alpha",
            last_name="LearnerOne",
            gender="Male",
            birth_date=date(2013, 4, 10),
        )
        self.enr_a = Enrollment.objects.create(
            student=self.stu_a,
            section=self.section_a,
            status="ENROLLED",
        )

        self.stu_b = Student.objects.create(
            lrn="128800000002",
            first_name="Beta",
            last_name="LearnerTwo",
            gender="Female",
            birth_date=date(2013, 8, 12),
        )
        self.enr_b = Enrollment.objects.create(
            student=self.stu_b,
            section=self.section_b,
            status="ENROLLED",
        )

        self.div_ref = AdministrativeDivision.objects.create(
            region="Region X",
            division="Cagayan de Oro City",
            district="East District",
        )
        self.settings_obj = SchoolSettings.objects.create(
            school_id="304111",
            school_name="Original Cache High School",
            division_ref=self.div_ref,
            active_school_year=self.sy,
        )
        self.boundary = CampusBoundary.objects.create(
            campus_name="Main Campus",
            center_latitude=Decimal("8.477200"),
            center_longitude=Decimal("124.645900"),
            radius_meters=150,
            is_active=True,
        )

        self.client_admin = APIClient()
        self.client_admin.force_authenticate(user=self.admin_user)
        self.client_principal = APIClient()
        self.client_principal.force_authenticate(user=self.principal_user)
        self.client_a = APIClient()
        self.client_a.force_authenticate(user=self.teacher_a_user)
        self.client_b = APIClient()
        self.client_b.force_authenticate(user=self.teacher_b_user)

    def tearDown(self):
        cache.clear()
        clear_export_asset_caches()
        self._media_override.disable()
        self._tmpdir.cleanup()

    @patch("common.cache_utils.is_response_cache_enabled", return_value=True)
    def test_export_cache_hits_return_identical_bytes_and_still_log_audit_and_support_304(self, _mock_cache):
        for fmt in ("pdf", "xls", "csv", "doc", "json", "html"):
            url = (
                f"/api/v1/reports/export/?report_type=SF1&section_id={self.section_a.id}"
                f"&export_format={fmt}"
            )
            with patch(
                "apps.reports.views.generate_sf1_report",
                wraps=reports_views.generate_sf1_report,
            ) as spy_sf1:
                audit_before = AuditLog.objects.filter(table_name="deped_reports").count()

                res1 = self.client_admin.get(url)
                self.assertEqual(res1.status_code, 200, f"First {fmt} request failed")
                self.assertEqual(spy_sf1.call_count, 1, f"{fmt} should compute once on cache miss")
                self.assertTrue(res1.get("ETag"), f"{fmt} response must include ETag")
                self.assertEqual(
                    AuditLog.objects.filter(table_name="deped_reports").count(),
                    audit_before + 1,
                )

                # Second request hits rendered-document byte cache (zero recompute!) and STILL logs AuditLog
                res2 = self.client_admin.get(url)
                self.assertEqual(res2.status_code, 200, f"Cached {fmt} request failed")
                self.assertEqual(spy_sf1.call_count, 1, f"{fmt} second call must hit byte cache")
                self.assertEqual(res2.content, res1.content, f"{fmt} cached bytes must match exactly")
                self.assertEqual(
                    AuditLog.objects.filter(table_name="deped_reports").count(),
                    audit_before + 2,
                    f"{fmt} cache hit must still record an AuditLog entry",
                )

                # Conditional GET with matching ETag returns 304 Not Modified while still logging AuditLog
                res3 = self.client_admin.get(url, HTTP_IF_NONE_MATCH=res1["ETag"])
                self.assertEqual(res3.status_code, 304, f"{fmt} matching ETag should return 304")
                self.assertEqual(spy_sf1.call_count, 1)
                self.assertEqual(
                    AuditLog.objects.filter(table_name="deped_reports").count(),
                    audit_before + 3,
                )

    @patch("common.cache_utils.is_response_cache_enabled", return_value=True)
    def test_export_cache_invalidates_immediately_after_mutations(self, _mock_cache):
        # 1. Student enrollment mutation invalidates SF1 export immediately
        sf1_url = f"/api/v1/reports/export/?report_type=SF1&section_id={self.section_a.id}&export_format=csv"
        r1 = self.client_admin.get(sf1_url)
        self.assertEqual(r1.status_code, 200)
        self.assertIn("128800000001", r1.content.decode("utf-8"))
        self.assertNotIn("128800000099", r1.content.decode("utf-8"))

        new_stu = Student.objects.create(
            lrn="128800000099",
            first_name="Gamma",
            last_name="FreshStudent",
            gender="Male",
            birth_date=date(2013, 2, 15),
        )
        Enrollment.objects.create(
            student=new_stu,
            section=self.section_a,
            status="ENROLLED",
        )
        bump_cache_version("school")

        r2 = self.client_admin.get(sf1_url)
        self.assertEqual(r2.status_code, 200)
        self.assertIn("128800000099", r2.content.decode("utf-8"))

        # 2. School settings mutation invalidates SF1 DOC immediately
        sf1_doc_url = f"/api/v1/reports/export/?report_type=SF1&section_id={self.section_a.id}&export_format=doc"
        d1 = self.client_admin.get(sf1_doc_url)
        self.assertIn("Original Cache High School", d1.content.decode("utf-8"))

        self.settings_obj.school_name = "Updated Instant Cache High School"
        self.settings_obj.save()
        bump_cache_version("school")

        d2 = self.client_admin.get(sf1_doc_url)
        self.assertIn("Updated Instant Cache High School", d2.content.decode("utf-8"))

        # 3. Attendance mutation invalidates SF2 export immediately
        today = timezone.localdate()
        # Pick a guaranteed school weekday in the current month so SF2 counts it even on weekends
        if today.weekday() >= 5:
            candidate_back = today - timedelta(days=today.weekday() - 4)
            today = (
                candidate_back
                if candidate_back.month == today.month
                else today + timedelta(days=7 - today.weekday())
            )
        sf2_url = (
            f"/api/v1/reports/export/?report_type=SF2&section_id={self.section_a.id}"
            f"&month={today.strftime('%B')}&year={today.year}&export_format=json"
        )
        s1 = self.client_admin.get(sf2_url)
        self.assertEqual(s1.status_code, 200)
        payload1 = json.loads(s1.content.decode("utf-8"))
        m1 = [m for m in payload1["males"] if m["lrn"] == "128800000001"][0]
        self.assertEqual(m1["total_absent"], 0)

        DailyAttendance.objects.create(
            enrollment=self.enr_a,
            attendance_date=today,
            status="ABSENT",
        )
        bump_cache_version("attendance")

        s2 = self.client_admin.get(sf2_url)
        payload2 = json.loads(s2.content.decode("utf-8"))
        m2 = [m for m in payload2["males"] if m["lrn"] == "128800000001"][0]
        self.assertGreaterEqual(m2["total_absent"], 1)

        # 4. Campus ping mutation invalidates Location History selector cache immediately
        h1 = get_campus_audit_history(user=self.admin_user)
        self.assertEqual(h1["count"], 0)

        TeacherLocationPing.objects.create(
            teacher=self.teacher_a,
            boundary=self.boundary,
            latitude=Decimal("8.477200"),
            longitude=Decimal("124.645900"),
            accuracy_meters=8.0,
            zone_status="INSIDE",
            device_id="DEV-CACHE-1",
            recorded_at=timezone.now(),
        )
        bump_cache_version("campus")

        h2 = get_campus_audit_history(user=self.admin_user)
        self.assertEqual(h2["count"], 1)

    @patch("common.cache_utils.is_response_cache_enabled", return_value=True)
    def test_export_cache_rbac_and_signatory_isolation(self, _mock_cache):
        # 1. Teacher A vs Teacher B student attendance history isolation (same URL, zero cache bleed)
        hist_url = "/api/v1/reports/student-attendance-history/?export_format=csv"
        res_a = self.client_a.get(hist_url)
        self.assertEqual(res_a.status_code, 200)
        txt_a = res_a.content.decode("utf-8")
        self.assertIn("128800000001", txt_a)
        self.assertNotIn("128800000002", txt_a)

        res_b = self.client_b.get(hist_url)
        self.assertEqual(res_b.status_code, 200)
        txt_b = res_b.content.decode("utf-8")
        self.assertIn("128800000002", txt_b)
        self.assertNotIn("128800000001", txt_b)

        # 2. Admin caching Section B SF1 must NEVER allow Teacher A to access Section B
        sec_b_url = f"/api/v1/reports/export/?report_type=SF1&section_id={self.section_b.id}&export_format=csv"
        self.assertEqual(self.client_admin.get(sec_b_url).status_code, 200)
        self.assertEqual(self.client_a.get(sec_b_url).status_code, 403)

        # 3. Admin vs Principal signatory isolation on SARDO DOC & PrintPack DOC
        sardo_doc_url = "/api/v1/reports/dropout-risk/pdf/?export_format=doc"
        sardo_admin = self.client_admin.get(sardo_doc_url)
        self.assertEqual(sardo_admin.status_code, 200)
        self.assertIn("ALICIA ADMINSIGNATORY", sardo_admin.content.decode("utf-8").upper())

        sardo_prin = self.client_principal.get(sardo_doc_url)
        self.assertEqual(sardo_prin.status_code, 200)
        sardo_prin_txt = sardo_prin.content.decode("utf-8").upper()
        self.assertIn("ROBERTO PRINCIPALSIGNATORY", sardo_prin_txt)
        self.assertNotIn("ALICIA ADMINSIGNATORY", sardo_prin_txt)

        pack_url = "/api/v1/reports/print-pack/?pack_type=CLASS_LIST&scope=ALL&export_format=doc"
        pack_admin = self.client_admin.get(pack_url)
        self.assertEqual(pack_admin.status_code, 200)
        self.assertIn("ALICIA ADMINSIGNATORY", pack_admin.content.decode("utf-8").upper())

        pack_prin = self.client_principal.get(pack_url)
        self.assertEqual(pack_prin.status_code, 200)
        pack_prin_txt = pack_prin.content.decode("utf-8").upper()
        self.assertIn("ROBERTO PRINCIPALSIGNATORY", pack_prin_txt)
        self.assertNotIn("ALICIA ADMINSIGNATORY", pack_prin_txt)

    def test_logo_data_uri_cache_invalidates_on_disk_change_and_downscales_oversized_png(self):
        from PIL import Image as PILImage

        logo_dir = os.path.join(self._tmpdir.name, "school_logos")
        os.makedirs(logo_dir, exist_ok=True)
        logo_file = os.path.join(logo_dir, "dynamic_seal.png")

        # Small 1x1 PNG keeps exact bytes
        with open(logo_file, "wb") as f:
            f.write(_PNG_LEFT)
        uri_small = logo_to_data_uri("/media/school_logos/dynamic_seal.png")
        self.assertTrue(uri_small.endswith(base64.b64encode(_PNG_LEFT).decode("ascii")))

        # Replace on disk with oversized 420x420 RGBA PNG (transparent corner + solid center)
        big_img = PILImage.new("RGBA", (420, 420), (0, 75, 135, 0))
        for x in range(100, 320):
            for y in range(100, 320):
                big_img.putpixel((x, y), (0, 75, 135, 255))
        big_buf = io.BytesIO()
        big_img.save(big_buf, format="PNG")
        with open(logo_file, "wb") as f:
            f.write(big_buf.getvalue())
        st = os.stat(logo_file)
        os.utime(logo_file, ns=(st.st_atime_ns, st.st_mtime_ns + 5_000_000_000))

        uri_big = logo_to_data_uri("/media/school_logos/dynamic_seal.png")
        self.assertNotEqual(uri_big, uri_small, "Logo cache must invalidate when file changes on disk")
        self.assertTrue(uri_big.startswith("data:image/png;base64,"))

        decoded = base64.b64decode(uri_big.split(",", 1)[1])
        with PILImage.open(io.BytesIO(decoded)) as out_img:
            self.assertLessEqual(out_img.width, 240)
            self.assertLessEqual(out_img.height, 240)
            self.assertEqual(out_img.mode, "RGBA")
            # Corner pixel stays transparent (alpha == 0)
            self.assertEqual(out_img.getpixel((0, 0))[3], 0)

    @patch("common.cache_utils.is_response_cache_enabled", return_value=True)
    def test_all_accessible_print_pack_fast_qr_and_shared_payload_cache(self, _mock_cache):
        from apps.reports import printables as printables_mod

        # 1. Warm the format-agnostic payload cache via JSON preview, then download PDF/XLS/DOC/CSV/HTML
        # without re-running _compute_print_pack_payload.
        r_preview = self.client_admin.post(
            "/api/v1/reports/print-pack/",
            {"pack_type": "QR_ID_CARDS", "scope": "ALL", "export_format": "json"},
            format="json",
        )
        self.assertEqual(r_preview.status_code, 200)
        self.assertGreaterEqual(len(r_preview.data.get("cards") or []), 2)

        before_audit = AuditLog.objects.filter(
            table_name="deped_reports", performed_by=self.admin_user
        ).count()

        with patch.object(
            printables_mod,
            "_compute_print_pack_payload",
            side_effect=AssertionError("Should reuse cached format-agnostic print-pack payload"),
        ):
            r_pdf = self.client_admin.post(
                "/api/v1/reports/print-pack/",
                {"pack_type": "QR_ID_CARDS", "scope": "ALL", "export_format": "pdf", "download": 1},
                format="json",
            )
            self.assertEqual(r_pdf.status_code, 200)
            self.assertTrue(r_pdf.content.startswith(b"%PDF"))

            r_pdf_cached = self.client_admin.post(
                "/api/v1/reports/print-pack/",
                {"pack_type": "QR_ID_CARDS", "scope": "ALL", "export_format": "pdf", "download": 1},
                format="json",
            )
            self.assertEqual(r_pdf_cached.status_code, 200)
            self.assertEqual(r_pdf.content, r_pdf_cached.content)

            r_html = self.client_admin.post(
                "/api/v1/reports/print-pack/",
                {
                    "pack_type": "QR_ID_CARDS",
                    "scope": "ALL",
                    "export_format": "html",
                    "action_mode": "PRINT",
                    "wrap_json": 1,
                },
                format="json",
            )
            self.assertEqual(r_html.status_code, 200)
            html_str = r_html.data.get("html") or ""
            self.assertIn("<svg", html_str)
            self.assertIn("<path fill='#000000'", html_str)
            self.assertIn("SIGNED ATTENDSURE QR ID", html_str)

            for fmt in ("xls", "doc", "csv", "json"):
                r_fmt = self.client_admin.post(
                    "/api/v1/reports/print-pack/",
                    {"pack_type": "QR_ID_CARDS", "scope": "ALL", "export_format": fmt, "download": 1},
                    format="json",
                )
                self.assertEqual(r_fmt.status_code, 200, f"QR_ID_CARDS {fmt} failed")
                self.assertGreater(len(r_fmt.content), 20)

        after_audit = AuditLog.objects.filter(
            table_name="deped_reports", performed_by=self.admin_user
        ).count()
        # 7 requests inside the block (pdf, cached pdf, html print, xls, doc, csv, json) all logged
        self.assertEqual(after_audit - before_audit, 7)
