#!/usr/bin/env bash
# AttendSure: Geofencing System for Attendance and Loafing Monitoring
# Cross-Platform Cloudflare Tunnel Launcher (macOS & Linux — Zero Docker)
# File: D:\AttendSure\scripts\start_cloudflare_tunnel.sh
#
# Usage:
#   ./scripts/start_cloudflare_tunnel.sh                           # Zero-account Quick Tunnel
#   ./scripts/start_cloudflare_tunnel.sh --sync-mobile-env         # Quick Tunnel + sync mobile/.env
#   ./scripts/start_cloudflare_tunnel.sh --token "<CF_TOKEN>"      # Permanent Named Tunnel (Dashboard Token)
#   ./scripts/start_cloudflare_tunnel.sh --config ~/.cloudflared/config.yml

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PROJECT_ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"
LOGS_DIR="$PROJECT_ROOT/backend/logs"
mkdir -p "$LOGS_DIR"

URL_FILE="$LOGS_DIR/cloudflare_tunnel_url.txt"
ERR_LOG="$LOGS_DIR/cloudflare_tunnel.err.log"
OUT_LOG="$LOGS_DIR/cloudflare_tunnel.out.log"

TARGET_URL=""
API_ONLY=0
TOKEN="${CLOUDFLARE_TUNNEL_TOKEN:-}"
CONFIG_PATH=""
SYNC_MOBILE_ENV=0

while [[ $# -gt 0 ]]; do
  case "$1" in
    --target-url) TARGET_URL="$2"; shift 2 ;;
    --api-only) API_ONLY=1; shift ;;
    --token) TOKEN="$2"; shift 2 ;;
    --config) CONFIG_PATH="$2"; shift 2 ;;
    --sync-mobile-env) SYNC_MOBILE_ENV=1; shift ;;
    *) echo "Unknown option: $1" >&2; exit 1 ;;
  esac
done

if ! command -v cloudflared >/dev/null 2>&1; then
  echo "[ERROR] cloudflared was not found on this computer." >&2
  echo "  macOS : brew install cloudflared" >&2
  echo "  Linux : https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/downloads/" >&2
  exit 1
fi

detect_lan_ip() {
  if command -v ip >/dev/null 2>&1; then
    ip route get 1.1.1.1 2>/dev/null | awk '{for(i=1;i<=NF;i++) if($i=="src") {print $(i+1); exit}}' && return
  fi
  if command -v ipconfig >/dev/null 2>&1; then
    ipconfig getifaddr en0 2>/dev/null || ipconfig getifaddr en1 2>/dev/null || true
    return
  fi
  echo "127.0.0.1"
}

port_open() {
  local port="$1"
  if command -v nc >/dev/null 2>&1; then
    nc -z 127.0.0.1 "$port" >/dev/null 2>&1
    return $?
  fi
  (echo >"/dev/tcp/127.0.0.1/$port") >/dev/null 2>&1
}

LAN_IP="$(detect_lan_ip)"
LAN_IP="${LAN_IP:-127.0.0.1}"

rm -f "$URL_FILE" "$ERR_LOG" "$OUT_LOG"

echo ""
echo "===================================================================="
echo "  AttendSure: Geofencing System for Attendance and Loafing Monitoring"
echo "  Cloudflare Tunnel + Local LAN Bridge (macOS / Linux)"
echo "===================================================================="

if [[ -n "$TOKEN" ]]; then
  echo "  Tunnel Mode : Permanent Named Tunnel (Dashboard Token)"
  exec cloudflared tunnel --no-autoupdate run --token "$TOKEN"
fi

if [[ -n "$CONFIG_PATH" ]]; then
  if [[ ! -f "$CONFIG_PATH" ]]; then
    echo "[ERROR] Tunnel config file not found: $CONFIG_PATH" >&2
    exit 1
  fi
  echo "  Tunnel Mode : Permanent Named Tunnel ($CONFIG_PATH)"
  exec cloudflared tunnel --no-autoupdate --config "$CONFIG_PATH" run
fi

if [[ -z "$TARGET_URL" ]]; then
  if [[ "$API_ONLY" -eq 1 ]]; then
    TARGET_URL="http://127.0.0.1:8000"
  elif port_open 80; then
    TARGET_URL="http://127.0.0.1:80"
  elif port_open 5173; then
    TARGET_URL="http://127.0.0.1:5173"
  elif port_open 4173; then
    TARGET_URL="http://127.0.0.1:4173"
  else
    TARGET_URL="http://127.0.0.1:8000"
  fi
fi

echo "  Tunnel Mode : Cloudflare Quick Tunnel (Zero-Account HTTPS)"
echo "  Local Target: $TARGET_URL"

cloudflared tunnel --no-autoupdate --url "$TARGET_URL" >"$OUT_LOG" 2>"$ERR_LOG" &
CF_PID=$!
trap 'kill "$CF_PID" >/dev/null 2>&1 || true' EXIT INT TERM

DETECTED_URL=""
for _ in $(seq 1 50); do
  if ! kill -0 "$CF_PID" >/dev/null 2>&1; then
    break
  fi
  MATCH="$(grep -Eo 'https://[a-z0-9-]+\.trycloudflare\.com' "$ERR_LOG" "$OUT_LOG" 2>/dev/null | head -n 1 || true)"
  if [[ -n "$MATCH" ]]; then
    DETECTED_URL="$MATCH"
    break
  fi
  sleep 0.5
done

if [[ -z "$DETECTED_URL" ]]; then
  echo "[ERROR] Cloudflare Quick Tunnel did not return a public URL within 25 seconds." >&2
  cat "$ERR_LOG" >&2 || true
  exit 1
fi

printf '%s\n' "$DETECTED_URL" >"$URL_FILE"

if [[ "$SYNC_MOBILE_ENV" -eq 1 ]]; then
  MOBILE_ENV="$PROJECT_ROOT/mobile/.env"
  touch "$MOBILE_ENV"
  grep -vE '^(EXPO_PUBLIC_API_BASE_URL|EXPO_PUBLIC_LOCAL_API_URL)=' "$MOBILE_ENV" >"${MOBILE_ENV}.tmp" || true
  {
    echo "EXPO_PUBLIC_API_BASE_URL=$DETECTED_URL"
    echo "EXPO_PUBLIC_LOCAL_API_URL=http://${LAN_IP}:8000"
  } >>"${MOBILE_ENV}.tmp"
  mv "${MOBILE_ENV}.tmp" "$MOBILE_ENV"
  echo "  [SYNC] Updated mobile/.env with Remote ($DETECTED_URL) and Local (http://${LAN_IP}:8000)"
fi

echo ""
echo "================ ATTENDSURE ACCESS ADDRESSES ================"
echo "  Remote Web, Desktop & Mobile (HTTPS) : $DETECTED_URL"
echo "  Local School Wi-Fi Web (LAN)         : http://${LAN_IP}:5173/"
echo "  Local School Wi-Fi API (LAN)         : http://${LAN_IP}:8000"
echo "  Saved Tunnel URL File                : $URL_FILE"
echo "============================================================="
echo "  Tunnel is LIVE. Press Ctrl+C to stop."
wait "$CF_PID"
