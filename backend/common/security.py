# AttendSure Backend - Common Security
# File: D:\AttendSure\backend\common\security.py

# D:\AttendSure\backend\common\security.py

import time
from django.conf import settings
from django.core.cache import cache
from django.db import connection
from django.http import JsonResponse
from django.utils import timezone
from rest_framework import permissions, status
from rest_framework.decorators import (
    api_view,
    authentication_classes,
    permission_classes,
    throttle_classes,
)
from rest_framework.response import Response

from apps.accounts.views import PublicReadThrottle

from common.audit import record_audit_log
from common.cache_utils import bump_cache_version
from common.permissions import IsAdminOrPrincipal


class ApiSecurityMiddleware:
    """
    Applies OWASP security headers and prevents Django debug HTML pages
    from leaking internal URL patterns when an /api/ path returns 404.
    """

    def __init__(self, get_response):
        self.get_response = get_response

    def __call__(self, request):
        response = self.get_response(request)

        if request.path.startswith("/api/") and response.status_code == 404:
            content_type = response.get("Content-Type", "")
            if "text/html" in content_type:
                msg = f"API route not found: {request.path}"
                response = JsonResponse(
                    {
                        "ok": False,
                        "error_code": "ENDPOINT_NOT_FOUND",
                        "message": msg,
                        "detail": msg,
                        "error": msg,
                    },
                    status=404,
                )

        response["X-Content-Type-Options"] = "nosniff"
        response["X-Frame-Options"] = "DENY"
        response["Referrer-Policy"] = "strict-origin-when-cross-origin"
        response["Permissions-Policy"] = "camera=(self), geolocation=(self), microphone=()"
        if request.path.startswith("/api/"):
            response["X-Server-Time-Ms"] = str(int(time.time() * 1000))

        if request.path.startswith(
            (
                "/api/auth/",
                "/api/me",
                "/api/v1/accounts/login",
                "/api/v1/accounts/logout",
                "/api/v1/accounts/token",
                "/api/v1/accounts/refresh",
                "/api/v1/accounts/demo-login",
                "/api/v1/accounts/me",
                "/api/v1/accounts/profile",
                "/api/v1/accounts/change-password",
            )
        ):
            response["Cache-Control"] = "no-store, no-cache, must-revalidate, private"

        return response


@api_view(["GET"])
@authentication_classes([])
@permission_classes([permissions.AllowAny])
@throttle_classes([PublicReadThrottle])
def database_health_view(request):
    """Checks live PostgreSQL connectivity without exposing database credentials or hosts."""
    started = time.perf_counter()
    with connection.cursor() as cursor:
        cursor.execute("SELECT 1;")
        cursor.fetchone()
    latency_ms = max(1, round((time.perf_counter() - started) * 1000))
    now_local = timezone.localtime()
    return Response(
        {
            "ok": True,
            "status": "CONNECTED",
            "database": "CONNECTED",
            "version": getattr(settings, "APP_VERSION", "1.0.0"),
            "latency_ms": latency_ms,
            "server_time_ms": int(time.time() * 1000),
            "server_time_iso": now_local.isoformat(),
            "timezone": "Asia/Manila",
        },
        status=status.HTTP_200_OK,
    )


@api_view(["POST"])
@permission_classes([permissions.IsAuthenticated, IsAdminOrPrincipal])
def clear_system_cache_view(request):
    """Clears application read caches for Principals & Admins without wiping security counters."""
    bump_cache_version("school", "attendance", "campus", "dtr", "accounts")
    cache.delete_many(
        [
            "school:metadata:raw",
            "school:calendar:weekend_rest_enabled",
            "campus:active_boundary",
            "reports:system_status",
            "dashboard:leader",
        ]
    )
    try:
        from apps.reports.exports.pdf_base import clear_export_asset_caches

        clear_export_asset_caches()
    except Exception:
        pass
    record_audit_log(
        request=request,
        table_name="system_cache",
        record_id=0,
        action="FLUSH",
    )
    return Response(
        {"ok": True, "success": True, "message": "System cache cleared."},
        status=status.HTTP_200_OK,
    )
