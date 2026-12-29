import fs from 'node:fs';
import path from 'node:path';
import type { LkpDatabase } from './database.js';
import type { AppConfig } from './types.js';
import { assertMediaStorage } from './media-storage.js';

/**
 * Copy the database to the media drive at a limited speed. A fast copy to the
 * Pi's system card stalls the broadcast, which waits for the same card.
 */
export async function backupSchedule(db: LkpDatabase, config: AppConfig, name: string, bytesPerSecond = 8 * 1024 * 1024): Promise<string> {
  assertMediaStorage(config);
  const directory = path.join(config.media.generatedRoot, 'lkp-schedule-backups');
  fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
  const file = path.join(directory, name);
  if (fs.existsSync(file)) throw new Error(`Backup already exists: ${file}`);
  const pageSize = db.db.pragma('page_size', { simple: true }) as number;
  const pauseMs = 100, pages = Math.max(1, Math.floor(bytesPerSecond * pauseMs / 1000 / pageSize));
  const clock = new Int32Array(new SharedArrayBuffer(4));
  await db.db.backup(file, { progress: () => { Atomics.wait(clock, 0, 0, pauseMs); return pages; } });
  fs.chmodSync(file, 0o600);
  return file;
}
