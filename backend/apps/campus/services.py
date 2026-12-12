# AttendSure Backend - Campus Business Logic Services
# File: D:\AttendSure\backend\apps\campus\services.py

from datetime import datetime, time as dt_time, timedelta, timezone as dt_timezone
from decimal import Decimal
import hashlib
import hmac
import math
import re
import time

from django.core.cache import cache
from django.db import IntegrityError, connection, transaction
from django.db.models import OuterRef, Subquery
from django.utils import timezone
from django.utils.html import strip_tags

from apps.accounts.models import TeacherProfile
from apps.accounts.selectors import resolve_teacher_for_user
from apps.attendance.models import ExitPass
from apps.campus.gps_jump_guard import check_ping_against_last_record
from apps.school.models import SchoolHoliday, SchoolSettings
from common.audit import record_audit_log
from common.cache_utils import bump_cache_version, delete_cache_keys_after_commit
from common.device_crypto import (
    build_checkin_signing_message,
    compute_public_key_id,
    consume_checkin_challenge_nonce,
    load_teacher_public_key,
    verify_teacher_checkin_signature,
)
from common.exceptions import AppError
from common.gps import verify_campus_gps
from common.time_utils import format_time_12h, local_day_bounds
from .models import (
    CampusBoundary,
    LoafingIncident,
    ManualTimeLogRequest,
    MonthlyTimeRecord,
    TeacherDailyAttendance,
    TeacherLocationPing,
)
from .selectors import ACTIVE_BOUNDARY_CACHE_KEY, get_active_campus_boundary

MAX_NORMAL_SPEED_MPS = 55.0
BIOMETRIC_PROOF_HEX_RE = re.compile(r"^[0-9a-fA-F]{64}$")
BIOMETRIC_PROOF_MAX_DRIFT_MS = 120_000
BIOMETRIC_PROOF_REPLAY_TTL_SECONDS = 300

MAX_FOREGROUND_GPS_AGE_SECONDS = 120
MAX_BACKGROUND_GPS_AGE_SECONDS = 600
MAX_OFFLINE_GPS_AGE_SECONDS = 86_400
MAX_FUTURE_GPS_DRIFT_SECONDS = 300

VALID_NETWORK_TYPES = {"WIFI", "CELLULAR", "NONE", "UNKNOWN"}
VALID_APP_STATES = {"ACTIVE", "BACKGROUND", "CLOSED", "UNKNOWN"}
VALID_PING_SOURCES = {"FOREGROUND", "BACKGROUND_TASK", "OFFLINE_QUEUE"}


@transaction.atomic
def update_campus_boundary(
    *,
    request,
    campus_name: str | None = None,
    center_latitude: float | None = None,
    center_longitude: float | None = None,
    radius_meters: int | None = None,
    loafing_grace_minutes: int | None = None,
    duty_start_time: dt_time | None = None,
    duty_end_time: dt_time | None = None,
    enforce_geofence_checkin: bool | None = None,
) -> CampusBoundary:
    existing_active = (
        CampusBoundary.objects.filter(is_active=True).order_by("id").first()
        or CampusBoundary.objects.order_by("id").first()
    )
    resolved_lat = (
        center_latitude
        if center_latitude is not None
        else (float(existing_active.center_latitude) if existing_active else None)
    )
    resolved_lon = (
        center_longitude
        if center_longitude is not None
        else (float(existing_active.center_longitude) if existing_active else None)
    )
    if resolved_lat is None or resolved_lon is None:
        raise AppError("INVALID_COORDINATES", "Campus latitude and longitude are required.", 400)

    resolved_rad = (
        radius_meters
        if radius_meters is not None
        else (int(existing_active.radius_meters) if existing_active else 150)
    )
    resolved_grace = (
        loafing_grace_minutes
        if loafing_grace_minutes is not None
        else (int(existing_active.loafing_grace_minutes) if existing_active else 10)
    )
    resolved_enforce = (
        bool(enforce_geofence_checkin)
        if enforce_geofence_checkin is not None
        else (bool(existing_active.enforce_geofence_checkin) if existing_active else True)
    )

    try:
        lat_val = float(resolved_lat)
        lon_val = float(resolved_lon)
        rad_val = int(resolved_rad)
        grace_val = int(resolved_grace)
    except (TypeError, ValueError):
        raise AppError("INVALID_BOUNDARY", "Campus map settings must be valid numbers.", 400)

    if not (math.isfinite(lat_val) and -90.0 <= lat_val <= 90.0):
        raise AppError("INVALID_COORDINATES", "Campus latitude must be between -90 and 90.", 400)
    if not (math.isfinite(lon_val) and -180.0 <= lon_val <= 180.0):
        raise AppError("INVALID_COORDINATES", "Campus longitude must be between -180 and 180.", 400)
    if not (20 <= rad_val <= 5000):
        raise AppError("INVALID_RADIUS", "Campus radius must be between 20 and 5000 meters.", 400)
    if not (0 <= grace_val <= 180):
        raise AppError(
            "INVALID_GRACE_PERIOD",
            "Outside-campus grace time must be between 0 and 180 minutes.",
            400,
        )

    raw_name = campus_name if (campus_name is not None and str(campus_name).strip()) else (
        existing_active.campus_name if existing_active else "Main Campus"
    )
    clean_name = strip_tags(str(raw_name)).strip()[:150] or "Main Campus"
    boundary = existing_active
    named_qs = CampusBoundary.objects.filter(campus_name__iexact=clean_name)
    if boundary is not None:
        named_qs = named_qs.exclude(pk=boundary.pk)
    existing_named = named_qs.order_by("id").first()
    if existing_named is not None:
        boundary = existing_named

    effective_duty_start = (
        duty_start_time
        if duty_start_time is not None
        else (boundary.duty_start_time if boundary else dt_time(7, 30))
    )
    effective_duty_end = (
        duty_end_time
        if duty_end_time is not None
        else (boundary.duty_end_time if boundary else dt_time(17, 0))
    )
    if effective_duty_start and effective_duty_end and effective_duty_end <= effective_duty_start:
        raise AppError(
            "INVALID_DUTY_HOURS",
            "Duty end time must be later than duty start time.",
            400,
        )

    boundary_existed = boundary is not None
    if boundary:
        boundary.campus_name = clean_name
        boundary.center_latitude = Decimal(f"{lat_val:.6f}")
        boundary.center_longitude = Decimal(f"{lon_val:.6f}")
        boundary.radius_meters = rad_val
        boundary.loafing_grace_minutes = grace_val
        if duty_start_time is not None:
            boundary.duty_start_time = duty_start_time
        if duty_end_time is not None:
            boundary.duty_end_time = duty_end_time
        boundary.enforce_geofence_checkin = resolved_enforce
        boundary.is_active = True
        boundary.save()
    else:
        boundary = CampusBoundary.objects.create(
            campus_name=clean_name,
            center_latitude=Decimal(f"{lat_val:.6f}"),
            center_longitude=Decimal(f"{lon_val:.6f}"),
            radius_meters=rad_val,
            loafing_grace_minutes=grace_val,
            duty_start_time=duty_start_time or dt_time(7, 30),
            duty_end_time=duty_end_time or dt_time(17, 0),
            enforce_geofence_checkin=resolved_enforce,
            is_active=True,
        )

    CampusBoundary.objects.filter(is_active=True).exclude(pk=boundary.pk).update(is_active=False)

    school = SchoolSettings.objects.only("id", "campus_boundary_id").first()
    if school and school.campus_boundary_id != boundary.id:
        if not SchoolSettings.objects.filter(campus_boundary=boundary).exclude(pk=school.pk).exists():
            school.campus_boundary = boundary
            school.save(update_fields=["campus_boundary", "updated_at"])

    delete_cache_keys_after_commit(ACTIVE_BOUNDARY_CACHE_KEY, "school:metadata:raw", "reports:system_status")
    bump_cache_version("campus", "school", "dtr")

    record_audit_log(
        request=request,
        table_name=CampusBoundary._meta.db_table,
        record_id=boundary.id,
        action="UPDATE" if boundary_existed else "CREATE",
        new_data={
            "campus_name": boundary.campus_name,
            "center_latitude": float(boundary.center_latitude),
            "center_longitude": float(boundary.center_longitude),
            "radius_meters": boundary.radius_meters,
        },
    )
    return boundary


def _verify_teacher_device_precheck(
    *,
    teacher,
    device_id: str,
    device_model: str = "",
    request=None,
    require_device: bool = False,
) -> tuple[str, str, bool, bool]:
    """
    Step A (Read-Only Pre-Check):
    Validates device presence, 1-to-1 phone ownership, and mismatch rules
    without modifying the teacher record before biometric and GPS checks pass.
    Returns (clean_device_id, clean_model, needs_device_binding, needs_model_update).
    """
    clean_device_id = strip_tags(str(device_id or "")).strip()[:128]
    clean_model = strip_tags(str(device_model or "")).strip()[:100]
    if not clean_device_id:
        if require_device:
            raise AppError(
                "DEVICE_ID_REQUIRED",
                "Your phone ID is required to Time In or Time Out. Please restart the AttendSure app and try again.",
                400,
            )
        if teacher.bound_device_id:
            raise AppError(
                "DEVICE_ID_REQUIRED",
                "Your linked phone ID is required to verify your campus location.",
                403,
            )
        return "", clean_model, False, False

    if not teacher.bound_device_id:
        existing_owner = (
            TeacherProfile.objects.filter(bound_device_id=clean_device_id)
            .exclude(pk=teacher.pk)
            .only("id", "employee_id")
            .first()
        )
        if existing_owner:
            record_audit_log(
                request=request,
                table_name=teacher._meta.db_table,
                record_id=teacher.id,
                action="DEV_REJECT",
                new_data={
                    "employee_id": teacher.employee_id,
                    "existing_owner_id": existing_owner.id,
                },
            )
            raise AppError(
                "DEVICE_ALREADY_BOUND",
                "This phone is already linked to another teacher account. Ask your Principal or Admin to unlink it first.",
                403,
            )
        return clean_device_id, clean_model, True, False

    if not hmac.compare_digest(str(teacher.bound_device_id), clean_device_id):
        record_audit_log(
            request=request,
            table_name=teacher._meta.db_table,
            record_id=teacher.id,
            action="DEV_REJECT",
            new_data={
                "employee_id": teacher.employee_id,
                "reason": "device_mismatch",
            },
        )
        raise AppError(
            "DEVICE_MISMATCH",
            "Your account is linked to a different phone. If you changed phones, ask your Principal or Admin to reset your phone link.",
            403,
        )

    needs_model_update = bool(clean_model and not (teacher.device_model or "").strip())
    return clean_device_id, clean_model, False, needs_model_update


def _commit_teacher_device_binding(
    *,
    teacher,
    device_id: str,
    device_model: str = "",
    needs_device_binding: bool = False,
    needs_model_update: bool = False,
    now=None,
) -> None:
    """
    Step B (Atomic Commit After Validation):
    Commits 1-to-1 phone binding inside an active database transaction using
    select_for_update() after all biometric, GPS, jump, and campus checks pass.
    """
    if not device_id or (not needs_device_binding and not needs_model_update):
        return

    locked_teacher = TeacherProfile.objects.select_for_update().get(pk=teacher.pk)

    if needs_device_binding:
        if locked_teacher.bound_device_id:
            if not hmac.compare_digest(str(locked_teacher.bound_device_id), device_id):
                raise AppError(
                    "DEVICE_MISMATCH",
                    "Your account is linked to a different phone. If you changed phones, ask your Principal or Admin to reset your phone link.",
                    403,
                )
            if device_model and not (locked_teacher.device_model or "").strip():
                locked_teacher.device_model = device_model
                locked_teacher.save(update_fields=["device_model", "updated_at"])
                teacher.device_model = locked_teacher.device_model
            teacher.bound_device_id = locked_teacher.bound_device_id
            teacher.device_bound_at = locked_teacher.device_bound_at
            return

        existing_owner = (
            TeacherProfile.objects.select_for_update()
            .filter(bound_device_id=device_id)
            .exclude(pk=locked_teacher.pk)
            .only("id", "employee_id")
            .first()
        )
        if existing_owner:
            raise AppError(
                "DEVICE_ALREADY_BOUND",
                "This phone is already linked to another teacher account. Ask your Principal or Admin to unlink it first.",
                403,
            )

        locked_teacher.bound_device_id = device_id
        if device_model:
            locked_teacher.device_model = device_model
        locked_teacher.device_bound_at = now or timezone.now()
        try:
            with transaction.atomic():
                locked_teacher.save(
                    update_fields=[
                        "bound_device_id",
                        "device_model",
                        "device_bound_at",
                        "updated_at",
                    ]
                )
        except IntegrityError:
            raise AppError(
                "DEVICE_ALREADY_BOUND",
                "This phone is already linked to another teacher account. Ask your Principal or Admin to unlink it first.",
                403,
            )

        teacher.bound_device_id = locked_teacher.bound_device_id
        teacher.device_model = locked_teacher.device_model
        teacher.device_bound_at = locked_teacher.device_bound_at
        return

    if needs_model_update and device_model and not (locked_teacher.device_model or "").strip():
        locked_teacher.device_model = device_model
        locked_teacher.save(update_fields=["device_model", "updated_at"])
        teacher.device_model = locked_teacher.device_model


def _verify_and_bind_teacher_device(
    *,
    teacher,
    device_id: str,
    device_model: str = "",
    request=None,
    require_device: bool = False,
) -> str:
    clean_device_id, clean_model, needs_binding, needs_model_update = _verify_teacher_device_precheck(
        teacher=teacher,
        device_id=device_id,
        device_model=device_model,
        request=request,
        require_device=require_device,
    )
    if needs_binding or needs_model_update:
        with transaction.atomic():
            _commit_teacher_device_binding(
                teacher=teacher,
                device_id=clean_device_id,
                device_model=clean_model,
                needs_device_binding=needs_binding,
                needs_model_update=needs_model_update,
            )
    return clean_device_id


def _check_existing_teacher_biometric_key(
    *,
    teacher,
    user_id: int,
    device_id: str,
    action_name: str,
    biometric_key_id: str | None,
    biometric_public_key: str | None = None,
    biometric_key_algorithm: str | None = None,
    biometric_signature: str | None = None,
    biometric_nonce: str | None = None,
    biometric_proof: str | None = None,
    biometric_timestamp_ms: int | None = None,
    now_override=None,
    request=None,
) -> dict:
    """
    Verifies the teacher's signed phone-unlock proof bound 1-to-1 to their phone.
    Checks a 2-minute freshness window and blocks replayed proofs.
    Runs outside the write transaction so rejected attempts are always logged.
    """
    clean_key_id = strip_tags(str(biometric_key_id or "")).strip()[:128]
    clean_pub_key = str(biometric_public_key or "").strip()
    clean_alg = str(biometric_key_algorithm or "").strip().upper()
    clean_sig = str(biometric_signature or "").strip()
    clean_nonce = strip_tags(str(biometric_nonce or "")).strip()[:128]
    stored_pub_key = (teacher.biometric_public_key or "").strip()
    stored_key_id = (teacher.biometric_key_id or "").strip()
    stored_alg = (teacher.biometric_key_algorithm or "").strip().upper()

    if not clean_sig:
        raise AppError(
            "INVALID_BIOMETRIC_PROOF",
            "A signed phone unlock proof is required to Time In or Time Out. Please update AttendSure and confirm your phone lock again.",
            400,
        )

    if not clean_nonce:
        raise AppError(
            "BIOMETRIC_NONCE_REQUIRED",
            "A single-use check-in code from the school server is required. Please check your connection and confirm your phone lock again.",
            400,
        )

    if biometric_timestamp_ms is None or isinstance(biometric_timestamp_ms, bool):
        raise AppError(
            "BIOMETRIC_PROOF_EXPIRED",
            "Your phone unlock check is missing a timestamp. Please confirm your phone lock again.",
            400,
        )

    try:
        proof_ts_ms = int(biometric_timestamp_ms)
    except (TypeError, ValueError):
        raise AppError(
            "BIOMETRIC_PROOF_EXPIRED",
            "Your phone unlock check has an invalid timestamp. Please confirm your phone lock again.",
            400,
        )

    server_now_ms = (
        now_override.timestamp() * 1000.0 if now_override is not None else time.time() * 1000.0
    )
    if abs(server_now_ms - float(proof_ts_ms)) > BIOMETRIC_PROOF_MAX_DRIFT_MS:
        raise AppError(
            "BIOMETRIC_PROOF_EXPIRED",
            "Your phone unlock check expired after 2 minutes. Please confirm your phone lock again.",
            400,
        )

    if stored_pub_key:
        try:
            _, resolved_alg, stored_canonical = load_teacher_public_key(
                stored_pub_key, stored_alg or None
            )
            expected_key_id = stored_key_id or compute_public_key_id(stored_canonical)
        except ValueError:
            raise AppError(
                "BIOMETRIC_MISMATCH",
                "Your saved phone security key needs to be refreshed. Ask your Principal or Admin to reset your phone link.",
                403,
            )

        if clean_key_id and not hmac.compare_digest(expected_key_id.lower(), clean_key_id.lower()):
            record_audit_log(
                request=request,
                table_name=teacher._meta.db_table,
                record_id=teacher.id,
                action="BIO_REJECT",
                new_data={
                    "employee_id": teacher.employee_id,
                    "reason": "key_id_mismatch",
                },
            )
            raise AppError(
                "BIOMETRIC_MISMATCH",
                "Your phone security key did not match the one linked to your account. If you changed phones or reinstalled the app, ask your Principal or Admin to reset your phone link.",
                403,
            )

        if clean_pub_key:
            try:
                _, _, incoming_canonical = load_teacher_public_key(
                    clean_pub_key, clean_alg or None
                )
                incoming_key_id = compute_public_key_id(incoming_canonical)
            except ValueError:
                raise AppError(
                    "INVALID_BIOMETRIC_PROOF",
                    "Your phone sent an invalid security key. Please restart AttendSure and try again.",
                    400,
                )
            if not hmac.compare_digest(expected_key_id.lower(), incoming_key_id.lower()):
                record_audit_log(
                    request=request,
                    table_name=teacher._meta.db_table,
                    record_id=teacher.id,
                    action="BIO_REJECT",
                    new_data={
                        "employee_id": teacher.employee_id,
                        "reason": "public_key_mismatch",
                    },
                )
                raise AppError(
                    "BIOMETRIC_MISMATCH",
                    "Your phone security key did not match the one linked to your account. If you changed phones or reinstalled the app, ask your Principal or Admin to reset your phone link.",
                    403,
                )

        verify_pub_key = stored_pub_key
        verify_alg = resolved_alg
        final_key_id = expected_key_id
        needs_enroll = False
        upgraded_from_legacy = False
    else:
        if not clean_pub_key:
            raise AppError(
                "INVALID_BIOMETRIC_PROOF",
                "Your phone security key is required to set up Time In protection. Please update AttendSure and try again.",
                400,
            )
        try:
            _, resolved_alg, incoming_canonical = load_teacher_public_key(
                clean_pub_key, clean_alg or None
            )
        except ValueError:
            raise AppError(
                "INVALID_BIOMETRIC_PROOF",
                "Your phone sent an unsupported security key format. Please restart AttendSure and try again.",
                400,
            )
        derived_key_id = compute_public_key_id(incoming_canonical)
        if clean_key_id and not hmac.compare_digest(derived_key_id.lower(), clean_key_id.lower()):
            raise AppError(
                "INVALID_BIOMETRIC_PROOF",
                "Your phone security key ID did not match. Please confirm your phone lock again.",
                400,
            )
        verify_pub_key = clean_pub_key
        verify_alg = resolved_alg
        final_key_id = derived_key_id
        needs_enroll = True
        upgraded_from_legacy = bool(stored_key_id)

    signed_message = build_checkin_signing_message(
        user_id=user_id,
        device_id=device_id,
        timestamp_ms=proof_ts_ms,
        action=action_name,
        nonce=clean_nonce or None,
    )
    try:
        sig_ok, verified_alg, verified_key_id, sig_bytes = verify_teacher_checkin_signature(
            public_key_str=verify_pub_key,
            signature_str=clean_sig,
            message=signed_message,
            algorithm=verify_alg,
        )
    except ValueError:
        raise AppError(
            "INVALID_BIOMETRIC_PROOF",
            "Your phone unlock signature format is invalid. Please confirm your phone lock again.",
            400,
        )

    if not sig_ok:
        record_audit_log(
            request=request,
            table_name=teacher._meta.db_table,
            record_id=teacher.id,
            action="BIO_REJECT",
            new_data={
                "employee_id": teacher.employee_id,
                "reason": "invalid_signature",
            },
        )
        raise AppError(
            "BIOMETRIC_SIGNATURE_INVALID",
            "Your phone security signature could not be verified. Please confirm your phone lock and try again.",
            403,
        )

    if clean_nonce:
        if not consume_checkin_challenge_nonce(teacher.id, clean_nonce):
            raise AppError(
                "BIOMETRIC_PROOF_REPLAYED",
                "Your check-in code expired or was already used. Please confirm your phone lock again.",
                400,
            )

    sig_digest = hashlib.sha256(sig_bytes).hexdigest()
    msg_digest = hashlib.sha256(signed_message).hexdigest()
    replay_key = f"bio_proof_used:{teacher.pk}:{sig_digest}"
    msg_replay_key = f"bio_msg_used:{teacher.pk}:{msg_digest}"
    if not cache.add(replay_key, True, timeout=BIOMETRIC_PROOF_REPLAY_TTL_SECONDS) or not cache.add(
        msg_replay_key, True, timeout=BIOMETRIC_PROOF_REPLAY_TTL_SECONDS
    ):
        raise AppError(
            "BIOMETRIC_PROOF_REPLAYED",
            "This phone unlock check was already used. Please confirm your phone lock again.",
            400,
        )

    return {
        "key_id": verified_key_id or final_key_id,
        "public_key": verify_pub_key,
        "algorithm": verified_alg,
        "needs_enroll": needs_enroll,
        "upgraded_from_legacy": upgraded_from_legacy,
    }


def _enroll_teacher_biometric_key_if_needed(
    *,
    teacher,
    verified_key: dict,
    request=None,
) -> bool:
    """
    Saves only the teacher's public security key and key ID on first verified check-in.
    Locks TeacherProfile inside the active transaction so concurrent check-ins cannot
    overwrite an already-enrolled public key.
    """
    if verified_key and verified_key.get("needs_enroll"):
        locked_teacher = TeacherProfile.objects.select_for_update().get(pk=teacher.pk)
        existing_pub = (locked_teacher.biometric_public_key or "").strip()
        if existing_pub:
            existing_key_id = (locked_teacher.biometric_key_id or "").strip()
            if not existing_key_id:
                try:
                    _, _, canonical = load_teacher_public_key(
                        existing_pub, (locked_teacher.biometric_key_algorithm or "").strip() or None
                    )
                    existing_key_id = compute_public_key_id(canonical)
                except ValueError:
                    existing_key_id = ""
            if not existing_key_id or not hmac.compare_digest(
                existing_key_id.lower(), str(verified_key["key_id"]).lower()
            ):
                raise AppError(
                    "BIOMETRIC_MISMATCH",
                    "Your phone security key did not match the one linked to your account. If you changed phones or reinstalled the app, ask your Principal or Admin to reset your phone link.",
                    403,
                )
            teacher.biometric_key_id = locked_teacher.biometric_key_id
            teacher.biometric_public_key = locked_teacher.biometric_public_key
            teacher.biometric_key_algorithm = locked_teacher.biometric_key_algorithm
            return False

        locked_teacher.biometric_key_id = verified_key["key_id"]
        locked_teacher.biometric_public_key = verified_key["public_key"]
        locked_teacher.biometric_key_algorithm = verified_key["algorithm"]
        locked_teacher.save(
            update_fields=[
                "biometric_key_id",
                "biometric_public_key",
                "biometric_key_algorithm",
                "updated_at",
            ]
        )
        teacher.biometric_key_id = locked_teacher.biometric_key_id
        teacher.biometric_public_key = locked_teacher.biometric_public_key
        teacher.biometric_key_algorithm = locked_teacher.biometric_key_algorithm
        record_audit_log(
            request=request,
            table_name=teacher._meta.db_table,
            record_id=teacher.id,
            action="BIO_ENROLL",
            new_data={
                "employee_id": teacher.employee_id,
                "algorithm": verified_key["algorithm"],
                "upgraded_asymmetric_key": bool(verified_key.get("upgraded_from_legacy")),
            },
        )
        return True
    return False


def _extract_phone_telemetry(validated_data: dict) -> dict:
    clean_model = strip_tags(str(validated_data.get("device_model") or "")).strip()[:100]

    raw_battery = validated_data.get("battery_percent")
    battery_percent: int | None = None
    if raw_battery is not None and not isinstance(raw_battery, bool):
        try:
            battery_percent = max(0, min(100, int(raw_battery)))
        except (TypeError, ValueError):
            battery_percent = None

    raw_charging = validated_data.get("is_charging")
    is_charging = raw_charging if isinstance(raw_charging, bool) else None

    raw_low_power = validated_data.get("is_low_power_mode")
    is_low_power_mode = raw_low_power if isinstance(raw_low_power, bool) else None

    raw_network = str(validated_data.get("network_type") or "UNKNOWN").strip().upper()
    network_type = raw_network if raw_network in VALID_NETWORK_TYPES else "UNKNOWN"

    raw_gps_enabled = validated_data.get("is_gps_enabled")
    is_gps_enabled = True if raw_gps_enabled is None else bool(raw_gps_enabled)

    raw_app_state = str(validated_data.get("app_state") or "UNKNOWN").strip().upper()
    app_state = raw_app_state if raw_app_state in VALID_APP_STATES else "UNKNOWN"

    raw_ping_source = str(validated_data.get("ping_source") or "FOREGROUND").strip().upper()
    ping_source = raw_ping_source if raw_ping_source in VALID_PING_SOURCES else "FOREGROUND"

    return {
        "device_model": clean_model,
        "battery_percent": battery_percent,
        "is_charging": is_charging,
        "is_low_power_mode": is_low_power_mode,
        "network_type": network_type,
        "is_gps_enabled": is_gps_enabled,
        "app_state": app_state,
        "ping_source": ping_source,
    }


def _resolve_ping_recorded_at(
    *,
    validated_data: dict,
    now,
    ping_source: str,
    is_auth_action: bool,
):
    if is_auth_action or ping_source != "OFFLINE_QUEUE":
        return now

    candidate = None
    raw_recorded_at = validated_data.get("recorded_at")
    if isinstance(raw_recorded_at, datetime):
        candidate = (
            raw_recorded_at
            if timezone.is_aware(raw_recorded_at)
            else timezone.make_aware(raw_recorded_at, dt_timezone.utc)
        )
    else:
        gps_ts_ms = validated_data.get("gps_timestamp_ms")
        if gps_ts_ms is not None and not isinstance(gps_ts_ms, bool):
            try:
                candidate = datetime.fromtimestamp(float(gps_ts_ms) / 1000.0, tz=dt_timezone.utc)
            except (TypeError, ValueError, OSError, OverflowError):
                candidate = None

    if candidate is None:
        return now
    return min(candidate, now)


def _check_gps_speed_and_freshness(
    *,
    validated_data: dict,
    now,
    ping_source: str = "FOREGROUND",
    is_auth_action: bool = False,
) -> None:
    speed = validated_data.get("speed_mps")
    if speed is not None and not isinstance(speed, bool):
        try:
            speed_val = float(speed)
        except (TypeError, ValueError):
            speed_val = 0.0
        if math.isfinite(speed_val) and speed_val > MAX_NORMAL_SPEED_MPS:
            raise AppError(
                "SPOOFED_GPS_SPEED",
                "Your phone reported an unusual speed jump. Please turn off any mock location app and try again.",
                400,
            )

    candidate_timestamps_ms: list[float] = []
    gps_ts_ms = validated_data.get("gps_timestamp_ms")
    if gps_ts_ms is not None and not isinstance(gps_ts_ms, bool):
        try:
            parsed_gps_ms = float(gps_ts_ms)
            if math.isfinite(parsed_gps_ms):
                candidate_timestamps_ms.append(parsed_gps_ms)
        except (TypeError, ValueError):
            pass
    if ping_source == "OFFLINE_QUEUE" and isinstance(validated_data.get("recorded_at"), datetime):
        raw_dt = validated_data["recorded_at"]
        aware_dt = raw_dt if timezone.is_aware(raw_dt) else timezone.make_aware(raw_dt, dt_timezone.utc)
        rec_ms = aware_dt.timestamp() * 1000.0
        if math.isfinite(rec_ms):
            candidate_timestamps_ms.append(rec_ms)

    if is_auth_action or ping_source == "FOREGROUND":
        max_age_seconds = MAX_FOREGROUND_GPS_AGE_SECONDS
        stale_message = (
            "Your phone GPS reading is older than 2 minutes. Move near a window or outdoors for a fresh signal."
        )
    elif ping_source == "BACKGROUND_TASK":
        max_age_seconds = MAX_BACKGROUND_GPS_AGE_SECONDS
        stale_message = (
            "Your background GPS reading is older than 10 minutes and could not be used."
        )
    else:
        max_age_seconds = MAX_OFFLINE_GPS_AGE_SECONDS
        stale_message = (
            "Your saved offline GPS reading is older than 24 hours and can no longer be uploaded."
        )

    for candidate_ts_ms in candidate_timestamps_ms:
        age_seconds = (now.timestamp() * 1000.0 - candidate_ts_ms) / 1000.0
        if age_seconds < -MAX_FUTURE_GPS_DRIFT_SECONDS:
            raise AppError(
                "STALE_GPS_FIX",
                "Your phone clock is ahead of the school server time. Turn on automatic date and time and try again.",
                400,
            )
        if age_seconds > max_age_seconds:
            raise AppError("STALE_GPS_FIX", stale_message, 400)


def record_teacher_gps_ping(
    *,
    user,
    validated_data: dict,
    header_device_id: str = "",
    is_checkin: bool = False,
    is_checkout: bool = False,
    now_override=None,
    request=None,
) -> dict:
    teacher = resolve_teacher_for_user(user)
    if not teacher:
        raise AppError("NO_TEACHER_PROFILE", "No active teacher profile is linked to this account.", 403)
    teacher.refresh_from_db(
        fields=[
            "bound_device_id",
            "device_model",
            "device_bound_at",
            "biometric_key_id",
            "biometric_public_key",
            "biometric_key_algorithm",
        ]
    )

    action_str = str(validated_data.get("action") or "").upper()
    do_checkout = is_checkout or action_str in ("TIME_OUT", "TIME_OUT_AM", "TIME_OUT_PM", "CHECK_OUT")
    do_checkin = is_checkin or action_str in ("TIME_IN", "TIME_IN_AM", "TIME_IN_PM", "CHECK_IN")
    is_auth_action = bool(do_checkin or do_checkout)
    client_ping_uuid = validated_data.get("client_ping_uuid")

    # Idempotent deduplication for retried live or offline pings
    if client_ping_uuid and not is_auth_action:
        existing_ping = (
            TeacherLocationPing.objects.select_related("boundary")
            .filter(client_ping_uuid=client_ping_uuid)
            .first()
        )
        if existing_ping:
            if existing_ping.teacher_id != teacher.id:
                raise AppError(
                    "PING_UUID_CONFLICT",
                    "This location record belongs to a different account.",
                    409,
                )
            existing_local = timezone.localtime(existing_ping.recorded_at)
            att_state = (
                TeacherDailyAttendance.objects.filter(
                    teacher=teacher, attendance_date=timezone.localdate()
                )
                .only("time_in", "time_out")
                .first()
            )
            currently_clocked_in = bool(att_state and att_state.time_in and not att_state.time_out)
            return {
                "ok": True,
                "success": True,
                "saved": False,
                "already_synced": True,
                "ping_id": existing_ping.id,
                "client_ping_uuid": str(client_ping_uuid),
                "zone_status": existing_ping.zone_status,
                "distance_meters": round(existing_ping.distance_meters, 1),
                "is_inside": existing_ping.is_inside,
                "is_inside_geofence": existing_ping.is_inside,
                "is_clocked_in": currently_clocked_in,
                "recorded_at": format_time_12h(existing_local, include_seconds=True),
            }

    telemetry = _extract_phone_telemetry(validated_data)

    if is_auth_action and (
        validated_data.get("biometric_verified_on_device") is False
        or validated_data.get("face_verified_on_device") is False
        or validated_data.get("face_verified") is False
    ):
        raise AppError(
            "BIOMETRIC_CHECK_FAILED",
            "Phone unlock verification was cancelled or did not finish. Please confirm your phone lock to continue.",
            403,
        )

    raw_device_id = (
        validated_data.get("device_id")
        or validated_data.get("client_device_id")
        or header_device_id
        or ""
    )
    device_id, clean_device_model, needs_device_binding, needs_model_update = (
        _verify_teacher_device_precheck(
            teacher=teacher,
            device_id=str(raw_device_id),
            device_model=telemetry["device_model"],
            request=request,
            require_device=is_auth_action,
        )
    )

    verified_biometric_key: dict | None = None
    if is_auth_action:
        signed_action = (
            action_str
            if (action_str and action_str != "PING")
            else ("TIME_OUT" if do_checkout else "TIME_IN")
        )
        verified_biometric_key = _check_existing_teacher_biometric_key(
            teacher=teacher,
            user_id=user.id,
            device_id=device_id,
            action_name=signed_action,
            biometric_key_id=validated_data.get("biometric_key_id"),
            biometric_public_key=validated_data.get("biometric_public_key"),
            biometric_key_algorithm=validated_data.get("biometric_key_algorithm"),
            biometric_signature=validated_data.get("biometric_signature"),
            biometric_nonce=validated_data.get("biometric_nonce"),
            biometric_proof=validated_data.get("biometric_proof"),
            biometric_timestamp_ms=validated_data.get("biometric_timestamp_ms"),
            now_override=now_override,
            request=request,
        )

    boundary = get_active_campus_boundary()
    raw_acc = (
        validated_data.get("accuracy_meters")
        if validated_data.get("accuracy_meters") is not None
        else validated_data.get("accuracy")
    )
    is_mock = bool(validated_data.get("is_mock_location") or validated_data.get("mocked"))

    gps = verify_campus_gps(
        latitude=validated_data["latitude"],
        longitude=validated_data["longitude"],
        campus_lat=float(boundary.center_latitude),
        campus_lon=float(boundary.center_longitude),
        radius_meters=int(boundary.radius_meters),
        accuracy_meters=raw_acc,
        is_mock_location=is_mock,
    )
    if not gps["is_valid"]:
        raise AppError("INVALID_GPS", gps["reason"], 400)

    now = now_override or timezone.now()
    ping_recorded_at = _resolve_ping_recorded_at(
        validated_data=validated_data,
        now=now,
        ping_source=telemetry["ping_source"],
        is_auth_action=is_auth_action,
    )
    _check_gps_speed_and_freshness(
        validated_data=validated_data,
        now=now,
        ping_source=telemetry["ping_source"],
        is_auth_action=is_auth_action,
    )

    local_now = timezone.localtime(now)
    today = local_now.date()
    ping_local_dt = timezone.localtime(ping_recorded_at)
    ping_day = ping_local_dt.date()
    ping_day_start, ping_day_end = local_day_bounds(ping_day)
    today_start, today_end = local_day_bounds(today)
    is_same_day_ping = ping_day == today
    eval_day_start = today_start if is_same_day_ping else ping_day_start
    eval_day_end = today_end if is_same_day_ping else ping_day_end
    should_eval_timeline = is_same_day_ping or telemetry["ping_source"] == "OFFLINE_QUEUE"

    # Fetch the teacher's latest saved ping once to catch sudden indoor GPS jumps
    last_ping = (
        TeacherLocationPing.objects.filter(teacher=teacher, recorded_at__lt=ping_recorded_at)
        .order_by("-recorded_at", "-id")
        .only("id", "latitude", "longitude", "recorded_at", "zone_status")
        .first()
    )
    jump_check = check_ping_against_last_record(
        teacher_id=teacher.id,
        device_id=device_id,
        new_latitude=validated_data["latitude"],
        new_longitude=validated_data["longitude"],
        last_ping=last_ping,
        now=ping_recorded_at,
    )
    if not jump_check.should_save:
        if is_auth_action:
            raise AppError(
                "GPS_TELEPORT_DETECTED",
                "Your phone reported a sudden GPS jump. Wait a few seconds for a steady signal and try again.",
                400,
            )

        att_state = (
            TeacherDailyAttendance.objects.filter(teacher=teacher, attendance_date=today)
            .only("time_in", "time_out")
            .first()
        )
        currently_clocked_in = bool(att_state and att_state.time_in and not att_state.time_out)
        return {
            "ok": True,
            "success": True,
            "saved": False,
            "ignored": True,
            "status": jump_check.status,
            "zone_status": "THROTTLED",
            "is_inside": bool(last_ping and last_ping.zone_status == "INSIDE"),
            "is_inside_geofence": bool(last_ping and last_ping.zone_status == "INSIDE"),
            "is_clocked_in": currently_clocked_in,
            "in_grace_period": False,
            "grace_remaining_minutes": None,
            "moved_meters": jump_check.moved_meters,
            "speed_meters_per_second": jump_check.speed_meters_per_second,
            "recorded_at": format_time_12h(ping_local_dt, include_seconds=True),
            "message": jump_check.message,
        }

    with transaction.atomic():
        # Acquire TeacherProfile lock before TeacherDailyAttendance to match approve_manual_time_log
        # lock ordering and prevent AB-BA deadlocks in PostgreSQL.
        should_bind_device = bool(needs_device_binding and is_auth_action)
        if should_bind_device or needs_model_update or (
            is_auth_action and verified_biometric_key and verified_biometric_key.get("needs_enroll")
        ):
            TeacherProfile.objects.select_for_update().filter(pk=teacher.pk).only("id").first()

        has_active_pass = ExitPass.objects.filter(
            pass_scope="TEACHER",
            teacher=teacher,
            is_approved=True,
            is_cancelled=False,
            returned_at__isnull=True,
            issued_at__lte=ping_recorded_at,
            valid_until__gte=ping_recorded_at,
        ).exists()

        daily_att = (
            TeacherDailyAttendance.objects.select_for_update()
            .filter(teacher=teacher, attendance_date=today if is_auth_action else ping_day)
            .first()
        )
        is_clocked_in = bool(daily_att and daily_att.time_in and not daily_att.time_out)
        was_on_duty_at_ping = bool(
            daily_att
            and daily_att.time_in
            and ping_recorded_at >= daily_att.time_in
            and (daily_att.time_out is None or ping_recorded_at < daily_att.time_out)
        )

        # Verify inside-campus and Time In / Time Out rules before saving any row
        if do_checkin and not do_checkout:
            if boundary.enforce_geofence_checkin and not gps["is_inside"] and not has_active_pass:
                raise AppError(
                    "OUTSIDE_CAMPUS",
                    f"Move inside {boundary.campus_name} to Time In (currently {round(gps['distance_meters'] or 0)}m from campus center), or request an Official Locator Slip if on school business.",
                    403,
                )
        elif do_checkout:
            if boundary.enforce_geofence_checkin and not gps["is_inside"] and not has_active_pass:
                raise AppError(
                    "OUTSIDE_CAMPUS",
                    f"Step inside {boundary.campus_name} to Time Out (currently {round(gps['distance_meters'] or 0)}m from campus center), or request an Official Locator Slip if off campus.",
                    403,
                )
            if not daily_att or not daily_att.time_in:
                raise AppError(
                    "NOT_CHECKED_IN",
                    "You have not Timed In today yet. Please record Time In first before Timing Out.",
                    400,
                )

        # Commit 1-to-1 phone binding only after verified TIME_IN / TIME_OUT passes biometric + GPS checks
        _commit_teacher_device_binding(
            teacher=teacher,
            device_id=device_id,
            device_model=clean_device_model,
            needs_device_binding=should_bind_device,
            needs_model_update=needs_model_update,
            now=now,
        )

        existing_open = None
        grace_minutes = max(0, int(boundary.loafing_grace_minutes or 0))
        grace_remaining_minutes: int | None = None

        if do_checkout:
            zone_status = "OFF_DUTY"
        elif gps["is_inside"]:
            zone_status = "INSIDE"
        elif has_active_pass:
            zone_status = "AUTHORIZED_OUTSIDE"
        elif was_on_duty_at_ping and should_eval_timeline:
            existing_open = (
                LoafingIncident.objects.select_related("trigger_ping")
                .filter(
                    incident_type="TEACHER_OUTSIDE_GEOFENCE",
                    teacher=teacher,
                    status="OPEN",
                    detected_at__gte=eval_day_start,
                    detected_at__lt=eval_day_end,
                )
                .only("id", "trigger_ping_id", "trigger_ping__recorded_at")
                .first()
            )
            if existing_open or grace_minutes <= 0:
                zone_status = "LOAFING_ALERT"
            else:
                last_safe_at = (
                    TeacherLocationPing.objects.filter(
                        teacher=teacher,
                        recorded_at__gte=eval_day_start,
                        recorded_at__lte=ping_recorded_at,
                        zone_status__in=["INSIDE", "AUTHORIZED_OUTSIDE"],
                    )
                    .order_by("-recorded_at")
                    .values_list("recorded_at", flat=True)
                    .first()
                )
                recheckin_cache_key = f"campus:recheckin_at:{teacher.id}:{ping_day}"
                recheckin_at = cache.get(recheckin_cache_key)
                applicable_recheckin = (
                    recheckin_at
                    if (recheckin_at is not None and recheckin_at <= ping_recorded_at)
                    else None
                )
                streak_cutoff = max(
                    dt
                    for dt in (eval_day_start, daily_att.time_in, last_safe_at, applicable_recheckin)
                    if dt is not None
                )
                first_outside_at = (
                    TeacherLocationPing.objects.filter(
                        teacher=teacher,
                        recorded_at__gt=streak_cutoff,
                        recorded_at__lte=ping_recorded_at,
                    )
                    .exclude(zone_status__in=["INSIDE", "AUTHORIZED_OUTSIDE"])
                    .order_by("recorded_at")
                    .values_list("recorded_at", flat=True)
                    .first()
                )
                elapsed_seconds = (
                    (ping_recorded_at - first_outside_at).total_seconds()
                    if first_outside_at is not None
                    else 0.0
                )
                if elapsed_seconds >= grace_minutes * 60:
                    zone_status = "LOAFING_ALERT"
                else:
                    zone_status = "OFF_DUTY"
                    grace_remaining_minutes = max(
                        1, math.ceil((grace_minutes * 60 - elapsed_seconds) / 60.0)
                    )
        else:
            zone_status = "OFF_DUTY"

        lat_dec = Decimal(f"{float(validated_data['latitude']):.6f}")
        lng_dec = Decimal(f"{float(validated_data['longitude']):.6f}")

        try:
            with transaction.atomic():
                ping = TeacherLocationPing.objects.create(
                    client_ping_uuid=client_ping_uuid if not is_auth_action else None,
                    teacher=teacher,
                    boundary=boundary,
                    latitude=lat_dec,
                    longitude=lng_dec,
                    accuracy_meters=float(raw_acc) if raw_acc is not None else 0.0,
                    zone_status=zone_status,
                    device_id=device_id,
                    device_model=telemetry["device_model"],
                    battery_percent=telemetry["battery_percent"],
                    is_charging=telemetry["is_charging"],
                    is_low_power_mode=telemetry["is_low_power_mode"],
                    network_type=telemetry["network_type"],
                    is_gps_enabled=telemetry["is_gps_enabled"],
                    app_state=telemetry["app_state"],
                    ping_source=telemetry["ping_source"],
                    recorded_at=ping_recorded_at,
                )
        except IntegrityError:
            if client_ping_uuid:
                dup = TeacherLocationPing.objects.filter(
                    client_ping_uuid=client_ping_uuid, teacher=teacher
                ).first()
                if dup:
                    return {
                        "ok": True,
                        "success": True,
                        "saved": False,
                        "already_synced": True,
                        "ping_id": dup.id,
                        "client_ping_uuid": str(client_ping_uuid),
                        "zone_status": dup.zone_status,
                        "is_inside": dup.is_inside,
                        "is_inside_geofence": dup.is_inside,
                        "is_clocked_in": is_clocked_in,
                    }
            raise

        # Any valid ping reaching the server confirms phone connection is back
        LoafingIncident.objects.filter(
            incident_type="TEACHER_SIGNAL_LOST",
            teacher=teacher,
            status="OPEN",
            detected_at__gte=today_start,
            detected_at__lt=today_end,
        ).update(status="RETURNED", resolved_at=now)

        incident_id = None
        if should_eval_timeline and zone_status == "LOAFING_ALERT":
            if existing_open:
                if (
                    existing_open.trigger_ping_id is None
                    or existing_open.trigger_ping is None
                    or ping_recorded_at >= existing_open.trigger_ping.recorded_at
                ):
                    existing_open.trigger_ping = ping
                    existing_open.save(update_fields=["trigger_ping"])
                incident_id = existing_open.id
            else:
                later_inside = None
                if telemetry["ping_source"] == "OFFLINE_QUEUE":
                    later_inside = (
                        TeacherLocationPing.objects.filter(
                            teacher=teacher,
                            recorded_at__gt=ping_recorded_at,
                            recorded_at__lt=eval_day_end,
                            zone_status="INSIDE",
                        )
                        .order_by("recorded_at")
                        .first()
                    )
                inc = LoafingIncident.objects.create(
                    incident_type="TEACHER_OUTSIDE_GEOFENCE",
                    status="RETURNED" if later_inside else "OPEN",
                    teacher=teacher,
                    trigger_ping=ping,
                    detected_at=ping_recorded_at,
                    resolved_at=later_inside.recorded_at if later_inside else None,
                    remarks=f"Location recorded {round(gps['distance_meters'] or 0)}m outside {boundary.campus_name} while timed in on duty without an official exit pass.",
                )
                incident_id = inc.id
        elif should_eval_timeline and (zone_status == "INSIDE" or (do_checkout and gps["is_inside"])):
            resolved_ts = (
                ping_recorded_at if telemetry["ping_source"] == "OFFLINE_QUEUE" else now
            )
            LoafingIncident.objects.filter(
                incident_type="TEACHER_OUTSIDE_GEOFENCE",
                teacher=teacher,
                status="OPEN",
                detected_at__gte=eval_day_start,
                detected_at__lt=eval_day_end,
                detected_at__lte=ping_recorded_at,
            ).update(status="RETURNED", resolved_at=resolved_ts)

        if do_checkin and not do_checkout:
            grace_dt = timezone.make_aware(
                timezone.datetime.combine(today, boundary.duty_start_time),
                timezone.get_current_timezone(),
            ) + timedelta(minutes=boundary.loafing_grace_minutes)
            if has_active_pass and not gps["is_inside"]:
                att_status = "ON_OFFICIAL_PASS"
            elif now > grace_dt:
                att_status = "LATE"
            else:
                att_status = "ON_TIME"

            if daily_att:
                if not daily_att.time_in:
                    daily_att.time_in = now
                    daily_att.checkin_latitude = lat_dec
                    daily_att.checkin_longitude = lng_dec
                    daily_att.status = att_status
                elif daily_att.status != "ON_TIME" and att_status == "ON_TIME":
                    daily_att.status = "ON_TIME"
                if daily_att.time_out is not None:
                    daily_att.time_out = None
                    daily_att.checkout_latitude = None
                    daily_att.checkout_longitude = None
                    cache.set(f"campus:recheckin_at:{teacher.id}:{today}", now, timeout=86400)
                daily_att.device_id = device_id
                daily_att.face_verified_on_device = True
                daily_att.save()
            else:
                TeacherDailyAttendance.objects.create(
                    teacher=teacher,
                    boundary=boundary,
                    attendance_date=today,
                    time_in=now,
                    checkin_latitude=lat_dec,
                    checkin_longitude=lng_dec,
                    device_id=device_id,
                    face_verified_on_device=True,
                    status=att_status,
                )
        elif do_checkout:
            if daily_att.time_in and now <= daily_att.time_in:
                raise AppError(
                    "INVALID_TIME_RANGE",
                    "Departure (Time Out) must be later than your recorded Arrival (Time In).",
                    400,
                )
            daily_att.time_out = now
            daily_att.checkout_latitude = lat_dec
            daily_att.checkout_longitude = lng_dec
            daily_att.device_id = device_id
            daily_att.save(
                update_fields=["time_out", "checkout_latitude", "checkout_longitude", "device_id"]
            )

        just_enrolled_biometric = False
        if is_auth_action and verified_biometric_key:
            just_enrolled_biometric = _enroll_teacher_biometric_key_if_needed(
                teacher=teacher,
                verified_key=verified_biometric_key,
                request=request,
            )

    cache.delete_many(["dashboard:leader", f"dashboard:teacher:{user.id}", "reports:system_status"])
    bump_cache_version("campus", "dtr")

    effective_clocked_in = False if do_checkout else (True if do_checkin else is_clocked_in)
    recorded_time_12h = format_time_12h(ping_local_dt, include_seconds=True)
    reply_message = gps["reason"]
    if do_checkin and not do_checkout:
        enroll_note = (
            " Your phone is now linked for private, one-tap Time In. No photos or fingerprint data are stored on the server."
            if just_enrolled_biometric
            else " Verified safely on your phone inside the school boundary."
        )
        reply_message = f"Timed In at {recorded_time_12h}.{enroll_note}"
    elif do_checkout:
        reply_message = (
            f"Timed Out at {recorded_time_12h}. Duty tracking is now off — have a safe trip home."
        )
    elif grace_remaining_minutes is not None:
        reply_message = (
            f"Outside {boundary.campus_name} ({round(gps['distance_meters'] or 0)}m). "
            f"Return within {grace_remaining_minutes} min(s) or request an Official Locator Slip."
        )

    return {
        "ok": True,
        "success": True,
        "saved": True,
        "ignored": False,
        "ping_id": ping.id,
        "client_ping_uuid": str(ping.client_ping_uuid) if ping.client_ping_uuid else None,
        "zone_status": zone_status,
        "is_inside": bool(gps["is_inside"]),
        "is_inside_geofence": bool(gps["is_inside"]),
        "is_clocked_in": effective_clocked_in,
        "in_grace_period": grace_remaining_minutes is not None,
        "grace_remaining_minutes": grace_remaining_minutes,
        "distance_meters": ping.distance_meters,
        "allowed_radius": gps["allowed_radius"],
        "loafing_incident_id": incident_id,
        "biometric_enrolled": bool(teacher.biometric_key_id),
        "just_enrolled_biometric": just_enrolled_biometric,
        "recorded_at": recorded_time_12h,
        "message": reply_message,
    }


def _offline_ping_sort_key(item: dict) -> float:
    raw_rec = item.get("recorded_at")
    if isinstance(raw_rec, datetime):
        aware = raw_rec if timezone.is_aware(raw_rec) else timezone.make_aware(raw_rec, dt_timezone.utc)
        return aware.timestamp() * 1000.0
    gps_ts = item.get("gps_timestamp_ms")
    if gps_ts is not None and not isinstance(gps_ts, bool):
        try:
            return float(gps_ts)
        except (TypeError, ValueError):
            pass
    return 0.0


def sync_offline_teacher_pings(
    *,
    user,
    pings_data: list[dict],
    header_device_id: str = "",
    now_override=None,
    request=None,
) -> dict:
    """
    Chronologically uploads queued offline campus GPS telemetry pings with UUID deduplication
    and full server-side geofence/grace-window/loafing timeline evaluation.
    """
    teacher = resolve_teacher_for_user(user)
    if not teacher:
        raise AppError("NO_TEACHER_PROFILE", "No active teacher profile is linked to this account.", 403)

    ordered = sorted(pings_data, key=_offline_ping_sort_key)
    synced_count = 0
    already_synced_count = 0
    rejected_count = 0
    results: list[dict] = []
    latest_clocked_in: bool | None = None

    for raw_item in ordered:
        item = dict(raw_item)
        item["action"] = "PING"
        item["ping_source"] = "OFFLINE_QUEUE"
        ping_uuid = item.get("client_ping_uuid")
        uuid_str = str(ping_uuid) if ping_uuid else None

        try:
            res = record_teacher_gps_ping(
                user=user,
                validated_data=item,
                header_device_id=header_device_id,
                is_checkin=False,
                is_checkout=False,
                now_override=now_override,
                request=request,
            )
            if "is_clocked_in" in res:
                latest_clocked_in = bool(res["is_clocked_in"])
            if res.get("already_synced"):
                already_synced_count += 1
                results.append(
                    {
                        "client_ping_uuid": uuid_str,
                        "status": "already_synced",
                        "zone_status": res.get("zone_status"),
                    }
                )
            else:
                synced_count += 1
                results.append(
                    {
                        "client_ping_uuid": uuid_str,
                        "status": "synced",
                        "ignored": bool(res.get("ignored")),
                        "zone_status": res.get("zone_status"),
                        "loafing_incident_id": res.get("loafing_incident_id"),
                    }
                )
        except AppError as exc:
            rejected_count += 1
            results.append(
                {
                    "client_ping_uuid": uuid_str,
                    "status": "rejected",
                    "error_code": exc.error_code,
                    "reason": exc.message,
                }
            )

    return {
        "ok": True,
        "synced_count": synced_count,
        "already_synced_count": already_synced_count,
        "rejected_count": rejected_count,
        "is_clocked_in": latest_clocked_in,
        "results": results,
    }


@transaction.atomic
def detect_silent_on_duty_teachers(
    *,
    now_override=None,
    silence_threshold_minutes: int | None = None,
) -> dict:
    """
    Checks for on-duty teachers whose phones stopped sending updates
    (powered off, dead battery, airplane mode, GPS turned off, or app closed).
    Saves their last known battery, network, and GPS health in the alert note.
    """
    now = now_override or timezone.now()
    local_now = timezone.localtime(now)
    today = local_now.date()
    today_start, today_end = local_day_bounds(today)

    if SchoolHoliday.objects.filter(holiday_date=today).exists():
        return {"ok": True, "created_signal_lost_incidents": 0, "checked_teachers": 0}

    if today.weekday() >= 5 and SchoolSettings.objects.filter(weekend_rest_enabled=True).exists():
        return {"ok": True, "created_signal_lost_incidents": 0, "checked_teachers": 0}

    boundary = get_active_campus_boundary()
    local_time = local_now.time()
    if boundary.duty_start_time and boundary.duty_end_time:
        if not (boundary.duty_start_time <= local_time <= boundary.duty_end_time):
            return {"ok": True, "created_signal_lost_incidents": 0, "checked_teachers": 0}

    if connection.vendor == "postgresql":
        with connection.cursor() as cursor:
            cursor.execute("SELECT pg_advisory_xact_lock(%s, %s)", [4042, today.toordinal()])

    threshold_mins = (
        int(silence_threshold_minutes)
        if silence_threshold_minutes is not None
        else max(15, int(boundary.loafing_grace_minutes or 10) + 5)
    )
    cutoff_dt = now - timedelta(minutes=threshold_mins)

    on_duty_rows = list(
        TeacherDailyAttendance.objects.filter(
            attendance_date=today,
            time_in__isnull=False,
            time_out__isnull=True,
            time_in__lte=cutoff_dt,
            teacher__user__is_active=True,
        )
        .select_related("teacher")
        .only("id", "teacher_id", "time_in", "face_verified_on_device", "teacher__id", "teacher__user_id")
    )
    if not on_duty_rows:
        return {"ok": True, "created_signal_lost_incidents": 0, "checked_teachers": 0}

    teacher_ids = [row.teacher_id for row in on_duty_rows]

    approved_manual_teacher_ids = set(
        ManualTimeLogRequest.objects.filter(
            teacher_id__in=teacher_ids,
            attendance_date=today,
            status="APPROVED",
        ).values_list("teacher_id", flat=True)
    )

    active_pass_teacher_ids = set(
        ExitPass.objects.filter(
            pass_scope="TEACHER",
            teacher_id__in=teacher_ids,
            is_approved=True,
            is_cancelled=False,
            returned_at__isnull=True,
            issued_at__lte=now,
            valid_until__gte=now,
        ).values_list("teacher_id", flat=True)
    )

    latest_signal_lost_by_teacher: dict[int, tuple[str, datetime]] = {}
    for tid_val, inc_status, det_at in (
        LoafingIncident.objects.filter(
            incident_type="TEACHER_SIGNAL_LOST",
            teacher_id__in=teacher_ids,
            detected_at__gte=today_start,
            detected_at__lt=today_end,
        )
        .order_by("-detected_at", "-id")
        .values_list("teacher_id", "status", "detected_at")
    ):
        if tid_val not in latest_signal_lost_by_teacher:
            latest_signal_lost_by_teacher[tid_val] = (inc_status, det_at)

    # Fetch only the single newest ping ID per teacher instead of all pings for the day
    latest_ping_ids = [
        pid
        for pid in TeacherProfile.objects.filter(id__in=teacher_ids)
        .annotate(
            latest_ping_id=Subquery(
                TeacherLocationPing.objects.filter(
                    teacher_id=OuterRef("pk"),
                    recorded_at__gte=today_start,
                    recorded_at__lte=now,
                )
                .order_by("-recorded_at", "-id")
                .values("id")[:1]
            )
        )
        .values_list("latest_ping_id", flat=True)
        if pid is not None
    ]

    latest_ping_by_teacher: dict[int, TeacherLocationPing] = {}
    if latest_ping_ids:
        for ping in TeacherLocationPing.objects.filter(id__in=latest_ping_ids).only(
            "id",
            "teacher_id",
            "recorded_at",
            "battery_percent",
            "is_charging",
            "is_low_power_mode",
            "network_type",
            "is_gps_enabled",
            "app_state",
        ):
            latest_ping_by_teacher[ping.teacher_id] = ping

    new_incidents: list[LoafingIncident] = []
    affected_user_ids: set[int] = set()
    for att in on_duty_rows:
        tid = att.teacher_id
        if tid in active_pass_teacher_ids or tid in approved_manual_teacher_ids:
            continue

        last_ping = latest_ping_by_teacher.get(tid)
        if not att.face_verified_on_device and last_ping is None:
            continue
        last_seen_dt = last_ping.recorded_at if last_ping else att.time_in
        if last_seen_dt and last_seen_dt > cutoff_dt:
            continue

        # Skip if an OPEN alert exists or if an already-reviewed alert (EXCUSED/CONFIRMED_LOAFING/RETURNED)
        # already covers this same silence episode without any newer ping arriving since then.
        prior_sig = latest_signal_lost_by_teacher.get(tid)
        if prior_sig is not None:
            prior_status, prior_det_at = prior_sig
            if prior_status == "OPEN" or last_seen_dt is None or prior_det_at >= last_seen_dt:
                continue

        silent_mins = (
            max(threshold_mins, int((now - last_seen_dt).total_seconds() // 60))
            if last_seen_dt
            else threshold_mins
        )
        telemetry_parts: list[str] = []
        if last_ping:
            if last_ping.battery_percent is not None:
                charge_note = " (charging)" if last_ping.is_charging else ""
                low_note = " [Low Power]" if last_ping.is_low_power_mode else ""
                telemetry_parts.append(
                    f"Battery {last_ping.battery_percent}%{charge_note}{low_note}"
                )
            if last_ping.network_type and last_ping.network_type != "UNKNOWN":
                telemetry_parts.append(f"Network: {last_ping.network_type}")
            if last_ping.is_gps_enabled is False:
                telemetry_parts.append("GPS: OFF")
            if last_ping.app_state and last_ping.app_state != "UNKNOWN":
                telemetry_parts.append(f"App: {last_ping.app_state}")

        telemetry_summary = (
            f" Last phone status: {', '.join(telemetry_parts)}."
            if telemetry_parts
            else ""
        )
        remarks = (
            f"No GPS signal received for {silent_mins} min(s) while timed in on duty "
            f"(phone may be powered off, out of battery, offline, or GPS turned off).{telemetry_summary}"
        )

        new_incidents.append(
            LoafingIncident(
                incident_type="TEACHER_SIGNAL_LOST",
                status="OPEN",
                teacher=att.teacher,
                trigger_ping=last_ping,
                detected_at=now,
                remarks=remarks[:500],
            )
        )
        if att.teacher.user_id:
            affected_user_ids.add(att.teacher.user_id)

    if new_incidents:
        LoafingIncident.objects.bulk_create(new_incidents)
        cache_keys = ["dashboard:leader", "reports:system_status"]
        cache_keys.extend(f"dashboard:teacher:{uid}" for uid in affected_user_ids)
        cache.delete_many(cache_keys)
        bump_cache_version("campus", "dtr")

    return {
        "ok": True,
        "checked_teachers": len(on_duty_rows),
        "created_signal_lost_incidents": len(new_incidents),
    }


@transaction.atomic
def resolve_loafing_incident(
    *, request, incident: LoafingIncident, next_status: str, remarks: str = ""
) -> LoafingIncident:
    clean_status = str(next_status or "").strip().upper()
    if clean_status not in {"CONFIRMED_LOAFING", "RETURNED", "EXCUSED"}:
        raise AppError(
            "INVALID_STATUS",
            "Resolution status must be CONFIRMED_LOAFING, RETURNED, or EXCUSED.",
            400,
        )

    if (
        incident.teacher_id
        and incident.teacher
        and incident.teacher.user_id == getattr(request.user, "id", None)
        and not getattr(request.user, "is_superuser", False)
    ):
        raise AppError(
            "SELF_RESOLUTION_FORBIDDEN",
            "You cannot resolve or excuse your own campus alert. Another school leader must review it.",
            403,
        )

    incident.status = clean_status
    incident.resolved_at = timezone.now()
    incident.reviewed_by = request.user
    clean_remarks = strip_tags(str(remarks or "")).strip()[:500]
    if clean_remarks:
        incident.remarks = clean_remarks
    incident.save(update_fields=["status", "resolved_at", "reviewed_by", "remarks"])

    cache_keys = ["dashboard:leader", "reports:system_status"]
    if incident.teacher_id and incident.teacher and incident.teacher.user_id:
        cache_keys.append(f"dashboard:teacher:{incident.teacher.user_id}")
    cache.delete_many(cache_keys)
    bump_cache_version("campus", "dtr")

    record_audit_log(
        request=request,
        table_name=incident._meta.db_table,
        record_id=incident.id,
        action="RESOLVE",
        new_data={"status": clean_status, "remarks": clean_remarks},
    )
    return incident


@transaction.atomic
def submit_manual_time_log(
    *,
    request,
    attendance_date,
    time_in: dt_time | None,
    time_out: dt_time | None,
    reason: str,
    teacher_id: int | None = None,
) -> ManualTimeLogRequest:
    from common.permissions import is_school_leader

    own_teacher = resolve_teacher_for_user(request.user)
    leader = is_school_leader(request.user)

    if teacher_id:
        if not leader and (not own_teacher or own_teacher.id != teacher_id):
            raise AppError(
                "FORBIDDEN",
                "You can only submit manual time logs for your own attendance record.",
                403,
            )
        teacher = TeacherProfile.objects.filter(id=teacher_id, user__is_active=True).first()
    else:
        teacher = own_teacher

    if not teacher:
        raise AppError("TEACHER_NOT_FOUND", "No active teacher profile is linked to this account.", 404)

    # Serialize concurrent submissions for the same teacher so duplicate PENDING rows cannot slip through
    TeacherProfile.objects.select_for_update().filter(pk=teacher.pk).only("id").first()

    now_local = timezone.localtime()
    today = now_local.date()
    if attendance_date > today:
        raise AppError(
            "INVALID_DATE",
            "Manual time logs cannot be submitted for future dates.",
            400,
        )

    if time_in is None and time_out is None:
        raise AppError(
            "MISSING_TIME",
            "Enter at least an Arrival (Time In) or Departure (Time Out).",
            400,
        )

    if attendance_date == today:
        future_cutoff = now_local + timedelta(minutes=2)
        current_tz = timezone.get_current_timezone()
        if time_in is not None:
            in_dt = timezone.make_aware(datetime.combine(attendance_date, time_in), current_tz)
            if in_dt > future_cutoff:
                raise AppError(
                    "INVALID_TIME_FUTURE",
                    "Arrival (Time In) for today cannot be set in the future.",
                    400,
                )
        if time_out is not None:
            out_dt = timezone.make_aware(datetime.combine(attendance_date, time_out), current_tz)
            if out_dt > future_cutoff:
                raise AppError(
                    "INVALID_TIME_FUTURE",
                    "Departure (Time Out) for today cannot be set in the future.",
                    400,
                )

    if time_in is not None and time_out is not None and time_out <= time_in:
        raise AppError(
            "INVALID_TIME_RANGE",
            "Departure (Time Out) must be later than Arrival (Time In).",
            400,
        )

    approved_dtr = MonthlyTimeRecord.objects.filter(
        teacher=teacher,
        month=attendance_date.month,
        year=attendance_date.year,
        is_dept_head_approved=True,
    ).exists()
    if approved_dtr:
        raise AppError(
            "DTR_LOCKED",
            "This month's Daily Time Record is already approved and locked.",
            409,
        )

    existing_pending = ManualTimeLogRequest.objects.filter(
        teacher=teacher,
        attendance_date=attendance_date,
        status="PENDING",
    ).exists()
    if existing_pending:
        raise AppError(
            "DUPLICATE_PENDING",
            f"A pending manual time log request already exists for {attendance_date}. Wait for review or cancel it first.",
            409,
        )

    # Validate against an already-recorded Arrival or Departure on the same day
    existing_att = TeacherDailyAttendance.objects.filter(
        teacher=teacher,
        attendance_date=attendance_date,
    ).first()
    existing_in = (
        timezone.localtime(existing_att.time_in).time()
        if (existing_att and existing_att.time_in)
        else None
    )
    existing_out = (
        timezone.localtime(existing_att.time_out).time()
        if (existing_att and existing_att.time_out)
        else None
    )
    if time_in is None and time_out is not None and existing_in is None:
        raise AppError(
            "MISSING_TIME_IN",
            "Enter an Arrival (Time In) as well — no Arrival is recorded for this date yet.",
            400,
        )
    effective_in = time_in or existing_in
    effective_out = time_out or existing_out
    if effective_in and effective_out and effective_out <= effective_in:
        raise AppError(
            "INVALID_TIME_RANGE",
            "Departure (Time Out) must be later than Arrival (Time In).",
            400,
        )

    clean_reason = strip_tags(str(reason or "")).strip()[:500]
    if len(clean_reason) < 5:
        raise AppError("INVALID_REASON", "Please enter a clear reason (at least 5 characters).", 400)

    log_req = ManualTimeLogRequest.objects.create(
        teacher=teacher,
        attendance_date=attendance_date,
        time_in=time_in,
        time_out=time_out,
        reason=clean_reason,
        status="PENDING",
        submitted_by=request.user,
    )

    bump_cache_version("campus", "dtr")
    record_audit_log(
        request=request,
        table_name=log_req._meta.db_table,
        record_id=log_req.id,
        action="CREATE",
        new_data={
            "teacher_id": teacher.id,
            "attendance_date": str(attendance_date),
            "time_in": format_time_12h(time_in) if time_in else "",
            "time_out": format_time_12h(time_out) if time_out else "",
            "status": "PENDING",
            "reason": clean_reason,
        },
    )
    return log_req


@transaction.atomic
def approve_manual_time_log(
    *,
    request,
    log_request: ManualTimeLogRequest,
    remarks: str = "",
) -> ManualTimeLogRequest:
    from common.permissions import is_school_leader

    if not is_school_leader(request.user):
        raise AppError(
            "FORBIDDEN",
            "Only a Department Head, Principal, or Administrator can approve manual time logs.",
            403,
        )

    locked_req = (
        ManualTimeLogRequest.objects.select_for_update(of=("self",))
        .select_related("teacher", "teacher__user")
        .filter(pk=log_request.pk)
        .first()
    )
    if not locked_req:
        raise AppError("NOT_FOUND", "Manual time log request was not found.", 404)
    log_request = locked_req

    if log_request.status != "PENDING":
        raise AppError(
            "ALREADY_REVIEWED",
            f"This manual time log request was already {log_request.status.lower()}.",
            409,
        )

    if log_request.teacher.user_id == request.user.id and not request.user.is_superuser:
        raise AppError(
            "SELF_APPROVAL_FORBIDDEN",
            "You cannot approve your own manual time log. Another Department Head or Principal must review it.",
            403,
        )

    approved_dtr = MonthlyTimeRecord.objects.filter(
        teacher=log_request.teacher,
        month=log_request.attendance_date.month,
        year=log_request.attendance_date.year,
        is_dept_head_approved=True,
    ).exists()
    if approved_dtr:
        raise AppError(
            "DTR_LOCKED",
            "This month's Daily Time Record is already approved and locked.",
            409,
        )

    boundary = get_active_campus_boundary()
    current_tz = timezone.get_current_timezone()
    now_local = timezone.localtime()
    if log_request.attendance_date > now_local.date():
        raise AppError(
            "INVALID_DATE",
            "Manual time logs cannot be approved for future dates.",
            400,
        )
    if log_request.attendance_date == now_local.date():
        future_cutoff = now_local + timedelta(minutes=2)
        if log_request.time_in is not None:
            in_dt = timezone.make_aware(
                datetime.combine(log_request.attendance_date, log_request.time_in), current_tz
            )
            if in_dt > future_cutoff:
                raise AppError(
                    "INVALID_TIME_FUTURE",
                    "Arrival (Time In) for today cannot be in the future.",
                    400,
                )
        if log_request.time_out is not None:
            out_dt = timezone.make_aware(
                datetime.combine(log_request.attendance_date, log_request.time_out), current_tz
            )
            if out_dt > future_cutoff:
                raise AppError(
                    "INVALID_TIME_FUTURE",
                    "Departure (Time Out) for today cannot be in the future.",
                    400,
                )

    # Lock the teacher profile and daily attendance row to avoid race conditions with live GPS check-ins
    TeacherProfile.objects.select_for_update().filter(pk=log_request.teacher_id).only("id").first()
    daily = (
        TeacherDailyAttendance.objects.select_for_update()
        .filter(teacher=log_request.teacher, attendance_date=log_request.attendance_date)
        .first()
    )
    if daily is None:
        try:
            with transaction.atomic():
                daily = TeacherDailyAttendance.objects.create(
                    teacher=log_request.teacher,
                    attendance_date=log_request.attendance_date,
                    boundary=boundary,
                    status="ON_TIME",
                )
        except IntegrityError:
            daily = (
                TeacherDailyAttendance.objects.select_for_update()
                .filter(teacher=log_request.teacher, attendance_date=log_request.attendance_date)
                .first()
            )
            if daily is None:
                raise

    next_in = (
        timezone.make_aware(datetime.combine(log_request.attendance_date, log_request.time_in), current_tz)
        if log_request.time_in is not None
        else daily.time_in
    )
    next_out = (
        timezone.make_aware(datetime.combine(log_request.attendance_date, log_request.time_out), current_tz)
        if log_request.time_out is not None
        else daily.time_out
    )

    if next_in is None and next_out is not None:
        raise AppError(
            "MISSING_TIME_IN",
            "Cannot approve a Departure (Time Out) without an Arrival (Time In) recorded for this date.",
            400,
        )

    if next_in is not None and next_out is not None and next_out <= next_in:
        raise AppError(
            "INVALID_TIME_RANGE",
            "Approved Departure (Time Out) must be later than Arrival (Time In).",
            400,
        )

    daily.time_in = next_in
    daily.time_out = next_out
    if not daily.boundary_id:
        daily.boundary = boundary

    if next_in is not None and (
        log_request.time_in is not None
        or daily.status not in ("ON_TIME", "LATE", "ON_OFFICIAL_PASS", "ON_LEAVE")
    ) and daily.status != "ON_OFFICIAL_PASS":
        duty_start = (
            daily.boundary.duty_start_time
            if (daily.boundary_id and daily.boundary and daily.boundary.duty_start_time)
            else dt_time(7, 30)
        )
        grace_mins = (
            max(0, int(daily.boundary.loafing_grace_minutes or 0))
            if (daily.boundary_id and daily.boundary)
            else 10
        )
        grace_cutoff = timezone.make_aware(
            datetime.combine(log_request.attendance_date, duty_start), current_tz
        ) + timedelta(minutes=grace_mins)
        daily.status = "LATE" if next_in > grace_cutoff else "ON_TIME"

    daily.save()

    # Excuse any open Signal-Lost alert for that day so DTR clears the red violation indicator
    day_start, day_end = local_day_bounds(log_request.attendance_date)
    LoafingIncident.objects.filter(
        teacher=log_request.teacher,
        incident_type="TEACHER_SIGNAL_LOST",
        status="OPEN",
        detected_at__gte=day_start,
        detected_at__lt=day_end,
    ).update(
        status="EXCUSED",
        resolved_at=timezone.now(),
        reviewed_by=request.user,
        remarks="Excused via approved manual time log.",
    )

    clean_remarks = strip_tags(str(remarks or "")).strip()[:500]
    log_request.status = "APPROVED"
    log_request.reviewed_by = request.user
    log_request.reviewed_at = timezone.now()
    log_request.review_remarks = clean_remarks
    log_request.save(update_fields=["status", "reviewed_by", "reviewed_at", "review_remarks"])

    cache_keys = ["dashboard:leader", "reports:system_status"]
    if log_request.teacher.user_id:
        cache_keys.append(f"dashboard:teacher:{log_request.teacher.user_id}")
    cache.delete_many(cache_keys)
    bump_cache_version("campus", "dtr")

    record_audit_log(
        request=request,
        table_name=log_request._meta.db_table,
        record_id=log_request.id,
        action="APPROVE",
        new_data={
            "teacher_id": log_request.teacher_id,
            "attendance_date": str(log_request.attendance_date),
            "time_in": format_time_12h(log_request.time_in) if log_request.time_in else "",
            "time_out": format_time_12h(log_request.time_out) if log_request.time_out else "",
            "review_remarks": clean_remarks,
        },
    )
    return log_request


@transaction.atomic
def reject_manual_time_log(
    *,
    request,
    log_request: ManualTimeLogRequest,
    remarks: str = "",
) -> ManualTimeLogRequest:
    from common.permissions import is_school_leader

    if not is_school_leader(request.user):
        raise AppError(
            "FORBIDDEN",
            "Only a Department Head, Principal, or Administrator can reject manual time logs.",
            403,
        )

    locked_req = (
        ManualTimeLogRequest.objects.select_for_update(of=("self",))
        .select_related("teacher", "teacher__user")
        .filter(pk=log_request.pk)
        .first()
    )
    if not locked_req:
        raise AppError("NOT_FOUND", "Manual time log request was not found.", 404)
    log_request = locked_req

    if log_request.status != "PENDING":
        raise AppError(
            "ALREADY_REVIEWED",
            f"This manual time log request was already {log_request.status.lower()}.",
            409,
        )

    if log_request.teacher.user_id == request.user.id and not request.user.is_superuser:
        raise AppError(
            "SELF_APPROVAL_FORBIDDEN",
            "You cannot reject your own manual time log. Another Department Head or Principal must review it, or cancel your pending request instead.",
            403,
        )

    clean_remarks = strip_tags(str(remarks or "")).strip()[:500]
    log_request.status = "REJECTED"
    log_request.reviewed_by = request.user
    log_request.reviewed_at = timezone.now()
    log_request.review_remarks = clean_remarks
    log_request.save(update_fields=["status", "reviewed_by", "reviewed_at", "review_remarks"])

    bump_cache_version("campus", "dtr")
    record_audit_log(
        request=request,
        table_name=log_request._meta.db_table,
        record_id=log_request.id,
        action="REJECT",
        new_data={
            "teacher_id": log_request.teacher_id,
            "attendance_date": str(log_request.attendance_date),
            "review_remarks": clean_remarks,
        },
    )
    return log_request


@transaction.atomic
def cancel_manual_time_log(*, request, log_request: ManualTimeLogRequest) -> None:
    locked_req = (
        ManualTimeLogRequest.objects.select_for_update(of=("self",))
        .select_related("teacher", "teacher__user")
        .filter(pk=log_request.pk)
        .first()
    )
    if not locked_req:
        raise AppError("NOT_FOUND", "Manual time log request was not found.", 404)
    log_request = locked_req

    own_teacher = resolve_teacher_for_user(request.user)
    is_owner = bool(
        (own_teacher and log_request.teacher_id == own_teacher.id)
        or log_request.submitted_by_id == request.user.id
    )
    if not is_owner:
        raise AppError(
            "FORBIDDEN",
            "Only the teacher who submitted this manual time log can cancel it. School leaders should approve or reject it with a review remark instead.",
            403,
        )

    if log_request.status != "PENDING":
        raise AppError(
            "CANNOT_CANCEL",
            "Only pending manual time log requests can be cancelled.",
            409,
        )

    record_id = log_request.id
    table_name = log_request._meta.db_table
    snapshot = {
        "teacher_id": log_request.teacher_id,
        "attendance_date": str(log_request.attendance_date),
        "status": log_request.status,
    }
    log_request.delete()
    bump_cache_version("campus", "dtr")
    record_audit_log(
        request=request,
        table_name=table_name,
        record_id=record_id,
        action="DELETE",
        new_data=snapshot,
    )