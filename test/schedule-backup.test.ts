import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { LkpDatabase } from '../src/database.js';
import { backupSchedule } from '../src/schedule-backup.js';
import type { AppConfig } from '../src/types.js';

test('schedule backups go to the media drive, slowly, and never overwrite', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'schedule-backup-'));
  const db = new LkpDatabase(path.join(dir, 'live.sqlite'));
  try {
    db.db.exec("CREATE TABLE filler AS SELECT randomblob(400000) AS data");
    const config = { media: { root: dir, generatedRoot: path.join(dir, '.generated') } } as AppConfig;
    const began = performance.now();
    const file = await backupSchedule(db, config, 'one.sqlite', { bytesPerSecond: 1024 * 1024 });
    assert.ok(performance.now() - began > 250);
    assert.ok(file.startsWith(config.media.generatedRoot));
    const copy = new LkpDatabase(file, { readonly: true });
    assert.equal((copy.db.prepare('SELECT length(data) AS size FROM filler').get() as { size: number }).size, 400000);
    copy.close();
    await assert.rejects(backupSchedule(db, config, 'one.sqlite'), /already exists/);
    assert.equal(await backupSchedule(db, config, 'one.sqlite', { replace: true }), file);
    assert.deepEqual(fs.readdirSync(path.dirname(file)), ['one.sqlite']);
  } finally { db.close(); fs.rmSync(dir, { recursive: true, force: true }); }
});
