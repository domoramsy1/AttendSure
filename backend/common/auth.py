# AttendSure Backend - Token Revocation Authentication & Proxy-Aware Throttling
# File: D:\AttendSure\backend\common\auth.py

import time
from django.conf import settings
from django.core.cache import cache
from rest_framework.throttling import AnonRateThrottle
from rest_framework_simplejwt.authentication import JWTAuthentication
from rest_framework_simplejwt.exceptions import InvalidToken

from common.request_logger import extract_client_ip

USER_REVOCATION_STATE_PREFIX = "auth:revocation_state:"
ALLOWED_FRESH_JTI_PREFIX = "auth:allowed_jti:"


def _access_token_revocation_ttl() -> int:
    lifetime = settings.SIMPLE_JWT.get("ACCESS_TOKEN_LIFETIME")
    base_seconds = int(lifetime.total_seconds()) if lifetime is not None else 1800
    return max(300, base_seconds + 120)


def _read_revocation_state(user_id: int) -> tuple[int, int] | None:
    raw = cache.get(f"{USER_REVOCATION_STATE_PREFIX}{user_id}")
    if isinstance(raw, (list, tuple)) and len(raw) == 2:
        try:
            return int(raw[0]), int(raw[1])
        except (TypeError, ValueError):
            return None
    return None


def revoke_user_access_tokens(user_id: int | None) -> None:
    """
    Immediately invalidates all currently active JWT access tokens for `user_id`
    (on device reset, password change, role change, deactivation, or mobile re-bind).
    Uses strictly increasing nanosecond sequence numbers alongside integer `iat` so
    tokens minted earlier in the same wall-clock second are immediately rejected while
    fresh tokens minted after revocation are accepted.
    """
    if not user_id:
        return
    now_sec = int(time.time())
    now_ns = time.time_ns()
    prev = _read_revocation_state(user_id)
    prev_ns = prev[1] if prev else 0
    revoked_ns = max(now_ns, prev_ns + 1)
    min_valid_iat = now_sec + 1
    cache.set(
        f"{USER_REVOCATION_STATE_PREFIX}{user_id}",
        (min_valid_iat, revoked_ns),
        timeout=_access_token_revocation_ttl(),
    )


def allow_fresh_access_token_jti(user_id: int | None, access_token) -> None:
    """
    Marks a freshly minted access token issued strictly after any prior revocation
    so sign-in / password-change / refresh in the same wall-clock second works seamlessly,
    while any later revocation immediately invalidates this token too.
    """
    if not user_id or access_token is None:
        return
    try:
        jti = str(access_token.get("jti") or "").strip()
    except Exception:
        jti = ""
    if not jti:
        return
    prev = _read_revocation_state(user_id)
    prev_ns = prev[1] if prev else 0
    issued_ns = max(time.time_ns(), prev_ns + 1)
    cache.set(f"{ALLOWED_FRESH_JTI_PREFIX}{user_id}:{jti}", issued_ns, timeout=15)


class RevocationAwareJWTAuthentication(JWTAuthentication):
    """
    SimpleJWT authentication that enforces immediate access-token revocation via
    per-user minimum `iat` timestamps and nanosecond ordering stored in cache.
    """

    def get_user(self, validated_token):
        user = super().get_user(validated_token)
        user_id = getattr(user, "id", None)
        if user_id:
            state = _read_revocation_state(user_id)
            if state is not None:
                min_iat, revoked_ns = state
                try:
                    token_iat = int(validated_token.get("iat") or 0)
                except (TypeError, ValueError):
                    token_iat = 0
                if token_iat < min_iat:
                    token_jti = str(validated_token.get("jti") or "").strip()
                    issued_ns = (
                        cache.get(f"{ALLOWED_FRESH_JTI_PREFIX}{user_id}:{token_jti}")
                        if token_jti
                        else None
                    )
                    if not (issued_ns is not None and int(issued_ns) > revoked_ns):
                        raise InvalidToken("Your sign-in session was revoked. Please sign in again.")
        return user


class TrustedAnonRateThrottle(AnonRateThrottle):
    """Anonymous throttle keyed by trusted proxy-aware client IP instead of raw REMOTE_ADDR."""

    def get_ident(self, request):
        return extract_client_ip(request)
