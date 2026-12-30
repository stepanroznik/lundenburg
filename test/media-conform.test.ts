import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { test } from 'node:test';
import { AcquisitionStore } from '../src/acquisition/store.js';
import { LkpDatabase } from '../src/database.js';
import { ffprobe } from '../src/media.js';
import {
  CONFORM_VERSION, conformArgs, conformNeed, conformProblems, conformDirectory, defaultConformSettings, installConformed,
  keptOriginalsRoot, recoverConformSwap, runConform, type ConformContext,
} from '../src/media-conform.js';
import type { AppConfig, MediaItem } from '../src/types.js';
import { config as baseConfig, item } from './helpers.js';

const video = (width: number, height: number, rate: string, extra: Record<string, unknown> = {}) => ({
  technical: { streams: [{ index: 0, codec_type: 'video', codec_name: 'h264', width, height, pix_fmt: 'yuv420p', avg_frame_rate: rate, ...extra }, { index: 1, codec_type: 'audio', codec_name: 'aac' }] },
});

test('only sources playout must scale or re-time are selected, worst first', () => {
  const config = baseConfig('/tmp/x');
  const need = (overrides: Partial<MediaItem>) => conformNeed({ ...item('s', 1), mediaPath: '/m/a.mkv', ...overrides }, config);
  assert.equal(need(video(1920, 1080, '30/1')), undefined);
  assert.equal(need(video(1920, 1080, '30000/1001')), undefined);
  assert.equal(need(video(1920, 1080, '50/1')), undefined);
  assert.equal(need(video(1280, 720, '60000/1001')), undefined);
  assert.equal(need(video(1280, 720, '60/1')), undefined);
  assert.equal(need(video(1280, 720, '24000/1001'))?.priority, 1);
  assert.equal(need(video(1280, 720, '24/1'))?.priority, 1);
  assert.equal(need(video(640, 480, '25/1')), undefined);
  assert.equal(need(video(1920, 1080, '25/1'))?.priority, 2);
  const all = ['decimate', 'upscale', 'convert'] as const;
  const every = (overrides: Partial<MediaItem>) => conformNeed({ ...item('s', 1), mediaPath: '/m/a.mkv', ...overrides }, config, [...all]);
  assert.equal(every(video(1920, 1080, '50/1'))?.priority, 0);
  assert.equal(every(video(1280, 720, '24000/1001'))?.priority, 1);
  assert.equal(every(video(640, 480, '25/1')), undefined);
  assert.equal(every(video(1920, 1080, '25/1'))?.priority, 2);
  assert.equal(every(video(1920, 1080, '30/1')), undefined);
  assert.equal(need({ technical: { ...video(1920, 1080, '25/1').technical, conform: { version: CONFORM_VERSION } } }), undefined);
  assert.equal(need({ ...video(1920, 1080, '25/1'), mediaPath: '/m/a.avi' }), undefined);
  const withSource = (acquisition: Record<string, string>) =>
    need({ technical: { ...video(1920, 1080, '25/1').technical, acquisition } });
  assert.equal(withSource({ source: 'youtube' }), undefined);
  assert.equal(withSource({ sourceUrl: 'https://youtu.be/example' }), undefined);
  assert.equal(withSource({ sourceUrl: 'https://www.youtube.com/watch?v=example' }), undefined);
  assert.equal(withSource({ source: 'mediathek', sourceUrl: 'https://example.org/youtube.com' })?.priority, 2);
});

test('structural validation rejects moved or missing streams and changed runtime', () => {
  const config = baseConfig('/tmp/x');
  const original = { format: { duration: '100' }, streams: [
    { index: 0, codec_type: 'video', codec_name: 'h264', width: 1280, height: 720 },
    { index: 1, codec_type: 'audio', codec_name: 'opus' }, { index: 2, codec_type: 'subtitle', codec_name: 'subrip' }] };
  const good = { format: { duration: '100.03' }, streams: [
    { index: 0, codec_type: 'video', codec_name: 'h264', width: 1920, height: 1080, pix_fmt: 'yuv420p', avg_frame_rate: '30/1' },
    { index: 1, codec_type: 'audio', codec_name: 'opus' }, { index: 2, codec_type: 'subtitle', codec_name: 'subrip' }] };
  assert.deepEqual(conformProblems(original, good, config), []);
  assert.notDeepEqual(conformProblems(original, { ...good, format: { duration: '99' } }, config), []);
  assert.notDeepEqual(conformProblems(original, { ...good, streams: good.streams.slice(0, 2) }, config), []);
  assert.notDeepEqual(conformProblems(original, { ...good, streams: [good.streams[0]!, good.streams[2]!, good.streams[1]!].map((s, index) => ({ ...s, index })) }, config), []);
  assert.notDeepEqual(conformProblems(original, { ...good, streams: [{ ...good.streams[0]!, avg_frame_rate: '25/1' }, ...good.streams.slice(1)] }, config), []);
});

const hasFfmpeg = spawnSync('ffmpeg', ['-version']).status === 0;

test('encoder profile and pixel format apply only to the programme video', () => {
  const args = conformArgs('original.mp4', 'prepared.mp4', { format: {}, streams: [
    { index: 0, codec_type: 'audio' },
    { index: 1, codec_type: 'video' },
    { index: 2, codec_type: 'video', disposition: { attached_pic: 1 } },
  ] }, baseConfig('/tmp/x'), defaultConformSettings);
  assert.equal(args[args.indexOf('-profile:1') + 1], 'high');
  assert.equal(args[args.indexOf('-pix_fmt:1') + 1], 'yuv420p');
  assert.equal(args.includes('-profile:v'), false);
});

async function fixture(keepOriginals = true) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'lkp-conform-'));
  const config: AppConfig = { ...baseConfig(root), video: { ...baseConfig(root).video, width: 1280, height: 720, fps: 30 } };
  const dir = path.join(config.media.root, 'show');
  fs.mkdirSync(dir, { recursive: true });
  const original = path.join(dir, 'episode.mkv');
  fs.writeFileSync(path.join(root, 'cue.srt'), '1\n00:00:00,500 --> 00:00:01,500\nHallo\n');
  const made = spawnSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc2=size=1280x720:rate=24:duration=3',
    '-f', 'lavfi', '-i', 'sine=frequency=440:duration=3', '-i', path.join(root, 'cue.srt'),
    '-map', '0', '-map', '1', '-map', '2', '-c:v', 'libx264', '-preset', 'ultrafast', '-c:a', 'aac', '-c:s', 'srt', original]);
  assert.equal(made.status, 0, made.stderr.toString());
  const probe = await ffprobe('ffprobe', original);
  const db = new LkpDatabase(config.storage.database);
  const media: MediaItem = { ...item('show', 1, 3000), mediaPath: original, technical: { format: probe.format, streams: probe.streams } };
  db.upsertMedia([media]);
  db.insertSchedule([{ id: 'later', sequence: 1, mediaId: media.id, showId: 'show', showTitle: 'Show', episodeTitle: 'Episode', description: 'Keep',
    startsAtMs: Date.now() + 86_400_000, endsAtMs: Date.now() + 86_403_000, durationMs: 3000, mediaPath: original, audioLanguage: 'cs', subtitleLanguages: [] }]);
  const logs: string[] = [];
  const ctx: ConformContext = { config, db, settings: { ...defaultConformSettings, include: ['decimate', 'upscale', 'convert'], preset: 'ultrafast', tune: '', threads: 1, keepOriginals, reserveBytes: 0 },
    guard: () => {}, log: (message) => { logs.push(message); }, wrap: (args) => ['ffmpeg', args] };
  return { root, config, db, original, media, ctx, logs, close: () => { db.close(); fs.rmSync(root, { recursive: true, force: true }); } };
}

test('a conformed file is verified and installed at the same path and ID, keeping streams and schedule', { skip: !hasFfmpeg }, async () => {
  const f = await fixture(true);
  try {
    const schedule = f.db.db.prepare('SELECT * FROM schedule_entries').all();
    const originalBytes = fs.readFileSync(f.original);
    const result = await runConform(f.ctx);
    assert.deepEqual(result, { done: 1, failed: 0, remaining: 0 });
    const probe = await ffprobe('ffprobe', f.original);
    const v = probe.streams.find(s => s.codec_type === 'video') as { width?: number; height?: number; avg_frame_rate?: string };
    assert.deepEqual([v.width, v.height, v.avg_frame_rate], [1280, 720, '30/1']);
    assert.deepEqual(probe.streams.map(s => s.codec_type), ['video', 'audio', 'subtitle']);
    const stored = f.db.listMedia(false)[0]!;
    assert.equal(stored.id, f.media.id);
    assert.equal((stored.technical as { conform?: { version: number } }).conform?.version, CONFORM_VERSION);
    assert.equal(conformNeed(stored, f.config), undefined);
    assert.deepEqual(f.db.db.prepare('SELECT * FROM schedule_entries').all(), schedule);
    const kept = path.join(keptOriginalsRoot(f.config), f.media.id, 'episode.mkv');
    assert.deepEqual(fs.readFileSync(kept), originalBytes);
    assert.equal(fs.existsSync(conformDirectory(f.config, f.media.id)), false);
    assert.deepEqual(await runConform(f.ctx), { done: 0, failed: 0, remaining: 0 });
  } finally { f.close(); }
});

test('with --delete-originals the replaced original is removed only after a verified install', { skip: !hasFfmpeg }, async () => {
  const f = await fixture(false);
  try {
    await runConform(f.ctx);
    assert.equal(fs.existsSync(path.join(keptOriginalsRoot(f.config), f.media.id)), false);
    assert.equal(fs.readdirSync(path.dirname(f.original)).join(), 'episode.mkv');
  } finally { f.close(); }
});

test('a legacy YouTube download is excluded even when selected explicitly with original deletion enabled', { skip: !hasFfmpeg }, async () => {
  const f = await fixture(false);
  try {
    const store = new AcquisitionStore(f.db);
    const id = store.remember({
      source: 'youtube', sourceId: 'example', sourceUrl: 'https://youtu.be/example', showId: f.media.showId,
      title: f.media.episodeTitle, language: 'cs', description: '', descriptionLanguage: 'cs',
      durationMs: f.media.durationMs, size: fs.statSync(f.original).size, broadcaster: 'YouTube',
      components: [], compilation: false, format: '', available: true,
    });
    store.transition(id, 'imported', '', 0, f.media.id);
    const original = fs.readFileSync(f.original);
    assert.deepEqual(await runConform({ ...f.ctx, only: [f.media.id], dryRun: true }), { done: 0, failed: 0, remaining: 0 });
    assert.deepEqual(await runConform({ ...f.ctx, only: [f.media.id] }), { done: 0, failed: 0, remaining: 0 });
    assert.equal(fs.existsSync(conformDirectory(f.config, f.media.id)), false);
    assert.deepEqual(fs.readFileSync(f.original), original);
    const probe = await ffprobe('ffprobe', f.original);
    assert.throws(() => installConformed(f.ctx, f.media, path.join(f.root, 'replacement.mkv'), probe), /YouTube download/);
    assert.deepEqual(fs.readFileSync(f.original), original);
  } finally { f.close(); }
});

test('a broken encode fails verification and leaves the original untouched', { skip: !hasFfmpeg }, async () => {
  const f = await fixture(false);
  try {
    const before = fs.readFileSync(f.original);
    // Truncate the programme: duration and packet checks must reject it.
    f.ctx.wrap = (args) => ['ffmpeg', args.includes('libx264') ? [...args.slice(0, -1), '-t', '1', args.at(-1)!] : args];
    const result = await runConform(f.ctx);
    assert.deepEqual(result, { done: 0, failed: 1, remaining: 0 });
    assert.deepEqual(fs.readFileSync(f.original), before);
    assert.equal((f.db.listMedia(false)[0]!.technical as { conform?: unknown }).conform, undefined);
    assert.equal(fs.existsSync(path.join(conformDirectory(f.config, f.media.id), 'conformed.mkv')), false);
    const state = JSON.parse(fs.readFileSync(path.join(f.config.storage.runtimeDirectory, 'conform/state.json'), 'utf8'));
    assert.equal(state.items[f.media.id].attempts, 1);
  } finally { f.close(); }
});

test('an on-air asset is never swapped and a crash before commit restores the original', { skip: !hasFfmpeg }, async () => {
  const f = await fixture(false);
  try {
    const before = fs.readFileSync(f.original);
    const dir = conformDirectory(f.config, f.media.id);
    fs.mkdirSync(dir, { recursive: true });
    const prepared = path.join(dir, 'conformed.mkv');
    fs.writeFileSync(prepared, 'replacement');
    const probe = await ffprobe('ffprobe', f.original);
    assert.throws(() => installConformed({ ...f.ctx, guard: () => { throw new Error('on air'); } }, f.media, prepared, probe));
    assert.deepEqual(fs.readFileSync(f.original), before);
    // Simulate a crash after the rename but before SQLite committed.
    const backup = path.join(dir, 'original.mkv');
    fs.linkSync(f.original, backup);
    const stat = (file: string) => { const s = fs.statSync(file); return { size: s.size, mtimeMs: s.mtimeMs }; };
    fs.writeFileSync(path.join(dir, 'swap.json'), JSON.stringify({ operation: 'x', itemId: f.media.id, original: f.original, prepared, backup,
      oldSignature: stat(f.original), newSignature: stat(prepared) }));
    fs.renameSync(prepared, f.original);
    assert.equal(recoverConformSwap(f.ctx, dir), false);
    assert.deepEqual(fs.readFileSync(f.original), before);
    assert.equal(fs.existsSync(backup), false);
  } finally { f.close(); }
});

test('conform starts nothing while other background work goes first and pauses a running encoder', { skip: !hasFfmpeg }, async () => {
  const f = await fixture(false);
  try {
    assert.deepEqual(await runConform({ ...f.ctx, busy: () => true }), { done: 0, failed: 0, remaining: 1 });
    assert.deepEqual(f.logs, ['Conform waits for other background work']);
    // Free at the start, busy at the first check during the encode, then free again.
    let checks = 0;
    const slow = (args: string[]): [string, string[]] => ['sh', ['-c', 'sleep 6; exec ffmpeg "$@"', 'sh', ...args]];
    const result = await runConform({ ...f.ctx, busy: () => ++checks === 2, wrap: args => args.includes('libx264') ? slow(args) : ['ffmpeg', args] });
    assert.deepEqual(result, { done: 1, failed: 0, remaining: 0 });
    assert.ok(f.logs.indexOf('Conform encoder paused') < f.logs.indexOf('Conform encoder resumed'));
    assert.ok(f.logs.includes('Conform encoder paused'));
  } finally { f.close(); }
});
