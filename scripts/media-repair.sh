#!/bin/sh
# Clear the NTFS "dirty" flag that an unclean shutdown (power loss) leaves on
# the LKP media drive. The kernel ntfs3 driver refuses read-write mounts of a
# dirty volume, so without this the drive stays unmounted after every outage.
#
# Runs before mnt-lkp\x2dmedia.mount. It never formats and never touches a
# mounted volume. It always exits 0 so the mount itself reports any remaining
# problem (for example a Windows hibernation file, which ntfsfix refuses).
set -u

device=${1:?usage: media-repair.sh /dev/disk/by-uuid/UUID}
log() { echo "lkp-media-repair: $*"; }

if [ ! -b "$device" ]; then
    log "$device is absent; nothing to repair."
    exit 0
fi
real=$(readlink -f "$device")
if findmnt -rn -S "$real" >/dev/null 2>&1; then
    log "$real is already mounted; leaving it alone."
    exit 0
fi

# ntfsinfo opens the volume read-only. Its volume flags line names DIRTY.
if info=$(ntfsinfo -m "$real" 2>&1); then
    if ! printf '%s\n' "$info" | grep -qi 'dirty'; then
        log "$real is clean."
        exit 0
    fi
    log "$real is marked dirty after an unclean shutdown; running ntfsfix -d."
else
    log "ntfsinfo could not read $real; trying ntfsfix -d."
    printf '%s\n' "$info" | sed 's/^/lkp-media-repair: ntfsinfo: /'
fi

if ntfsfix -d "$real"; then
    log "ntfsfix cleared the dirty flag on $real."
else
    log "ntfsfix failed on $real; the mount will report the error."
fi
exit 0
