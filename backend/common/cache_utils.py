# AttendSure Backend - Common Response Cache & Single-Flight Helpers
# File: D:\AttendSure\backend\common\cache_utils.py

import hashlib
import logging
import os
import sys
import threading
from typing import Callable, TypeVar

from django.conf import settings
from django.core import checks
from django.core.cache import cache
from django.db import connection, transaction

T = TypeVar("T")

_LOCK_STRIPES = [threading.RLock() for _ in range(256)]
_LOCAL_CACHE_STATE = threading.local()
_SECURITY_LOGGER = logging.getLogger("attendsure.security")
_STARTUP_CACHE_WARNING_EMITTED = False


def is_response_cache_enabled() -> bool:
    """Skip short-TTL response caching during manage.py test runs that mutate ORM rows directly."""
    return "test" not in sys.argv


def _version_cache_key(namespace: str) -> str:
    return f"attendsure:ver:{namespace}"


def get_cache_version(namespace: str) -> int:
    if not is_response_cache_enabled():
        return 0
    key = _version_cache_key(namespace)
    val = cache.get(key)
    if isinstance(val, int) and val > 0:
        return val
    cache.add(key, 1, timeout=None)
    val = cache.get(key)
    return val if isinstance(val, int) and val > 0 else 1


def _apply_bump_cache_version(namespaces: tuple[str, ...]) -> None:
    for ns in namespaces:
        if ns == "school":
            cache.delete("school:metadata:raw")
        elif ns == "campus":
            cache.delete("campus:active_boundary")
        key = _version_cache_key(ns)
        try:
            cache.incr(key)
        except ValueError:
            # Key does not exist yet: seed atomically at 1, then increment to 2+.
            cache.add(key, 1, timeout=None)
            try:
                cache.incr(key)
            except (ValueError, TypeError):
                cache.set(key, 2, timeout=None)
        except TypeError:
            # Existing value was not an integer; reset cleanly to a bumped version.
            cache.set(key, 2, timeout=None)


def bump_cache_version(*namespaces: str) -> None:
    """
    Atomically invalidates versioned read caches across one or more namespaces.
    Uses cache.incr() + cache.add(..., 1) so multiple worker processes sharing Redis
    cannot overwrite each other's cache versions. Defers via transaction.on_commit()
    when called inside an atomic block in production so concurrent readers never cache
    uncommitted rows under the new version key.
    """
    clean_ns = tuple(ns for ns in namespaces if ns)
    if not clean_ns:
        return
    if is_response_cache_enabled() and connection.in_atomic_block and "test" not in sys.argv:
        transaction.on_commit(lambda ns=clean_ns: _apply_bump_cache_version(ns))
        return
    _apply_bump_cache_version(clean_ns)


def delete_cache_keys_after_commit(*keys: str) -> None:
    """Deletes direct cache keys immediately or after the active DB transaction commits."""
    clean_keys = [k for k in keys if k]
    if not clean_keys:
        return
    if is_response_cache_enabled() and connection.in_atomic_block and "test" not in sys.argv:
        transaction.on_commit(lambda ks=clean_keys: cache.delete_many(ks))
        return
    cache.delete_many(clean_keys)


def is_using_local_memory_cache() -> bool:
    """Returns True when Django's default cache is process-local (not shared across workers)."""
    default_cache = (getattr(settings, "CACHES", None) or {}).get("default", {})
    backend = str(default_cache.get("BACKEND", "")).lower()
    return "locmem" in backend or "dummy" in backend


def is_multi_worker_environment() -> bool:
    """Detects common multi-worker process environment variables."""
    for env_name in ("WEB_CONCURRENCY", "GUNICORN_WORKERS", "UVICORN_WORKERS", "WORKERS"):
        raw = os.getenv(env_name, "").strip()
        if raw.isdigit() and int(raw) > 1:
            return True
    return False


def evaluate_shared_cache_warnings(*, ignore_test_argv: bool = False) -> list[checks.Warning]:
    """
    Checks whether production or multi-worker deployments are accidentally running
    on process-local LocMemCache instead of shared Redis.
    """
    if not ignore_test_argv and "test" in sys.argv:
        return []
    if is_using_local_memory_cache() and (
        not getattr(settings, "DEBUG", False) or is_multi_worker_environment()
    ):
        return [
            checks.Warning(
                "AttendSure is running with process-local memory cache (LocMemCache) in production or multi-worker mode.",
                hint=(
                    "Enable shared Redis cache by setting USE_REDIS_CACHE=True and a reachable REDIS_URL "
                    "in backend/.env. Process-local cache does not share login rate limits, teacher check-in "
                    "challenges, replay checks, GPS jump wait states, or cache version updates across workers."
                ),
                id="attendsure.W001",
            )
        ]
    return []


@checks.register(checks.Tags.caches)
def check_shared_cache_config(app_configs=None, **kwargs):
    return evaluate_shared_cache_warnings(ignore_test_argv=False)


def warn_if_local_cache_in_production() -> bool:
    """Logs a single clear startup warning when production/multi-worker runs without shared Redis."""
    global _STARTUP_CACHE_WARNING_EMITTED
    if _STARTUP_CACHE_WARNING_EMITTED:
        return False
    warnings = evaluate_shared_cache_warnings(ignore_test_argv=False)
    if not warnings:
        return False
    _STARTUP_CACHE_WARNING_EMITTED = True
    warning = warnings[0]
    _SECURITY_LOGGER.warning("%s %s", warning.msg, warning.hint)
    return True


def request_cache_host(request) -> str:
    """Separates cached absolute media URLs by scheme and host (LAN vs HTTPS tunnel)."""
    if not request:
        return "none"
    try:
        scheme = "https" if request.is_secure() else "http"
        host = str(request.get_host() or "none")
        return f"{scheme}:{host}"
    except Exception:
        return "none"


def _stripe_for_key(cache_key: str) -> threading.RLock:
    digest = hashlib.blake2b(cache_key.encode("utf-8"), digest_size=2).digest()
    return _LOCK_STRIPES[int.from_bytes(digest, "big") % len(_LOCK_STRIPES)]


def get_or_compute_cached(
    cache_key: str,
    compute_fn: Callable[[], T],
    *,
    timeout: int = 15,
    bypass: bool = False,
) -> T:
    """
    Thread-safe single-flight cache lookup.
    Prevents concurrent duplicate polling requests from stampeding PostgreSQL or the Python GIL,
    while safely avoiding lock-stripe self-deadlocks or AB-BA deadlocks on nested cache calls.
    """
    if not is_response_cache_enabled():
        return compute_fn()

    if not bypass:
        hit = cache.get(cache_key)
        if hit is not None:
            return hit

    depth = getattr(_LOCAL_CACHE_STATE, "depth", 0)
    if depth > 0:
        # Already inside an outer single-flight lock on this thread: skip acquiring a second
        # stripe lock so nested cache computations can never self-deadlock or AB-BA deadlock.
        value = compute_fn()
        cache.set(cache_key, value, timeout=timeout)
        return value

    lock = _stripe_for_key(cache_key)
    with lock:
        if not bypass:
            hit = cache.get(cache_key)
            if hit is not None:
                return hit
        _LOCAL_CACHE_STATE.depth = depth + 1
        try:
            value = compute_fn()
        finally:
            _LOCAL_CACHE_STATE.depth = depth
        cache.set(cache_key, value, timeout=timeout)
        return value
