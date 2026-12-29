#!/usr/bin/env bash
# Gives the broadcast cores 1-3 and keeps everything else on core 0: all other
# services, timers, SSH logins, builds and tests. The kernel enforces it, so no
# job can opt out. Run on the Pi:
#   sudo bash scripts/install-broadcast-cores.sh          turn on (restarts the broadcast once)
#   sudo bash scripts/install-broadcast-cores.sh --undo   turn off (restarts the broadcast once)
set -euo pipefail
test "$(id -u)" = 0 || { echo 'Run this with sudo.' >&2; exit 1; }
test -d /home/lundenburg/lundenburg || { echo 'Run this on the Pi.' >&2; exit 1; }
units=/etc/systemd/system
if [ "${1:-}" = --undo ]; then
  systemctl set-property user.slice AllowedCPUs=
  systemctl set-property system.slice AllowedCPUs=
  systemctl revert user.slice system.slice
  rm -f "$units/lkp.service.d/broadcast-slice.conf" "$units/lkp-internet.service.d/broadcast-slice.conf" "$units/broadcast.slice"
  systemctl daemon-reload
  systemctl restart lkp-internet.service lkp.service
  echo 'Done: every process may use all cores again.'
  exit 0
fi
cat > "$units/broadcast.slice" <<'UNIT'
[Unit]
Description=Lundenburg broadcast
Before=slices.target

[Slice]
CPUWeight=1000
IOWeight=1000
UNIT
for service in lkp lkp-internet; do
  mkdir -p "$units/$service.service.d"
  printf '[Service]\nSlice=broadcast.slice\n' > "$units/$service.service.d/broadcast-slice.conf"
done
systemctl daemon-reload
# First move the broadcast out of system.slice, then limit what stays there.
systemctl restart lkp-internet.service lkp.service
for service in lkp lkp-internet; do
  test "$(systemctl show -P Slice "$service.service")" = broadcast.slice || { echo "$service did not move; nothing was limited." >&2; exit 1; }
done
systemctl set-property system.slice AllowedCPUs=0
systemctl set-property user.slice AllowedCPUs=0
echo 'Cores in use:'
for group in broadcast.slice system.slice user.slice; do printf '  %-16s %s\n' "$group" "$(cat "/sys/fs/cgroup/$group/cpuset.cpus.effective")"; done
echo 'Done: the broadcast has cores 1-3 to itself.'
