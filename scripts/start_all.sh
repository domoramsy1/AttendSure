#!/usr/bin/env bash
# AttendSure: Geofencing System for Attendance and Loafing Monitoring
# Cross-Platform Native Launcher for macOS & Linux (Zero Docker)
# File: D:\AttendSure\scripts\start_all.sh
#
# Usage:
#   ./scripts/start_all.sh                  # Local LAN (Django :8000 + Vite Web :5173)
#   ./scripts/start_all.sh --cloudflare     # Local LAN + Cloudflare Quick Tunnel HTTPS

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PROJECT_ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"
START_TUNNEL=0

for arg in "$@"; do
  if [[ "$arg" == "--cloudflare" ]]; then
    START_TUNNEL=1
  fi
done

PYTHON_BIN="$PROJECT_ROOT/backend/venv/bin/python"
if [[ ! -x "$PYTHON_BIN" ]]; then
  PYTHON_BIN="$(command -v python3 || command -v python)"
fi

echo "===================================================================="
echo "  AttendSure: Geofencing System for Attendance and Loafing Monitoring"
echo "  Native macOS / Linux Server Launcher (No Docker)"
echo "===================================================================="

echo "[1/2] Starting Django API Server on 0.0.0.0:8000..."
(
  cd "$PROJECT_ROOT/backend"
  ALLOW_CLOUDFLARE_QUICK_TUNNEL=True "$PYTHON_BIN" manage.py runserver 0.0.0.0:8000
) &
BACKEND_PID=$!

echo "[2/2] Starting React + Vite Web Portal on 0.0.0.0:5173..."
(
  cd "$PROJECT_ROOT/web"
  npm run dev -- --host 0.0.0.0 --port 5173
) &
WEB_PID=$!

cleanup() {
  echo ""
  echo "Stopping AttendSure services..."
  kill "$BACKEND_PID" "$WEB_PID" >/dev/null 2>&1 || true
}
trap cleanup EXIT INT TERM

if [[ "$START_TUNNEL" -eq 1 ]]; then
  sleep 3
  "$SCRIPT_DIR/start_cloudflare_tunnel.sh" --target-url "http://127.0.0.1:5173" --sync-mobile-env
else
  echo ""
  echo "  AttendSure is running locally (No Docker):"
  echo "    Web Portal : http://localhost:5173"
  echo "    Django API : http://localhost:8000/api/v1/"
  echo "  Tip: Run with --cloudflare to open remote HTTPS access for all OSes."
  echo "  Press Ctrl+C to stop."
  wait
fi
