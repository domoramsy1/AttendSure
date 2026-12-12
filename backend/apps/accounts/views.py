# AttendSure Backend - Accounts API Views
# File: D:\AttendSure\backend\apps\accounts\views.py

# D:\AttendSure\backend\apps\accounts\views.py
from datetime import datetime, time as dt_time, timedelta
import hashlib
import re
from django.conf import settings
from django.contrib.auth import get_user_model
from django.contrib.auth.password_validation import validate_password
from django.core.exceptions import ValidationError as DjangoValidationError
from django.db import transaction
from django.db.models import Count, Q
from django.utils import timezone
from django.utils.html import strip_tags
from rest_framework import permissions, status, viewsets
from rest_framework.decorators import action
from rest_framework.parsers import FormParser, JSONParser, MultiPartParser
from rest_framework.response import Response
from rest_framework.settings import api_settings
from rest_framework.throttling import SimpleRateThrottle, UserRateThrottle
from rest_framework.views import APIView
from rest_framework_simplejwt.authentication import JWTAuthentication
from rest_framework_simplejwt.exceptions import InvalidToken, TokenError
from rest_framework_simplejwt.token_blacklist.models import BlacklistedToken, OutstandingToken
from rest_framework_simplejwt.tokens import AccessToken, RefreshToken
from rest_framework_simplejwt.views import TokenRefreshView

from common.audit import AuditedModelViewSet, get_client_ip, record_audit_log
from common.auth import allow_fresh_access_token_jti, revoke_single_access_token
from common.cache_utils import bump_cache_version, get_cache_version, get_or_compute_cached, request_cache_host
from common.exceptions import AppError
from common.validators import clean_text, parse_positive_int, require_json_object
from common.time_utils import parse_local_date_bounds
from common.permissions import (
    ALLOWED_ROLES,
    IsAdminOrPrincipal,
    IsSchoolLeader,
    IsSystemAdminOrReadOnly,
    get_user_role,
    is_admin_or_principal,
    is_department_head,
    is_school_leader,
    is_system_admin,
)
from common.phone import normalize_ph_phone
from .models import (
    AuditLog,
    Department,
    TeacherProfile,
    UserProfile,
)
from .selectors import get_dept_head_teacher_ids, resolve_teacher_for_user
from .serializers import (
    AUDIT_MODULE_LABELS,
    AuditLogSerializer,
    DepartmentSerializer,
    TeacherDropdownSerializer,
    TeacherProfileSerializer,
    UserAccountSerializer,
)
from .services import (
    _blacklist_user_refresh_tokens,
    authenticate_with_identifier,
    build_user_session_payload,
    is_phone_like_identifier,
    reset_teacher_bound_device,
    unlock_all_locked_accounts,
    update_own_profile,
)

User = get_user_model()
MAX_BIGINT_ID = 9_223_372_036_854_775_807


def _extract_normalized_login_identifier(request) -> str:
    """Normalizes the submitted login username/identifier for per-account rate limiting."""
    raw_identifier = ""
    try:
        data = request.data
        if hasattr(data, "get"):
            raw_identifier = (
                data.get("username")
                or data.get("identifier")
                or data.get("email")
                or data.get("role")
                or ""
            )
    except Exception:
        raw_identifier = ""

    cleaned = clean_text(raw_identifier, 150)
    if not cleaned:
        return "__anonymous__"
    if is_phone_like_identifier(cleaned):
        normalized_phone = normalize_ph_phone(cleaned)
        if normalized_phone:
            return normalized_phone.lower()
    return cleaned.lower()


class LoginThrottle(SimpleRateThrottle):
    """
    Rate-limits sign-in attempts per (client IP, normalized username) pair so many
    teachers sharing one school Wi-Fi IP can sign in together while keeping tight
    brute-force protection on each individual account.
    """

    scope = "login"

    def get_rate(self):
        return api_settings.DEFAULT_THROTTLE_RATES.get(self.scope)

    def get_cache_key(self, request, view):
        client_ip = get_client_ip(request) or self.get_ident(request)
        identifier = _extract_normalized_login_identifier(request)
        key_hash = hashlib.sha256(f"{client_ip}|{identifier}".encode("utf-8")).hexdigest()[:32]
        return self.cache_format % {
            "scope": self.scope,
            "ident": key_hash,
        }


class TrustedIPRateThrottle(SimpleRateThrottle):
    """Per-IP rate limiter using the trusted proxy-aware client IP address."""

    def get_rate(self):
        return api_settings.DEFAULT_THROTTLE_RATES.get(self.scope)

    def get_cache_key(self, request, view):
        client_ip = get_client_ip(request) or self.get_ident(request)
        return self.cache_format % {
            "scope": self.scope,
            "ident": client_ip,
        }


class TokenRefreshThrottle(TrustedIPRateThrottle):
    scope = "token_refresh"


class PublicReadThrottle(TrustedIPRateThrottle):
    scope = "public_read"


class AttendSureTokenRefreshView(TokenRefreshView):
    """Refreshes JWT tokens using a dedicated shared-Wi-Fi rate limit bucket."""

    throttle_classes = [TokenRefreshThrottle]

    def post(self, request, *args, **kwargs):
        try:
            response = super().post(request, *args, **kwargs)
        except User.DoesNotExist:
            raise InvalidToken("This account no longer exists. Please sign in again.")
        if response.status_code == status.HTTP_200_OK and isinstance(response.data, dict):
            raw_access = response.data.get("access")
            if raw_access:
                try:
                    access_tok = AccessToken(raw_access)
                    uid = access_tok.get("user_id")
                    if uid:
                        allow_fresh_access_token_jti(int(uid), access_tok)
                except Exception:
                    pass
        return response


class LoginIPThrottle(TrustedIPRateThrottle):
    """High safety-net per-IP ceiling across all usernames to stop flood attacks."""

    scope = "login_ip"


class AccountWriteThrottle(UserRateThrottle):
    rate = "30/minute"


def _format_audit_row(item: AuditLog) -> dict:
    return AuditLogSerializer(item).data


def _is_judge_demo_enabled() -> bool:
    return bool(getattr(settings, "DEBUG", False) or getattr(settings, "ENABLE_JUDGE_DEMO", False))


class LoginView(APIView):
    authentication_classes = []
    permission_classes = [permissions.AllowAny]
    throttle_classes = [LoginThrottle, LoginIPThrottle]

    def post(self, request):
        body = require_json_object(request.data)
        identifier = str(
            body.get("username")
            or body.get("identifier")
            or body.get("email")
            or ""
        ).strip()[:150]
        password = str(body.get("password") or "")
        device_id = str(
            body.get("device_id")
            or body.get("client_device_id")
            or request.META.get("HTTP_X_DEVICE_ID")
            or ""
        ).strip()[:128]
        device_model = str(body.get("device_model") or "").strip()[:100]
        client_platform = str(
            body.get("client_platform")
            or request.META.get("HTTP_X_CLIENT_PLATFORM")
            or ""
        ).strip()[:32]

        payload = authenticate_with_identifier(
            identifier=identifier,
            password=password,
            request=request,
            device_id=device_id,
            device_model=device_model,
            client_platform=client_platform,
        )
        user_id = payload.get("user", {}).get("id")
        # Return short-lived JWT access token under both `access` and `token` (no permanent DRF tokens)
        payload["token"] = payload["access"]

        if user_id:
            actor = User.objects.filter(id=user_id).only("id", "username").first()
            if actor is not None:
                request.user = actor

        record_audit_log(
            request=request,
            table_name="auth_user",
            record_id=user_id or 0,
            action="LOGIN",
            new_data={
                "username": payload["user"]["username"],
                "role": payload["user"]["role"],
            },
        )
        return Response(payload, status=status.HTTP_200_OK)


class LogoutView(APIView):
    """
    Revokes ONLY the signing-out device's JWT refresh token (even when the short-lived
    access token has already expired). Never signs out the user's other active devices.
    """

    authentication_classes = []
    permission_classes = [permissions.AllowAny]
    throttle_classes = [TokenRefreshThrottle]

    def post(self, request):
        body = require_json_object(request.data)
        raw_refresh = str(body.get("refresh") or "").strip()

        actor_user = None
        revoked = False

        if raw_refresh:
            try:
                token_obj = RefreshToken(raw_refresh)
                token_uid = token_obj.get("user_id")
                if token_uid:
                    actor_user = User.objects.filter(id=token_uid).only("id", "username").first()
                token_obj.blacklist()
                revoked = True
            except TokenError:
                revoked = False

        access_revoked = False
        try:
            jwt_auth = JWTAuthentication()
            auth_result = jwt_auth.authenticate(request)
            if auth_result is not None:
                auth_user, validated_access = auth_result
                if actor_user is None:
                    actor_user = auth_user
                access_revoked = revoke_single_access_token(validated_access)
        except (InvalidToken, TokenError, Exception):
            pass

        if actor_user is not None:
            request.user = actor_user
            record_audit_log(
                request=request,
                table_name="auth_user",
                record_id=actor_user.id,
                action="LOGOUT",
                new_data={
                    "username": actor_user.username,
                    "refresh_revoked": revoked,
                    "access_revoked": access_revoked,
                },
            )
        return Response(
            {
                "ok": True,
                "revoked": bool(revoked or access_revoked),
                "message": "Signed out.",
            },
            status=status.HTTP_200_OK,
        )


class DemoStatusView(APIView):
    """Checks if demo sign-in is turned on and returns real database staff roles."""

    authentication_classes = []
    permission_classes = [permissions.AllowAny]
    throttle_classes = [PublicReadThrottle]

    def get(self, request):
        enabled = _is_judge_demo_enabled()
        roles = (
            [
                {
                    "role": "ADMIN",
                    "label": "System Admin",
                    "description": "Full school setup, campus boundary, and security logs",
                },
                {
                    "role": "PRINCIPAL",
                    "label": "School Principal",
                    "description": "Campus boundary, cutting-class alerts, and SF4 reports",
                },
                {
                    "role": "DEPT_HEAD",
                    "label": "Department Head",
                    "description": "Teacher DTR approval and class attendance checks",
                },
                {
                    "role": "TEACHER",
                    "label": "Teacher / Adviser",
                    "description": "Camera QR scanning, class lists, and exit passes",
                },
            ]
            if enabled
            else []
        )
        return Response({"enabled": enabled, "roles": roles})


class DemoLoginView(APIView):
    """Signs in an existing active staff account ONLY when DEBUG or ENABLE_JUDGE_DEMO is True."""

    authentication_classes = []
    permission_classes = [permissions.AllowAny]
    throttle_classes = [LoginThrottle, LoginIPThrottle]

    ROLE_MAP = {
        "ADMIN": ("demo_admin", ["ADMIN"]),
        "PRINCIPAL": ("demo_principal", ["PRINCIPAL", "ADMIN"]),
        "DEPT_HEAD": ("demo_dept_head", ["DEPT_HEAD", "PRINCIPAL"]),
        "TEACHER": ("demo_teacher", ["TEACHER"]),
    }

    def post(self, request):
        if not _is_judge_demo_enabled():
            return Response(
                {"error": "Demo sign-in is turned off in production."},
                status=status.HTTP_404_NOT_FOUND,
            )

        body = require_json_object(request.data)
        role_key = str(body.get("role") or "ADMIN").strip().upper()
        if role_key not in ALLOWED_ROLES:
            raise AppError(
                "INVALID_ROLE",
                "Invalid role selected. Allowed roles are ADMIN, PRINCIPAL, DEPT_HEAD, and TEACHER.",
                400,
            )

        preferred_username, allowed_roles = self.ROLE_MAP[role_key]
        base_qs = User.objects.select_related(
            "profile",
            "teacher_profile",
            "teacher_profile__department",
            "teacher_profile__position",
        ).filter(is_active=True)

        user_obj = base_qs.filter(username__iexact=preferred_username).first()
        if not user_obj:
            user_obj = base_qs.filter(profile__role__in=allowed_roles).order_by("id").first()
        if not user_obj:
            raise AppError(
                "ACCOUNT_NOT_FOUND",
                "No active staff account exists in the database for this role yet.",
                404,
            )

        refresh = RefreshToken.for_user(user_obj)
        access_token = refresh.access_token
        allow_fresh_access_token_jti(user_obj.id, access_token)
        access_str = str(access_token)
        session_user = build_user_session_payload(user=user_obj, request=request)

        request.user = user_obj
        record_audit_log(
            request=request,
            table_name="auth_user",
            record_id=user_obj.id,
            action="LOGIN",
            new_data={"username": user_obj.username, "mode": "DEMO"},
        )
        return Response(
            {
                "access": access_str,
                "refresh": str(refresh),
                "token": access_str,
                "user": session_user,
            }
        )


class CurrentUserView(APIView):
    """Reads and updates the signed-in user's own profile."""

    permission_classes = [permissions.IsAuthenticated]
    parser_classes = [MultiPartParser, FormParser, JSONParser]

    def get(self, request):
        return Response(build_user_session_payload(user=request.user, request=request))

    def put(self, request):
        body = require_json_object(request.data)
        payload = update_own_profile(
            user=request.user,
            data=body,
            files=request.FILES,
            request=request,
        )
        changed_keys = [
            strip_tags(str(k))[:50]
            for k in (body.keys() if hasattr(body, "keys") else ["profile"])
            if str(k) not in ("password", "csrfmiddlewaretoken")
        ]
        target_teacher_id = payload.get("teacher_id") if isinstance(payload, dict) else None
        record_audit_log(
            request=request,
            table_name="teacher_profiles" if target_teacher_id else "auth_user",
            record_id=target_teacher_id or request.user.id,
            action="PROFILE",
            changed_fields=changed_keys or ["profile"],
        )
        return Response(payload)

    def patch(self, request):
        return self.put(request)


CurrentProfileView = CurrentUserView


class ChangePasswordView(APIView):
    permission_classes = [permissions.IsAuthenticated]
    throttle_classes = [AccountWriteThrottle]

    def post(self, request):
        body = require_json_object(request.data)
        current_password = str(
            body.get("current_password") or body.get("old_password") or ""
        )
        new_password = str(body.get("new_password") or "")
        if not current_password or not new_password:
            return Response(
                {"error": "Both current password and new password are required."},
                status=status.HTTP_400_BAD_REQUEST,
            )
        if not request.user.check_password(current_password):
            return Response(
                {"error": "Current password is incorrect."},
                status=status.HTTP_400_BAD_REQUEST,
            )
        try:
            validate_password(new_password, user=request.user)
        except DjangoValidationError as exc:
            return Response({"error": " ".join(exc.messages)}, status=status.HTTP_400_BAD_REQUEST)

        request.user.set_password(new_password)
        request.user.save(update_fields=["password"])

        # Blacklist all existing JWT refresh tokens and revoke active access tokens for this user
        _blacklist_user_refresh_tokens(request.user)

        # Issue fresh JWT tokens for the active session
        fresh_refresh = RefreshToken.for_user(request.user)
        fresh_access_obj = fresh_refresh.access_token
        allow_fresh_access_token_jti(request.user.id, fresh_access_obj)
        fresh_access = str(fresh_access_obj)

        record_audit_log(
            request=request,
            table_name="auth_user",
            record_id=request.user.id,
            action="PASSWORD",
        )
        return Response(
            {
                "ok": True,
                "message": "Password updated.",
                "token": fresh_access,
                "access": fresh_access,
                "refresh": str(fresh_refresh),
            }
        )


class OnboardingCompleteView(APIView):
    """Marks the interactive onboarding guide as completed for the signed-in user."""

    permission_classes = [permissions.IsAuthenticated]

    def post(self, request):
        body = require_json_object(request.data)
        current_ver = int(getattr(settings, "ONBOARDING_CURRENT_VERSION", 1) or 1)
        raw_ver = body.get("version")
        try:
            next_ver = max(current_ver, int(raw_ver)) if raw_ver not in (None, "") else current_ver
        except (TypeError, ValueError):
            next_ver = current_ver
        next_ver = min(next_ver, 32767)

        profile, _ = UserProfile.objects.get_or_create(
            user=request.user,
            defaults={"role": "ADMIN" if request.user.is_superuser else "TEACHER"},
        )
        now = timezone.now()
        profile.onboarding_completed = True
        profile.onboarding_completed_at = now
        profile.onboarding_version = next_ver
        profile.save(
            update_fields=[
                "onboarding_completed",
                "onboarding_completed_at",
                "onboarding_version",
                "updated_at",
            ]
        )
        request.user.profile = profile
        return Response(
            {
                "ok": True,
                "onboarding_completed": True,
                "onboarding_completed_at": timezone.localtime(now).isoformat(),
                "onboarding_version": profile.onboarding_version,
                "needs_onboarding": False,
                "user": build_user_session_payload(user=request.user, request=request),
            },
            status=status.HTTP_200_OK,
        )


class OnboardingResetView(APIView):
    """Resets onboarding state so the signed-in user can replay the animated guide."""

    permission_classes = [permissions.IsAuthenticated]

    def post(self, request):
        profile, _ = UserProfile.objects.get_or_create(
            user=request.user,
            defaults={"role": "ADMIN" if request.user.is_superuser else "TEACHER"},
        )
        profile.onboarding_completed = False
        profile.onboarding_completed_at = None
        profile.onboarding_version = 0
        profile.save(
            update_fields=[
                "onboarding_completed",
                "onboarding_completed_at",
                "onboarding_version",
                "updated_at",
            ]
        )
        request.user.profile = profile
        return Response(
            {
                "ok": True,
                "onboarding_completed": False,
                "onboarding_completed_at": None,
                "onboarding_version": 0,
                "needs_onboarding": True,
                "user": build_user_session_payload(user=request.user, request=request),
            },
            status=status.HTTP_200_OK,
        )


def _parse_int_id(raw) -> int | None:
    return parse_positive_int(raw)


class FieldAvailabilityView(APIView):
    permission_classes = [permissions.IsAuthenticated]
    throttle_classes = [UserRateThrottle]

    def get(self, request):
        from apps.school.models import Room, Subject
        from apps.students.models import Student

        field = str(request.query_params.get("field") or "").strip().lower()
        value = str(request.query_params.get("value") or "").strip()[:150]
        exclude_id = _parse_int_id(request.query_params.get("exclude_id"))
        exclude_user_id = _parse_int_id(request.query_params.get("exclude_user_id"))
        exclude_teacher_id = _parse_int_id(request.query_params.get("exclude_teacher_id"))

        if not field or not value:
            return Response({"available": True, "is_taken": False, "field": field, "message": ""})

        taken = False
        message = ""

        if field == "username":
            qs = User.objects.filter(username__iexact=value)
            if exclude_user_id:
                qs = qs.exclude(id=exclude_user_id)
            elif exclude_teacher_id:
                qs = qs.exclude(teacher_profile__id=exclude_teacher_id)
            elif exclude_id:
                qs = qs.exclude(id=exclude_id)
            taken = qs.exists()
            if taken:
                message = "This username is already taken."
        elif field == "email":
            qs = User.objects.filter(email__iexact=value)
            if exclude_user_id:
                qs = qs.exclude(id=exclude_user_id)
            elif exclude_teacher_id:
                qs = qs.exclude(teacher_profile__id=exclude_teacher_id)
            elif exclude_id:
                qs = qs.exclude(id=exclude_id)
            taken = qs.exists()
            if taken:
                message = "This email address is already in use."
        elif field == "employee_id":
            qs = TeacherProfile.objects.filter(employee_id__iexact=value)
            if exclude_teacher_id:
                qs = qs.exclude(id=exclude_teacher_id)
            elif exclude_user_id:
                qs = qs.exclude(user_id=exclude_user_id)
            elif exclude_id:
                qs = qs.exclude(id=exclude_id)
            taken = qs.exists()
            if taken:
                message = "This Employee ID is already assigned."
        elif field in ("phone", "phone_number", "contact_number"):
            norm = normalize_ph_phone(value)
            if norm:
                qs = TeacherProfile.objects.filter(contact_number=norm)
                if exclude_teacher_id:
                    qs = qs.exclude(id=exclude_teacher_id)
                elif exclude_user_id:
                    qs = qs.exclude(user_id=exclude_user_id)
                elif exclude_id:
                    qs = qs.exclude(id=exclude_id)
                taken = qs.exists()
                if taken:
                    message = "This mobile number is already assigned to another staff account."
        elif field == "lrn":
            digits = re.sub(r"\D+", "", value)
            if len(digits) == 12:
                qs = Student.objects.filter(lrn=digits)
                if exclude_id:
                    qs = qs.exclude(id=exclude_id)
                existing_student = qs.only("id", "first_name", "middle_name", "last_name", "suffix", "lrn").first()
                if existing_student:
                    taken = True
                    if is_school_leader(request.user):
                        message = f"LRN {digits} is already registered to {existing_student.full_name}."
                    else:
                        message = f"LRN {digits} is already registered to another student."
        elif field == "subject_code":
            qs = Subject.objects.filter(code__iexact=value)
            if exclude_id:
                qs = qs.exclude(id=exclude_id)
            taken = qs.exists()
            if taken:
                message = "A subject with this code already exists."
        elif field == "room_name":
            qs = Room.objects.filter(name__iexact=value)
            if exclude_id:
                qs = qs.exclude(id=exclude_id)
            taken = qs.exists()
            if taken:
                message = "A classroom with this name already exists."
        else:
            return Response({"available": True, "is_taken": False, "field": field, "message": ""})

        return Response(
            {
                "available": not taken,
                "is_taken": taken,
                "field": field,
                "message": message,
            }
        )


ValidateFieldView = FieldAvailabilityView


class ResetBoundDeviceView(APIView):
    """Clears the phone lock on a teacher profile so a new phone can be linked."""

    permission_classes = [permissions.IsAuthenticated, IsAdminOrPrincipal]
    throttle_classes = [AccountWriteThrottle]

    def post(self, request, pk: int | None = None, **kwargs):
        raw_target = pk if pk is not None else (kwargs.get("teacher_id") or (request.data.get("teacher_id") if hasattr(request.data, "get") else None))
        target_id = _parse_int_id(raw_target)
        if not target_id:
            raise AppError("INVALID_ID", "A valid teacher ID is required.", 400)

        teacher = reset_teacher_bound_device(teacher_id=target_id)
        record_audit_log(
            request=request,
            table_name=teacher._meta.db_table,
            record_id=teacher.id,
            action="RESET_DEV",
            new_data={"employee_id": teacher.employee_id},
        )
        return Response({"ok": True, "message": f"Phone lock cleared for {teacher.full_name}."})


ResetDeviceBindingView = ResetBoundDeviceView


class UnlockAccountsView(APIView):
    permission_classes = [permissions.IsAuthenticated, IsAdminOrPrincipal]
    throttle_classes = [AccountWriteThrottle]

    def post(self, request):
        unlocked_count = unlock_all_locked_accounts()
        record_audit_log(
            request=request,
            table_name="user_profiles",
            record_id=request.user.id,
            action="UNLOCK_ALL",
            new_data={"unlocked_count": unlocked_count},
        )
        return Response({"ok": True, "unlocked_count": unlocked_count})


class TeacherDropdownView(APIView):
    permission_classes = [permissions.IsAuthenticated, IsSchoolLeader]

    def get(self, request):
        from apps.school.models import SchoolYear, Section
        from apps.school.selectors import format_section_label

        host_key = request_cache_host(request)
        scope_part = (
            "all"
            if is_admin_or_principal(request.user)
            else f"dh{getattr(request.user, 'id', 0)}"
        )
        cache_key = f"accounts:teachers_dropdown:vs{get_cache_version('school')}:{scope_part}:{host_key}"

        def _compute():
            qs = (
                TeacherProfile.objects.select_related("user", "department", "position")
                .only(
                    "id",
                    "employee_id",
                    "middle_name",
                    "suffix",
                    "contact_number",
                    "photo",
                    "can_handle_classes",
                    "user__id",
                    "user__username",
                    "user__first_name",
                    "user__last_name",
                    "user__email",
                    "user__is_active",
                    "department__id",
                    "department__name",
                    "position__id",
                    "position__title",
                )
                .filter(user__is_active=True)
                .order_by("user__last_name", "user__first_name")
            )
            if is_department_head(request.user):
                dh_teacher = resolve_teacher_for_user(request.user)
                qs = qs.filter(id__in=get_dept_head_teacher_ids(dh_teacher))

            active_sy = SchoolYear.objects.filter(is_active=True).first()
            sec_qs = Section.objects.filter(is_active=True, adviser__isnull=False).select_related("grade_level")
            if active_sy:
                sec_qs = sec_qs.filter(school_year=active_sy)

            advised_map: dict[int, list[str]] = {}
            for sec in sec_qs.order_by("grade_level__level_number", "name"):
                label = format_section_label(sec.grade_level.name if sec.grade_level else "", sec.name)
                advised_map.setdefault(sec.adviser_id, []).append(label)

            return TeacherDropdownSerializer(
                qs,
                many=True,
                context={"request": request, "advised_map": advised_map},
            ).data

        return Response(get_or_compute_cached(cache_key, _compute, timeout=30))


class TeacherProfileViewSet(AuditedModelViewSet):
    serializer_class = TeacherProfileSerializer
    permission_classes = [permissions.IsAuthenticated]
    parser_classes = [MultiPartParser, FormParser, JSONParser]

    def _get_base_filtered_queryset(self):
        qs = TeacherProfile.objects.select_related(
            "user",
            "user__profile",
            "department",
            "position",
        ).order_by("user__last_name", "user__first_name")

        if not is_school_leader(self.request.user):
            return qs.filter(user_id=self.request.user.id)

        if is_department_head(self.request.user):
            dh_teacher = resolve_teacher_for_user(self.request.user)
            qs = qs.filter(id__in=get_dept_head_teacher_ids(dh_teacher))

        search = str(self.request.query_params.get("search") or "").strip()[:100]
        if search:
            qs = qs.filter(
                Q(employee_id__icontains=search)
                | Q(user__first_name__icontains=search)
                | Q(user__last_name__icontains=search)
                | Q(department__name__icontains=search)
            )

        department = str(self.request.query_params.get("department") or "").strip()[:100]
        if department and department.upper() != "ALL":
            dept_id = _parse_int_id(department)
            if dept_id is not None:
                qs = qs.filter(department_id=dept_id)
            else:
                qs = qs.filter(department__name__iexact=department)

        return qs

    def get_queryset(self):
        qs = self._get_base_filtered_queryset()
        if not is_school_leader(self.request.user):
            return qs

        active_only = str(self.request.query_params.get("is_active") or "").strip().lower()
        if active_only in ("1", "true", "yes"):
            qs = qs.filter(user__is_active=True)
        elif active_only in ("0", "false", "no"):
            qs = qs.filter(user__is_active=False)

        status_filter = str(self.request.query_params.get("status") or "").strip().upper()
        if status_filter == "ACTIVE":
            qs = qs.filter(user__is_active=True)
        elif status_filter == "INACTIVE":
            qs = qs.filter(user__is_active=False)
        elif status_filter == "BOUND":
            qs = qs.filter(bound_device_id__isnull=False).exclude(bound_device_id="")
        elif status_filter == "UNBOUND":
            qs = qs.filter(Q(bound_device_id__isnull=True) | Q(bound_device_id=""))

        return qs

    def list(self, request, *args, **kwargs):
        base_qs = self._get_base_filtered_queryset()
        queryset = self.filter_queryset(self.get_queryset())
        summary_agg = base_qs.aggregate(
            total_count=Count("id"),
            active_count=Count("id", filter=Q(user__is_active=True)),
            bound_count=Count("id", filter=Q(bound_device_id__isnull=False) & ~Q(bound_device_id="")),
        )
        page = self.paginate_queryset(queryset)
        if page is not None:
            serializer = self.get_serializer(page, many=True)
            response = self.get_paginated_response(serializer.data)
            if isinstance(response.data, dict):
                response.data["total_unfiltered_count"] = summary_agg["total_count"] or 0
                response.data["active_count"] = summary_agg["active_count"] or 0
                response.data["bound_count"] = summary_agg["bound_count"] or 0
            return response
        serializer = self.get_serializer(queryset, many=True)
        return Response(serializer.data)

    def check_permissions(self, request):
        super().check_permissions(request)
        if request.method not in permissions.SAFE_METHODS:
            if getattr(self, "action", None) == "reset_device":
                if not is_admin_or_principal(request.user):
                    self.permission_denied(
                        request,
                        message="Only System Admins or School Principals can reset phone locks.",
                    )
            elif not is_system_admin(request.user):
                self.permission_denied(
                    request,
                    message="Only System Admins can add, edit, or delete teacher records.",
                )

    def destroy(self, request, *args, **kwargs):
        instance = self.get_object()
        if instance.user_id == request.user.id:
            raise AppError(
                "CANNOT_DELETE_SELF",
                "You cannot delete your own active teacher profile.",
                400,
            )
        return super().destroy(request, *args, **kwargs)

    def _assert_teacher_safe_to_hard_delete(self, teacher_obj: TeacherProfile) -> None:
        from apps.campus.models import (
            LoafingIncident,
            ManualTimeLogRequest,
            MonthlyTimeRecord,
            TeacherDailyAttendance,
            TeacherLocationPing,
        )
        from apps.school.models import ClassPeriod

        blocking_checks = [
            (TeacherDailyAttendance.objects.filter(teacher=teacher_obj).exists(), "daily attendance records"),
            (MonthlyTimeRecord.objects.filter(teacher=teacher_obj).exists(), "Daily Time Records (DTR)"),
            (ManualTimeLogRequest.objects.filter(teacher=teacher_obj).exists(), "manual time log requests"),
            (TeacherLocationPing.objects.filter(teacher=teacher_obj).exists(), "campus GPS location history"),
            (LoafingIncident.objects.filter(teacher=teacher_obj).exists(), "campus monitoring alerts"),
            (ClassPeriod.objects.filter(teacher=teacher_obj).exists(), "assigned class periods"),
        ]
        found = [label for exists, label in blocking_checks if exists]
        if found:
            raise AppError(
                "TEACHER_HAS_HISTORY",
                f"Cannot delete {teacher_obj.full_name} because this account has saved {', '.join(found)}. Deactivate the account instead to protect school attendance history.",
                409,
            )

    def perform_destroy(self, instance):
        from .services import _blacklist_user_refresh_tokens
        from common.cache_utils import bump_cache_version

        self._assert_teacher_safe_to_hard_delete(instance)
        table_name = instance._meta.db_table
        record_id = instance.pk or 0
        linked_user = instance.user
        with transaction.atomic():
            if linked_user is not None:
                _blacklist_user_refresh_tokens(linked_user)
                linked_user.delete()
            else:
                instance.delete()
        bump_cache_version("school", "attendance", "campus", "dtr")
        record_audit_log(
            request=self.request,
            table_name=table_name,
            record_id=record_id,
            action="DELETE",
        )

    @action(
        detail=True,
        methods=["post"],
        url_path="reset-device",
        permission_classes=[permissions.IsAuthenticated, IsAdminOrPrincipal],
    )
    def reset_device(self, request, pk=None):
        teacher = self.get_object()
        reset_teacher_bound_device(teacher_id=teacher.id)
        record_audit_log(
            request=request,
            table_name=teacher._meta.db_table,
            record_id=teacher.id,
            action="RESET_DEV",
            new_data={"employee_id": teacher.employee_id},
        )
        return Response({"ok": True, "message": f"Phone lock cleared for {teacher.full_name}."})


class DepartmentViewSet(AuditedModelViewSet):
    queryset = Department.objects.order_by("name")
    serializer_class = DepartmentSerializer
    permission_classes = [permissions.IsAuthenticated, IsSystemAdminOrReadOnly]


class UserAccountViewSet(AuditedModelViewSet):
    serializer_class = UserAccountSerializer
    permission_classes = [permissions.IsAuthenticated]
    parser_classes = [MultiPartParser, FormParser, JSONParser]

    def get_queryset(self):
        qs = User.objects.select_related(
            "profile",
            "teacher_profile",
            "teacher_profile__department",
            "teacher_profile__position",
        ).order_by("username")

        if get_user_role(self.request.user) != "ADMIN" and not self.request.user.is_superuser:
            return qs.filter(id=self.request.user.id)

        search = str(self.request.query_params.get("search") or "").strip()[:100]
        if search:
            tokens = [tok for tok in re.split(r"[\s,]+", search) if tok][:6]
            for tok in tokens:
                qs = qs.filter(
                    Q(username__icontains=tok)
                    | Q(first_name__icontains=tok)
                    | Q(last_name__icontains=tok)
                    | Q(teacher_profile__middle_name__icontains=tok)
                    | Q(email__icontains=tok)
                    | Q(teacher_profile__employee_id__icontains=tok)
                    | Q(teacher_profile__contact_number__icontains=tok)
                )
        role_filter = str(self.request.query_params.get("role") or "").strip().upper()
        if role_filter in ALLOWED_ROLES:
            qs = qs.filter(profile__role=role_filter)
        active_param = str(self.request.query_params.get("is_active") or "").strip().lower()
        if active_param in ("1", "true", "yes"):
            qs = qs.filter(is_active=True)
        elif active_param in ("0", "false", "no"):
            qs = qs.filter(is_active=False)
        return qs

    def check_permissions(self, request):
        super().check_permissions(request)
        if not is_system_admin(request.user):
            self.permission_denied(
                request, message="Only System Admins can view or manage staff user accounts."
            )

    def perform_destroy(self, instance):
        teacher_obj = TeacherProfile.objects.filter(user=instance).first()
        if teacher_obj is not None:
            TeacherProfileViewSet._assert_teacher_safe_to_hard_delete(TeacherProfileViewSet(), teacher_obj)
        record_id = instance.pk or 0
        table_name = instance._meta.db_table
        with transaction.atomic():
            _blacklist_user_refresh_tokens(instance)
            instance.delete()
        bump_cache_version("accounts", "school", "attendance", "campus", "dtr")
        record_audit_log(
            request=self.request,
            table_name=table_name,
            record_id=record_id,
            action="DELETE",
        )

    def destroy(self, request, *args, **kwargs):
        instance = self.get_object()
        if instance.id == request.user.id:
            raise AppError("CANNOT_DELETE_SELF", "You cannot delete your own active account.", 400)
        return super().destroy(request, *args, **kwargs)


class AuditLogListView(APIView):
    permission_classes = [permissions.IsAuthenticated, IsAdminOrPrincipal]

    def get(self, request):
        parsed_limit = parse_positive_int(request.query_params.get("limit"))
        limit = min(parsed_limit, 500) if parsed_limit is not None else 100

        qs = AuditLog.objects.select_related("performed_by").only(
            "id",
            "table_name",
            "record_id",
            "action",
            "client_ip",
            "user_agent",
            "changed_fields",
            "new_data",
            "created_at",
            "performed_by__id",
            "performed_by__username",
            "performed_by__first_name",
            "performed_by__last_name",
        )

        action_filter = str(request.query_params.get("action") or "").strip().upper()[:16]
        if action_filter and action_filter != "ALL":
            qs = qs.filter(action__iexact=action_filter)

        date_filter = str(request.query_params.get("date") or "").strip()
        if date_filter:
            bounds = parse_local_date_bounds(date_filter)
            if bounds is not None:
                start_dt, end_dt = bounds
                qs = qs.filter(created_at__gte=start_dt, created_at__lt=end_dt)

        search_term = str(request.query_params.get("search") or "").strip()[:100]
        if search_term:
            search_q = (
                Q(performed_by__username__icontains=search_term)
                | Q(performed_by__first_name__icontains=search_term)
                | Q(performed_by__last_name__icontains=search_term)
                | Q(table_name__icontains=search_term)
                | Q(client_ip__icontains=search_term)
                | Q(action__icontains=search_term)
            )
            parsed_rec_id = _parse_int_id(search_term)
            if parsed_rec_id is not None:
                search_q |= Q(record_id=parsed_rec_id)
            lowered = search_term.lower()
            matched_tables = [
                tbl for tbl, label in AUDIT_MODULE_LABELS.items() if lowered in label.lower()
            ]
            if matched_tables:
                search_q |= Q(table_name__in=matched_tables)
            qs = qs.filter(search_q)

        logs = qs.order_by("-created_at")[:limit]
        results = AuditLogSerializer(logs, many=True).data
        return Response(
            {
                "results": results,
                "records": results,
                "count": len(results),
                "is_admin": is_admin_or_principal(request.user),
            }
        )


class AuditLogViewSet(viewsets.ReadOnlyModelViewSet):
    permission_classes = [permissions.IsAuthenticated, IsAdminOrPrincipal]
    serializer_class = AuditLogSerializer
    queryset = AuditLog.objects.select_related("performed_by").order_by("-created_at")

    def list(self, request, *args, **kwargs):
        return AuditLogListView().get(request)


class UserNotificationsView(APIView):
    """Returns live role-scoped unread badge counts and recent notification items."""

    permission_classes = [permissions.IsAuthenticated]

    def get(self, request):
        from .notifications import get_user_notifications_payload

        return Response(get_user_notifications_payload(request.user))


class MarkNotificationsSeenView(APIView):
    """Marks one or more notification categories (or 'all') as seen for the signed-in user."""

    permission_classes = [permissions.IsAuthenticated]

    def post(self, request):
        from .notifications import mark_user_notifications_seen

        body = require_json_object(request.data)
        categories: list[str] = []
        raw_categories = body.get("categories")
        if isinstance(raw_categories, (list, tuple)):
            for item in raw_categories:
                text = str(item or "").strip()
                if text:
                    categories.append(text)
        for key in ("category", "tab", "tab_key"):
            single = str(body.get(key) or "").strip()
            if single:
                categories.append(single)
        if not categories:
            categories = ["all"]
        return Response(mark_user_notifications_seen(request.user, categories))
