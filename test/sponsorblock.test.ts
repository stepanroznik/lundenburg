import assert from 'node:assert/strict';
import test from 'node:test';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import type { MediaItem } from '../src/types.js';
import { ffprobe } from '../src/media.js';
import { LkpDatabase } from '../src/database.js';
import { buildScheduleEntries, validateTimeline } from '../src/schedule.js';
import { loadAcquisitionConfig } from '../src/acquisition/model.js';
import { applySponsorBlock, auditSponsorBlock } from '../src/acquisition/sponsorblock-backfill.js';
import { AcquisitionStore } from '../src/acquisition/store.js';
import { execute, PlayoutBusy } from '../src/acquisition/io.js';
import { prepareSponsorTrim } from '../src/acquisition/sponsorblock-media.js';
import { checkSponsorBlock, removedDuration, retimeAss, retimeEditorial, retimeSrt, SponsorBlockUnavailable, youtubeSourceId } from '../src/acquisition/sponsorblock.js';
import { config, item } from './helpers.js';

const sourceId = 'abcdefghijk';
const hash = createHash('sha256').update(sourceId).digest('hex');
const cuts = [{ startMs: 1000, endMs: 3000 }];

test('a short playout interruption suspends and resumes the staging subprocess', async () => {
  let checks = 0;
  const started = Date.now();
  const output = await execute('sh', ['-c', 'sleep 3; echo resumed'], () => {
    if (++checks === 2 || checks === 3) throw new PlayoutBusy('Fixture playout interruption');
  }, 10_000, false, 5000);
  assert.equal(output.trim(), 'resumed');
  assert.ok(checks >= 4);
  assert.ok(Date.now() - started >= 2900);
});

function makeEpisode(file: string): void {
  execFileSync('ffmpeg', ['-nostdin', '-v', 'error', '-f', 'lavfi', '-i', 'color=blue:s=854x480:r=25:d=4',
    '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000:d=4', '-vf', "drawbox=x=0:y=0:w=iw:h=ih:c=red:t=fill:enable='gte(t,1)*lt(t,3)'",
    '-c:v', 'libx264', '-threads:v', '1', '-pix_fmt', 'yuv420p', '-c:a', 'aac', file]);
}

test('SponsorBlock uses private hash buckets, ignores unrelated categories and unions overlapping cuts', async () => {
  const request: typeof fetch = async input => {
    const url = new URL(input.toString());
    assert.match(url.pathname, new RegExp(`/api/skipSegments/${hash.slice(0, 4)}$`));
    assert.deepEqual(JSON.parse(url.searchParams.get('categories')!), ['sponsor', 'selfpromo']);
    assert.equal(url.searchParams.get('actionTypes'), '["skip"]');
    assert.ok(!url.href.includes(sourceId));
    const segments = [
      { category: 'sponsor', actionType: 'skip', videoDuration: 10, segment: [1, 2.4] },
      { category: 'selfpromo', actionType: 'skip', videoDuration: 10, segment: [2, 3] },
      { category: 'intro', actionType: 'skip', videoDuration: 10, segment: [0, 1] },
      { category: 'sponsor', actionType: 'mute', videoDuration: 10, segment: [6, 8] },
    ];
    return Response.json([{ videoID: 'lnifferent1', segments }, { videoID: sourceId, segments }]);
  };
  const result = await checkSponsorBlock(sourceId, 10000, request);
  assert.deepEqual(result.cuts, cuts);
  assert.equal(removedDuration(result.cuts), 2000);
});

test('missing segments are clear but provider errors and edition mismatches cannot grant clearance', async () => {
  const status = (code: number): typeof fetch => async () => new Response(null, { status: code });
  assert.deepEqual((await checkSponsorBlock(sourceId, 10000, status(404))).cuts, []);
  await assert.rejects(checkSponsorBlock(sourceId, 10000, status(429)), SponsorBlockUnavailable);
  await assert.rejects(checkSponsorBlock(sourceId, 10000, async () => Response.json([{ videoID: sourceId, hash, segments: [
    { category: 'sponsor', actionType: 'skip', videoDuration: 60, segment: [1, 3] },
  ] }])), /local edition/);
  assert.equal(youtubeSourceId(`https://www.youtube.com/watch?v=${sourceId}`), sourceId);
  assert.equal(youtubeSourceId(`https://youtu.be/${sourceId}?x=7`), sourceId);
  assert.equal(youtubeSourceId(`https://www.youtube.com.evil.example/watch?v=${sourceId}`), undefined);
});

test('timed captions and editorial ranges follow the same cut timeline', () => {
  const srt = [
    '1\n00:00:00,800 --> 00:00:01,100\nBefore',
    '2\n00:00:01,300 --> 00:00:02,200\nInside removed segment',
    '3\n00:00:02,800 --> 00:00:03,600\nAfter',
  ].join('\n\n');
  assert.equal(retimeSrt(srt, cuts), '1\n00:00:00,800 --> 00:00:01,000\nBefore\n\n2\n00:00:01,000 --> 00:00:01,600\nAfter\n');
  const ass = '[Events]\nFormat: Layer, Start, End, Style, Text\nDialogue: 0,0:00:02.30,0:00:03.70,Default,Keep comma, and style\nDialogue: 0,0:00:01.30,0:00:02.00,Default,Drop me\n';
  assert.match(retimeAss(ass, cuts), /0:00:01\.00,0:00:01\.70,Default,Keep comma, and style/);
  assert.doesNotMatch(retimeAss(ass, cuts), /Drop me/);
  const marker = { kind: 'credits' as const, source: 'manual' as const, confidence: 1, startMs: 3400 };
  const point = { atMs: 1600, enabled: true, reason: [], score: 100, confidence: 1, source: 'manual' as const };
  assert.deepEqual(retimeEditorial([marker], [point, { ...point, atMs: 3700 }], cuts, 4000), {
    markers: [{ ...marker, startMs: 1400 }], breakpoints: [{ ...point, atMs: 1700 }],
  });
});

test('real FFmpeg cut removes the marked footage and preserves geometry, audio and remapped captions', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lkp-sponsorblock-test-'));
  try {
    const file = path.join(dir, 'episode.mp4'), caption = path.join(dir, 'episode.en.srt'), staging = path.join(dir, 'stage');
    fs.mkdirSync(staging);
    makeEpisode(file);
    fs.writeFileSync(caption, '1\n00:00:03,080 --> 00:00:03,800\nAfter the marked segment\n');
    const probe = await ffprobe('ffprobe', file);
    const item: MediaItem = {
      id: 'media', showId: 'show', showTitle: 'Show', showDescription: '', description: '', episodeTitle: 'Episode',
      mediaPath: file, weight: 1, durationMs: 4000, technical: {}, enabled: true,
      subtitles: [{ path: caption, kind: 'sidecar', language: 'en', codec: 'srt' }],
    };
    const result = await prepareSponsorTrim({ item, probe, result: { version: 1, sourceId, sourceDurationMs: 4000, checkedAtMs: Date.now(), cuts },
      directory: staging, ffprobe: 'ffprobe', reserveBytes: 0, stallSeconds: 30, guard: () => undefined });
    assert.ok(Math.abs(result.durationMs - 2000) < 100);
    assert.match(fs.readFileSync(result.subtitles[0]!.path!, 'utf8'), /00:00:01,080 --> 00:00:01,800/);
    const rgb = execFileSync('ffmpeg', ['-nostdin', '-v', 'error', '-i', result.mediaPath, '-vf', 'scale=1:1,format=rgb24',
      '-an', '-c:v', 'rawvideo', '-threads:v', '1', '-f', 'rawvideo', 'pipe:1'], { timeout: 30_000 });
    assert.ok(rgb.length >= 48 * 3 && rgb.length % 3 === 0, 'Trimmed video has approximately two seconds of complete 25 fps frames');
    for (let i = 0; i < rgb.length; i += 3) assert.ok(rgb[i]! < 15 && rgb[i + 2]! > 220);
    assert.ok(fs.existsSync(file));
    assert.ok((await ffprobe('ffprobe', result.mediaPath)).streams.some(stream => stream.codec_type === 'audio'));
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('guarded backfill rolls back a failed swap, then commits the shortened asset with its replanned future and backups', async (t) => {
  t.mock.method(globalThis, 'fetch', async () => Response.json([{ videoID: sourceId, segments: [
    { category: 'sponsor', actionType: 'skip', videoDuration: 4, segment: [1, 3] },
  ] }]));
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'lkp-sponsorblock-backfill-'));
  const app = config(root), db = new LkpDatabase(app.storage.database);
  try {
    const episode = path.join(app.media.root, 'show', 'acquired', 'managed');
    const mediaPath = path.join(episode, 'episode.mp4');
    fs.mkdirSync(episode, { recursive: true });
    makeEpisode(mediaPath);
    const original = fs.readFileSync(mediaPath);
    const acquisition = { source: 'youtube', sourceId, sourceUrl: `https://www.youtube.com/watch?v=${sourceId}` };
    const media: MediaItem = { ...item('show', 1, 4000), mediaPath, technical: { acquisition } };
    const other = item('other', 1, 5000);
    fs.writeFileSync(path.join(episode, 'episode.yaml'), 'title: Episode 1\n');
    fs.writeFileSync(path.join(episode, 'ingest.json'), JSON.stringify({ item: media, candidate: acquisition }));
    db.upsertMedia([media, other]);
    const starts = Date.now() + 180_000;
    db.insertSchedule(buildScheduleEntries(db.listMedia(), app.schedule.seed, starts, starts + 20_000));
    const prior = db.listSchedule(0, Number.MAX_SAFE_INTEGER);
    assert.ok(prior.some(entry => entry.mediaId === media.id));
    const policy = { ...loadAcquisitionConfig(app, path.resolve('config/content-acquisition.yaml')), reserveBytes: 1, scheduleGuardSeconds: 30 };
    assert.equal((await auditSponsorBlock(app, db, 1, () => false)).findings[media.id]!.state, 'needs-cut');
    const competing = new AcquisitionStore(db);
    const leaseOwner = `${process.pid}:scheduler`;
    assert.equal(competing.acquire(leaseOwner, 120_000), true);
    const deferred = await applySponsorBlock(app, db, policy, 1, () => false);
    assert.equal(deferred.findings[media.id]!.state, 'deferred');
    assert.ok(deferred.findings[media.id]!.retryAtMs! > Date.now());
    assert.equal(deferred.findings[media.id]!.deferrals, 1);
    competing.release(leaseOwner);
    // Let the next explicit test pass exercise the recovery path immediately.
    const reportFile = path.join(app.storage.runtimeDirectory, 'sponsorblock', 'report.json');
    const saved = JSON.parse(fs.readFileSync(reportFile, 'utf8'));
    saved.findings[media.id].retryAtMs = 0;
    fs.writeFileSync(reportFile, JSON.stringify(saved));
    db.db.exec("CREATE TRIGGER reject_asset BEFORE UPDATE ON media_items BEGIN SELECT RAISE(ABORT, 'fixture catalogue failure'); END");
    await assert.rejects(applySponsorBlock(app, db, policy, 1, () => false), /fixture catalogue failure/);
    assert.deepEqual(fs.readFileSync(mediaPath), original);
    assert.deepEqual(db.listSchedule(0, Number.MAX_SAFE_INTEGER), prior);
    db.db.exec('DROP TRIGGER reject_asset');
    const retryReport = JSON.parse(fs.readFileSync(reportFile, 'utf8'));
    retryReport.findings[media.id].state = 'needs-cut';
    retryReport.findings[media.id].retryAtMs = 0;
    fs.writeFileSync(reportFile, JSON.stringify(retryReport));
    const report = await applySponsorBlock(app, db, policy, 1, () => false);
    assert.equal(report.findings[media.id]!.state, 'installed');
    const replacement = db.listMedia().find(row => row.id === media.id)!;
    assert.ok(replacement.durationMs < 2100);
    assert.equal(replacement.mediaPath, mediaPath);
    assert.notDeepEqual(fs.readFileSync(mediaPath), original);
    const entries = db.listSchedule(0, Number.MAX_SAFE_INTEGER);
    assert.deepEqual(validateTimeline(entries), []);
    assert.ok(entries.some(entry => entry.mediaId === media.id && entry.durationMs === replacement.durationMs));
    assert.ok(entries.filter(entry => entry.mediaId === media.id).every(entry => entry.durationMs === replacement.durationMs));
    const archives = path.join(app.media.generatedRoot, 'lkp-sponsorblock', 'originals');
    const committed = fs.readdirSync(archives).map(name => path.join(archives, name)).find(dir => fs.existsSync(path.join(dir, 'installed.json')))!;
    assert.ok(fs.existsSync(path.join(committed, 'catalogue-before.sqlite')));
    assert.deepEqual(fs.readFileSync(path.join(committed, media.id, 'episode.mp4')), original);
  } finally { db.close(); fs.rmSync(root, { recursive: true, force: true }); }
});
