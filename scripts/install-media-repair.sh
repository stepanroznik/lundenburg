#!/bin/sh
# Install the boot-time NTFS dirty-flag repair for the LKP media drive and
# mount the drive now. Requires the /mnt/lkp-media fstab entry created by
# install-media-mount.mjs. Does not start playout or any content job.
set -eu

if [ "$(id -u)" -ne 0 ]; then
    echo 'Run this installer with sudo.' >&2
    exit 1
fi
repo=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)
source=$(findmnt --fstab -n -o SOURCE /mnt/lkp-media || true)
uuid=${MEDIA_UUID:-${source#UUID=}}
case "$uuid" in
    ''|*[!0-9A-Fa-f-]*)
        echo "No UUID=... fstab entry for /mnt/lkp-media (found '$source')." >&2
        exit 1
        ;;
esac
mount_unit=$(systemd-escape -p --suffix=mount /mnt/lkp-media)
repair_unit="lkp-media-repair@$uuid.service"

install -d -m 755 /usr/local/lib/lkp
install -m 644 "$repo/scripts/media-repair.sh" /usr/local/lib/lkp/media-repair.sh
install -m 644 "$repo/deploy/systemd/lkp-media-repair@.service" /etc/systemd/system/
systemctl daemon-reload
systemctl enable "$repair_unit"

if ! mountpoint -q /mnt/lkp-media; then
    systemctl reset-failed "$mount_unit" 2>/dev/null || true
    systemctl start "$mount_unit"
fi
journalctl -b -u "$repair_unit" -n 10 --no-pager -o cat || true
findmnt /mnt/lkp-media
echo 'Media repair installed; it runs before every mount of /mnt/lkp-media.'
