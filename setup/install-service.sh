#!/usr/bin/env bash
# Starts Voxter with the laptop and restarts it if it crashes. No sudo needed.
set -euo pipefail

cd "$(dirname "$0")/.."
folder="$PWD"
node="$(command -v node)"
unit="$HOME/.config/systemd/user/voxter.service"

"$node" -e 'const [a, b] = process.versions.node.split(".").map(Number); if (a < 22 || (a === 22 && b < 13)) { console.error("Node 22.13 or newer is needed, this is " + process.version); process.exit(1) }'
case "$folder$node" in *[[:space:]%\"\\]*) echo "The folder path may not have spaces or the signs % \" \\"; exit 1;; esac

mkdir -p "$(dirname "$unit")"
cat > "$unit" <<UNIT
[Unit]
Description=Voxter
StartLimitIntervalSec=0

[Service]
WorkingDirectory=$folder
ExecStart=$node src/index.js
Restart=always
RestartSec=30
NoNewPrivileges=true
UMask=0077

[Install]
WantedBy=default.target
UNIT

systemctl --user daemon-reload
systemctl --user enable voxter.service
systemctl --user restart voxter.service
# Keeps it running when nobody is logged in.
loginctl enable-linger "$USER" || echo "Could not turn on linger. Run: sudo loginctl enable-linger $USER"
echo "Installed. See what it does: journalctl --user -u voxter -f"
