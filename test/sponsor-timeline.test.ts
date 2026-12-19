import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { retainedTimeline, sourceWindow } from '../src/sponsor-timeline.js';
import { sourceTimeline, withAuditedSponsorTimelines } from '../src/sponsor-timeline.js';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AppConfig, MediaItem } from '../src/types.js';

test('maps edited windows across source-clock cuts', () => {
  const ranges = retainedTimeline(10000, [{ startMs: 0, endMs: 1000 }, { startMs: 4000, endMs: 6000 }, { startMs: 9000, endMs: 10000 }]);
  assert.deepEqual(ranges, [{ fromMs: 1000, toMs: 4000 }, { fromMs: 6000, toMs: 9000 }]);
  assert.deepEqual(sourceWindow(ranges, 2000, 4000), [{ fromMs: 3000, toMs: 4000 }, { fromMs: 6000, toMs: 7000 }]);
  assert.deepEqual(sourceWindow(ranges, 3000, 3001), [{ fromMs: 6000, toMs: 6001 }]);
  assert.throws(() => sourceWindow(ranges, 0, 6001));
});

test('rejects invalid and complete cuts', () => {
  assert.throws(() => retainedTimeline(100, [{ startMs: 0, endMs: 100 }]));
  assert.throws(() => retainedTimeline(100, [{ startMs: 20, endMs: 50 }, { startMs: 40, endMs: 60 }]));
});

test('only applies audited cuts to the same unchanged source edition', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sponsor-audit-'));
  try {
    const file = path.join(dir, 'episode.mkv'); fs.writeFileSync(file, 'video');
    const stat = fs.statSync(file);
    const item = { id: 'one', mediaPath: file, durationMs: 10000, technical: { acquisition: { source: 'youtube', sourceId: 'abcdefghijk', sourceUrl: 'https://www.youtube.com/watch?v=abcdefghijk' } } } as unknown as MediaItem;
    const config = { storage: { runtimeDirectory: dir } } as AppConfig;
    fs.mkdirSync(path.join(dir, 'sponsorblock'));
    fs.writeFileSync(path.join(dir, 'sponsorblock', 'report.json'), JSON.stringify({ version: 1, findings: { one: {
      state: 'deferred', sourceId: 'abcdefghijk', signature: { size: stat.size, mtime: stat.mtimeMs },
      result: { sourceId: 'abcdefghijk', sourceDurationMs: 10000, cuts: [{ startMs: 1000, endMs: 2000 }] },
    } } }));
    assert.deepEqual(sourceTimeline(withAuditedSponsorTimelines([item], config)[0]!), [{ fromMs: 0, toMs: 1000 }, { fromMs: 2000, toMs: 10000 }]);
    fs.appendFileSync(file, 'changed');
    assert.equal(sourceTimeline(withAuditedSponsorTimelines([item], config)[0]!), undefined);
    const legacy = { ...item, technical: { acquisition: { source: 'youtube', sourceId: 'abc', sponsorBlock: { cuts: [{ startMs: 1000, endMs: 2000 }] } } } };
    assert.equal(sourceTimeline(withAuditedSponsorTimelines([legacy], config)[0]!), undefined);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
