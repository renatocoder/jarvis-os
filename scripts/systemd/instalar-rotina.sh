#!/usr/bin/env bash
# Instala o timer da rotina do dia (systemd de usuário). Rode uma vez: bash scripts/systemd/instalar-rotina.sh
set -euo pipefail
DIR="$HOME/.config/systemd/user"
REPO="$(cd "$(dirname "$0")/../.." && pwd)"
mkdir -p "$DIR"
cat > "$DIR/jarvis-rotina.service" <<E
[Unit]
Description=Jarvis: gera a rotina do dia no vault

[Service]
Type=oneshot
ExecStart=$REPO/scripts/rotina-do-dia.sh
Environment=PATH=$HOME/.local/bin:$(dirname "$(command -v node)"):/usr/local/bin:/usr/bin:/bin
TimeoutStartSec=900
E
cat > "$DIR/jarvis-rotina.timer" <<'E'
[Unit]
Description=Jarvis: rotina do dia às 05:30 (ou ao ligar, se perdeu)

[Timer]
OnCalendar=*-*-* 05:30:00
Persistent=true

[Install]
WantedBy=timers.target
E
systemctl --user daemon-reload
systemctl --user enable --now jarvis-rotina.timer
systemctl --user list-timers --no-pager | grep rotina || true
