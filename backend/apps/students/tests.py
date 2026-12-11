# AttendSure Backend - Students Automated Tests
# File: D:\AttendSure\backend\apps\students\tests.py

from datetime import date

from django.core.files.uploadedfile import SimpleUploadedFile
from django.test import TestCase

from apps.school.models import GradeLevel, SchoolYear, Section
from apps.students.models import Enrollment, Student
from apps.students.services import bulk_import_students_csv


class BulkStudentCsvImportTests(TestCase):
    """Regression coverage for grade-scoped and school-year-scoped CSV student imports."""

    def setUp(self):
        self.prev_sy = SchoolYear.objects.create(
            name="2025-2026",
            start_date=date(2025, 6, 1),
            baseline_cutoff_date=date(2025, 6, 6),
            end_date=date(2026, 3, 31),
            is_active=False,
        )
        self.active_sy = SchoolYear.objects.create(
            name="2026-2027",
            start_date=date(2026, 6, 1),
            baseline_cutoff_date=date(2026, 6, 5),
            end_date=date(2027, 3, 31),
            is_active=True,
        )
        self.grade7 = GradeLevel.objects.create(
            level_number=7, code="G7", name="Grade 7", stage="JHS"
        )
        self.grade8 = GradeLevel.objects.create(
            level_number=8, code="G8", name="Grade 8", stage="JHS"
        )

        # Duplicate section name "Diamond" across Grade 7, Grade 8, and a prior school year
        self.sec_g7_prev = Section.objects.create(
            school_year=self.prev_sy,
            grade_level=self.grade7,
            name="Diamond",
            code="G7-DIAMOND-OLD",
            is_active=True,
        )
        self.sec_g7_diamond = Section.objects.create(
            school_year=self.active_sy,
            grade_level=self.grade7,
            name="Diamond",
            code="G7-DIAMOND",
            is_active=True,
        )
        self.sec_g8_diamond = Section.objects.create(
            school_year=self.active_sy,
            grade_level=self.grade8,
            name="Diamond",
            code="G8-DIAMOND",
            is_active=True,
        )
        self.sec_g8_emerald = Section.objects.create(
            school_year=self.active_sy,
            grade_level=self.grade8,
            name="Emerald",
            code="G8-EMERALD",
            is_active=True,
        )

    def test_bulk_csv_import_matches_duplicate_section_names_by_grade_and_school_year(self):
        csv_body = (
            "lrn,first_name,last_name,gender,birth_date,section_name,grade_level\n"
            "127901261001,Mateo,Santos,Male,2014-04-10,Diamond,Grade 7\n"
            "127901261002,Sofia,Reyes,Female,2013-07-18,Diamond,Grade 8\n"
            "127901261003,Lucas,Cruz,Male,2014-01-22,Diamond,\n"
            "127901261004,Chloe,Bautista,Female,2013-09-05,Emerald,\n"
            "127901261005,Nathan,Flores,Male,2014-02-11,Ruby,Grade 7\n"
            "127901261006,Hannah,Torres,Female,2013-11-30,Ruby,Grade 8\n"
        ).encode("utf-8")

        uploaded = SimpleUploadedFile("class_list.csv", csv_body, content_type="text/csv")
        summary = bulk_import_students_csv(uploaded_file=uploaded, auto_create_sections=True)

        self.assertTrue(summary["ok"])
        self.assertEqual(summary["created_count"], 5, summary)
        self.assertEqual(summary["skipped_count"], 1, summary)
        self.assertEqual(len(summary["errors"]), 1)
        self.assertEqual(summary["errors"][0]["lrn"], "127901261003")
        self.assertIn("grade level", summary["errors"][0]["reason"].lower())

        enr_g7 = Enrollment.objects.select_related("section").get(student__lrn="127901261001")
        self.assertEqual(enr_g7.section_id, self.sec_g7_diamond.id)

        enr_g8 = Enrollment.objects.select_related("section").get(student__lrn="127901261002")
        self.assertEqual(enr_g8.section_id, self.sec_g8_diamond.id)

        self.assertFalse(Student.objects.filter(lrn="127901261003").exists())

        enr_emerald = Enrollment.objects.select_related("section").get(student__lrn="127901261004")
        self.assertEqual(enr_emerald.section_id, self.sec_g8_emerald.id)

        enr_ruby_g7 = Enrollment.objects.select_related("section", "section__grade_level").get(
            student__lrn="127901261005"
        )
        enr_ruby_g8 = Enrollment.objects.select_related("section", "section__grade_level").get(
            student__lrn="127901261006"
        )
        self.assertEqual(enr_ruby_g7.section.grade_level_id, self.grade7.id)
        self.assertEqual(enr_ruby_g8.section.grade_level_id, self.grade8.id)
        self.assertEqual(enr_ruby_g7.section.school_year_id, self.active_sy.id)
        self.assertEqual(enr_ruby_g8.section.school_year_id, self.active_sy.id)
        self.assertNotEqual(enr_ruby_g7.section_id, enr_ruby_g8.section_id)

    def test_bulk_csv_auto_created_section_inherits_grade_subjects_and_uses_bounded_read(self):
        from apps.school.models import ClassPeriod, Subject
        from apps.students.services import MAX_CSV_BYTES
        from common.exceptions import AppError

        Subject.objects.create(code="MATH7-CSV", title="Math 7", grade_level=self.grade7)
        Subject.objects.create(code="SCI7-CSV", title="Science 7", grade_level=self.grade7)

        csv_body = (
            "lrn,first_name,last_name,gender,birth_date,section_name,grade_level\n"
            "127901269111,Elena,Reyes,Female,2014-03-15,Sapphire,Grade 7\n"
        ).encode("utf-8")
        uploaded = SimpleUploadedFile("new_section.csv", csv_body, content_type="text/csv")
        summary = bulk_import_students_csv(uploaded_file=uploaded, auto_create_sections=True)
        self.assertEqual(summary["created_count"], 1, summary)

        sapphire = Section.objects.get(school_year=self.active_sy, grade_level=self.grade7, name="Sapphire")
        period_codes = set(
            ClassPeriod.objects.filter(section=sapphire, is_active=True).values_list("subject__code", flat=True)
        )
        self.assertEqual(period_codes, {"MATH7-CSV", "SCI7-CSV"})

        # Verify bounded read stops at MAX_CSV_BYTES + 1 even when file.size is omitted/0
        class _OversizedStream:
            name = "huge.csv"
            size = 0
            last_read_limit = None

            def read(self, n=-1):
                self.last_read_limit = n
                return b"a" * (MAX_CSV_BYTES + 1)

        stream = _OversizedStream()
        with self.assertRaises(AppError) as ctx:
            bulk_import_students_csv(uploaded_file=stream)
        self.assertEqual(ctx.exception.error_code, "FILE_TOO_LARGE")
        self.assertEqual(stream.last_read_limit, MAX_CSV_BYTES + 1)

    def test_student_dropdown_includes_active_enrollment_section_name(self):
        from django.contrib.auth import get_user_model
        from rest_framework.test import APIClient
        from apps.accounts.models import UserProfile

        User = get_user_model()
        admin = User.objects.create_user(
            username="dropdown_admin",
            password="AttendSure2026!",
            first_name="Admin",
            last_name="User",
            is_staff=True,
            is_superuser=True,
        )
        UserProfile.objects.create(user=admin, role="ADMIN")

        enrolled_stu = Student.objects.create(
            lrn="127901269401",
            first_name="Aira",
            last_name="Lim",
            gender="Female",
            birth_date=date(2013, 8, 12),
            is_active=True,
        )
        Enrollment.objects.create(
            student=enrolled_stu,
            section=self.sec_g7_diamond,
            status="ENROLLED",
        )
        unassigned_stu = Student.objects.create(
            lrn="127901269402",
            first_name="Ben",
            last_name="Cruz",
            gender="Male",
            birth_date=date(2013, 9, 2),
            is_active=True,
        )

        client = APIClient()
        client.force_authenticate(user=admin)
        res = client.get("/api/v1/students/dropdown/")
        self.assertEqual(res.status_code, 200, res.data)

        by_id = {item["id"]: item for item in res.data}
        self.assertIn(enrolled_stu.id, by_id)
        self.assertEqual(by_id[enrolled_stu.id]["section_name"], "Grade 7 - Diamond")
        self.assertIn(unassigned_stu.id, by_id)
        self.assertEqual(by_id[unassigned_stu.id]["section_name"], "")


