import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

export const RESERVE_BYTES = 2 * 1024 ** 3;
export const LOCAL_COPIES = 3;
export const LOCAL_DIR = '/home/lundenburg/lundenburg/runtime/acquisition/backups';
export const MOUNT = '/mnt/lkp-media';
export const ARCHIVE_DIR = '/mnt/lkp-media/LKP/.backups/acquisition';

function digest(file) {
  const hash = crypto.createHash('sha256');
  const fd = fs.openSync(file, 'r');
  try {
    const buffer = Buffer.allocUnsafe(1024 * 1024);
    let n;
    while ((n = fs.readSync(fd, buffer, 0, buffer.length, null)) > 0) hash.update(buffer.subarray(0, n));
    return hash.digest('hex');
  } finally { fs.closeSync(fd); }
}

export function isMountPoint(target) {
  const unescape = s => s.replace(/\\([0-7]{3})/g, (_, n) => String.fromCharCode(parseInt(n, 8)));
  return fs.readFileSync('/proc/self/mountinfo', 'utf8').split('\n').some(line => {
    const fields = line.split(' ');
    return fields.length > 4 && unescape(fields[4]) === path.resolve(target);
  });
}

// Archive only complete, regular SQLite snapshots. A matching existing archive is
// acceptable, but a name collision with different contents must never overwrite it.
export function archiveOldBackups({ localDir = LOCAL_DIR, archiveDir = ARCHIVE_DIR, mount = MOUNT,
  keep = LOCAL_COPIES, mounted = isMountPoint } = {}) {
  if (!mounted(mount)) throw new Error('Backup archive drive is not mounted');
  const files = fs.readdirSync(localDir, { withFileTypes: true })
    .filter(e => e.isFile() && e.name.endsWith('.sqlite'))
    .map(e => ({ name: e.name, stat: fs.statSync(path.join(localDir, e.name)) }))
    .sort((a, b) => b.stat.mtimeMs - a.stat.mtimeMs || b.name.localeCompare(a.name));
  const old = files.slice(keep);
  if (!old.length) return [];
  fs.mkdirSync(archiveDir, { recursive: true, mode: 0o700 });
  const archiveStat = fs.lstatSync(archiveDir);
  if (!archiveStat.isDirectory() || (archiveStat.mode & 0o077)) throw new Error('Backup archive directory is not private');
  const archived = [];
  for (const entry of old) {
    if (!mounted(mount)) throw new Error('Backup archive drive became unmounted');
    const source = path.join(localDir, entry.name), target = path.join(archiveDir, entry.name);
    const before = fs.statSync(source);
    const expected = digest(source);
    const temp = `${target}.${process.pid}.${crypto.randomBytes(8).toString('hex')}.tmp`;
    try {
      if (!fs.existsSync(target)) {
        fs.copyFileSync(source, temp, fs.constants.COPYFILE_EXCL);
        fs.chmodSync(temp, 0o600);
        if (fs.statSync(temp).mode & 0o077) throw new Error('Backup archive file is not private');
        if (digest(temp) !== expected) throw new Error(`Archive verification failed: ${entry.name}`);
        const fd = fs.openSync(temp, 'r');
        try { fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
        // link fails instead of replacing a concurrently created archive.
        fs.linkSync(temp, target);
        fs.unlinkSync(temp);
      }
      const targetStat = fs.lstatSync(target);
      if (!targetStat.isFile() || (targetStat.mode & 0o077)) throw new Error('Backup archive file is not private');
      if (digest(target) !== expected) throw new Error(`Archive collision or verification failure: ${entry.name}`);
      const dir = fs.openSync(archiveDir, 'r');
      try { fs.fsyncSync(dir); } finally { fs.closeSync(dir); }
      const after = fs.statSync(source);
      if (before.ino !== after.ino || before.size !== after.size || before.mtimeMs !== after.mtimeMs || digest(source) !== expected)
        throw new Error(`Backup changed during archive: ${entry.name}`);
      if (!mounted(mount)) throw new Error('Backup archive drive became unmounted');
      fs.unlinkSync(source);
      archived.push(entry.name);
    } finally { fs.rmSync(temp, { force: true }); }
  }
  return archived;
}

export function requireBackupSpace(directory, estimatedBytes, reserve = RESERVE_BYTES) {
  if (!Number.isSafeInteger(estimatedBytes) || estimatedBytes < 0) throw new Error('Invalid backup size estimate');
  const stat = fs.statfsSync(directory);
  if (stat.bavail * stat.bsize - estimatedBytes < reserve)
    throw new Error('Insufficient SD-card space for backup and 2 GiB reserve');
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const archived = archiveOldBackups();
  console.log(`Archived and verified ${archived.length} acquisition backups; retained ${LOCAL_COPIES} locally.`);
}
