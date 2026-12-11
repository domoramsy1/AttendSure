#!/usr/bin/env bash
# AttendSure: Geofencing System for Attendance and Loafing Monitoring
# Cross-Platform Native Launcher for macOS & Linux (Local Network + Cloudflare Tunnel)
# File: scripts/start_all.sh
#
# Usage:
#   ./scripts/start_all.sh                                 # Local School Wi-Fi (Django :8000 + Vite Web :5173)
#   ./scripts/start_all.sh --cloudflare                    # Local LAN + Cloudflare Quick Tunnel HTTPS
#   ./scripts/start_all.sh --cloudflare --sync-mobile-env  # Also sync mobile/.env & endpoints.json
#   ./scripts/start_all.sh --cloudflare --token "<TOKEN>" --public-url "https://macasandig.attendsure.com.ph"
#   ./scripts/start_all.sh --cloudflare --with-mobile      # Also starts Expo Mobile dev server

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PROJECT_ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"
START_TUNNEL=0
SYNC_MOBILE_ENV=0
WITH_MOBILE=0
TUNNEL_TOKEN="${CLOUDFLARE_TUNNEL_TOKEN:-}"
TUNNEL_CONFIG=""
PUBLIC_URL=""

while [[ $# -gt 0 ]]; do
  case "$1" in
    --local) START_TUNNEL=0; shift ;;
    --cloudflare|--remote) START_TUNNEL=1; shift ;;
    --sync-mobile-env) SYNC_MOBILE_ENV=1; shift ;;
    --with-mobile) WITH_MOBILE=1; shift ;;
    --token) TUNNEL_TOKEN="$2"; START_TUNNEL=1; shift 2 ;;
    --config) TUNNEL_CONFIG="$2"; START_TUNNEL=1; shift 2 ;;
    --public-url) PUBLIC_URL="$2"; shift 2 ;;
    *) echo "Unknown option: $1" >&2; exit 1 ;;
  esac
done

PYTHON_BIN="$PROJECT_ROOT/backend/venv/bin/python"
if [[ ! -x "$PYTHON_BIN" ]]; then
  PYTHON_BIN="$PROJECT_ROOT/backend/.venv/bin/python"
fi
if [[ ! -x "$PYTHON_BIN" ]]; then
  PYTHON_BIN="$(command -v python3 || command -v python)"
fi

detect_lan_ip() {
  local detected=""
  if command -v ip >/dev/null 2>&1; then
    detected="$(ip route get 1.1.1.1 2>/dev/null | awk '{for(i=1;i<=NF;i++) if($i=="src") {print $(i+1); exit}}' || true)"
  fi
  if [[ -z "$detected" ]] && command -v hostname >/dev/null 2>&1; then
    detected="$(hostname -I 2>/dev/null | awk '{for(i=1;i<=NF;i++) if($i ~ /^(192\.168\.|10\.|172\.(1[6-9]|2[0-9]|3[0-1])\.)/) {print $i; exit}}' || true)"
  fi
  if [[ -z "$detected" ]] && command -v ipconfig >/dev/null 2>&1; then
    for iface in en0 en1 en2 en3; do
      detected="$(ipconfig getifaddr "$iface" 2>/dev/null || true)"
      [[ -n "$detected" ]] && break
    done
  fi
  echo "${detected:-127.0.0.1}"
}

LAN_IP="$(detect_lan_ip)"
MODE_LABEL="$( [[ "$START_TUNNEL" -eq 1 ]] && echo 'CLOUDFLARE + LOCAL LAN' || echo 'LOCAL LAN ONLY' )"

echo "===================================================================="
echo "  AttendSure: Geofencing System for Attendance and Loafing Monitoring"
echo "  Native macOS / Linux Launcher ($MODE_LABEL)"
echo "===================================================================="
echo "  Python  : $PYTHON_BIN"
echo "  LAN IP  : $LAN_IP"

echo "[1/3] Starting Django API Server on 0.0.0.0:8000..."
(
  cd "$PROJECT_ROOT/backend"
  export ALLOW_LOCAL_LAN_ACCESS=True
  if [[ "$START_TUNNEL" -eq 1 ]]; then
    export TRUST_CLOUDFLARE_HEADERS=True
    export ALLOW_CLOUDFLARE_QUICK_TUNNEL=True
    if [[ -n "$PUBLIC_URL" ]]; then
      export CLOUDFLARE_TUNNEL_URL="$PUBLIC_URL"
    fi
  fi
  "$PYTHON_BIN" manage.py runserver 0.0.0.0:8000
) &
BACKEND_PID=$!

echo "[2/3] Starting React + Vite Web Portal on 0.0.0.0:5173..."
(
  cd "$PROJECT_ROOT/web"
  if [[ -n "$PUBLIC_URL" ]]; then
    export CLOUDFLARE_TUNNEL_URL="$PUBLIC_URL"
  fi
  npm run dev -- --host 0.0.0.0 --port 5173
) &
WEB_PID=$!

MOBILE_PID=""
if [[ "$WITH_MOBILE" -eq 1 && -f "$PROJECT_ROOT/mobile/package.json" ]]; then
  echo "[*] Starting Expo Mobile Dev Server..."
  (
    cd "$PROJECT_ROOT/mobile"
    npx expo start
  ) &
  MOBILE_PID=$!
fi

cleanup() {
  echo ""
  echo "Stopping AttendSure services..."
  kill "$BACKEND_PID" "$WEB_PID" ${MOBILE_PID:+"$MOBILE_PID"} >/dev/null 2>&1 || true
}
trap cleanup EXIT INT TERM

if [[ "$START_TUNNEL" -eq 1 ]]; then
  echo "[3/3] Starting Cloudflare Tunnel (Unified Web Portal + /api/v1/ + /media/)..."
  sleep 3
  TUNNEL_ARGS=(--target-url "http://127.0.0.1:5173")
  [[ -n "$TUNNEL_TOKEN" ]] && TUNNEL_ARGS+=(--token "$TUNNEL_TOKEN")
  [[ -n "$TUNNEL_CONFIG" ]] && TUNNEL_ARGS+=(--config "$TUNNEL_CONFIG")
  [[ -n "$PUBLIC_URL" ]] && TUNNEL_ARGS+=(--public-url "$PUBLIC_URL")
  [[ "$SYNC_MOBILE_ENV" -eq 1 ]] && TUNNEL_ARGS+=(--sync-mobile-env)
  "$SCRIPT_DIR/start_cloudflare_tunnel.sh" "${TUNNEL_ARGS[@]}"
else
  echo ""
  echo "  AttendSure is running on Local School Network (LAN):"
  echo "    This PC Web Portal : http://localhost:5173"
  echo "    School Wi-Fi Web   : http://${LAN_IP}:5173"
  echo "    School Wi-Fi API   : http://${LAN_IP}:8000"
  echo "  Tip: Run with --cloudflare to open remote HTTPS access for all OSes."
  echo "  Press Ctrl+C to stop."
  wait
fi
