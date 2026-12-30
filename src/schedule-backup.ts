import fs from 'node:fs';
import path from 'node:path';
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
  const pauseMs = 100, pages = Math.max(1, Math.floor((options.bytesPerSecond ?? 8 * 1024 * 1024) * pauseMs / 1000 / pageSize));
  const clock = new Int32Array(new SharedArrayBuffer(4));
  const partial = `${file}.partial`;
  try {
    fs.rmSync(partial, { force: true });
    await db.db.backup(partial, { progress: () => { options.onProgress?.(); Atomics.wait(clock, 0, 0, pauseMs); return pages; } });
    fs.chmodSync(partial, 0o600);
    // A leftover journal of the previous copy must not be applied to this one.
    for (const suffix of ['-wal', '-shm']) fs.rmSync(file + suffix, { force: true });
    fs.renameSync(partial, file);
  } finally { fs.rmSync(partial, { force: true }); }
  return file;
}
