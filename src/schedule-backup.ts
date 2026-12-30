import fs from 'node:fs';
import path from 'node:path';
import { gzipSync } from 'node:zlib';
import type { LkpDatabase } from './database.js';
import type { AppConfig } from './types.js';
import { assertMediaStorage } from './media-storage.js';

/**
 * Copy the database to the media drive at a limited speed. A fast copy to the
 * Pi's system card stalls the broadcast, which waits for the same card.
 */
export async function backupSchedule(db: LkpDatabase, config: AppConfig, name: string,
  options: { bytesPerSecond?: number; replace?: boolean; onProgress?: () => void } = {}): Promise<string> {
  assertMediaStorage(config);
  const directory = path.join(config.media.generatedRoot, 'lkp-schedule-backups');
  fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
  const file = path.join(directory, name);
  if (!options.replace && fs.existsSync(file)) throw new Error(`Backup already exists: ${file}`);
  const pageSize = db.db.pragma('page_size', { simple: true }) as number;
  const pauseMs = 100, pages = Math.max(1, Math.floor((options.bytesPerSecond ?? 4 * 1024 * 1024) * pauseMs / 1000 / pageSize));
  const clock = new Int32Array(new SharedArrayBuffer(4));
  const partial = `${file}.partial`, deadline = Date.now() + 5 * 60_000;
  // SQLite starts a copy over whenever another connection writes. An open read
  // transaction pins one snapshot, so that a slow copy still comes to an end.
  db.db.exec('BEGIN');
  try {
    db.db.prepare('SELECT COUNT(*) FROM sqlite_master').get();
    fs.rmSync(partial, { force: true });
    await db.db.backup(partial, { progress: () => {
      options.onProgress?.();
      if (Date.now() > deadline) throw new Error('Database backup takes too long');
      Atomics.wait(clock, 0, 0, pauseMs);
      return pages;
    } });
    fs.chmodSync(partial, 0o600);
    // A leftover journal of the previous copy must not be applied to this one.
    for (const suffix of ['-wal', '-shm']) fs.rmSync(file + suffix, { force: true });
    fs.renameSync(partial, file);
  } finally {
    db.db.exec('COMMIT');
    fs.rmSync(partial, { force: true });
  }
  return file;
}

/**
 * Save only the schedule rows that a routine update may replace, as raw table
 * rows. The whole database is hundreds of times larger, and copying it every
 * hour puts a load on the drives that the broadcast can feel.
 */
export function saveScheduleRows(db: LkpDatabase, config: AppConfig, name: string, fromMs: number, untilMs: number): string {
  assertMediaStorage(config);
  const directory = path.join(config.media.generatedRoot, 'lkp-schedule-backups');
  fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
  const rows = db.db.prepare('SELECT * FROM schedule_entries WHERE starts_at_ms>=? AND starts_at_ms<? ORDER BY sequence').all(fromMs, untilMs);
  const file = path.join(directory, name), partial = `${file}.partial`;
  fs.writeFileSync(partial, gzipSync(rows.map(row => `${JSON.stringify(row)}\n`).join('')), { mode: 0o600 });
  fs.renameSync(partial, file);
  return file;
}
