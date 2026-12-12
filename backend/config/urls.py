# AttendSure Backend - Root API URL Routes
# File: D:\AttendSure\backend\config\urls.py

import re
from pathlib import Path
from urllib.parse import quote

from django.conf import settings
from django.conf.urls.static import static
from django.contrib import admin
from django.http import Http404, HttpResponse, JsonResponse
from django.urls import include, path, re_path
from django.views.static import serve
from rest_framework_simplejwt.exceptions import AuthenticationFailed, InvalidToken, TokenError

from apps.accounts.views import OnboardingCompleteView, OnboardingResetView
from common.auth import RevocationAwareJWTAuthentication
from common.media import (
    is_public_media_path,
    normalize_media_request_path,
    verify_media_signature,
)
from common.security import clear_system_cache_view, database_health_view


def _is_authenticated_media_request(request) -> bool:
    user = getattr(request, "user", None)
    if user is not None and getattr(user, "is_authenticated", False) and getattr(user, "is_active", True):
        return True
    auth_header = request.META.get("HTTP_AUTHORIZATION", "")
    if not auth_header or not auth_header.startswith("Bearer "):
        return False
    try:
        auth_result = RevocationAwareJWTAuthentication().authenticate(request)
    except (AuthenticationFailed, InvalidToken, TokenError, Exception):
        return False
    if not auth_result:
        return False
    jwt_user, _ = auth_result
    return bool(jwt_user and getattr(jwt_user, "is_active", True))


def _apply_media_cors_headers(request, response) -> None:
    origin = (request.headers.get("Origin") or "").strip()
    if not origin:
        return
    allowed = False
    if getattr(settings, "CORS_ALLOW_ALL_ORIGINS", False):
        allowed = True
    elif origin in getattr(settings, "CORS_ALLOWED_ORIGINS", []):
        allowed = True
    else:
        for pattern in getattr(settings, "CORS_ALLOWED_ORIGIN_REGEXES", []):
            try:
                if re.match(pattern, origin):
                    allowed = True
                    break
            except re.error:
                continue
    if allowed:
        response["Access-Control-Allow-Origin"] = origin
        response["Vary"] = "Origin"


def serve_cached_media(request, path):
    rel_path = normalize_media_request_path(path)
    if not rel_path:
        raise Http404("File not found.")

    is_public = is_public_media_path(rel_path)
    if not is_public:
        sig = request.GET.get("sig", "").strip()
        sig_valid = bool(sig) and verify_media_signature(rel_path, sig)
        if not sig_valid and not _is_authenticated_media_request(request):
            if sig:
                return JsonResponse(
                    {"detail": "Invalid or expired media link. Please refresh the page."},
                    status=403,
                )
            return JsonResponse(
                {"detail": "Sign in is required to view student photos and school attachments."},
                status=401,
            )

    media_root = Path(settings.MEDIA_ROOT).resolve()
    candidate = (media_root / rel_path).resolve()
    try:
        candidate.relative_to(media_root)
    except ValueError:
        raise Http404("File not found.")
    if not candidate.is_file():
        raise Http404("File not found.")

    if (
        getattr(settings, "USE_NGINX_X_ACCEL_REDIRECT", False)
        and request.META.get("HTTP_X_ATTENDSURE_DIRECT") != "1"
    ):
        response = HttpResponse(status=200)
        response["Content-Type"] = ""
        response["X-Accel-Redirect"] = f"/_protected_media/{quote(rel_path, safe='/')}"
    else:
        response = serve(request, rel_path, document_root=settings.MEDIA_ROOT)

    if is_public:
        response["Cache-Control"] = "public, max-age=86400"
    elif rel_path.startswith("exit_passes/"):
        response["Cache-Control"] = "private, no-store"
        response["Content-Security-Policy"] = "default-src 'none'; sandbox"
    else:
        response["Cache-Control"] = "private, max-age=14400"

    response["X-Content-Type-Options"] = "nosniff"
    _apply_media_cors_headers(request, response)
    return response


v1_patterns = [
    path("health/db/", database_health_view, name="health-db"),
    path("cache/flush/", clear_system_cache_view, name="cache-flush"),
    path("auth/onboarding/complete/", OnboardingCompleteView.as_view(), name="v1-auth-onboarding-complete"),
    path("auth/onboarding/reset/", OnboardingResetView.as_view(), name="v1-auth-onboarding-reset"),
    path("accounts/", include("apps.accounts.urls")),
    path("school/", include("apps.school.urls")),
    path("students/", include("apps.students.urls")),
    path("attendance/", include("apps.attendance.urls")),
    path("campus/", include("apps.campus.urls")),
    path("reports/", include("apps.reports.urls")),
]

urlpatterns = [
    path("admin/", admin.site.urls),
    path("api/v1/", include((v1_patterns, "v1"))),
    re_path(r"^media/(?P<path>.*)$", serve_cached_media),
]

if getattr(settings, "ENABLE_LEGACY_API_ROUTES", False):
    urlpatterns.append(path("api/", include("config.legacy_urls")))

if settings.DEBUG:
    urlpatterns += static(settings.STATIC_URL, document_root=settings.STATIC_ROOT)
