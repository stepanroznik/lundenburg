import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { hasProgrammeText, suitableFrames, trailerClipStarts, trailerPicture } from '../src/intermissions/trailers/footage.js';
import { announcementWindowMs, findAnnouncements } from '../src/intermissions/trailers/announcements.js';
import { matchesTrailerPlacement, minimumTrailerSpacingMs, planTrailers, trailerSlot, trailerSpec, trailerTime } from '../src/intermissions/trailers/plan.js';
import { liveTrailers, publishTrailers, trailerRoot, writeJsonAtomic } from '../src/intermissions/trailers/publication.js';
import { fitTrailerSpeech } from '../src/intermissions/trailers/render.js';
import type { ScheduleEntry } from '../src/types.js';
import { config, item } from './helpers.js';

const zone = 'Europe/Prague';
const slotStart = Date.parse('2026-12-12T08:03:00+01:00');
const targetStart = Date.parse('2026-12-12T08:25:00+01:00');
const programme = item('tom-and-jerry', 1, 120_000);
const target: ScheduleEntry = { ...programme, id: 'target', mediaId: programme.id, sequence: 2,
  startsAtMs: targetStart, endsAtMs: targetStart + programme.durationMs, subtitleLanguages: [], listingVisibility: 'public' };
const slot: ScheduleEntry = { ...target, id: 'slot', mediaId: 'ident', showId: 'lkp-intermissions', mediaPath: '/station/ident.mp4',
  sequence: 1, startsAtMs: slotStart, endsAtMs: slotStart + 10_000, durationMs: 10_000, listingVisibility: 'hidden' };

test('a same-day trailer uses a real whole intermission and the scheduled civil time and language', () => {
  const plan = planTrailers([slot, target], [programme], zone, slotStart - 1000);
  assert.equal(plan.unplaced.length, 0);
  const chosen = plan.placements[0]!;
  assert.equal(chosen.trailer.time, '08:25');
  assert.equal(chosen.trailer.language, 'cs');
  assert.equal(chosen.trailer.presenter, 'schalinka');
  assert.match(chosen.trailer.line, /Dnes v 08:25/);
  assert.equal(chosen.trailer.frames, 300);
  assert.equal(matchesTrailerPlacement(slot, target, chosen, zone), true);
  assert.notEqual(trailerSpec({ ...target, startsAtMs: targetStart + 60_000 }, slot, zone)?.id, chosen.trailer.id);
  assert.notEqual(trailerSpec({ ...target, audioLanguage: 'en' }, slot, zone)?.id, chosen.trailer.id);
  assert.equal(matchesTrailerPlacement({ ...slot, mediaPath: '/station/new-ident.mp4' }, target, chosen, zone), false);
  assert.equal(trailerSlot({ ...slot, listingVisibility: 'public' }), false);
  assert.equal(trailerSlot({ ...slot, endsAtMs: slotStart + 12_001, durationMs: 12_001 }), false);
  assert.equal(trailerSlot({ ...slot, playoutPlan: { version: 1, programmeEventId: slot.id, sourceDurationMs: 11_000,
    durationMs: slot.durationMs, warnings: [], segments: [{ type: 'intermission', mediaPath: slot.mediaPath, durationMs: slot.durationMs, intermissionId: 'ident' }] } }), false);
});

test('an approved substitution preserves its slot and falls back when the target or exact asset changes', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lkp-trailer-publication-'));
  try {
    const app = config(dir);
    app.intermissions = { enabled: true, manifest: '/irrelevant', boundaryRate: .8, weights: { ident: 1, silent: 0, voiced: 0 } };
    const plan = planTrailers([slot, target], [programme], zone, slotStart - 1);
    const id = plan.placements[0]!.trailer.id;
    const folder = path.join(trailerRoot(app), 'approved');
    fs.mkdirSync(folder, { recursive: true });
    const sha256 = 'a'.repeat(64), mediaPath = path.join(folder, `${id}-${sha256}.mp4`);
    fs.writeFileSync(mediaPath, 'approved fixture');
    const stat = fs.statSync(mediaPath);
    let activeTarget = target;
    const db = { currentAt: (ms: number) => ms === slotStart ? slot : ms === targetStart ? activeTarget : undefined };
    const substitute = liveTrailers(app, db);
    assert.equal(substitute(slot, slotStart), slot);
    assert.equal(publishTrailers(app, db, plan, slotStart - 1), 0);
    writeJsonAtomic(path.join(folder, `${id}.json`), { id, sha256, bytes: stat.size, modifiedMs: stat.mtimeMs });
    assert.equal(publishTrailers(app, db, plan, slotStart - 1), 1);
    const aired = substitute(slot, slotStart);
    assert.equal(aired.mediaPath, mediaPath);
    assert.equal(aired.id, slot.id);
    assert.equal(aired.endsAtMs, slot.endsAtMs);
    assert.equal(aired.durationMs, slot.durationMs);
    assert.equal(aired.presentation?.block, 'trailer');
    assert.equal(publishTrailers(app, db, { placements: [], unplaced: [] }, slotStart - 1), 1);
    assert.equal(liveTrailers(app, db, () => false)(slot, slotStart), slot);
    activeTarget = { ...target, id: 'target-replanned', startsAtMs: targetStart + 120_000 };
    assert.equal(substitute(slot, slotStart), slot);
    activeTarget = target;
    fs.appendFileSync(mediaPath, 'changed');
    assert.equal(substitute(slot, slotStart), slot);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('shot selection excludes editorial ranges, slates and text, and narration must fit without cutting', () => {
  const media = { ...programme, durationMs: 180_000, editorialMarkers: [
    { kind: 'intro' as const, source: 'manual' as const, confidence: 1, startMs: 0, endMs: 35_000 },
  ] };
  assert.deepEqual(trailerClipStarts(media, 7000), [36_100, 50_600]);
  assert.equal(suitableFrames(Buffer.alloc(160 * 90 * 8, 95)), false);
  const motion = Buffer.concat([95, 98, 102, 106, 109].map(luma => Buffer.alloc(160 * 90, luma)));
  assert.equal(suitableFrames(motion), true);
  const header = 'level\tpage_num\tblock_num\tpar_num\tline_num\tword_num\tleft\ttop\twidth\theight\tconf\ttext';
  assert.equal(hasProgrammeText(`${header}\n5\t1\t1\t1\t1\t1\t32\t34\t22\t46\t93.5\tKONEC`), true);
  assert.equal(hasProgrammeText(`${header}\n5\t1\t1\t1\t1\t1\t32\t34\t22\t46\t13.5\t??`), false);
  const spec = trailerSpec(target, slot, zone)!;
  assert.equal(fitTrailerSpeech(spec, { key: 'valid', audio: 'valid.wav', duration: 5,
    cues: [{ start: .1, end: 4.8, value: 'open' }] }).speed, 1);
  assert.throws(() => fitTrailerSpeech(spec, { key: 'late', audio: 'late.wav', duration: 12,
    cues: [{ start: .1, end: 11.9, value: 'open' }] }), /too long/);
});

test('later arrivals are announced for two weeks, while the initial library is not', () => {
  const now = slotStart - 1000;
  const first = findAnnouncements(undefined, [target], [programme], now);
  assert.equal(first.announcements.size, 0);
  assert.equal(findAnnouncements(first.seen, [target], [programme], now).announcements.size, 0);

  const sequel = item('tom-and-jerry', 2, 120_000);
  sequel.season = (programme.season ?? 1) + 1;
  const airing: ScheduleEntry = { ...target, mediaId: sequel.id };
  const season = findAnnouncements(first.seen, [airing], [programme, sequel], now);
  assert.deepEqual(season.announcements.get(target.id), { kind: 'new-season', season: sequel.season });

  const fresh = findAnnouncements({ version: 1, shows: {}, seasons: {} }, [target], [programme], now);
  assert.deepEqual(fresh.announcements.get(target.id), { kind: 'new-show' });
  assert.deepEqual(findAnnouncements(fresh.seen, [target], [programme], now + 1000).announcements.get(target.id), { kind: 'new-show' });
  assert.equal(findAnnouncements(fresh.seen, [target], [programme], now + announcementWindowMs).announcements.size, 0);
});

test('an announcement has its own line and master, and an approved ordinary trailer stays until it is approved', () => {
  const ordinary = trailerSpec(target, slot, zone)!;
  const announced = new Map([[target.id, { kind: 'new-season' as const, season: 2 }]]);
  const earlier: ScheduleEntry = { ...slot, id: 'slot-0', startsAtMs: slotStart - minimumTrailerSpacingMs,
    endsAtMs: slotStart - minimumTrailerSpacingMs + slot.durationMs };
  const plan = planTrailers([earlier, slot, target], [programme], zone, earlier.startsAtMs, new Set([ordinary.id]), announced);
  assert.equal(plan.placements.length, 2);
  const news = plan.placements.find(placement => placement.trailer.announcement)!;
  assert.match(news.trailer.line, /^Nové díly: .+! Dnes v 08:25\.$/);
  assert.notEqual(news.trailer.id, ordinary.id);
  assert.notEqual(trailerSpec(target, slot, zone, { kind: 'new-season', season: 3 })?.id,
    trailerSpec(target, slot, zone, { kind: 'new-season', season: 2 })?.id);
  assert.ok(plan.placements.some(placement => placement.trailer.id === ordinary.id));
  const newsSlot = news.slotId === slot.id ? slot : earlier;
  assert.equal(matchesTrailerPlacement(newsSlot, target, news, zone), true);
});

test('the announced time is the nearest minute', () => {
  assert.equal(trailerTime(Date.parse('2026-12-31T14:29:59+01:00'), zone), '14:30');
  assert.equal(trailerTime(Date.parse('2026-12-31T14:30:29+01:00'), zone), '14:30');
});

test('a show sentence is spoken only where it fits, under the show name viewers know', () => {
  const rachel = { ...target, showTitle: 'Ms Rachel / Songs for Littles', audioLanguage: 'en' };
  const long = trailerSpec(rachel, slot, zone)!;
  assert.equal(long.title, 'Ms Rachel');
  assert.equal(long.line, 'Ms Rachel! Sing, play and learn new words together! Today at 8:25 AM.');
  assert.equal(trailerSpec(rachel, { ...slot, endsAtMs: slotStart + 5_000, durationMs: 5_000 }, zone)!.line,
    'Ms Rachel! Today at 8:25 AM.');
});

test('footage of a marked source is covered before it is used', () => {
  const app = config(os.tmpdir());
  assert.match(trailerPicture({ ...programme, showId: 'rakosnicek' }, app), /delogo=/);
  assert.doesNotMatch(trailerPicture({ ...programme, showId: 'unknown-show' }, app), /delogo/);
});
