#!/usr/bin/env bash
set -euo pipefail
root=/home/lundenburg/lundenburg
units="${XDG_CONFIG_HOME:-$HOME/.config}/systemd/user"
mkdir -p "$units"
cat > "$units/lkp-sponsorblock-backfill.service" <<'UNIT'
[Unit]
Description=Guarded SponsorBlock media backfill (one asset per tick)
After=default.target

[Service]
Type=oneshot
WorkingDirectory=/home/lundenburg/lundenburg
ExecStart=/usr/bin/taskset -c 0,1 /usr/bin/nice -n 19 /usr/bin/ionice -c 3 /usr/bin/node /home/lundenburg/lundenburg/scripts/sponsorblock-backfill-once.mjs
CPUWeight=10
IOWeight=10
CPUQuota=40%
CPUSchedulingPolicy=idle
MemoryMax=768M
TimeoutStartSec=infinity
UNIT
cat > "$units/lkp-sponsorblock-backfill.timer" <<'UNIT'
[Unit]
Description=Retry guarded SponsorBlock backfill every 15 minutes

[Timer]
OnBootSec=15min
OnUnitInactiveSec=15min
RandomizedDelaySec=3min
Unit=lkp-sponsorblock-backfill.service

[Install]
WantedBy=timers.target
UNIT
systemctl --user daemon-reload
systemctl --user enable --now lkp-sponsorblock-backfill.timer
systemctl --user status lkp-sponsorblock-backfill.timer --no-pager
echo 'One asset per tick; media, acquisition lease, disk reserve and playout guards remain enforced by the active release.'
