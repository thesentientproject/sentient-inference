#!/data/data/com.termux/files/usr/bin/sh
# Termux:Boot startup script for Sentient Gateway.
# Install:
#   mkdir -p ~/.termux/boot
#   cp deploy/termux/start-sentient-gateway.sh ~/.termux/boot/
#   chmod +x ~/.termux/boot/start-sentient-gateway.sh
# If this checkout is not in one of the auto-detected paths below, edit GATEWAY_DIR.
termux-wake-lock

GATEWAY_DIR="${GATEWAY_DIR:-}"
if [ -z "$GATEWAY_DIR" ]; then
  for candidate in \
    "$HOME/sentient-inference/gateway" \
    "$HOME/sentient/gateway" \
    "$HOME/projects/sentient-inference/gateway" \
    "$HOME/projects/sentient/gateway" \
    "$HOME/sentient-gateway" \
    "$HOME/projects/sentient-gateway"
  do
    if [ -f "$candidate/scripts/local-server.mjs" ]; then
      GATEWAY_DIR="$candidate"
      break
    fi
  done
fi
[ -n "$GATEWAY_DIR" ] || { echo "Sentient Gateway checkout not found; set GATEWAY_DIR in this script." >&2; exit 1; }

TMP_LOG_DIR="${TMPDIR:-${PREFIX:-$HOME/.cache}/tmp}"
mkdir -p "$TMP_LOG_DIR"

cd "$GATEWAY_DIR" || exit 1
export HOST="${HOST:-127.0.0.1}"
export PORT="${PORT:-8787}"

nohup node scripts/local-server.mjs >> "$TMP_LOG_DIR/sentient-gateway.log" 2>&1 &
node scripts/model-autopilot.mjs --ensure --quiet >/dev/null 2>&1 || true
