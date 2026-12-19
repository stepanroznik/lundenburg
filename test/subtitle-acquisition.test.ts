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
