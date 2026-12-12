#!/usr/bin/env sh
# Termux / Termux:Boot startup script for Sentient Gateway.
# Install:
#   mkdir -p ~/.termux/boot
#   cp deploy/termux/start-sentient-gateway.sh ~/.termux/boot/
#   chmod +x ~/.termux/boot/start-sentient-gateway.sh

GATEWAY_DIR="${GATEWAY_DIR:-$HOME/sentient-gateway}"
[ -d "$HOME/projects/sentient-gateway" ] && [ ! -d "$GATEWAY_DIR" ] && GATEWAY_DIR="$HOME/projects/sentient-gateway"
[ -d "$HOME/projects/sentient-config" ] && [ ! -d "$GATEWAY_DIR" ] && GATEWAY_DIR="$HOME/projects/sentient-config"

if command -v termux-wake-lock >/dev/null 2>&1; then
  termux-wake-lock
fi

TMP_LOG_DIR="${TMPDIR:-${PREFIX:-$HOME/.cache}/tmp}"
mkdir -p "$TMP_LOG_DIR"

cd "$GATEWAY_DIR" || exit 1
export HOST="${HOST:-127.0.0.1}"
export PORT="${PORT:-8787}"

nohup node scripts/local-server.mjs >> "$TMP_LOG_DIR/sentient-gateway.log" 2>&1 &
node scripts/model-autopilot.mjs --ensure --quiet >/dev/null 2>&1 || true
