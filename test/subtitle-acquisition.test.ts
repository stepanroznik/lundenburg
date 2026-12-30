import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { LkpDatabase } from '../src/database.js';
import { ContentAcquisition } from '../src/acquisition/service.js';
import { enrichSubtitles, publisherSubtitleSources, validateSrt } from '../src/acquisition/enrichment.js';
import { subtitleBudget, subtitleProviderError } from '../src/acquisition/subtitle-maintenance.js';
import { SubtitleHttpError, subtitleRetryAt } from '../src/acquisition/subtitle-network.js';
import { loadAcquisitionConfig, type Candidate } from '../src/acquisition/model.js';
import { scheduledCaptions } from '../src/missing-captions.js';
import { readTeletextSubtitle } from '../src/teletext-subtitles.js';
import { validateSidecar } from '../src/acquisition/subtitle-text.js';
import { config, item } from './helpers.js';

const caption = '1\n00:00:01,000 --> 00:00:02,000\nGuten Morgen!\n';

function fixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'lkp-subtitle-acquisition-'));
  const app = config(root);
  fs.mkdirSync(app.media.root, { recursive: true });
  const policy = loadAcquisitionConfig({ ...app, projectRoot: path.resolve('.') });
  Object.assign(policy, { reserveBytes: 1, metadataRequestsPerRun: 0, subtitleProviders: [], credentialsFile: path.join(root, 'absent.env') });
  const db = new LkpDatabase(app.storage.database), service = new ContentAcquisition(app, db, policy);
  return { root, app, policy, db, service, dispose() { db.close(); fs.rmSync(root, { recursive: true, force: true }); } };
}

test('all subtitle cues must fit the current edition and contain readable text', () => {
  assert.ok(validateSrt(caption, 2500));
  assert.ok(validateSrt(caption.replaceAll('\n', '\r\n'), 2500));
  for (const bad of [caption + '\ninvalid', caption.replace('00:00:01', '00:99:01'),
    caption.replace('00:00:02', '00:00:12'), caption.replace('Guten Morgen!', ''), caption.replace('Guten', 'Gu\u0000ten')])
    assert.ok(!validateSrt(bad, 2500));
});

test('legacy SRT with extra separators remains usable without rewriting original captions', async () => {
  const { root, dispose } = fixture();
  const file = path.join(root, 'legacy.de.srt');
  const legacy = caption + '\nDialogue on a second paragraph.\n\n2\n00:00:03,000 --> 00:00:04,000\nGuten Abend!\n';
  try {
    fs.writeFileSync(file, legacy);
    assert.equal(validateSrt(legacy, 5000), false);
    assert.equal(await validateSidecar(file, 5000, () => {}), true);
    assert.equal(fs.readFileSync(file, 'utf8'), legacy);
    fs.writeFileSync(file, legacy.replace('00:00:04,000', '00:01:04,000'));
    assert.equal(await validateSidecar(file, 5000, () => {}), false);
  } finally { dispose(); }
});

test('subtitle backfill visits unsubscribed library assets, rejects bad timing, and resumes without provider calls', async () => {
  const { app, db, service, dispose } = fixture();
  try {
    const media = { ...item('independent-library', 1, 9000), mediaPath: path.join(app.media.root, 'movie.mkv') };
    fs.writeFileSync(media.mediaPath, 'Video only serves as a path for sidecar fixtures');
    fs.writeFileSync(path.join(app.media.root, 'movie.de.srt'), caption);
    fs.writeFileSync(path.join(app.media.root, 'movie.cs.srt'), caption.replace('00:00:02', '00:01:02'));
    db.upsertMedia([media]);
    const result = await service.run({ subtitleBackfill: { limit: 25, localOnly: true } });
    assert.equal(result.assetsVisited, 1);
    assert.equal(result.readyTeletext, 1);
    assert.equal(result.remainingLocal, 0);
    const [updated] = db.listMedia();
    assert.deepEqual(updated?.subtitles.map(t => [t.language, t.syncStatus]).sort(), [['cs', 'failed'], ['de', 'unknown']]);
    assert.equal(readTeletextSubtitle({ mediaPath: media.mediaPath } as never, updated, app)?.cues[0]?.text, 'Guten Morgen!');
    assert.equal(db.db.prepare('SELECT COUNT(*) FROM subtitle_tracks').pluck().get(), 2);
    assert.equal((await service.run({ subtitleBackfill: { limit: 25, localOnly: true } })).assetsVisited, 0);
    assert.equal((service.subtitleReport(true) as { checked: number; readyTeletext: number }).checked, 1);
  } finally { dispose(); }
});

/** Stands in for the compiled subtitle renderer and the check of its output. */
function fakeRenderer(app: ReturnType<typeof config>): void {
  const renderer = path.join(app.projectRoot, 'runtime/tools/dvb-subtitles/render'), probe = path.join(app.projectRoot, 'ffprobe');
  fs.mkdirSync(path.dirname(renderer), { recursive: true });
  fs.writeFileSync(renderer, `#!/bin/sh\n[ "$1" = --verify ] && echo '{"nonempty":1,"maxDepth":4}' || cp "$1" "$2"\n`, { mode: 0o755 });
  fs.writeFileSync(probe, `#!/bin/sh\necho '{"streams":[{"codec_name":"dvb_subtitle","tags":{"language":"deu"}}]}'\n`, { mode: 0o755 });
  app.media.ffprobe = probe;
}

test('captions missing for the next 14 days are prepared first, soonest first, even when their check is not due', async () => {
  const { app, db, service, dispose } = fixture();
  fakeRenderer(app);
  try {
    const day = 86_400_000, media = ['new', 'far', 'later', 'soon'].map((name, index) => {
      const mediaPath = path.join(app.media.root, `${name}.mkv`), sidecar = path.join(app.media.root, `${name}.de.srt`);
      fs.writeFileSync(mediaPath, name); fs.writeFileSync(sidecar, caption);
      return { ...item(name, index + 1, 9000), id: name, mediaPath, technical: name === 'new' ? { acquisition: { acquiredAt: Date.now() } } : {},
        subtitles: [{ language: 'de', kind: 'sidecar' as const, codec: 'subrip', path: sidecar, syncStatus: 'unknown' as const }] };
    });
    db.upsertMedia(media);
    const cuts = [{ startMs: 3000, endMs: 4000 }];
    db.insertSchedule(([['soon', 1], ['later', 5], ['far', 30]] as const).map(([name, days], index) => ({ id: `entry-${name}`, sequence: index, mediaId: name, showId: name,
      showTitle: name, episodeTitle: name, description: name, startsAtMs: Date.now() + days * day, endsAtMs: Date.now() + days * day + 9000, durationMs: 9000,
      mediaPath: path.join(app.media.root, `${name}.mkv`), audioLanguage: 'de', subtitleLanguages: ['de'],
      ...(name === 'soon' ? { playoutPlan: { version: 1 as const, segments: [{ type: 'content' as const, mediaId: name, mediaPath: path.join(app.media.root, `${name}.mkv`),
        fromMs: 0, toMs: 3000, durationMs: 3000, spliceSource: true, spliceCuts: cuts }] } } : {}) })) as never);
    // Both were checked just now, so without the schedule they would wait a week.
    for (const name of ['soon', 'later']) db.db.prepare('INSERT INTO acquisition_state(key,value) VALUES(?,?)')
      .run(`subtitle-backfill-v1:${name}`, JSON.stringify({ localCheckedAt: Date.now(), nextLocalAt: Date.now() + 7 * day, validationRevision: 3 }));
    const missing = () => scheduledCaptions(db.listSchedule(Date.now(), Date.now() + 14 * day), new Map(db.listMedia().map(row => [row.id, row])), app)
      .filter(row => row.missing.length).map(row => row.mediaId);
    const visited = () => (db.db.prepare("SELECT key FROM acquisition_state WHERE key LIKE 'subtitle-backfill-v1:%'").pluck().all() as string[]).map(key => key.split(':')[1]).sort();
    assert.deepEqual(missing(), ['soon', 'later']);
    const run = () => service.run({ subtitleBackfill: { limit: 1, localOnly: true } });
    assert.equal((await run()).remainingScheduled, 1);
    assert.deepEqual(missing(), ['later'], 'the planned edit of the soonest programme is ready');
    assert.equal((await run()).remainingScheduled, 0);
    assert.deepEqual(missing(), []);
    assert.deepEqual(visited(), ['later', 'soon'], 'the new asset waited');
    await run();
    assert.deepEqual(visited(), ['later', 'new', 'soon'], 'then the usual order goes on');
    // With nothing left to do, the schedule is only gone through again after 15 minutes.
    fs.rmSync(path.join(app.media.generatedRoot, 'lkp-subtitles'), { recursive: true });
    assert.equal((await run()).remainingScheduled, 0);
    assert.deepEqual(missing(), ['soon', 'later']);
    db.db.prepare("UPDATE acquisition_state SET value=? WHERE key='subtitle-scheduled-check'").run(`${Date.now() - 16 * 60_000}:0`);
    assert.equal((await run()).remainingScheduled, 1);
    assert.deepEqual(missing(), ['later']);
  } finally { dispose(); }
});

test('a scheduled programme whose captions cannot be prepared does not use up every run', async () => {
  const { app, db, service, dispose } = fixture();
  try {
    const mediaPath = path.join(app.media.root, 'broken.mkv'), sidecar = path.join(app.media.root, 'broken.de.srt');
    fs.writeFileSync(mediaPath, 'x'); fs.writeFileSync(sidecar, caption.replace('00:00:02', '00:00:01'));
    db.upsertMedia([{ ...item('broken', 1, 9000), id: 'broken', mediaPath, subtitles: [{ language: 'de', kind: 'sidecar', codec: 'subrip', path: sidecar, syncStatus: 'unknown' }] }]);
    const at = Date.now() + 86_400_000;
    db.insertSchedule([{ id: 'entry', sequence: 0, mediaId: 'broken', showId: 'broken', showTitle: 'x', episodeTitle: 'x', description: 'x',
      startsAtMs: at, endsAtMs: at + 9000, durationMs: 9000, mediaPath, audioLanguage: 'de', subtitleLanguages: ['de'] }]);
    fs.rmSync(sidecar); // The caption file is gone: preparing it fails.
    assert.equal((await service.run({ subtitleBackfill: { limit: 5, localOnly: true } })).assetsVisited, 1);
    const second = await service.run({ subtitleBackfill: { limit: 5, localOnly: true } });
    assert.deepEqual([second.assetsVisited, second.remainingScheduled], [0, 1], 'it still counts as missing');
  } finally { dispose(); }
});

test('an original publisher caption is mapped through the recorded SponsorBlock edit', async () => {
  const { app, policy, dispose } = fixture(), originalFetch = globalThis.fetch;
  try {
    const media = { ...item('fixture', 1, 8000), mediaPath: path.join(app.media.root, 'movie.mp4'), technical: {
      acquisition: { sponsorBlock: { version: 1, sourceId: '01234567890', sourceDurationMs: 10000, checkedAtMs: 1,
        cuts: [{ startMs: 2000, endMs: 4000 }] } },
    } };
    const c: Candidate = {
      source: 'youtube', sourceId: '01234567890', sourceUrl: 'https://www.youtube.com/watch?v=01234567890',
      showId: media.showId, title: media.episodeTitle, language: 'de', description: '', descriptionLanguage: 'de',
      durationMs: 8000, size: 0, broadcaster: 'YouTube', subtitleUrl: 'https://publisher.example/edition',
      components: [], compilation: false, format: 'episode', available: true,
    };
    globalThis.fetch = async () => new Response('1\n00:00:05,000 --> 00:00:06,000\nGuten Morgen!\n');
    const [track] = await enrichSubtitles(media, c, policy, () => undefined);
    assert.equal(track?.syncStatus, 'adjusted');
    assert.match(fs.readFileSync(track!.path!, 'utf8'), /00:00:03,000 --> 00:00:04,000/);
    assert.deepEqual(await enrichSubtitles(media, c, policy, () => undefined), [], 'cannot replace an existing sidecar');
  } finally { globalThis.fetch = originalFetch; dispose(); }
});

test('publisher captions retain source timing for an uncut SponsorBlock edition', async () => {
  const { app, policy, dispose } = fixture(), originalFetch = globalThis.fetch;
  try {
    const media = { ...item('fixture', 1, 10000), mediaPath: path.join(app.media.root, 'uncut.mp4'), technical: {
      acquisition: { sponsorBlock: { version: 1, timelineMode: 'source', sourceId: '01234567890', sourceDurationMs: 10000, checkedAtMs: 1,
        cuts: [{ startMs: 2000, endMs: 4000 }] } },
    } };
    const c: Candidate = {
      source: 'youtube', sourceId: '01234567890', sourceUrl: 'https://www.youtube.com/watch?v=01234567890',
      showId: media.showId, title: media.episodeTitle, language: 'de', description: '', descriptionLanguage: 'de',
      durationMs: 10000, size: 0, broadcaster: 'YouTube', subtitleUrl: 'https://publisher.example/edition',
      components: [], compilation: false, format: 'episode', available: true,
    };
    globalThis.fetch = async () => new Response('1\n00:00:05,000 --> 00:00:06,000\nGuten Morgen!\n');
    const [track] = await enrichSubtitles(media, c, policy, () => undefined);
    assert.equal(track?.syncStatus, 'unknown');
    assert.match(fs.readFileSync(track!.path!, 'utf8'), /00:00:05,000 --> 00:00:06,000/);
  } finally { globalThis.fetch = originalFetch; dispose(); }
});

test('provider cooldown and anonymous OpenSubtitles quota survive worker batches', () => {
  const { policy, service, dispose } = fixture();
  try {
    const store = service.store;
    for (let i = 0; i < 4; i++) assert.equal(subtitleBudget(policy, store)('download', 'opensubtitles'), true);
    assert.equal(subtitleBudget(policy, store)('download', 'opensubtitles'), false);
    const now = Date.now(), limit = subtitleRetryAt(new Headers({ 'retry-after': '120' }), now);
    assert.equal(limit, now + 120_000);
    subtitleProviderError(store, 'subdl', new SubtitleHttpError(429, limit));
    assert.equal(subtitleBudget(policy, store)('search', 'subdl'), false);
    assert.equal(subtitleBudget(policy, store)('search', 'source'), true);
  } finally { dispose(); }
});

test('publisher selection accepts manual language variants and ignores automatic captions', () => {
  assert.deepEqual(publisherSubtitleSources({
    subtitles: { 'en-US': [{ ext: 'json3', url: 'https://publisher.example/json' }, { ext: 'vtt', url: 'https://publisher.example/vtt' }],
      slk: [{ ext: 'srt', url: 'https://publisher.example/sk' }] },
    automatic_captions: { de: [{ ext: 'vtt', url: 'https://publisher.example/auto' }] },
  }, 'en'), [
    { language: 'en', url: 'https://publisher.example/vtt' },
    { language: 'sk', url: 'https://publisher.example/sk' },
  ]);
});
