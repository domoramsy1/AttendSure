# AttendSure Backend - Attendance Data Serializers
# File: D:\AttendSure\backend\apps\attendance\serializers.py

# D:\AttendSure\backend\apps\attendance\serializers.py
import base64
from collections.abc import Mapping
import os
import uuid
from datetime import timedelta
from django.core.files.base import ContentFile
from django.utils import timezone
from rest_framework import serializers

from apps.accounts.selectors import (
    get_dept_head_section_ids,
    get_dept_head_teacher_ids,
    get_teacher_enrollment_ids,
    resolve_teacher_for_user,
)
from apps.students.models import ACTIVE_ENROLLMENT_STATUSES, Enrollment
from common.exceptions import AppError
from common.media import build_media_url, decode_uploaded_image
from common.permissions import is_admin_or_principal, is_department_head, is_school_leader
from common.validators import clean_text
from .models import ExitPass

ALLOWED_PROOF_EXTS = {".pdf", ".jpg", ".jpeg", ".png", ".webp"}
MAX_PROOF_BYTES = 2 * 1024 * 1024


def _validate_pdf_bytes(raw_bytes: bytes) -> None:
    if not raw_bytes or len(raw_bytes) > MAX_PROOF_BYTES:
        raise serializers.ValidationError("Proof file must be 2 MB or smaller.")
    if not raw_bytes.startswith(b"%PDF-"):
        raise serializers.ValidationError("Uploaded PDF file is invalid or damaged.")
    lowered = raw_bytes.lower()
    if b"/javascript" in lowered or b"/js" in lowered or b"/launch" in lowered:
        raise serializers.ValidationError("PDF files with active scripts are blocked.")


class ExitPassProofField(serializers.Field):
    """Validates PDF or image proof files up to 2 MB and blocks unsafe file content."""

    def to_representation(self, value):
        return build_media_url(value, self.context.get("request"))

    def to_internal_value(self, data):
        if data in (None, "", "null", "undefined"):
            return None

        if hasattr(data, "read"):
            safe_name = os.path.basename(str(getattr(data, "name", "") or ""))
            ext = os.path.splitext(safe_name)[1].lower()
            content_type = str(getattr(data, "content_type", "") or "").lower()
            if not ext and content_type == "application/pdf":
                ext = ".pdf"
                safe_name = f"exit_proof_{uuid.uuid4().hex}.pdf"
            if ext not in ALLOWED_PROOF_EXTS:
                raise serializers.ValidationError(
                    "Only PDF, JPG, PNG, or WEBP proof files are allowed."
                )
            size = getattr(data, "size", 0) or 0
            if size <= 0 or size > MAX_PROOF_BYTES:
                raise serializers.ValidationError("Proof file must be 2 MB or smaller.")
            if ext == ".pdf":
                raw_bytes = data.read()
                data.seek(0)
                _validate_pdf_bytes(raw_bytes)
                data.name = f"exit_proof_{uuid.uuid4().hex}.pdf"
                return data
            return decode_uploaded_image(data, prefix="exit_proof")

        if isinstance(data, str):
            clean = data.strip()
            if clean.startswith("data:image"):
                decoded = decode_uploaded_image(clean, prefix="exit_proof")
                if not isinstance(decoded, serializers.SkipField):
                    return decoded
            if clean.startswith("data:application/pdf") and ";base64," in clean:
                _, b64_part = clean.split(";base64,", 1)
                try:
                    raw_bytes = base64.b64decode(b64_part, validate=True)
                except Exception as exc:
                    raise serializers.ValidationError("Uploaded PDF file is invalid or damaged.") from exc
                _validate_pdf_bytes(raw_bytes)
                return ContentFile(raw_bytes, name=f"exit_proof_{uuid.uuid4().hex}.pdf")

        raise serializers.SkipField()


class ExitPassSerializer(serializers.ModelSerializer):
    pass_status = serializers.CharField(read_only=True)
    status = serializers.CharField(source="pass_status", read_only=True)
    bearer_type = serializers.CharField(source="pass_scope", read_only=True)
    person_name = serializers.SerializerMethodField()
    student = serializers.IntegerField(source="enrollment.student_id", read_only=True, allow_null=True)
    student_id = serializers.IntegerField(required=False, allow_null=True, write_only=True)
    student_name = serializers.SerializerMethodField()
    student_lrn = serializers.SerializerMethodField()
    section_name = serializers.SerializerMethodField()
    teacher_name = serializers.SerializerMethodField()
    teacher_employee_id = serializers.SerializerMethodField()
    issued_by_name = serializers.SerializerMethodField()
    approved_by_name = serializers.SerializerMethodField()
    valid_from = serializers.DateTimeField(source="issued_at", required=False)
    valid_to = serializers.DateTimeField(source="valid_until", required=False)
    attachment = ExitPassProofField(required=False, allow_null=True)
    attachment_url = serializers.SerializerMethodField()
    clear_proof = serializers.BooleanField(required=False, write_only=True, default=False)

    class Meta:
        model = ExitPass
        fields = [
            "id",
            "pass_number",
            "pass_scope",
            "bearer_type",
            "person_name",
            "enrollment",
            "student",
            "student_id",
            "student_name",
            "student_lrn",
            "section_name",
            "teacher",
            "teacher_name",
            "teacher_employee_id",
            "pass_type",
            "reason",
            "destination",
            "attachment",
            "attachment_url",
            "clear_proof",
            "issued_by",
            "issued_by_name",
            "issued_at",
            "valid_from",
            "valid_until",
            "valid_to",
            "returned_at",
            "is_cancelled",
            "is_approved",
            "approved_by",
            "approved_by_name",
            "approved_at",
            "pass_status",
            "status",
        ]
        read_only_fields = [
            "id",
            "pass_number",
            "issued_by",
            "returned_at",
            "is_cancelled",
            "is_approved",
            "approved_by",
            "approved_at",
        ]
        extra_kwargs = {
            "pass_scope": {"required": False},
            "issued_at": {"required": False},
            "valid_until": {"required": False},
        }

    def get_person_name(self, obj: ExitPass) -> str:
        if obj.pass_scope == "STUDENT" and obj.enrollment_id and obj.enrollment:
            return obj.enrollment.student.full_name
        if obj.teacher_id and obj.teacher:
            return obj.teacher.full_name
        if obj.enrollment_id and obj.enrollment:
            return obj.enrollment.student.full_name
        return ""

    def get_student_name(self, obj: ExitPass) -> str:
        return obj.enrollment.student.full_name if (obj.enrollment_id and obj.enrollment) else ""

    def get_student_lrn(self, obj: ExitPass) -> str:
        return obj.enrollment.student.lrn if (obj.enrollment_id and obj.enrollment) else ""

    def get_section_name(self, obj: ExitPass) -> str:
        if obj.enrollment_id and obj.enrollment and obj.enrollment.section:
            return obj.enrollment.section.name
        return ""

    def get_teacher_name(self, obj: ExitPass) -> str:
        return obj.teacher.full_name if (obj.teacher_id and obj.teacher) else ""

    def get_teacher_employee_id(self, obj: ExitPass) -> str:
        return obj.teacher.employee_id if (obj.teacher_id and obj.teacher) else ""

    def get_issued_by_name(self, obj: ExitPass) -> str:
        if not obj.issued_by:
            return "School Staff"
        return (obj.issued_by.get_full_name() or obj.issued_by.username).strip()

    def get_approved_by_name(self, obj: ExitPass) -> str:
        if not obj.approved_by:
            return ""
        return (obj.approved_by.get_full_name() or obj.approved_by.username).strip()

    def get_attachment_url(self, obj: ExitPass):
        return build_media_url(obj.attachment, self.context.get("request"))

    def to_internal_value(self, data):
        if not isinstance(data, Mapping):
            raise serializers.ValidationError(
                {"non_field_errors": ["Invalid data. Expected a JSON object."]}
            )
        mutable = {k: data.get(k) for k in data.keys()}
        empty_vals = ("", "null", "none", "undefined")

        if "teacher" in mutable and str(mutable["teacher"]).strip().lower() in empty_vals:
            mutable["teacher"] = None
        if not mutable.get("teacher") and "teacher_id" in mutable:
            if str(mutable["teacher_id"]).strip().lower() not in empty_vals:
                mutable["teacher"] = mutable["teacher_id"]
        mutable.pop("teacher_id", None)

        if "enrollment" in mutable and str(mutable["enrollment"]).strip().lower() in empty_vals:
            mutable["enrollment"] = None
        if "student_id" not in mutable and "student" in mutable:
            if str(mutable["student"]).strip().lower() not in empty_vals:
                mutable["student_id"] = mutable["student"]
        if "student_id" in mutable and str(mutable["student_id"]).strip().lower() in empty_vals:
            mutable["student_id"] = None

        if "issued_at" in mutable and str(mutable["issued_at"] or "").strip().lower() not in empty_vals:
            mutable.pop("valid_from", None)
        elif "valid_from" in mutable and str(mutable["valid_from"] or "").strip().lower() not in empty_vals:
            mutable["issued_at"] = mutable.pop("valid_from")
        else:
            mutable.pop("valid_from", None)
            if "issued_at" in mutable and str(mutable["issued_at"] or "").strip().lower() in empty_vals:
                mutable.pop("issued_at", None)

        if "valid_until" in mutable and str(mutable["valid_until"] or "").strip().lower() not in empty_vals:
            mutable.pop("valid_to", None)
        elif "valid_to" in mutable and str(mutable["valid_to"] or "").strip().lower() not in empty_vals:
            mutable["valid_until"] = mutable.pop("valid_to")
        else:
            mutable.pop("valid_to", None)
            if "valid_until" in mutable and str(mutable["valid_until"] or "").strip().lower() in empty_vals:
                mutable.pop("valid_until", None)

        if "pass_scope" not in mutable and "bearer_type" in mutable:
            raw_scope = str(mutable["bearer_type"]).strip().upper()
            if raw_scope in ("STUDENT", "TEACHER"):
                mutable["pass_scope"] = raw_scope
        mutable.pop("bearer_type", None)

        if "attachment" not in mutable and "proof_file" in mutable:
            mutable["attachment"] = mutable["proof_file"]

        if "clear_proof" not in mutable:
            for alias in ("remove_attachment", "clear_attachment", "remove_proof"):
                if alias in mutable:
                    mutable["clear_proof"] = mutable[alias]
                    break

        for txt_key in ("reason", "destination", "pass_type"):
            if txt_key in mutable and isinstance(mutable[txt_key], str):
                mutable[txt_key] = clean_text(mutable[txt_key], 300)

        return super().to_internal_value(mutable)

    def validate(self, attrs):
        issued_at = attrs.get("issued_at", self.instance.issued_at if self.instance else timezone.now())
        valid_until = attrs.get(
            "valid_until",
            self.instance.valid_until if self.instance else (issued_at + timedelta(hours=4)),
        )
        if valid_until <= issued_at:
            raise serializers.ValidationError({"valid_until": "Return time must be after exit time."})
        if not self.instance:
            attrs["issued_at"] = issued_at
            attrs["valid_until"] = valid_until
        return attrs

    def create(self, validated_data):
        request = self.context["request"]
        user = request.user
        leader = is_school_leader(user)
        own_teacher = resolve_teacher_for_user(user)
        now = timezone.now()

        student_id = validated_data.pop("student_id", None)
        validated_data.pop("clear_proof", None)
        requested_scope = str(validated_data.get("pass_scope") or "").strip().upper()
        enrollment = validated_data.get("enrollment")
        target_teacher = validated_data.get("teacher")

        if requested_scope == "STUDENT" and not enrollment and not student_id:
            raise serializers.ValidationError(
                {"student_id": "Please select an active student for a student exit pass."}
            )

        if not enrollment and student_id:
            enrollment = (
                Enrollment.objects.select_related("student", "section")
                .filter(
                    student_id=student_id,
                    student__is_active=True,
                    section__is_active=True,
                    status__in=ACTIVE_ENROLLMENT_STATUSES,
                )
                .order_by("-section__school_year__is_active", "-id")
                .first()
            )
            if not enrollment:
                raise serializers.ValidationError(
                    {"student_id": "Selected student is not enrolled in an active class."}
                )

        if enrollment:
            if (
                enrollment.status not in ACTIVE_ENROLLMENT_STATUSES
                or not enrollment.student.is_active
                or (enrollment.section_id and not enrollment.section.is_active)
            ):
                raise serializers.ValidationError(
                    {"enrollment": "Selected student is not enrolled in an active class."}
                )
            if is_department_head(user):
                dept_sec_ids = get_dept_head_section_ids(own_teacher) if own_teacher else set()
                if enrollment.section_id not in dept_sec_ids:
                    raise AppError(
                        "FORBIDDEN",
                        "You can only issue student exit passes for classes inside your department.",
                        403,
                    )
            elif not leader and (
                not own_teacher
                or not own_teacher.can_handle_classes
                or enrollment.id not in get_teacher_enrollment_ids(own_teacher)
            ):
                raise AppError(
                    "FORBIDDEN",
                    "You can only issue student exit passes for students in your assigned classes.",
                    403,
                )
            validated_data["pass_scope"] = "STUDENT"
            validated_data["enrollment"] = enrollment
            validated_data["teacher"] = None
            validated_data["is_approved"] = True
            validated_data["approved_by"] = user
            validated_data["approved_at"] = now
        else:
            validated_data["pass_scope"] = "TEACHER"
            validated_data["enrollment"] = None
            if not leader:
                if not own_teacher:
                    raise AppError("NO_TEACHER_PROFILE", "A teacher profile is required.", 403)
                validated_data["teacher"] = own_teacher
                validated_data["is_approved"] = False
                validated_data["approved_by"] = None
                validated_data["approved_at"] = None
            else:
                if target_teacher and not target_teacher.user.is_active:
                    raise serializers.ValidationError(
                        {"teacher": "Selected teacher account is inactive."}
                    )
                selected_teacher = target_teacher or own_teacher
                if not selected_teacher:
                    raise serializers.ValidationError(
                        {"teacher": "Please select an active teacher for this pass."}
                    )
                if is_department_head(user):
                    dept_t_ids = get_dept_head_teacher_ids(own_teacher) if own_teacher else set()
                    if selected_teacher.id not in dept_t_ids:
                        raise AppError(
                            "FORBIDDEN",
                            "You can only issue official locator slips for teachers in your department.",
                            403,
                        )
                validated_data["teacher"] = selected_teacher
                # Non-superuser leaders cannot self-approve their own official locator slip.
                if selected_teacher.user_id == user.id and not user.is_superuser:
                    validated_data["is_approved"] = False
                    validated_data["approved_by"] = None
                    validated_data["approved_at"] = None
                else:
                    validated_data["is_approved"] = True
                    validated_data["approved_by"] = user
                    validated_data["approved_at"] = now

        return ExitPass.objects.create(**validated_data, issued_by=user)

    def update(self, instance, validated_data):
        request = self.context.get("request")
        user = request.user if request else None
        leader = is_school_leader(user) if user else False
        own_teacher = resolve_teacher_for_user(user) if user else None

        student_id = validated_data.pop("student_id", None)
        clear_proof = bool(validated_data.pop("clear_proof", False))
        if clear_proof and not validated_data.get("attachment"):
            validated_data["attachment"] = None

        existing_scope = instance.pass_scope
        requested_scope = validated_data.pop("pass_scope", None)
        if existing_scope == "STUDENT":
            if requested_scope == "TEACHER" or validated_data.get("teacher") is not None:
                raise serializers.ValidationError(
                    {"pass_scope": "Cannot change a student exit pass into a teacher locator slip."}
                )
            validated_data.pop("teacher", None)
        elif existing_scope == "TEACHER":
            if (
                requested_scope == "STUDENT"
                or student_id is not None
                or validated_data.get("enrollment") is not None
            ):
                raise serializers.ValidationError(
                    {"pass_scope": "Cannot change a teacher locator slip into a student exit pass."}
                )
            validated_data.pop("enrollment", None)

        if existing_scope == "STUDENT" and student_id and "enrollment" not in validated_data:
            enrollment = (
                Enrollment.objects.select_related("student", "section")
                .filter(
                    student_id=student_id,
                    student__is_active=True,
                    section__is_active=True,
                    status__in=ACTIVE_ENROLLMENT_STATUSES,
                )
                .order_by("-section__school_year__is_active", "-id")
                .first()
            )
            if not enrollment:
                raise serializers.ValidationError(
                    {"student_id": "Selected student is not enrolled in an active class."}
                )
            validated_data["enrollment"] = enrollment

        if existing_scope == "STUDENT" and validated_data.get("enrollment") is not None:
            new_enrollment = validated_data["enrollment"]
            if (
                new_enrollment.status not in ACTIVE_ENROLLMENT_STATUSES
                or not new_enrollment.student.is_active
                or (new_enrollment.section_id and not new_enrollment.section.is_active)
            ):
                raise serializers.ValidationError(
                    {"enrollment": "Selected student is not enrolled in an active class."}
                )
            if user and not leader and (
                not own_teacher
                or not own_teacher.can_handle_classes
                or new_enrollment.id not in get_teacher_enrollment_ids(own_teacher)
            ):
                raise AppError(
                    "FORBIDDEN",
                    "You can only assign student exit passes to students in your assigned classes.",
                    403,
                )
            validated_data["pass_scope"] = "STUDENT"
            validated_data["teacher"] = None
        elif existing_scope == "TEACHER" and validated_data.get("teacher") is not None:
            new_teacher = validated_data["teacher"]
            if not new_teacher.user.is_active:
                raise serializers.ValidationError(
                    {"teacher": "Selected teacher account is inactive."}
                )
            if user and not leader and (not own_teacher or new_teacher.id != own_teacher.id):
                raise AppError(
                    "FORBIDDEN",
                    "You can only request a teacher locator slip for yourself.",
                    403,
                )
            if (
                user
                and new_teacher.id != instance.teacher_id
                and instance.is_approved
                and not getattr(user, "is_superuser", False)
            ):
                if new_teacher.user_id == getattr(user, "id", None) or instance.approved_by_id == getattr(user, "id", None):
                    raise AppError(
                        "SELF_APPROVAL_FORBIDDEN",
                        "You cannot reassign an approved official locator slip to yourself. Submit a new request for another school leader to approve.",
                        403,
                    )
                raise AppError(
                    "PASS_LOCKED",
                    "Cannot change the assigned teacher on an already approved official locator slip.",
                    400,
                )
            validated_data["pass_scope"] = "TEACHER"
            validated_data["enrollment"] = None
        else:
            # Preserve existing XOR bearer relationship on metadata-only edits
            if validated_data.get("enrollment") is None and instance.enrollment_id is not None:
                validated_data.pop("enrollment", None)
            if validated_data.get("teacher") is None and instance.teacher_id is not None:
                validated_data.pop("teacher", None)

        return super().update(instance, validated_data)
