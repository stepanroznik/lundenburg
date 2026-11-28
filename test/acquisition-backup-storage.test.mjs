import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { archiveOldBackups, requireBackupSpace, RESERVE_BYTES } from '../scripts/acquisition-backup-storage.mjs';

function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'lkp-backups-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const localDir = path.join(root, 'local'), archiveDir = path.join(root, 'archive');
  fs.mkdirSync(localDir);
  for (let i = 0; i < 5; i++) {
    const file = path.join(localDir, `${i}.sqlite`);
    fs.writeFileSync(file, `snapshot ${i}`, { mode: 0o600 });
    fs.utimesSync(file, 1000 + i, 1000 + i);
  }
  return { localDir, archiveDir, mount: root, mounted: () => true };
}

test('archives verified older snapshots, retaining three recent local copies', t => {
  const options = fixture(t);
  assert.deepEqual(archiveOldBackups(options), ['1.sqlite', '0.sqlite']);
  assert.deepEqual(fs.readdirSync(options.localDir).sort(), ['2.sqlite', '3.sqlite', '4.sqlite']);
  assert.equal(fs.readFileSync(path.join(options.archiveDir, '0.sqlite'), 'utf8'), 'snapshot 0');
  assert.equal(fs.statSync(path.join(options.archiveDir, '0.sqlite')).mode & 0o077, 0);
});

test('refuses an absent drive and never replaces a conflicting archive', t => {
  const options = fixture(t);
  assert.throws(() => archiveOldBackups({ ...options, mounted: () => false }), /not mounted/);
  fs.mkdirSync(options.archiveDir, { mode: 0o700 });
  fs.writeFileSync(path.join(options.archiveDir, '1.sqlite'), 'different', { mode: 0o600 });
  assert.throws(() => archiveOldBackups(options), /collision/);
  assert.equal(fs.readFileSync(path.join(options.localDir, '1.sqlite'), 'utf8'), 'snapshot 1');
  assert.equal(fs.readFileSync(path.join(options.archiveDir, '1.sqlite'), 'utf8'), 'different');
});

test('accepts a previously verified archive and refuses an insecure archive directory', t => {
  const options = fixture(t);
  fs.mkdirSync(options.archiveDir, { mode: 0o700 });
  fs.writeFileSync(path.join(options.archiveDir, '1.sqlite'), 'snapshot 1', { mode: 0o600 });
  assert.deepEqual(archiveOldBackups(options), ['1.sqlite', '0.sqlite']);
  fs.writeFileSync(path.join(options.localDir, 'old.sqlite'), 'old', { mode: 0o600 });
  fs.utimesSync(path.join(options.localDir, 'old.sqlite'), 10, 10);
  fs.chmodSync(options.archiveDir, 0o755);
  assert.throws(() => archiveOldBackups(options), /not private/);
  assert.ok(fs.existsSync(path.join(options.localDir, 'old.sqlite')));
});

test('requires room for the backup in addition to the two GiB reserve', t => {
  const original = fs.statfsSync;
  t.after(() => { fs.statfsSync = original; });
  fs.statfsSync = () => ({ bavail: RESERVE_BYTES + 99, bsize: 1 });
  assert.throws(() => requireBackupSpace('/unused', 100), /reserve/);
  fs.statfsSync = () => ({ bavail: RESERVE_BYTES + 100, bsize: 1 });
  assert.doesNotThrow(() => requireBackupSpace('/unused', 100));
});
