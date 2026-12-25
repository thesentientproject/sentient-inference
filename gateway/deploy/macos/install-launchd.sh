#!/bin/sh
# Install Sentient Gateway as a per-user launchd agent (runs at login, restarts on exit).
# Usage: sh deploy/macos/install-launchd.sh
# Uninstall: launchctl bootout "gui/$(id -u)/com.sentient.gateway" && rm ~/Library/LaunchAgents/com.sentient.gateway.plist
set -eu

SCRIPT_DIR=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
GATEWAY_DIR=$(CDPATH= cd -- "$SCRIPT_DIR/../.." && pwd)
NODE_BIN="${NODE_BIN:-$(command -v node 2>/dev/null || true)}"
if [ -z "$NODE_BIN" ] || [ ! -x "$NODE_BIN" ]; then
  echo "Node.js not found. Install Node 18+ or set NODE_BIN=/absolute/path/to/node." >&2
  exit 1
fi

LABEL=com.sentient.gateway
PLIST="$HOME/Library/LaunchAgents/$LABEL.plist"
LOG_DIR="$HOME/Library/Logs"
mkdir -p "$HOME/Library/LaunchAgents" "$LOG_DIR"

escape_sed() { printf '%s' "$1" | sed 's/[&|]/\\&/g'; }
sed \
  -e "s|__NODE_BIN__|$(escape_sed "$NODE_BIN")|g" \
  -e "s|__GATEWAY_DIR__|$(escape_sed "$GATEWAY_DIR")|g" \
  -e "s|__LOG_DIR__|$(escape_sed "$LOG_DIR")|g" \
  "$SCRIPT_DIR/com.sentient.gateway.plist" > "$PLIST"

launchctl bootout "gui/$(id -u)/$LABEL" 2>/dev/null || true
launchctl bootstrap "gui/$(id -u)" "$PLIST"
echo "Installed $PLIST"
echo "Check: launchctl print gui/$(id -u)/$LABEL  |  tail -f $LOG_DIR/sentient-gateway.err.log"
