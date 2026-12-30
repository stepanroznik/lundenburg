#!/usr/bin/env bash
# Rewind the broadcast on the Pi, without a password:
#   scripts/rewind.sh "2026-12-29 18:50"   play the schedule from that time
#   scripts/rewind.sh off                  back to the live schedule
#   scripts/rewind.sh status
# Needs lkp-rewind.service (scripts/install-broadcast-cores.sh).
set -euo pipefail
cd "$(dirname "$0")/.."
target=runtime/rewind/target
case "${1:-status}" in
  --play)
    at=$(date -d "$(cat "$target")" +%s)
    past=$(awk -v now="$(date +%s.%N)" -v at="$at" 'BEGIN { printf "%.5f", (now - at) / 60 }')
    echo "Playing the schedule from $(cat "$target") ($past minutes ago)"
    if [ "${past#-}" = "$past" ]; then option=--past-minutes; else option=--future-minutes; past=${past#-}; fi
    exec /usr/bin/node --import tsx src/cli.ts broadcast start --i-understand-rf "$option" "$past" ;;
  off) exec sudo -n /usr/bin/systemctl start lkp.service ;;
  status)
    for unit in lkp.service lkp-rewind.service; do printf '%-20s %s\n' "$unit" "$(systemctl is-active "$unit" || true)"; done
    [ ! -e "$target" ] || echo "last rewind to: $(cat "$target")" ;;
  *)
    at=$(date -d "$1" '+%Y-%m-%d %H:%M:%S') || { echo 'Give a time such as "2026-12-29 18:50".' >&2; exit 1; }
    mkdir -p "$(dirname "$target")"; printf '%s\n' "$at" > "$target"
    exec sudo -n /usr/bin/systemctl restart lkp-rewind.service ;;
esac
