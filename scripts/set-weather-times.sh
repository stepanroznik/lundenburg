#!/usr/bin/env bash
# Optional: the user timer lkp-weather-afternoon.timer already starts the weather
# at 04:15, 13:15 and 16:30 without root. This moves the same times to the system
# timer and turns the user timer off. Run on the Pi:
#   sudo bash scripts/set-weather-times.sh          turn on
#   sudo bash scripts/set-weather-times.sh --undo   back to the user timer
#
# It changes only this, and does not touch the broadcast:
#   /etc/systemd/system/lkp-weather.timer.d/times.conf   the new times
#   lkp-weather-afternoon.timer (user timer)             off
set -euo pipefail
test "$(id -u)" = 0 || { echo 'Run this with sudo.' >&2; exit 1; }
user=lundenburg
times=/etc/systemd/system/lkp-weather.timer.d/times.conf
config=/home/$user/lkp-weather/config/weather.yaml
as_user() { runuser -u "$user" -- env "XDG_RUNTIME_DIR=/run/user/$(id -u "$user")" systemctl --user "$@"; }

if [ "${1:-}" = --undo ]; then
  rm -f "$times"
  rmdir "$(dirname "$times")" 2>/dev/null || true
  systemctl daemon-reload
  systemctl restart lkp-weather.timer
  as_user enable --now lkp-weather-afternoon.timer
  echo 'Done: the user timer starts the weather again.'
  systemctl list-timers --no-pager lkp-weather.timer
  exit 0
fi

# With a shorter lead the generator would say "not due yet" and do nothing.
lead=$(sed -n 's/^generationLeadMinutes: *\([0-9]*\).*/\1/p' "$config")
test "${lead:-0}" -ge 120 || { echo "Nothing was changed: $config does not allow an earlier start yet." >&2; exit 1; }

mkdir -p "$(dirname "$times")"
cat > "$times" <<'CONF'
[Unit]
Description=Generate fresh LKP weather at 04:15, 13:15 and 16:30 Prague time

[Timer]
OnCalendar=
OnCalendar=*-*-* 04,13:15:00 Europe/Prague
OnCalendar=*-*-* 16:30:00 Europe/Prague
CONF
chmod 0644 "$times"
systemctl daemon-reload
systemctl restart lkp-weather.timer
as_user disable --now lkp-weather-afternoon.timer
echo 'Done. Next weather start:'
systemctl list-timers --no-pager lkp-weather.timer
