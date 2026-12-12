# AttendSure Backend - Accounts Business Logic Services
# File: D:\AttendSure\backend\apps\accounts\services.py

# D:\AttendSure\backend\apps\accounts\services.py
import hmac
import re
from django.conf import settings
from django.contrib.auth import authenticate, get_user_model
from django.core.exceptions import ValidationError as DjangoValidationError
from django.core.validators import validate_email as django_validate_email
from django.db import IntegrityError, transaction
from django.db.models import Q
from django.utils import timezone
from django.utils.html import strip_tags
from rest_framework import serializers as drf_serializers
from rest_framework_simplejwt.token_blacklist.models import BlacklistedToken, OutstandingToken
from rest_framework_simplejwt.tokens import RefreshToken

from common.audit import record_audit_log
from common.auth import allow_fresh_access_token_jti, revoke_user_access_tokens
from common.cache_utils import bump_cache_version
from common.exceptions import AppError
from common.media import build_media_url, decode_uploaded_image
from common.permissions import ALLOWED_ROLES, get_user_role, is_system_admin
from common.phone import normalize_ph_phone
from common.validators import (
    clean_text,
    validate_unique_teacher_phone,
    validate_unique_user_email,
)
from .models import SUFFIX_CHOICES, Department, PositionTitle, TeacherProfile, UserProfile
from .selectors import resolve_teacher_for_user

User = get_user_model()
VALID_SUFFIXES = {choice[0] for choice in SUFFIX_CHOICES}
_PHONE_IDENTIFIER_RE = re.compile(r"^[\d\s+\-().]{7,20}$")


def is_phone_like_identifier(raw: str) -> bool:
    """Returns True only when the identifier looks like a phone number (not a digit-containing username)."""
    cleaned = str(raw or "").strip()
    if not cleaned or not _PHONE_IDENTIFIER_RE.match(cleaned):
        return False
    digit_count = sum(1 for ch in cleaned if ch.isdigit())
    return digit_count >= 7


def generate_unique_employee_id(user_id: int) -> str:
    """Generates a collision-free EMP-XXXX employee code for a user."""
    base = f"EMP-{int(user_id):04d}"
    candidate = base
    counter = 1
    while TeacherProfile.objects.filter(employee_id__iexact=candidate).exists():
        candidate = f"{base}-{counter}"
        counter += 1
    return candidate


def get_or_create_department(name: str) -> Department | None:
    clean = clean_text(name, 100)
    if not clean:
        return None
    existing = Department.objects.filter(name__iexact=clean).first()
    if existing:
        return existing
    return Department.objects.create(name=clean)


def get_or_create_position(title: str) -> PositionTitle | None:
    clean = clean_text(title, 100)
    if not clean:
        return None
    existing = PositionTitle.objects.filter(title__iexact=clean).first()
    if existing:
        return existing
    return PositionTitle.objects.create(title=clean)


def build_user_session_payload(*, user, request=None) -> dict:
    """Builds the authenticated teacher/leader session payload in minimal queries."""
    profile = getattr(user, "profile", None) or UserProfile.objects.filter(user=user).first()
    teacher = resolve_teacher_for_user(user)
    role = profile.role if (profile and profile.role in ALLOWED_ROLES) else get_user_role(user)
    can_handle_classes = bool(teacher.can_handle_classes) if teacher else (role == "TEACHER")
    photo_url = build_media_url(teacher.photo, request) if (teacher and teacher.photo) else None

    full_name = teacher.full_name if teacher else (user.get_full_name() or user.username).strip()
    current_onboarding_version = int(getattr(settings, "ONBOARDING_CURRENT_VERSION", 1) or 1)
    onboarding_completed = bool(profile and profile.onboarding_completed)
    onboarding_version = int(profile.onboarding_version) if profile else 0
    onboarding_completed_at = (
        timezone.localtime(profile.onboarding_completed_at).isoformat()
        if (profile and profile.onboarding_completed_at)
        else None
    )
    needs_onboarding = (not onboarding_completed) or (onboarding_version < current_onboarding_version)

    return {
        "id": user.id,
        "username": user.username,
        "first_name": user.first_name or "",
        "middle_name": teacher.middle_name if teacher else "",
        "last_name": user.last_name or "",
        "suffix": teacher.suffix if teacher else "",
        "full_name": full_name,
        "teacher_name": full_name,
        "email": user.email or "",
        "role": role,
        "teacher_id": teacher.id if teacher else None,
        "employee_id": teacher.employee_id if teacher else "",
        "department": teacher.department_name if teacher else "",
        "department_name": teacher.department_name if teacher else "",
        "position": teacher.position_title if teacher else "",
        "position_title": teacher.position_title if teacher else "",
        "contact_number": teacher.contact_number if teacher else "",
        "phone_number": teacher.contact_number if teacher else "",
        "photo": photo_url,
        "photo_url": photo_url,
        "can_handle_classes": can_handle_classes,
        "can_teach": can_handle_classes,
        "has_bound_device": bool(teacher and teacher.bound_device_id),
        "has_biometric_enrolled": bool(teacher and teacher.biometric_key_id),
        "has_asymmetric_key": bool(teacher and (teacher.biometric_public_key or "").strip()),
        "device_model": teacher.device_model if teacher else None,
        "is_profile_completed": bool(user.first_name and user.last_name),
        "onboarding_completed": onboarding_completed,
        "onboarding_completed_at": onboarding_completed_at,
        "onboarding_version": onboarding_version,
        "current_onboarding_version": current_onboarding_version,
        "needs_onboarding": needs_onboarding,
        "is_staff": bool(user.is_staff),
        "is_superuser": bool(user.is_superuser),
    }


def _blacklist_user_refresh_tokens(user) -> None:
    """Invalidates all existing JWT refresh and active access tokens for a user."""
    if not user or not getattr(user, "id", None):
        return
    outstanding_tokens = list(OutstandingToken.objects.filter(user=user))
    if outstanding_tokens:
        BlacklistedToken.objects.bulk_create(
            [BlacklistedToken(token=ot) for ot in outstanding_tokens],
            ignore_conflicts=True,
        )
    revoke_user_access_tokens(user.id)


def _blacklist_user_mobile_refresh_tokens(user) -> None:
    """
    Invalidates ONLY prior mobile-app refresh tokens for this user while preserving
    active classroom laptop / Web Portal sessions.
    """
    if not user or not getattr(user, "id", None):
        return
    import jwt as pyjwt

    to_blacklist: list[BlacklistedToken] = []
    for ot in OutstandingToken.objects.filter(user=user).only("id", "token"):
        try:
            claims = pyjwt.decode(ot.token, options={"verify_signature": False})
        except Exception:
            continue
        if claims.get("session_kind") == "mobile":
            to_blacklist.append(BlacklistedToken(token=ot))
    if to_blacklist:
        BlacklistedToken.objects.bulk_create(to_blacklist, ignore_conflicts=True)


def _enforce_mobile_login_device_binding(
    *,
    user,
    device_id: str,
    device_model: str = "",
    request=None,
) -> TeacherProfile:
    """
    Enforces strict 1-to-1 phone binding during mobile sign-in:
    - Blocks a second phone from signing into an already-bound account.
    - Blocks a second teacher from signing into a phone already bound to another teacher.
    - Binds the phone atomically on first mobile sign-in or after Admin/Principal Reset Phone Lock.
    """
    clean_device_id = strip_tags(str(device_id or "")).strip()[:128]
    clean_model = strip_tags(str(device_model or "")).strip()[:100]
    if not clean_device_id:
        raise AppError(
            "DEVICE_ID_REQUIRED",
            "Your phone ID is required to sign in on the mobile app. Please restart AttendSure and try again.",
            400,
        )

    rejection: dict | None = None
    bound_teacher: TeacherProfile | None = None

    with transaction.atomic():
        teacher = (
            TeacherProfile.objects.select_for_update()
            .filter(user=user)
            .first()
        )

        existing_owner_qs = (
            TeacherProfile.objects.select_for_update()
            .filter(bound_device_id=clean_device_id)
            .exclude(user_id=user.id)
            .only("id", "employee_id", "user_id")
        )
        existing_owner = existing_owner_qs.first()
        if existing_owner is not None:
            rejection = {
                "code": "DEVICE_ALREADY_BOUND",
                "message": "This phone is already linked to another teacher account. Ask your Principal or Admin to reset the phone lock first.",
                "record_id": teacher.id if teacher else user.id,
                "table_name": TeacherProfile._meta.db_table,
                "audit_data": {
                    "employee_id": teacher.employee_id if teacher else user.username,
                    "existing_owner_id": existing_owner.id,
                    "reason": "login_device_already_bound",
                },
            }
        elif teacher is not None and teacher.bound_device_id:
            if not hmac.compare_digest(str(teacher.bound_device_id), clean_device_id):
                rejection = {
                    "code": "DEVICE_MISMATCH",
                    "message": "This account is already linked to another phone. If you changed phones, ask your Principal or Admin to reset your phone lock.",
                    "record_id": teacher.id,
                    "table_name": teacher._meta.db_table,
                    "audit_data": {
                        "employee_id": teacher.employee_id,
                        "reason": "login_device_mismatch",
                    },
                }
            else:
                if clean_model and not (teacher.device_model or "").strip():
                    teacher.device_model = clean_model
                    teacher.save(update_fields=["device_model", "updated_at"])
                bound_teacher = teacher
        else:
            now = timezone.now()
            if teacher is None:
                emp_code = generate_unique_employee_id(user.id)
                try:
                    with transaction.atomic():
                        teacher = TeacherProfile.objects.create(
                            user=user,
                            employee_id=emp_code,
                            bound_device_id=clean_device_id,
                            device_model=clean_model or None,
                            device_bound_at=now,
                        )
                except IntegrityError:
                    rejection = {
                        "code": "DEVICE_ALREADY_BOUND",
                        "message": "This phone is already linked to another teacher account. Ask your Principal or Admin to reset the phone lock first.",
                        "record_id": user.id,
                        "table_name": TeacherProfile._meta.db_table,
                        "audit_data": {
                            "employee_id": user.username,
                            "reason": "login_device_already_bound",
                        },
                    }
                else:
                    bound_teacher = teacher
            else:
                teacher.bound_device_id = clean_device_id
                if clean_model:
                    teacher.device_model = clean_model
                teacher.device_bound_at = now
                try:
                    with transaction.atomic():
                        teacher.save(
                            update_fields=[
                                "bound_device_id",
                                "device_model",
                                "device_bound_at",
                                "updated_at",
                            ]
                        )
                except IntegrityError:
                    rejection = {
                        "code": "DEVICE_ALREADY_BOUND",
                        "message": "This phone is already linked to another teacher account. Ask your Principal or Admin to reset the phone lock first.",
                        "record_id": teacher.id,
                        "table_name": teacher._meta.db_table,
                        "audit_data": {
                            "employee_id": teacher.employee_id,
                            "reason": "login_device_already_bound",
                        },
                    }
                else:
                    bound_teacher = teacher

    if rejection is not None:
        record_audit_log(
            request=request,
            table_name=rejection["table_name"],
            record_id=rejection["record_id"],
            action="DEV_REJECT",
            new_data=rejection["audit_data"],
        )
        raise AppError(rejection["code"], rejection["message"], 403)

    if bound_teacher is not None:
        hydrated_teacher = (
            TeacherProfile.objects.select_related("user", "department", "position")
            .filter(pk=bound_teacher.pk)
            .first()
        )
        bound_teacher = hydrated_teacher or bound_teacher
        setattr(user, "_resolved_teacher_profile", bound_teacher)
    return bound_teacher


def authenticate_with_identifier(
    *,
    identifier: str,
    password: str,
    request=None,
    device_id: str = "",
    device_model: str = "",
    client_platform: str = "",
) -> dict:
    clean_identifier = clean_text(identifier, 150)
    if not clean_identifier or not password:
        raise AppError("MISSING_CREDENTIALS", "Username or Employee ID and password are required.", 400)

    user_base_qs = User.objects.select_related(
        "profile",
        "teacher_profile",
        "teacher_profile__department",
        "teacher_profile__position",
    )
    existing_user = (
        user_base_qs.filter(username__iexact=clean_identifier).first()
        or user_base_qs.filter(email__iexact=clean_identifier).first()
        or user_base_qs.filter(teacher_profile__employee_id__iexact=clean_identifier).first()
    )
    if existing_user is None and is_phone_like_identifier(clean_identifier):
        normalized_phone = normalize_ph_phone(clean_identifier)
        if normalized_phone:
            existing_user = user_base_qs.filter(
                teacher_profile__contact_number=normalized_phone
            ).first()

    profile = None
    if existing_user:
        profile, _ = UserProfile.objects.get_or_create(
            user=existing_user,
            defaults={"role": "ADMIN" if existing_user.is_superuser else "TEACHER"},
        )
        if profile.role not in ALLOWED_ROLES:
            raise AppError(
                "FORBIDDEN_ROLE",
                "Only authorized school teachers and administrators can sign in to AttendSure.",
                403,
            )
        if profile.is_locked():
            record_audit_log(
                request=request,
                table_name="user_profiles",
                record_id=existing_user.id,
                action="LOCKED",
                new_data={"username": existing_user.username},
            )
            raise AppError(
                "ACCOUNT_LOCKED",
                "Account temporarily locked after 5 failed sign-in attempts. Please wait 15 minutes or ask an administrator to unlock it.",
                403,
            )

    if existing_user and not existing_user.is_active:
        if existing_user.check_password(password):
            raise AppError("INACTIVE_ACCOUNT", "This account is currently deactivated.", 403)
        if profile:
            just_locked = profile.record_failed_attempt()
            record_audit_log(
                request=request,
                table_name="user_profiles",
                record_id=existing_user.id,
                action="LOCKOUT" if just_locked else "LOGIN_FAIL",
                new_data={
                    "username": existing_user.username,
                    "failed_login_attempts": profile.failed_login_attempts,
                },
            )
            if just_locked:
                bump_cache_version("accounts")
                raise AppError(
                    "ACCOUNT_LOCKED",
                    "Account locked for 15 minutes after 5 failed sign-in attempts.",
                    403,
                )
        raise AppError("INVALID_CREDENTIALS", "Invalid account credentials.", 401)

    target_username = existing_user.username if existing_user else clean_identifier
    authenticated_user = authenticate(request=request, username=target_username, password=password)

    if not authenticated_user:
        if profile and existing_user:
            just_locked = profile.record_failed_attempt()
            record_audit_log(
                request=request,
                table_name="user_profiles",
                record_id=existing_user.id,
                action="LOCKOUT" if just_locked else "LOGIN_FAIL",
                new_data={
                    "username": existing_user.username,
                    "failed_login_attempts": profile.failed_login_attempts,
                },
            )
            if just_locked:
                bump_cache_version("accounts")
                raise AppError(
                    "ACCOUNT_LOCKED",
                    "Account locked for 15 minutes after 5 failed sign-in attempts.",
                    403,
                )
        raise AppError("INVALID_CREDENTIALS", "Invalid account credentials.", 401)

    if not authenticated_user.is_active:
        raise AppError("INACTIVE_ACCOUNT", "This account is currently deactivated.", 403)

    if profile:
        profile.reset_failed_attempts()

    clean_device_id = strip_tags(str(device_id or "")).strip()[:128]
    clean_platform = strip_tags(str(client_platform or "")).strip().lower()[:32]
    is_mobile_signin = bool(clean_device_id) or clean_platform in ("android", "ios", "mobile")

    if is_mobile_signin:
        _enforce_mobile_login_device_binding(
            user=authenticated_user,
            device_id=clean_device_id,
            device_model=device_model,
            request=request,
        )
        # Rotate only prior mobile-app refresh tokens so classroom laptop Web sessions stay active
        _blacklist_user_mobile_refresh_tokens(authenticated_user)

    refresh = RefreshToken.for_user(authenticated_user)
    refresh["session_kind"] = "mobile" if is_mobile_signin else "web"
    access_token = refresh.access_token
    access_token["session_kind"] = "mobile" if is_mobile_signin else "web"
    # Persist updated claim inside OutstandingToken so future mobile rotations identify it cleanly
    if is_mobile_signin:
        OutstandingToken.objects.filter(jti=refresh["jti"]).update(token=str(refresh))
    allow_fresh_access_token_jti(authenticated_user.id, access_token)
    user_payload = build_user_session_payload(user=authenticated_user, request=request)
    return {
        "access": str(access_token),
        "refresh": str(refresh),
        "user": user_payload,
    }


@transaction.atomic
def update_own_profile(*, user, data: dict, files=None, request=None) -> dict:
    first_name = clean_text(data.get("first_name", user.first_name), 100)
    last_name = clean_text(data.get("last_name", user.last_name), 100)
    teacher = resolve_teacher_for_user(user)

    raw_email = data.get("email", user.email)
    clean_email_candidate = clean_text(raw_email, 150)
    if clean_email_candidate:
        try:
            django_validate_email(clean_email_candidate)
        except DjangoValidationError:
            raise AppError("INVALID_EMAIL", "Please enter a valid email address.", 400)
    try:
        email = validate_unique_user_email(clean_email_candidate, exclude_user_id=user.pk)
    except drf_serializers.ValidationError:
        raise AppError("EMAIL_TAKEN", "This email address is already in use.", 400)

    raw_phone = data.get("contact_number") if "contact_number" in data else data.get("phone_number")
    contact = None
    if raw_phone is not None:
        try:
            contact = validate_unique_teacher_phone(
                raw_phone, exclude_teacher_id=teacher.id if teacher else None
            )
        except drf_serializers.ValidationError:
            raise AppError(
                "PHONE_TAKEN",
                "This mobile number is already assigned to another staff account.",
                400,
            )

    user.first_name = first_name
    user.last_name = last_name
    user.email = email
    user.save(update_fields=["first_name", "last_name", "email"])

    uploaded_file = (files.get("photo") or files.get("avatar")) if files else None
    raw_photo = uploaded_file if uploaded_file is not None else (
        data.get("photo") if "photo" in data else data.get("avatar")
    )
    explicit_clear = (
        str(data.get("remove_photo", "")).lower() in ("1", "true", "yes")
        or str(data.get("clear_photo", "")).lower() in ("1", "true", "yes")
        or (
            uploaded_file is None
            and ("photo" in data or "avatar" in data)
            and raw_photo in (None, "", "null", "undefined")
        )
    )

    if not teacher:
        emp_code = generate_unique_employee_id(user.id)
        teacher = TeacherProfile.objects.create(user=user, employee_id=emp_code)
        setattr(user, "_resolved_teacher_profile", teacher)

    if "middle_name" in data:
        teacher.middle_name = clean_text(data.get("middle_name", ""), 100)
    if "suffix" in data:
        suffix = clean_text(data.get("suffix", ""), 20)
        teacher.suffix = suffix if suffix in VALID_SUFFIXES else ""
    if contact is not None:
        teacher.contact_number = contact
    admin_user = is_system_admin(user)
    if "department" in data or "department_name" in data:
        dept_val = clean_text(
            data.get("department") if "department" in data else data.get("department_name"),
            100,
        )
        if admin_user:
            teacher.department = get_or_create_department(dept_val)
        elif dept_val and teacher.department_id is None:
            existing_dept = Department.objects.filter(name__iexact=dept_val).first()
            if existing_dept is not None:
                teacher.department = existing_dept
    if admin_user and ("position" in data or "position_title" in data):
        pos_val = data.get("position") if "position" in data else data.get("position_title")
        teacher.position = get_or_create_position(str(pos_val or ""))
    if explicit_clear:
        teacher.photo = None
    elif raw_photo is not None:
        decoded = decode_uploaded_image(raw_photo, prefix="teacher")
        if decoded is None:
            teacher.photo = None
        elif not isinstance(decoded, drf_serializers.SkipField):
            teacher.photo = decoded
    teacher.save()
    setattr(user, "_resolved_teacher_profile", teacher)
    bump_cache_version("school", "campus", "attendance", "dtr")

    return build_user_session_payload(user=user, request=request)


@transaction.atomic
def reset_teacher_bound_device(*, teacher_id: int) -> TeacherProfile:
    teacher = TeacherProfile.objects.select_related("user").filter(id=teacher_id).first()
    if not teacher:
        raise AppError("TEACHER_NOT_FOUND", "Teacher profile not found.", 404)
    teacher.bound_device_id = None
    teacher.device_model = None
    teacher.device_bound_at = None
    teacher.biometric_key_id = None
    teacher.biometric_public_key = ""
    teacher.biometric_key_algorithm = ""
    teacher.save(
        update_fields=[
            "bound_device_id",
            "device_model",
            "device_bound_at",
            "biometric_key_id",
            "biometric_public_key",
            "biometric_key_algorithm",
            "updated_at",
        ]
    )
    _blacklist_user_refresh_tokens(teacher.user)
    bump_cache_version("campus")
    return teacher


@transaction.atomic
def unlock_all_locked_accounts() -> int:
    """Clears failed sign-in counters and temporary lockouts across all UserProfiles."""
    unlocked = UserProfile.objects.filter(
        Q(failed_login_attempts__gt=0) | Q(locked_until__isnull=False)
    ).update(failed_login_attempts=0, locked_until=None)
    if unlocked > 0:
        bump_cache_version("accounts")
    return unlocked
