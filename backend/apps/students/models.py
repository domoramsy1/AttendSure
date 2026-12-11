# AttendSure Backend - Students Database Models
# File: D:\AttendSure\backend\apps\students\models.py

from datetime import datetime
import secrets
from django.db import models
from django.db.models import UniqueConstraint
from django.utils import timezone

from common.phone import normalize_ph_phone

GENDER_CHOICES = [("Male", "Male"), ("Female", "Female")]

ENROLLMENT_STATUS_CHOICES = [
    ("ENROLLED", "Enrolled"),
    ("TRANSFERRED_IN", "Transferred In"),
    ("TRANSFERRED_OUT", "Transferred Out"),
    ("DROPPED", "Dropped Out"),
    ("COMPLETED", "Completed"),
]

ACTIVE_ENROLLMENT_STATUSES = ("ENROLLED", "TRANSFERRED_IN")

PROMOTION_STATUS_CHOICES = [
    ("IN_PROGRESS", "Enrolled"),
    ("PROMOTED", "Promoted"),
    ("CONDITIONAL", "Conditionally Promoted"),
    ("RETAINED", "Retained"),
    ("COMPLETED", "Completed"),
    ("TRANSFERRED_OUT", "Transferred Out"),
    ("DROPPED", "Dropped"),
]

SUBJECT_REMARK_CHOICES = [
    ("ENROLLED", "Enrolled"),
    ("PASSED", "Passed"),
    ("PROMOTED", "Promoted"),
    ("INCOMPLETE", "Incomplete"),
    ("FAILED", "Failed"),
    ("DROPPED", "Dropped"),
]

ENROLLMENT_TYPE_CHOICES = [
    ("REGULAR", "Regular"),
    ("LATE_ENROLLEE", "Late Enrollee"),
    ("TRANSFERRED_IN", "Transferred In"),
    ("RETURNING", "Returning"),
    ("REPEATER", "Repeater"),
]


class AddressLocation(models.Model):
    """3NF Geographic Lookup: Barangay / Municipality-City / Province."""

    id = models.BigAutoField(primary_key=True)
    barangay = models.CharField(max_length=100, blank=True, default="")
    municipality_city = models.CharField(max_length=100, blank=True, default="")
    province = models.CharField(max_length=100, blank=True, default="")

    class Meta:
        db_table = "address_locations"
        constraints = [
            UniqueConstraint(
                fields=["barangay", "municipality_city", "province"],
                name="uq_barangay_city_province",
            )
        ]


class Student(models.Model):
    """
    Strict 3NF Student entity:
    - Never stores section or grade_level directly (managed exclusively via Enrollment).
    - Never stores user accounts for guardians; guardian_name & guardian_contact are plain text for DepEd SF1.
    """

    id = models.BigAutoField(primary_key=True)
    lrn = models.CharField(max_length=12, unique=True, db_index=True)
    first_name = models.CharField(max_length=100)
    middle_name = models.CharField(max_length=100, blank=True, default="")
    last_name = models.CharField(max_length=100)
    suffix = models.CharField(max_length=20, blank=True, default="")
    gender = models.CharField(max_length=10, choices=GENDER_CHOICES)
    birth_date = models.DateField()

    mother_tongue = models.CharField(max_length=100, blank=True, default="")
    ethnic_group = models.CharField(max_length=100, blank=True, default="")
    religion = models.CharField(max_length=100, blank=True, default="")
    house_street_sitio = models.CharField(max_length=255, blank=True, default="")
    location = models.ForeignKey(
        AddressLocation,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="students",
    )

    father_name = models.CharField(max_length=200, blank=True, default="")
    mother_maiden_name = models.CharField(max_length=200, blank=True, default="")
    guardian_name = models.CharField(max_length=200, blank=True, default="")
    guardian_relationship = models.CharField(max_length=50, blank=True, default="")
    guardian_contact = models.CharField(max_length=50, blank=True, default="")

    photo = models.ImageField(upload_to="students/", null=True, blank=True)
    qr_token = models.CharField(max_length=128, unique=True, db_index=True)
    is_active = models.BooleanField(default=True, db_index=True)
    created_at = models.DateTimeField(default=timezone.now)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        db_table = "students"
        ordering = ["last_name", "first_name"]
        indexes = [
            models.Index(fields=["is_active", "last_name", "first_name"], name="idx_stu_active_name"),
        ]

    @property
    def sex(self) -> str:
        return self.gender

    @sex.setter
    def sex(self, value: str) -> None:
        self.gender = value

    @property
    def birthdate(self):
        return self.birth_date

    @birthdate.setter
    def birthdate(self, value) -> None:
        self.birth_date = value

    @property
    def barangay(self) -> str:
        return self.location.barangay if (self.location_id and self.location) else ""

    @property
    def municipality_city(self) -> str:
        return self.location.municipality_city if (self.location_id and self.location) else ""

    @property
    def province(self) -> str:
        return self.location.province if (self.location_id and self.location) else ""

    def set_address_location(self, barangay: str = "", municipality_city: str = "", province: str = "") -> None:
        b = str(barangay or "").strip()[:100]
        m = str(municipality_city or "").strip()[:100]
        p = str(province or "").strip()[:100]
        if b or m or p:
            loc, _ = AddressLocation.objects.get_or_create(
                barangay=b, municipality_city=m, province=p
            )
            self.location = loc
        else:
            self.location = None

    @property
    def full_name(self) -> str:
        mid = f" {self.middle_name[:1]}." if self.middle_name else ""
        suf = f" {self.suffix}" if self.suffix else ""
        return f"{self.last_name}, {self.first_name}{mid}{suf}".strip()

    def save(self, *args, **kwargs):
        if self.guardian_contact:
            self.guardian_contact = normalize_ph_phone(self.guardian_contact)[:50]
        if not self.qr_token:
            self.qr_token = secrets.token_urlsafe(24)
        super().save(*args, **kwargs)

    def __str__(self) -> str:
        return f"{self.full_name} ({self.lrn})"


class Enrollment(models.Model):
    """
    Strict 3NF Enrollment:
    - Never stores school_year or grade_level (uniquely determined via Enrollment -> Section).
    """

    id = models.BigAutoField(primary_key=True)
    student = models.ForeignKey(Student, on_delete=models.CASCADE, related_name="enrollments")
    section = models.ForeignKey("school.Section", on_delete=models.CASCADE, related_name="enrollments")
    status = models.CharField(max_length=20, choices=ENROLLMENT_STATUS_CHOICES, default="ENROLLED", db_index=True)
    promotion_status = models.CharField(
        max_length=24, choices=PROMOTION_STATUS_CHOICES, blank=True, default="IN_PROGRESS"
    )
    enrolled_date = models.DateField(default=timezone.localdate)
    enrollment_type = models.CharField(max_length=20, choices=ENROLLMENT_TYPE_CHOICES, default="REGULAR")
    status_date = models.DateField(null=True, blank=True)
    status_reason_code = models.CharField(max_length=50, blank=True, default="")
    transferred_school = models.CharField(max_length=255, blank=True, default="")
    is_cct_recipient = models.BooleanField(default=False)
    cct_id_number = models.CharField(max_length=50, blank=True, default="")
    remarks = models.TextField(blank=True, default="")
    created_at = models.DateTimeField(default=timezone.now)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        db_table = "enrollments"
        constraints = [
            UniqueConstraint(fields=["student", "section"], name="uq_enrollment_student_section")
        ]
        indexes = [
            models.Index(fields=["section", "status"], name="idx_enr_section_status"),
            models.Index(fields=["student", "status"], name="idx_enr_student_status"),
        ]

    @property
    def school_year(self):
        return self.section.school_year if (self.section_id and self.section) else None

    @property
    def grade_level(self):
        return self.section.grade_level if (self.section_id and self.section) else None

    def save(self, *args, **kwargs):
        if isinstance(self.enrolled_date, datetime):
            self.enrolled_date = (
                timezone.localtime(self.enrolled_date).date()
                if timezone.is_aware(self.enrolled_date)
                else self.enrolled_date.date()
            )
        super().save(*args, **kwargs)

    def __str__(self) -> str:
        return f"{self.student_id} -> {self.section_id} ({self.status})"


class StudentSubjectRecord(models.Model):
    """
    Strict 3NF per-enrollment subject evaluation / history record (SF10-aligned).
    Preserves subject-level final remarks across School Years and Semesters without
    duplicating student, section, grade level, or school year columns.
    """

    id = models.BigAutoField(primary_key=True)
    enrollment = models.ForeignKey(
        Enrollment, on_delete=models.CASCADE, related_name="subject_records"
    )
    subject = models.ForeignKey(
        "school.Subject", on_delete=models.CASCADE, related_name="student_records"
    )
    class_period = models.ForeignKey(
        "school.ClassPeriod",
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="student_records",
    )
    subject_teacher = models.ForeignKey(
        "accounts.TeacherProfile",
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="evaluated_subject_records",
    )
    term_semester = models.CharField(max_length=20, default="FULL_YEAR", db_index=True)
    final_remark = models.CharField(
        max_length=20, choices=SUBJECT_REMARK_CHOICES, default="ENROLLED", db_index=True
    )
    remarks = models.CharField(max_length=255, blank=True, default="")
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        db_table = "student_subject_records"
        constraints = [
            UniqueConstraint(
                fields=["enrollment", "subject", "term_semester"],
                name="uq_stu_subj_enr_term",
            )
        ]
        indexes = [
            models.Index(fields=["enrollment", "term_semester"], name="idx_stusubj_enr_term"),
        ]

    def __str__(self) -> str:
        return f"{self.enrollment_id}:{self.subject_id} ({self.final_remark})"
