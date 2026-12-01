#!/usr/bin/env bash
# Install the media conform job as a systemd user unit (lingering is enabled
# for the lundenburg account, so it runs without a login session).
set -euo pipefail
repo="$(cd "$(dirname "$0")/.." && pwd)"
test "$(id -un)" = lundenburg
unit_root="${XDG_CONFIG_HOME:-$HOME/.config}/systemd/user"
mkdir -p "$unit_root"
install -m 0644 "$repo/deploy/systemd/lkp-conform.service" "$repo/deploy/systemd/lkp-conform.timer" "$unit_root/"
systemd-analyze --user verify "$unit_root/lkp-conform.service" "$unit_root/lkp-conform.timer"
systemctl --user daemon-reload
systemctl --user enable --now lkp-conform.timer
systemctl --user show lkp-conform.timer -p ActiveState -p NextElapseUSecMonotonic
