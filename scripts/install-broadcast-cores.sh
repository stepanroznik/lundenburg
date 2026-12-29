#!/usr/bin/env bash
# Gives the broadcast cores 1-3 and keeps everything else on core 0: all other
# services, timers, SSH logins, builds and tests. The kernel enforces it, so no
# job can opt out. Run on the Pi:
#   sudo bash scripts/install-broadcast-cores.sh          turn on (restarts the broadcast once)
#   sudo bash scripts/install-broadcast-cores.sh --undo   turn off (restarts the broadcast once)
#
# It changes only this:
#   /etc/systemd/system/broadcast.slice                          the group for the broadcast
#   /etc/systemd/system/lkp{,-internet}.service.d/broadcast-slice.conf   puts both services in it
#   /etc/systemd/system/lkp-rewind.service                       rewind, see scripts/rewind.sh
#   /etc/sudoers.d/lkp-rewind                                    lundenburg may start and stop the rewind
#   AllowedCPUs=0 for system.slice and user.slice                everything else
set -euo pipefail
test "$(id -u)" = 0 || { echo 'Run this with sudo.' >&2; exit 1; }
repo=/home/lundenburg/lundenburg
units=/etc/systemd/system
sudoers=/etc/sudoers.d/lkp-rewind
test -f "$repo/deploy/systemd/broadcast.slice" || { echo 'Run this on the Pi, with the current code.' >&2; exit 1; }

if [ "${1:-}" = --undo ]; then
  systemctl stop lkp-rewind.service 2>/dev/null || true
  systemctl set-property user.slice AllowedCPUs=
  systemctl set-property system.slice AllowedCPUs=
  systemctl revert user.slice system.slice
  rm -f "$units/lkp.service.d/broadcast-slice.conf" "$units/lkp-internet.service.d/broadcast-slice.conf" \
    "$units/lkp-rewind.service" "$units/broadcast.slice" "$sudoers"
  systemctl daemon-reload
  systemctl restart lkp-internet.service lkp.service
  echo 'Done: every process may use all cores again.'
  exit 0
fi

# A job that asks only for cores other than 0 would fail to start afterwards.
python3 - "$units" /home/lundenburg/.config/systemd/user <<'PY'
import pathlib, re, sys
def cores(text):
    found = set()
    for part in re.split(r"[,\s]+", text.strip()):
        if re.fullmatch(r"\d+(-\d+)?", part):
            first, _, last = part.partition("-")
            found.update(range(int(first), int(last or first) + 1))
    return found
broadcast = {"lkp.service", "lkp-internet.service", "lkp-rewind.service"}
wrong = []
for root in map(pathlib.Path, sys.argv[1:]):
    for file in sorted([*root.glob("*.service"), *root.glob("*.d/*.conf")]):
        if file.name in broadcast or file.parent.name.removesuffix(".d") in broadcast or not file.is_file():
            continue
        for line in file.read_text(errors="replace").splitlines():
            for pattern in (r"^\s*(?:CPUAffinity|AllowedCPUs)=(.+)", r"^Exec.*?taskset\s+(?:-c|--cpu-list)\s+(\S+)", r"^Exec.*?--cpus[ =](\S+)"):
                match = re.search(pattern, line)
                if match and cores(match[1]) and 0 not in cores(match[1]):
                    wrong.append(f"{file}: {line.strip()}")
if wrong:
    print("Stopped, nothing was changed. These jobs ask for cores that belong to the broadcast:", *wrong, sep="\n  ", file=sys.stderr)
    sys.exit(1)
PY

# The internet stream lives in /dev/shm. This keeps logind from clearing it.
loginctl enable-linger lundenburg

rule=$(mktemp)
trap 'rm -f "$rule"' EXIT
printf 'lundenburg ALL=(root) NOPASSWD: %s, %s, %s, %s\n' \
  '/usr/bin/systemctl start lkp-rewind.service' '/usr/bin/systemctl stop lkp-rewind.service' \
  '/usr/bin/systemctl restart lkp-rewind.service' '/usr/bin/systemctl reset-failed lkp-rewind.service' > "$rule"
visudo -cqf "$rule"
install -m 0440 -o root -g root "$rule" "$sudoers"

install -m 0644 -o root -g root "$repo/deploy/systemd/broadcast.slice" "$repo/deploy/systemd/lkp-rewind.service" "$units/"
for service in lkp lkp-internet; do
  mkdir -p "$units/$service.service.d"
  printf '[Service]\nSlice=broadcast.slice\n' > "$units/$service.service.d/broadcast-slice.conf"
done
systemctl daemon-reload
systemd-analyze verify "$units/lkp-rewind.service"

# First move the broadcast out of system.slice, then limit what stays there.
systemctl restart lkp-internet.service lkp.service
for service in lkp lkp-internet; do
  test "$(systemctl show -P ControlGroup "$service.service")" = "/broadcast.slice/$service.service" || { echo "$service did not move; no core was limited." >&2; exit 1; }
done
systemctl set-property system.slice AllowedCPUs=0
systemctl set-property user.slice AllowedCPUs=0

echo 'Cores each group may use:'
for group in broadcast.slice system.slice user.slice; do printf '  %-16s %s\n' "$group" "$(cat "/sys/fs/cgroup/$group/cpuset.cpus.effective" 2>/dev/null || echo unknown)"; done
echo 'Done: everything except the broadcast is held to core 0.'
