# AttendSure Backend - Django System Settings
# File: D:\AttendSure\backend\config\settings.py

import os
import socket
import sys
from datetime import timedelta
from pathlib import Path
from urllib.parse import urlparse

from corsheaders.defaults import default_headers as _DEFAULT_CORS_HEADERS
from django.core.exceptions import ImproperlyConfigured
from dotenv import load_dotenv

BASE_DIR = Path(__file__).resolve().parent.parent
load_dotenv(BASE_DIR / ".env")


def _load_app_version() -> str:
    version_file = BASE_DIR.parent / "VERSION"
    try:
        raw = version_file.read_text(encoding="utf-8").strip()
        if raw:
            return raw
    except OSError:
        pass
    return "1.0.0"


APP_VERSION = _load_app_version()

DEBUG = os.getenv("DEBUG", "False").strip().lower() in ("true", "1", "yes")
SECRET_KEY = os.getenv("SECRET_KEY")

if not SECRET_KEY and not DEBUG:
    raise ImproperlyConfigured("SECRET_KEY environment variable is required in production.")
if not SECRET_KEY:
    SECRET_KEY = "django-insecure-local-dev-only-key"

LOGS_DIR = BASE_DIR / "logs"
LOGS_DIR.mkdir(exist_ok=True)


def _detect_local_lan_ips() -> list[str]:
    ips: set[str] = set()
    try:
        hostname = socket.gethostname()
        for info in socket.getaddrinfo(hostname, None, socket.AF_INET):
            ip = info[4][0]
            if ip and not ip.startswith("127."):
                ips.add(ip)
    except OSError:
        pass
    try:
        with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as s:
            s.connect(("8.8.8.8", 80))
            primary_ip = s.getsockname()[0]
            if primary_ip and not primary_ip.startswith("127."):
                ips.add(primary_ip)
    except OSError:
        pass
    return sorted(ips)


_DETECTED_LAN_IPS = _detect_local_lan_ips()

_DEFAULT_ALLOWED_HOSTS = (
    "localhost,127.0.0.1,[::1],testserver,10.0.2.2,"
    "attendsure.app,www.attendsure.app,.attendsure.app,"
    "macasandig.attendsure.com.ph,.attendsure.ph,.attendsure.com.ph"
)
ALLOWED_HOSTS = [
    h.strip()
    for h in os.getenv("ALLOWED_HOSTS", _DEFAULT_ALLOWED_HOSTS).split(",")
    if h.strip() and h.strip() != "*"
]

ALLOW_LOCAL_LAN_ACCESS = os.getenv("ALLOW_LOCAL_LAN_ACCESS", "True").strip().lower() in (
    "true",
    "1",
    "yes",
)
ALLOW_CLOUDFLARE_QUICK_TUNNEL = (
    "test" in sys.argv
    or os.getenv(
        "ALLOW_CLOUDFLARE_QUICK_TUNNEL",
        "True" if DEBUG else "False",
    ).strip().lower()
    in ("true", "1", "yes")
)

_DESKTOP_APP_ORIGIN = "app://attendsure"

if DEBUG or "test" in sys.argv or ALLOW_LOCAL_LAN_ACCESS:
    for _safe_host in (
        "localhost",
        "127.0.0.1",
        "[::1]",
        "testserver",
        "10.0.2.2",
        ".local",
        ".lan",
        ".localdomain",
        "macasandig.attendsure.com.ph",
        *_DETECTED_LAN_IPS,
    ):
        if _safe_host not in ALLOWED_HOSTS:
            ALLOWED_HOSTS.append(_safe_host)

if ALLOW_CLOUDFLARE_QUICK_TUNNEL and ".trycloudflare.com" not in ALLOWED_HOSTS:
    ALLOWED_HOSTS.append(".trycloudflare.com")

CSRF_TRUSTED_ORIGINS = [
    o.strip()
    for o in os.getenv(
        "CSRF_TRUSTED_ORIGINS",
        (
            "https://attendsure.app,"
            "https://www.attendsure.app,"
            "https://*.attendsure.app,"
            "https://*.attendsure.com.ph,"
            "https://*.attendsure.ph,"
            "app://attendsure,"
            "http://macasandig.attendsure.com.ph,"
            "https://macasandig.attendsure.com.ph,"
            "http://localhost,http://127.0.0.1,http://[::1],"
            "http://localhost:5173,http://127.0.0.1:5173,http://[::1]:5173,"
            "http://localhost:4173,http://127.0.0.1:4173,http://[::1]:4173,"
            "http://localhost:8081,http://127.0.0.1:8081"
        ),
    ).split(",")
    if o.strip() and o.strip() != "*"
]
if _DESKTOP_APP_ORIGIN not in CSRF_TRUSTED_ORIGINS:
    CSRF_TRUSTED_ORIGINS.append(_DESKTOP_APP_ORIGIN)
for _wildcard_origin in (
    "https://attendsure.app",
    "https://www.attendsure.app",
    "https://*.attendsure.app",
    "https://*.attendsure.com.ph",
    "https://*.attendsure.ph",
):
    if _wildcard_origin not in CSRF_TRUSTED_ORIGINS:
        CSRF_TRUSTED_ORIGINS.append(_wildcard_origin)
if ALLOW_CLOUDFLARE_QUICK_TUNNEL and "https://*.trycloudflare.com" not in CSRF_TRUSTED_ORIGINS:
    CSRF_TRUSTED_ORIGINS.append("https://*.trycloudflare.com")

INSTALLED_APPS = [
    "django.contrib.admin",
    "django.contrib.auth",
    "django.contrib.contenttypes",
    "django.contrib.sessions",
    "django.contrib.messages",
    "django.contrib.staticfiles",
    "rest_framework",
    "rest_framework_simplejwt",
    "rest_framework_simplejwt.token_blacklist",
    "corsheaders",
    "apps.accounts.apps.AccountsConfig",
    "apps.school.apps.SchoolConfig",
    "apps.students.apps.StudentsConfig",
    "apps.attendance.apps.AttendanceConfig",
    "apps.campus.apps.CampusConfig",
    "apps.reports.apps.ReportsConfig",
]

MIDDLEWARE = [
    "django.middleware.gzip.GZipMiddleware",
    "corsheaders.middleware.CorsMiddleware",
    "common.request_logger.RequestLoggerMiddleware",
    "django.middleware.security.SecurityMiddleware",
    "common.security.ApiSecurityMiddleware",
    "django.contrib.sessions.middleware.SessionMiddleware",
    "django.middleware.common.CommonMiddleware",
    "django.middleware.csrf.CsrfViewMiddleware",
    "django.contrib.auth.middleware.AuthenticationMiddleware",
    "django.contrib.messages.middleware.MessageMiddleware",
    "django.middleware.clickjacking.XFrameOptionsMiddleware",
]

ROOT_URLCONF = "config.urls"
WSGI_APPLICATION = "config.wsgi.application"
ASGI_APPLICATION = "config.asgi.application"

TEMPLATES = [
    {
        "BACKEND": "django.template.backends.django.DjangoTemplates",
        "DIRS": [BASE_DIR / "templates"],
        "APP_DIRS": True,
        "OPTIONS": {
            "context_processors": [
                "django.template.context_processors.debug",
                "django.template.context_processors.request",
                "django.contrib.auth.context_processors.auth",
                "django.contrib.messages.context_processors.messages",
            ],
        },
    },
]

DB_ENGINE = os.getenv("DB_ENGINE", "postgresql").strip().lower()
USE_POSTGRES_FOR_TESTS = os.getenv("USE_POSTGRES_FOR_TESTS", "False").strip().lower() in ("true", "1", "yes")
if "test" in sys.argv and not USE_POSTGRES_FOR_TESTS:
    DATABASES = {"default": {"ENGINE": "django.db.backends.sqlite3", "NAME": ":memory:"}}
    PASSWORD_HASHERS = ["django.contrib.auth.hashers.MD5PasswordHasher"]
elif "postgres" in DB_ENGINE or ("test" in sys.argv and USE_POSTGRES_FOR_TESTS):
    DATABASES = {
        "default": {
            "ENGINE": "django.db.backends.postgresql",
            "NAME": os.getenv("DB_NAME", "attendsure_v3_db"),
            "USER": os.getenv("DB_USER", "attendsure_admin"),
            "PASSWORD": os.getenv("DB_PASSWORD", ""),
            "HOST": os.getenv("DB_HOST", "127.0.0.1"),
            "PORT": os.getenv("DB_PORT", "5432"),
            "CONN_MAX_AGE": int(os.getenv("DB_CONN_MAX_AGE", "60")),
            "CONN_HEALTH_CHECKS": True,
            "OPTIONS": {"connect_timeout": 5},
        }
    }
    if "test" in sys.argv:
        PASSWORD_HASHERS = ["django.contrib.auth.hashers.MD5PasswordHasher"]
else:
    DATABASES = {
        "default": {
            "ENGINE": "django.db.backends.sqlite3",
            "NAME": BASE_DIR / "db.sqlite3",
            "CONN_MAX_AGE": 60,
        }
    }

def _resolve_use_redis_cache(
    raw_use_redis: str | None,
    raw_redis_url: str | None,
    *,
    is_testing: bool = False,
) -> bool:
    if is_testing:
        return False
    if raw_use_redis is not None and raw_use_redis.strip() != "":
        return raw_use_redis.strip().lower() in ("true", "1", "yes")
    return bool((raw_redis_url or "").strip())


_RAW_REDIS_URL = os.getenv("REDIS_URL", "").strip()
REDIS_URL = _RAW_REDIS_URL or "redis://127.0.0.1:6379/0"
USE_REDIS_CACHE = _resolve_use_redis_cache(
    os.getenv("USE_REDIS_CACHE"),
    _RAW_REDIS_URL,
    is_testing="test" in sys.argv,
)

if USE_REDIS_CACHE:
    CACHES = {
        "default": {
            "BACKEND": "django_redis.cache.RedisCache",
            "LOCATION": REDIS_URL,
            "OPTIONS": {
                "CLIENT_CLASS": "django_redis.client.DefaultClient",
                "IGNORE_EXCEPTIONS": True,
            },
        }
    }
else:
    CACHES = {
        "default": {
            "BACKEND": "django.core.cache.backends.locmem.LocMemCache",
            "LOCATION": "attendsure-local-cache",
            "OPTIONS": {
                "MAX_ENTRIES": 5000,
            },
        }
    }

CELERY_BROKER_URL = REDIS_URL
CELERY_RESULT_BACKEND = REDIS_URL
CELERY_TIMEZONE = "Asia/Manila"
CELERY_TASK_ALWAYS_EAGER = os.getenv("CELERY_EAGER", str(DEBUG)).lower() in ("true", "1", "yes")

REST_FRAMEWORK = {
    "DEFAULT_AUTHENTICATION_CLASSES": [
        "common.auth.RevocationAwareJWTAuthentication",
        "rest_framework.authentication.SessionAuthentication",
    ],
    "DEFAULT_PERMISSION_CLASSES": [
        "rest_framework.permissions.IsAuthenticated",
    ],
    "DEFAULT_PAGINATION_CLASS": "common.pagination.StandardPagination",
    "EXCEPTION_HANDLER": "common.exceptions.custom_exception_handler",
    "DEFAULT_THROTTLE_CLASSES": [
        "common.auth.TrustedAnonRateThrottle",
        "rest_framework.throttling.UserRateThrottle",
    ],
    "DEFAULT_THROTTLE_RATES": {
        "anon": "60/minute",
        "login": "10/minute",
        "login_ip": "120/minute",
        "token_refresh": "300/minute",
        "public_read": "300/minute",
        "user": "600/minute",
        "scan_ping": "240/minute",
        "qr_scan": "240/minute",
        "offline_sync": "120/minute",
        "gps_ping": "120/minute",
    },
}
if not DEBUG:
    REST_FRAMEWORK["DEFAULT_RENDERER_CLASSES"] = [
        "rest_framework.renderers.JSONRenderer",
    ]

SIMPLE_JWT = {
    "ACCESS_TOKEN_LIFETIME": timedelta(minutes=30),
    "REFRESH_TOKEN_LIFETIME": timedelta(days=30),
    "ROTATE_REFRESH_TOKENS": True,
    "BLACKLIST_AFTER_ROTATION": True,
}

CORS_ALLOW_ALL_ORIGINS = False
CORS_ALLOW_CREDENTIALS = True
CORS_ALLOW_HEADERS = [
    *_DEFAULT_CORS_HEADERS,
    "x-device-id",
    "x-client-platform",
]
CORS_EXPOSE_HEADERS = ["Content-Disposition", "X-Server-Time-Ms", "Date"]
_DEFAULT_CORS_ORIGINS = (
    "app://attendsure,"
    "https://attendsure.app,"
    "https://www.attendsure.app,"
    "http://macasandig.attendsure.com.ph,"
    "https://macasandig.attendsure.com.ph,"
    "http://localhost,"
    "http://127.0.0.1,"
    "http://[::1],"
    "http://localhost:5173,"
    "http://127.0.0.1:5173,"
    "http://[::1]:5173,"
    "http://localhost:5174,"
    "http://127.0.0.1:5174,"
    "http://localhost:4173,"
    "http://127.0.0.1:4173,"
    "http://localhost:8081,"
    "http://127.0.0.1:8081,"
    "http://localhost:19006,"
    "http://127.0.0.1:19006"
)
CORS_ALLOWED_ORIGINS = [
    o.strip()
    for o in os.getenv("CORS_ALLOWED_ORIGINS", _DEFAULT_CORS_ORIGINS).split(",")
    if o.strip() and o.strip() != "*"
]
if _DESKTOP_APP_ORIGIN not in CORS_ALLOWED_ORIGINS:
    CORS_ALLOWED_ORIGINS.append(_DESKTOP_APP_ORIGIN)

CORS_ALLOWED_ORIGIN_REGEXES = [
    r"^https://([a-z0-9-]+\.)?attendsure\.app$",
    r"^https://([a-z0-9-]+\.)?attendsure(\.com)?\.ph$",
]

if ALLOW_CLOUDFLARE_QUICK_TUNNEL:
    CORS_ALLOWED_ORIGIN_REGEXES.append(r"^https://[a-z0-9-]+\.trycloudflare\.com$")

# Automatically register any explicit Cloudflare Tunnel / Public Base URLs
_explicit_public_urls = [
    os.getenv("CLOUDFLARE_TUNNEL_URL", ""),
    os.getenv("PUBLIC_BASE_URL", ""),
    *os.getenv("EXTRA_PUBLIC_ORIGINS", "").split(","),
]
for _raw_pub in _explicit_public_urls:
    _clean_pub = _raw_pub.strip().rstrip("/")
    if not _clean_pub or _clean_pub == "*":
        continue
    if "://" not in _clean_pub:
        _clean_pub = f"https://{_clean_pub}"
    _parsed_pub = urlparse(_clean_pub)
    if _parsed_pub.scheme in ("http", "https") and _parsed_pub.hostname:
        _pub_host = _parsed_pub.hostname.lower()
        _pub_origin = f"{_parsed_pub.scheme}://{_parsed_pub.netloc}"
        if _pub_host != "*" and _pub_host not in ALLOWED_HOSTS:
            ALLOWED_HOSTS.append(_pub_host)
        if _pub_origin not in CORS_ALLOWED_ORIGINS:
            CORS_ALLOWED_ORIGINS.append(_pub_origin)
        if _pub_origin not in CSRF_TRUSTED_ORIGINS:
            CSRF_TRUSTED_ORIGINS.append(_pub_origin)

if DEBUG or ALLOW_LOCAL_LAN_ACCESS:
    # Allow local & school Wi-Fi LAN origins (Windows, macOS, Linux, Android, iOS) alongside Cloudflare HTTPS
    for _lan_regex in (
        r"^http://localhost(:\d+)?$",
        r"^http://127\.0\.0\.1(:\d+)?$",
        r"^http://\[::1\](:\d+)?$",
        r"^http://macasandig\.attendsure\.com\.ph(:\d+)?$",
        r"^http://[a-z0-9-]+(\.[a-z0-9-]+)*\.(local|lan|localdomain)(:\d+)?$",
        r"^http://(192\.168\.\d{1,3}\.\d{1,3}|10\.\d{1,3}\.\d{1,3}\.\d{1,3}|172\.(1[6-9]|2\d|3[0-1])\.\d{1,3}\.\d{1,3})(:\d+)?$",
    ):
        if _lan_regex not in CORS_ALLOWED_ORIGIN_REGEXES:
            CORS_ALLOWED_ORIGIN_REGEXES.append(_lan_regex)
    _local_csrf_hosts = ["localhost", "127.0.0.1", "[::1]", "macasandig.attendsure.com.ph", *_DETECTED_LAN_IPS]
    _local_csrf_ports = (3000, 4173, 5173, 5174, 5175, 8000, 8080, 8081, 19006)
    for _local_host in _local_csrf_hosts:
        _local_origins = [f"http://{_local_host}"] + [
            f"http://{_local_host}:{_port}" for _port in _local_csrf_ports
        ]
        for _origin in _local_origins:
            if _origin not in CORS_ALLOWED_ORIGINS:
                CORS_ALLOWED_ORIGINS.append(_origin)
            if _origin not in CSRF_TRUSTED_ORIGINS:
                CSRF_TRUSTED_ORIGINS.append(_origin)

_USE_STDOUT_LOGS = (
    os.getenv("ATTENDSURE_STDOUT_LOGS", "").strip().lower() in ("true", "1", "yes")
    or "gunicorn" in " ".join(sys.argv).lower()
)

LOGGING = {
    "version": 1,
    "disable_existing_loggers": False,
    "formatters": {
        "standard": {
            "format": "[{asctime}] [{levelname}] [{name}] {message}",
            "style": "{",
            "datefmt": "%Y-%m-%d %I:%M:%S %p",
        },
    },
    "handlers": {
        "console": {
            "level": "WARNING",
            "class": "logging.StreamHandler",
            "formatter": "standard",
        },
        "system_file": (
            {
                "level": "INFO",
                "class": "logging.StreamHandler",
                "formatter": "standard",
            }
            if _USE_STDOUT_LOGS
            else {
                "level": "INFO",
                "class": "common.logging_handlers.SafeRotatingFileHandler",
                "filename": LOGS_DIR / "attendsure_system.log",
                "maxBytes": 10 * 1024 * 1024,
                "backupCount": 5,
                "formatter": "standard",
                "encoding": "utf-8",
                "delay": True,
            }
        ),
        "security_file": (
            {
                "level": "WARNING",
                "class": "logging.StreamHandler",
                "formatter": "standard",
            }
            if _USE_STDOUT_LOGS
            else {
                "level": "WARNING",
                "class": "common.logging_handlers.SafeRotatingFileHandler",
                "filename": LOGS_DIR / "security_audit.log",
                "maxBytes": 10 * 1024 * 1024,
                "backupCount": 10,
                "formatter": "standard",
                "encoding": "utf-8",
                "delay": True,
            }
        ),
    },
    "loggers": {
        "django.server": {
            "handlers": ["console"],
            "level": "ERROR",
            "propagate": False,
        },
        "django.request": {
            "handlers": ["system_file"],
            "level": "ERROR",
            "propagate": False,
        },
        "attendsure.security": {
            "handlers": ["security_file"],
            "level": "WARNING",
            "propagate": False,
        },
    },
}

LANGUAGE_CODE = "en-us"
TIME_ZONE = "Asia/Manila"
USE_I18N = True
USE_TZ = True

AUTH_PASSWORD_VALIDATORS = [
    {"NAME": "django.contrib.auth.password_validation.UserAttributeSimilarityValidator"},
    {
        "NAME": "django.contrib.auth.password_validation.MinimumLengthValidator",
        "OPTIONS": {"min_length": 8},
    },
    {"NAME": "django.contrib.auth.password_validation.CommonPasswordValidator"},
    {"NAME": "django.contrib.auth.password_validation.NumericPasswordValidator"},
]

STATIC_URL = "/static/"
STATIC_ROOT = BASE_DIR / "staticfiles"
MEDIA_URL = "/media/"
MEDIA_ROOT = BASE_DIR / "media"
MEDIA_SIGNED_URL_TTL_SECONDS = int(os.getenv("MEDIA_SIGNED_URL_TTL_SECONDS", "43200"))
USE_NGINX_X_ACCEL_REDIRECT = os.getenv("USE_NGINX_X_ACCEL_REDIRECT", "False").strip().lower() in (
    "true",
    "1",
    "yes",
)

DATA_UPLOAD_MAX_MEMORY_SIZE = 5 * 1024 * 1024
FILE_UPLOAD_MAX_MEMORY_SIZE = 2 * 1024 * 1024
DEFAULT_AUTO_FIELD = "django.db.models.BigAutoField"
X_FRAME_OPTIONS = "DENY"
SECURE_CONTENT_TYPE_NOSNIFF = True
SECURE_REFERRER_POLICY = "strict-origin-when-cross-origin"
SESSION_COOKIE_HTTPONLY = True
SESSION_COOKIE_SAMESITE = "Lax"
CSRF_COOKIE_SAMESITE = "Lax"
SECURE_PROXY_SSL_HEADER = ("HTTP_X_FORWARDED_PROTO", "https")
USE_X_FORWARDED_HOST = True

ENABLE_HTTPS_STRICT = os.getenv("ENABLE_HTTPS_STRICT", "False").strip().lower() in ("true", "1", "yes")
if ENABLE_HTTPS_STRICT and not DEBUG:
    SECURE_SSL_REDIRECT = True
    SESSION_COOKIE_SECURE = True
    CSRF_COOKIE_SECURE = True
    SECURE_HSTS_SECONDS = 31536000
    SECURE_HSTS_INCLUDE_SUBDOMAINS = True
    SECURE_HSTS_PRELOAD = True

REQUIRE_GPS_FOR_QR_SCAN = os.getenv("REQUIRE_GPS_FOR_QR_SCAN", "False").strip().lower() in ("true", "1", "yes")
ENABLE_JUDGE_DEMO = os.getenv("ENABLE_JUDGE_DEMO", "False").strip().lower() in ("true", "1", "yes")
ENABLE_LEGACY_API_ROUTES = os.getenv("ENABLE_LEGACY_API_ROUTES", "False").strip().lower() in ("true", "1", "yes")
ONBOARDING_CURRENT_VERSION = int(os.getenv("ONBOARDING_CURRENT_VERSION", "1"))
