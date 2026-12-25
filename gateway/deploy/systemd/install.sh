#!/usr/bin/env sh
# Install Sentient Gateway as a systemd service for the current (or SUDO_USER) account.
# Usage: sudo sh deploy/systemd/install.sh
# Override if node is not on root's PATH (e.g. nvm):
#   sudo NODE_BIN="$HOME/.nvm/versions/node/v22/bin/node" sh deploy/systemd/install.sh
set -eu

SCRIPT_DIR=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
GATEWAY_DIR=$(CDPATH= cd -- "$SCRIPT_DIR/../.." && pwd)
SERVICE_NAME=sentient-gateway
UNIT="/etc/systemd/system/${SERVICE_NAME}.service"
GATEWAY_USER="${GATEWAY_USER:-${SUDO_USER:-$(id -un)}}"
NODE_BIN="${NODE_BIN:-$(command -v node 2>/dev/null || true)}"

if [ "$(id -u)" -ne 0 ]; then
  echo "Run with sudo: sudo sh deploy/systemd/install.sh" >&2
  exit 1
fi
if [ -z "$NODE_BIN" ] || [ ! -x "$NODE_BIN" ]; then
  echo "Node.js not found. Re-run with NODE_BIN=/absolute/path/to/node." >&2
  exit 1
fi

escape_sed() { printf '%s' "$1" | sed 's/[&|]/\\&/g'; }
sed \
  -e "s|__GATEWAY_USER__|$(escape_sed "$GATEWAY_USER")|g" \
  -e "s|__GATEWAY_DIR__|$(escape_sed "$GATEWAY_DIR")|g" \
  -e "s|__NODE_BIN__|$(escape_sed "$NODE_BIN")|g" \
  "$SCRIPT_DIR/sentient-gateway.service" > "$UNIT"
chmod 644 "$UNIT"

systemctl daemon-reload
systemctl enable --now "$SERVICE_NAME"
echo "Installed $UNIT for user $GATEWAY_USER"
echo "Check: systemctl status $SERVICE_NAME  |  journalctl -u $SERVICE_NAME -f"
