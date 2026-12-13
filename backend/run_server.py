# AttendSure Backend - Cross-OS Native Production Server Runner (Windows, macOS, Linux — Uvicorn + a2wsgi)
# File: D:\AttendSure\backend\run_server.py

import atexit
import logging
from common.logging_handlers import SafeRotatingFileHandler
import os
from pathlib import Path
import socket
import sys
import time


BASE_DIR = Path(__file__).resolve().parent
LOGS_DIR = BASE_DIR / "logs"
LOGS_DIR.mkdir(exist_ok=True)
PID_FILE = LOGS_DIR / "backend_server.pid"
LOG_FILE = LOGS_DIR / "backend_server.log"


def _ensure_safe_stdio() -> None:
    """Prevent crashes when running silently under pythonw.exe (where stdout/stderr are None)."""
    if sys.stdout is None:
        sys.stdout = open(os.devnull, "w", encoding="utf-8")
    if sys.stderr is None:
        sys.stderr = open(os.devnull, "w", encoding="utf-8")


def _configure_logger() -> logging.Logger:
    logger = logging.getLogger("attendsure.server")
    logger.setLevel(logging.INFO)
    logger.handlers.clear()

    formatter = logging.Formatter(
        fmt="[{asctime}] [{levelname}] {message}",
        datefmt="%Y-%m-%d %I:%M:%S %p",
        style="{",
    )

    file_handler = SafeRotatingFileHandler(
        LOG_FILE,
        maxBytes=5 * 1024 * 1024,
        backupCount=3,
        encoding="utf-8",
        delay=True,
    )
    file_handler.setFormatter(formatter)
    logger.addHandler(file_handler)

    if sys.stdout is not None and getattr(sys.stdout, "name", "") != os.devnull:
        console_handler = logging.StreamHandler(sys.stdout)
        console_handler.setFormatter(formatter)
        logger.addHandler(console_handler)

    # Route uvicorn error logs into the same rotating log file
    for uv_name in ("uvicorn", "uvicorn.error"):
        uv_logger = logging.getLogger(uv_name)
        uv_logger.setLevel(logging.WARNING)
        uv_logger.handlers.clear()
        uv_logger.addHandler(file_handler)
        uv_logger.propagate = False

    return logger


def _is_port_listening(port: int) -> bool:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as sock:
        sock.settimeout(1.0)
        return sock.connect_ex(("127.0.0.1", port)) == 0


def _write_pid_file() -> None:
    try:
        PID_FILE.write_text(str(os.getpid()), encoding="utf-8")
    except OSError:
        pass


def _cleanup_pid_file() -> None:
    try:
        if PID_FILE.exists() and PID_FILE.read_text(encoding="utf-8").strip() == str(os.getpid()):
            PID_FILE.unlink(missing_ok=True)
    except OSError:
        pass


def _wait_for_database(logger: logging.Logger, timeout_seconds: int = 30) -> None:
    """Wait briefly for PostgreSQL to finish starting when Windows boots."""
    from django.db import connections

    deadline = time.monotonic() + timeout_seconds
    attempt = 0
    try:
        while True:
            attempt += 1
            try:
                with connections["default"].cursor() as cursor:
                    cursor.execute("SELECT 1;")
                    cursor.fetchone()
                logger.info("Connected to PostgreSQL database (attempt %d).", attempt)
                return
            except Exception as exc:
                if time.monotonic() >= deadline:
                    logger.warning(
                        "Database did not respond within %ds (%s); starting web server anyway.",
                        timeout_seconds,
                        exc,
                    )
                    return
                logger.info("Waiting for PostgreSQL to start (attempt %d)...", attempt)
                time.sleep(2)
    finally:
        connections.close_all()


def main() -> int:
    _ensure_safe_stdio()
    os.chdir(BASE_DIR)
    if str(BASE_DIR) not in sys.path:
        sys.path.insert(0, str(BASE_DIR))

    # Avoid stdout console request printing overhead when running headless under pythonw.exe
    os.environ.setdefault("ATTENDSURE_QUIET_LOGGER", "1")
    os.environ.setdefault("DJANGO_SETTINGS_MODULE", "config.settings")

    logger = _configure_logger()

    from dotenv import load_dotenv

    load_dotenv(BASE_DIR / ".env")

    host = os.getenv("BACKEND_HOST", "0.0.0.0").strip() or "0.0.0.0"
    port = int(os.getenv("BACKEND_PORT", "8000"))
    workers = max(12, int(os.getenv("BACKEND_THREADS", "32")))

    if _is_port_listening(port):
        logger.info("AttendSure backend is already listening on port %d. Skipping duplicate start.", port)
        return 0

    try:
        from a2wsgi import WSGIMiddleware
        from config.wsgi import application
        import uvicorn
    except Exception as exc:
        logger.exception("Could not load Django WSGI application or Uvicorn: %s", exc)
        return 1

    _wait_for_database(logger, timeout_seconds=30)
    _write_pid_file()
    atexit.register(_cleanup_pid_file)

    asgi_app = WSGIMiddleware(application, workers=workers)

    logger.info(
        "Starting AttendSure backend server with Uvicorn + a2wsgi on %s:%d (%d worker threads, PID %d).",
        host,
        port,
        workers,
        os.getpid(),
    )

    forwarded_ips = [
        ip.strip()
        for ip in os.getenv("TRUSTED_PROXY_IPS", "127.0.0.1,::1").split(",")
        if ip.strip()
    ]

    try:
        uvicorn.run(
            asgi_app,
            host=host,
            port=port,
            log_config=None,
            access_log=False,
            proxy_headers=True,
            forwarded_allow_ips=forwarded_ips or ["127.0.0.1", "::1"],
            timeout_keep_alive=5,
            limit_concurrency=512,
            backlog=2048,
            server_header=False,
            headers=[("Server", "AttendSure")],
            lifespan="off",
        )
    except Exception as exc:
        logger.exception("AttendSure backend server stopped unexpectedly: %s", exc)
        return 1

    logger.info("AttendSure backend server stopped cleanly.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
