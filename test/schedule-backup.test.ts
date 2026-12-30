import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { gunzipSync } from 'node:zlib';
import { LkpDatabase } from '../src/database.js';
import { backupSchedule, saveScheduleRows } from '../src/schedule-backup.js';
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

test('a slow backup ends although another connection keeps writing', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'schedule-backup-busy-'));
  const db = new LkpDatabase(path.join(dir, 'live.sqlite')), other = new LkpDatabase(path.join(dir, 'live.sqlite'));
  try {
    db.db.exec('CREATE TABLE filler AS SELECT randomblob(1000000) AS data; CREATE TABLE beat (at INTEGER)');
    const config = { media: { root: dir, generatedRoot: path.join(dir, '.generated') } } as AppConfig;
    let steps = 0;
    const file = await backupSchedule(db, config, 'busy.sqlite', { bytesPerSecond: 2 * 1024 * 1024, onProgress: () => {
      if (++steps > 40) throw new Error('The copy starts over');
      other.db.prepare('INSERT INTO beat VALUES (?)').run(steps);
    } });
    assert.ok(steps >= 3);
    const copy = new LkpDatabase(file, { readonly: true });
    assert.equal(copy.db.pragma('integrity_check', { simple: true }), 'ok');
    assert.equal((copy.db.prepare('SELECT COUNT(*) AS n FROM beat').get() as { n: number }).n, 0);
    copy.close();
    db.db.prepare('INSERT INTO beat VALUES (0)').run();
  } finally { other.close(); db.close(); fs.rmSync(dir, { recursive: true, force: true }); }
});

test('a routine update saves only the rows it may replace', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'schedule-rows-'));
  const db = new LkpDatabase(path.join(dir, 'live.sqlite'));
  try {
    const config = { media: { root: dir, generatedRoot: path.join(dir, '.generated') } } as AppConfig;
    db.insertSchedule([0, 1, 2, 3].map(i => ({ id: `e${i}`, sequence: i, mediaId: 'm', showId: 's', showTitle: 'S', episodeTitle: 'E', description: '',
      startsAtMs: i * 1000, endsAtMs: (i + 1) * 1000, durationMs: 1000, mediaPath: '/m.mkv', subtitleLanguages: [] })));
    const file = saveScheduleRows(db, config, 'rows.jsonl.gz', 1000, 3000);
    const rows = gunzipSync(fs.readFileSync(file)).toString().trim().split('\n').map(line => JSON.parse(line));
    assert.deepEqual(rows.map(row => [row.id, row.sequence, row.starts_at_ms]), [['e1', 1, 1000], ['e2', 2, 2000]]);
  } finally { db.close(); fs.rmSync(dir, { recursive: true, force: true }); }
});
