# AttendSure Backend - Automated Tests for Student Academic Records, Attendance History & Sorting
# File: D:\AttendSure\backend\apps\reports\test_academic_and_history.py

from datetime import date, datetime, time
from decimal import Decimal

from django.contrib.auth.models import User
from django.core.cache import cache
from django.test import TestCase
from django.utils import timezone
from rest_framework.test import APIClient

from apps.accounts.models import Department, PositionTitle, TeacherProfile, UserProfile
from apps.attendance.models import DailyAttendance
from apps.campus.models import CampusBoundary, TeacherDailyAttendance
from apps.school.models import ClassPeriod, GradeLevel, SchoolSettings, SchoolYear, Section, Subject
from apps.students.models import Enrollment, Student, StudentSubjectRecord


class AcademicRecordsAndHistoryTests(TestCase):
    """Verifies Features 1, 2, 3, and 4: Academic Records, Personal & Student History, Exports, RBAC, and Sorting."""

    def setUp(self):
        cache.clear()
        self.sy_2024 = SchoolYear.objects.create(
            name="2024-2025",
            start_date=date(2024, 6, 1),
            end_date=date(2025, 3, 31),
            is_active=False,
        )
        self.sy_2025 = SchoolYear.objects.create(
            name="2025-2026",
            start_date=date(2025, 6, 1),
            end_date=date(2026, 3, 31),
            is_active=False,
        )
        self.sy_2026 = SchoolYear.objects.create(
            name="2026-2027",
            start_date=date(2026, 6, 1),
            end_date=date(2027, 3, 31),
            is_active=True,
        )

        # Intentionally create Grade Levels out of numeric order to prove sorting never relies on PK/alphabetical order
        self.g10 = GradeLevel.objects.create(level_number=10, code="G10", name="Grade 10", stage="JHS")
        self.g7 = GradeLevel.objects.create(level_number=7, code="G7", name="Grade 7", stage="JHS")
        self.g12 = GradeLevel.objects.create(level_number=12, code="G12", name="Grade 12", stage="SHS")
        self.g8 = GradeLevel.objects.create(level_number=8, code="G8", name="Grade 8", stage="JHS")
        self.g11 = GradeLevel.objects.create(level_number=11, code="G11", name="Grade 11", stage="SHS")

        self.dept = Department.objects.create(name="Senior High Department")
        self.pos_t = PositionTitle.objects.create(title="Teacher II")
        self.pos_p = PositionTitle.objects.create(title="School Principal")

        # Admin without TeacherProfile (tests graceful personal history handling)
        self.admin_user = User.objects.create_user(
            username="hist_admin", password="Password!123", first_name="System", last_name="Admin", is_staff=True
        )
        UserProfile.objects.update_or_create(user=self.admin_user, defaults={"role": "ADMIN"})

        # Principal with TeacherProfile
        self.principal_user = User.objects.create_user(
            username="hist_principal", password="Password!123", first_name="Teresa", last_name="Magsaysay"
        )
        UserProfile.objects.update_or_create(user=self.principal_user, defaults={"role": "PRINCIPAL"})
        self.principal_profile = TeacherProfile.objects.create(
            user=self.principal_user,
            employee_id="EMP-H-PRIN",
            department=self.dept,
            position=self.pos_p,
            can_handle_classes=False,
        )

        SchoolSettings.objects.create(
            school_id="304888",
            school_name="Cagayan Valley National High School",
            active_school_year=self.sy_2026,
            principal_teacher=self.principal_profile,
        )

        # Adviser A (teaching)
        self.adv_a_user = User.objects.create_user(
            username="hist_adv_a", password="Password!123", first_name="Liza", last_name="Bautista"
        )
        UserProfile.objects.update_or_create(user=self.adv_a_user, defaults={"role": "TEACHER"})
        self.adv_a = TeacherProfile.objects.create(
            user=self.adv_a_user,
            employee_id="EMP-H-ADVA",
            department=self.dept,
            position=self.pos_t,
            can_handle_classes=True,
        )

        # Adviser B (teaching, separate section)
        self.adv_b_user = User.objects.create_user(
            username="hist_adv_b", password="Password!123", first_name="Ramon", last_name="Torres"
        )
        UserProfile.objects.update_or_create(user=self.adv_b_user, defaults={"role": "TEACHER"})
        self.adv_b = TeacherProfile.objects.create(
            user=self.adv_b_user,
            employee_id="EMP-H-ADVB",
            department=self.dept,
            position=self.pos_t,
            can_handle_classes=True,
        )

        # Non-teaching staff
        self.nonteach_user = User.objects.create_user(
            username="hist_nonteach", password="Password!123", first_name="Nora", last_name="Castro"
        )
        UserProfile.objects.update_or_create(user=self.nonteach_user, defaults={"role": "TEACHER"})
        self.nonteach_profile = TeacherProfile.objects.create(
            user=self.nonteach_user,
            employee_id="EMP-H-NT",
            department=self.dept,
            position=self.pos_t,
            can_handle_classes=False,
        )

        # Sections (deliberately unsorted names including natural numeric tie-breaking "Section 10" vs "Section 2")
        self.sec_g7_10 = Section.objects.create(
            name="Section 10",
            school_year=self.sy_2024,
            grade_level=self.g7,
            adviser=self.adv_a,
            room_name="Room 110",
        )
        self.sec_g7_2 = Section.objects.create(
            name="Section 2",
            school_year=self.sy_2026,
            grade_level=self.g7,
            adviser=self.adv_a,
            room_name="Room 102",
        )
        self.sec_g7_narra = Section.objects.create(
            name="Narra",
            school_year=self.sy_2026,
            grade_level=self.g7,
            adviser=self.adv_b,
            room_name="Room 103",
        )
        self.sec_g7_acacia = Section.objects.create(
            name="Acacia",
            school_year=self.sy_2026,
            grade_level=self.g7,
            adviser=self.adv_b,
            room_name="Room 101",
        )
        # Strengthened SHS (SY 2026-2027+) Section
        self.sec_g11_techpro = Section.objects.create(
            name="Turing",
            school_year=self.sy_2026,
            grade_level=self.g11,
            adviser=self.adv_a,
            room_name="ICT Lab 1",
            curriculum_type="SHS_STRENGTHENED",
            shs_track="TechPro",
            shs_strand_or_cluster="ICT & Programming Cluster",
            term_semester="FIRST_SEM",
        )
        # Legacy K-12 SHS Section
        self.sec_g12_stem = Section.objects.create(
            name="Einstein",
            school_year=self.sy_2025,
            grade_level=self.g12,
            adviser=self.adv_b,
            room_name="Sci Room 301",
            curriculum_type="SHS_LEGACY",
            shs_track="Academic",
            shs_strand_or_cluster="STEM",
            term_semester="SECOND_SEM",
        )

        # Subjects & Periods
        self.subj_math7 = Subject.objects.create(
            code="MATH7", title="Mathematics 7", grade_level=self.g7, subject_category="Core"
        )
        self.subj_prog11 = Subject.objects.create(
            code="ICT11-1",
            title="Computer Programming Fundamentals",
            grade_level=self.g11,
            subject_category="Elective",
        )
        self.subj_eng11 = Subject.objects.create(
            code="ENG11-2",
            title="Effective Communication",
            grade_level=self.g11,
            subject_category="Core",
        )
        self.p_g7_2024 = ClassPeriod.objects.create(
            section=self.sec_g7_10,
            subject=self.subj_math7,
            teacher=self.adv_a,
            day_of_week="ALL_WEEKDAYS",
            term_semester="FULL_YEAR",
            start_time=time(7, 30),
            end_time=time(8, 30),
            is_active=False,
        )
        self.p_g11_s1 = ClassPeriod.objects.create(
            section=self.sec_g11_techpro,
            subject=self.subj_prog11,
            teacher=self.adv_a,
            day_of_week="MWF",
            term_semester="FIRST_SEM",
            start_time=time(8, 30),
            end_time=time(9, 30),
            is_active=True,
        )
        self.p_g11_s2 = ClassPeriod.objects.create(
            section=self.sec_g11_techpro,
            subject=self.subj_eng11,
            teacher=self.adv_b,
            day_of_week="TTH",
            term_semester="SECOND_SEM",
            start_time=time(10, 0),
            end_time=time(11, 0),
            is_active=True,
        )

        # Students (includes formula-prefix test and Male/Female sorting test)
        self.stu_a1 = Student.objects.create(
            lrn="128900000001",
            first_name="Daniel",
            middle_name="Cruz",
            last_name="Santos",
            gender="Male",
            birth_date=date(2009, 4, 15),
            house_street_sitio="12 Mabini St.",
            guardian_contact="09171112222",
        )
        self.stu_a2 = Student.objects.create(
            lrn="128900000002",
            first_name="Bianca",
            middle_name="Reyes",
            last_name="Aquino",
            gender="Female",
            birth_date=date(2009, 7, 20),
            guardian_contact="09173334444",
        )
        self.stu_b1 = Student.objects.create(
            lrn="128900000003",
            first_name="=CMD_INJECT",
            middle_name="Lopez",
            last_name="Villanueva",
            gender="Male",
            birth_date=date(2012, 2, 10),
            guardian_contact="09175556666",
        )

        # Multi-year enrollments for stu_a1: SY 2024-2025 (Grade 7, Promoted) -> SY 2026-2027 (Grade 11 TechPro)
        self.enr_a1_2024 = Enrollment.objects.create(
            student=self.stu_a1,
            section=self.sec_g7_10,
            status="COMPLETED",
            promotion_status="PROMOTED",
        )
        StudentSubjectRecord.objects.create(
            enrollment=self.enr_a1_2024,
            subject=self.subj_math7,
            class_period=self.p_g7_2024,
            subject_teacher=self.adv_a,
            term_semester="FULL_YEAR",
            final_remark="PROMOTED",
            remarks="Completed with honors",
        )
        self.enr_a1_2026 = Enrollment.objects.create(
            student=self.stu_a1,
            section=self.sec_g11_techpro,
            status="ENROLLED",
            promotion_status="IN_PROGRESS",
        )
        self.enr_a2_2026 = Enrollment.objects.create(
            student=self.stu_a2,
            section=self.sec_g11_techpro,
            status="TRANSFERRED_IN",
            promotion_status="IN_PROGRESS",
        )
        # Student B1 is ONLY in Adviser B's section (unassigned to Adviser A!)
        self.enr_b1_2026 = Enrollment.objects.create(
            student=self.stu_b1,
            section=self.sec_g7_acacia,
            status="ENROLLED",
        )

        # Multi-year student attendance logs
        DailyAttendance.objects.create(
            enrollment=self.enr_a1_2024, attendance_date=date(2024, 8, 12), time_in=time(7, 25), status="PRESENT"
        )
        DailyAttendance.objects.create(
            enrollment=self.enr_a1_2026, attendance_date=date(2026, 9, 1), time_in=time(7, 45), status="LATE"
        )
        DailyAttendance.objects.create(
            enrollment=self.enr_a1_2026, attendance_date=date(2026, 9, 2), status="ABSENT"
        )
        DailyAttendance.objects.create(
            enrollment=self.enr_a2_2026, attendance_date=date(2026, 9, 1), time_in=time(7, 20), status="PRESENT"
        )
        DailyAttendance.objects.create(
            enrollment=self.enr_b1_2026, attendance_date=date(2026, 9, 1), time_in=time(7, 20), status="PRESENT"
        )

        # Multi-year teacher attendance logs (Feature 2)
        tz = timezone.get_current_timezone()
        self.boundary = CampusBoundary.objects.create(
            campus_name="History Test Campus",
            center_latitude=Decimal("8.485800"),
            center_longitude=Decimal("124.656700"),
            radius_meters=150,
            duty_start_time=time(7, 30),
            duty_end_time=time(17, 0),
            is_active=True,
        )
        TeacherDailyAttendance.objects.create(
            teacher=self.adv_a,
            boundary=self.boundary,
            attendance_date=date(2024, 6, 10),
            time_in=timezone.make_aware(datetime.combine(date(2024, 6, 10), time(7, 20)), tz),
            time_out=timezone.make_aware(datetime.combine(date(2024, 6, 10), time(17, 5)), tz),
            checkin_latitude=Decimal("8.485800"),
            checkin_longitude=Decimal("124.656700"),
            face_verified_on_device=True,
            status="ON_TIME",
        )
        TeacherDailyAttendance.objects.create(
            teacher=self.adv_a,
            boundary=self.boundary,
            attendance_date=date(2026, 10, 5),
            time_in=timezone.make_aware(datetime.combine(date(2026, 10, 5), time(8, 10)), tz),
            time_out=timezone.make_aware(datetime.combine(date(2026, 10, 5), time(15, 30)), tz),
            device_id="DEV-001",
            status="LATE",
        )
        TeacherDailyAttendance.objects.create(
            teacher=self.nonteach_profile,
            boundary=self.boundary,
            attendance_date=date(2026, 10, 6),
            time_in=timezone.make_aware(datetime.combine(date(2026, 10, 6), time(7, 25)), tz),
            status="ON_TIME",
        )

    def _client(self, user: User) -> APIClient:
        c = APIClient()
        c.force_authenticate(user=user)
        return c

    def tearDown(self):
        cache.clear()
        super().tearDown()

    def test_filter_metadata_natural_grade_7_to_12_and_az_section_sorting(self):
        res = self._client(self.admin_user).get("/api/v1/reports/filter-metadata/")
        self.assertEqual(res.status_code, 200)

        # School years newest-first
        sy_names = [s["name"] for s in res.data["school_years"]]
        self.assertEqual(sy_names, ["2026-2027", "2025-2026", "2024-2025"])

        # Grade levels numeric 7 -> 12 (Grade 10 must NEVER appear before Grade 7 or Grade 8!)
        grade_nums = [g["level_number"] for g in res.data["grade_levels"]]
        self.assertEqual(grade_nums, [7, 8, 10, 11, 12])

        # Stage groups: JHS (7-10) then SHS (11-12)
        stages = [grp["stage"] for grp in res.data["grade_groups"]]
        self.assertEqual(stages, ["JHS", "SHS"])

        # Grade 7 sections sorted strictly A-Z with natural numeric tie-breaking ("Section 2" before "Section 10")
        g7_group = next(g for g in res.data["section_groups"] if g["level_number"] == 7)
        g7_names = [s["name"] for s in g7_group["sections"]]
        self.assertEqual(g7_names, ["Acacia", "Narra", "Section 2", "Section 10"])

    def test_student_academic_record_slip_multi_year_history_and_rbac_boundaries(self):
        # Adviser A can view own student stu_a1 (Strengthened SHS + SY 2024-2025 Grade 7 history)
        client_a = self._client(self.adv_a_user)
        res = client_a.get(f"/api/v1/reports/student-academic-records/{self.stu_a1.id}/")
        self.assertEqual(res.status_code, 200)
        self.assertEqual(res.data["student"]["lrn"], "128900000001")
        curr = res.data["current_enrollment"]
        self.assertEqual(curr["education_level"], "Senior High School")
        self.assertEqual(curr["curriculum_type"], "SHS_STRENGTHENED")
        self.assertEqual(curr["shs_track"], "TechPro")
        self.assertEqual(curr["shs_strand_or_cluster"], "ICT & Programming Cluster")
        self.assertEqual(curr["total_subjects"], 2)

        # Multi-year SF10 history grouped chronologically (2024-2025 Grade 7 -> 2026-2027 Grade 11 Sem 1 -> Sem 2)
        headers = [g["group_header"] for g in res.data["academic_history"]]
        self.assertEqual(
            headers,
            [
                "SY 2024–2025 | Grade 7 — Full Year",
                "SY 2026–2027 | Grade 11 — 1st Semester",
                "SY 2026–2027 | Grade 11 — 2nd Semester",
            ],
        )
        self.assertEqual(res.data["academic_history"][0]["overall_remark"], "Promoted")

        # Exports (PDF, XLS, CSV, DOC, JSON) work for Adviser A on own student; legacy XLSX rejected
        r_pdf = client_a.get(f"/api/v1/reports/student-academic-records/{self.stu_a1.id}/?export_format=pdf")
        self.assertEqual(r_pdf.status_code, 200)
        self.assertTrue(r_pdf.content.startswith(b"%PDF-"))

        r_xls = client_a.get(f"/api/v1/reports/student-academic-records/{self.stu_a1.id}/?export_format=xls")
        self.assertEqual(r_xls.status_code, 200)
        self.assertIn("ExcelWorkbook", r_xls.content.decode("utf-8-sig"))

        r_doc = client_a.get(f"/api/v1/reports/student-academic-records/{self.stu_a1.id}/?export_format=doc")
        self.assertEqual(r_doc.status_code, 200)
        self.assertIn("WordDocument", r_doc.content.decode("utf-8-sig"))

        r_json = client_a.get(f"/api/v1/reports/student-academic-records/{self.stu_a1.id}/?export_format=json")
        self.assertEqual(r_json.status_code, 200)
        self.assertIn("attachment", r_json.get("Content-Disposition", ""))

        r_xlsx = client_a.get(f"/api/v1/reports/student-academic-records/{self.stu_a1.id}/?export_format=xlsx")
        self.assertEqual(r_xlsx.status_code, 400)

        # Adviser A CANNOT access Adviser B's unassigned student via direct URL -> 403 Forbidden
        r_forbid = client_a.get(f"/api/v1/reports/student-academic-records/{self.stu_b1.id}/")
        self.assertEqual(r_forbid.status_code, 403)

        # Non-teaching staff CANNOT access student academic records -> 403 Forbidden
        r_nt = self._client(self.nonteach_user).get("/api/v1/reports/student-academic-records/")
        self.assertEqual(r_nt.status_code, 403)

        # Admin sees all 3 students, supports A-Z vs DepEd Male/Female sort, and CSV neutralizes formula injection
        client_admin = self._client(self.admin_user)
        r_az = client_admin.get("/api/v1/reports/student-academic-records/?sort_mode=az")
        self.assertEqual([s["lrn"] for s in r_az.data["results"]], ["128900000002", "128900000001", "128900000003"])

        r_sex = client_admin.get("/api/v1/reports/student-academic-records/?sort_mode=deped_sex")
        self.assertEqual([s["lrn"] for s in r_sex.data["results"]], ["128900000001", "128900000003", "128900000002"])

        r_csv = client_admin.get("/api/v1/reports/student-academic-records/?export_format=csv")
        self.assertEqual(r_csv.status_code, 200)
        csv_text = r_csv.content.decode("utf-8-sig")
        self.assertIn("Villanueva, =CMD_INJECT", csv_text)
        self.assertNotIn(",=CMD_INJECT", csv_text)

    def test_personal_attendance_history_all_time_filters_and_exports(self):
        # Adviser A all-time history includes both 2024 and 2026 logs
        client_a = self._client(self.adv_a_user)
        res = client_a.get("/api/v1/reports/my-attendance-history/")
        self.assertEqual(res.status_code, 200)
        self.assertEqual(res.data["summary"]["first_recorded_date"], "2024-06-10")
        self.assertEqual(res.data["summary"]["total_days_logged"], 2)
        self.assertEqual(res.data["summary"]["present_count"], 1)
        self.assertEqual(res.data["summary"]["late_count"], 1)
        self.assertEqual(res.data["summary"]["early_out_count"], 1)
        self.assertEqual(res.data["records"][1]["verification_method"], "Phone Lock + Campus GPS")

        # Filter EARLY_OUT returns only the Oct 5, 2026 early-out day
        r_eo = client_a.get("/api/v1/reports/my-attendance-history/?status=EARLY_OUT")
        self.assertEqual(r_eo.status_code, 200)
        self.assertEqual(r_eo.data["count"], 1)
        self.assertEqual(r_eo.data["records"][0]["date"], "2026-10-05")

        # Non-teaching staff CAN view their own personal history
        r_nt = self._client(self.nonteach_user).get("/api/v1/reports/my-attendance-history/")
        self.assertEqual(r_nt.status_code, 200)
        self.assertEqual(r_nt.data["summary"]["total_days_logged"], 1)

        # Admin without TeacherProfile gets graceful 200 empty state (never crashes)
        r_admin = self._client(self.admin_user).get("/api/v1/reports/my-attendance-history/")
        self.assertEqual(r_admin.status_code, 200)
        self.assertFalse(r_admin.data["user_info"]["has_teacher_profile"])
        self.assertEqual(r_admin.data["records"], [])

        # All 5 canonical formats (.pdf, .xls, .csv, .doc, .json) succeed; .xlsx rejected
        r_pdf = client_a.get("/api/v1/reports/my-attendance-history/?export_format=pdf")
        self.assertEqual(r_pdf.status_code, 200)
        self.assertTrue(r_pdf.content.startswith(b"%PDF-"))

        r_xls = client_a.get("/api/v1/reports/my-attendance-history/?export_format=xls")
        self.assertEqual(r_xls.status_code, 200)
        self.assertIn("ExcelWorkbook", r_xls.content.decode("utf-8-sig"))

        r_csv = client_a.get("/api/v1/reports/my-attendance-history/?export_format=csv")
        self.assertEqual(r_csv.status_code, 200)
        self.assertTrue(r_csv.content.startswith(b"\xef\xbb\xbf"))

        r_doc = client_a.get("/api/v1/reports/my-attendance-history/?export_format=doc")
        self.assertEqual(r_doc.status_code, 200)
        self.assertIn("WordDocument", r_doc.content.decode("utf-8-sig"))

        r_json = client_a.get("/api/v1/reports/my-attendance-history/?export_format=json")
        self.assertEqual(r_json.status_code, 200)
        self.assertIn("attachment", r_json.get("Content-Disposition", ""))

        r_xlsx = client_a.get("/api/v1/reports/my-attendance-history/?export_format=xlsx")
        self.assertEqual(r_xlsx.status_code, 400)

    def test_student_attendance_history_scope_full_export_and_individual_timeline(self):
        # Adviser A sees ONLY stu_a1 & stu_a2 (NOT stu_b1), and gets 403 on unassigned section/student
        client_a = self._client(self.adv_a_user)
        r_adv = client_a.get("/api/v1/reports/student-attendance-history/")
        self.assertEqual(r_adv.status_code, 200)
        lrns_adv = [s["lrn"] for s in r_adv.data["student_summaries"]]
        self.assertEqual(lrns_adv, ["128900000002", "128900000001"])
        self.assertNotIn("128900000003", lrns_adv)

        self.assertEqual(
            client_a.get(f"/api/v1/reports/student-attendance-history/?section_id={self.sec_g7_acacia.id}").status_code,
            403,
        )
        self.assertEqual(
            client_a.get(f"/api/v1/reports/student-attendance-history/{self.stu_b1.id}/").status_code,
            403,
        )

        # Individual Student Full Timeline for stu_a1 spans SY 2024-2025 AND SY 2026-2027
        r_tl = client_a.get(f"/api/v1/reports/student-attendance-history/{self.stu_a1.id}/")
        self.assertEqual(r_tl.status_code, 200)
        self.assertEqual(r_tl.data["summary"]["first_recorded_date"], "2024-08-12")
        self.assertEqual(r_tl.data["summary"]["total_days_logged"], 3)
        self.assertEqual(r_tl.data["summary"]["present_count"], 1)
        self.assertEqual(r_tl.data["summary"]["late_count"], 1)
        self.assertEqual(r_tl.data["summary"]["absent_count"], 1)
        self.assertEqual(len(r_tl.data["grouped_timeline"]), 2)

        # Full-dataset CSV export NEVER truncates to page 1 even when page_size=1 is passed
        client_admin = self._client(self.admin_user)
        r_full_csv = client_admin.get(
            "/api/v1/reports/student-attendance-history/?page=1&page_size=1&export_format=csv"
        )
        self.assertEqual(r_full_csv.status_code, 200)
        csv_lines = [ln for ln in r_full_csv.content.decode("utf-8-sig").splitlines() if ln.strip()]
        # Header + all 3 students = 4 lines (NOT truncated to 1 student!)
        self.assertEqual(len(csv_lines), 4)

        r_pdf = client_admin.get("/api/v1/reports/student-attendance-history/?view_mode=daily&export_format=pdf")
        self.assertEqual(r_pdf.status_code, 200)
        self.assertTrue(r_pdf.content.startswith(b"%PDF-"))

        r_tl_pdf = client_a.get(f"/api/v1/reports/student-attendance-history/{self.stu_a1.id}/?export_format=pdf")
        self.assertEqual(r_tl_pdf.status_code, 200)
        self.assertTrue(r_tl_pdf.content.startswith(b"%PDF-"))
