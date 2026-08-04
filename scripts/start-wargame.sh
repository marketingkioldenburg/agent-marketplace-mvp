#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"

if [[ -z "${ADMIN_API_KEY:-}" ]]; then
  ADMIN_API_KEY="wargame_$(openssl rand -hex 16)"
  echo "Generated ADMIN_API_KEY=${ADMIN_API_KEY}"
fi

export WARGAME=1
export STRICT_AUTH=1
export ADMIN_API_KEY
export CHALLENGE_WINDOW_MS="${CHALLENGE_WINDOW_MS:-3600000}"
export PORT="${PORT:-4000}"
export WEB_PORT="${WEB_PORT:-3000}"

echo "Starting WARGAME API on :${PORT} (STRICT_AUTH=1)"
node apps/api/src/server.js &
API_PID=$!

echo "Starting web demo on :${WEB_PORT}"
node apps/web/dev-server.js &
WEB_PID=$!

cleanup() {
  kill "$API_PID" "$WEB_PID" 2>/dev/null || true
}
trap cleanup EXIT

sleep 1
echo "Health:"
curl -s "http://127.0.0.1:${PORT}/health" | head -c 400 || true
echo
echo "Control plane:"
curl -s "http://127.0.0.1:${PORT}/api/control-plane" | head -c 400 || true
echo
echo "Wargame live. API_PID=${API_PID} WEB_PID=${WEB_PID}"
echo "Keep this terminal open. Ctrl+C stops both."
wait
