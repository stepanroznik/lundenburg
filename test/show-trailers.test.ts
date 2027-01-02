import { createHash } from 'node:crypto';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { cleanCrop, hasProgrammeText, sideBars, suitableFrames, savedTrailerFootage, trailerClipStarts } from '../src/intermissions/trailers/footage.js';
import { announcementWindowMs, findAnnouncements } from '../src/intermissions/trailers/announcements.js';
import { introducedShows, trailerVoice } from '../src/intermissions/trailers/intros.js';
import { bookTrailers } from '../src/intermissions/trailers/booking.js';
import { produceTrailers, productionQueue, recordingLimits, withinLimits } from '../src/intermissions/trailers/produce.js';
import { matchesTrailerPlacement, minimumSlotMs, minimumTrailerSpacingMs, planTrailers, trailerSlot, trailerSlots, trailerSpec } from '../src/intermissions/trailers/plan.js';
import { bookedTrailerTimes, liveTrailers, publishTrailers, takenPlacements, trailerRoot, writeJsonAtomic } from '../src/intermissions/trailers/publication.js';
import { fitTrailerSpeech } from '../src/intermissions/trailers/render.js';
import { joinTrailerSpeech, spokenTime, trailerSpeechAtoms } from '../src/intermissions/trailers/speech.js';
import { sourceMarkBottom } from '../src/logo-cover.js';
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
  assert.equal(trailerSpec({ ...target, startsAtMs: targetStart - 2_000 }, slot, zone)?.time, '08:25');
  assert.equal(trailerSpec({ ...target, startsAtMs: targetStart + 39_000 }, slot, zone)?.time, '08:25');
  assert.equal(chosen.trailer.language, 'cs');
  assert.equal(chosen.trailer.presenter, 'schalinka');
  assert.match(chosen.trailer.line, /Dnes v 8:25/);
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
    assert.deepEqual(bookedTrailerTimes(app, db, slotStart - 1), [{ fromMs: slotStart, toMs: targetStart + 1 }]);
    activeTarget = { ...target, id: 'target-replanned', startsAtMs: targetStart + 120_000 };
    assert.equal(substitute(slot, slotStart), slot);
    // Schedule updates have no reason to protect a booking that can no longer air.
    assert.deepEqual(bookedTrailerTimes(app, db, slotStart - 1), []);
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
  const still = (...words: Array<[string, number]>) => [header, ...words.map(([word, confidence]) =>
    `5\t1\t1\t1\t1\t1\t32\t34\t22\t46\t${confidence}\t${word}`)].join('\n');
  assert.equal(hasProgrammeText([still(), still(['KONEC', 93.5]), still(['Konec.', 88])]), true);
  assert.equal(hasProgrammeText([still(['Die', 90], ['Sendung', 91], ['beginnt', 85])]), true);
  assert.equal(hasProgrammeText([still(['BIN', 85], ['au', 80]), still(['au', 82]), still(['SEEN', 62]), still(['??', 95])]), false);
  const spec = trailerSpec(target, slot, zone)!;
  const recording = (end: number) => ({ key: 'k', audio: 'k.wav', duration: end + .2, cues: [{ start: .1, end, value: 'open' as const }] });
  const joined = joinTrailerSpeech(recording(4), recording(1.6));
  assert.ok(Math.abs(joined.timeStart - 4.305) < .01 && joined.cues[1]!.start >= joined.timeStart);
  assert.equal(fitTrailerSpeech(spec, joined).speed, 1);
  assert.throws(() => fitTrailerSpeech(spec, joinTrailerSpeech(recording(9), recording(2))), /too long/);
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
  assert.match(news.trailer.line, /^Nové díly: .+! Dnes v 8:25\.$/);
  assert.notEqual(news.trailer.id, ordinary.id);
  assert.notEqual(trailerSpec(target, slot, zone, { kind: 'new-season', season: 3 })?.id,
    trailerSpec(target, slot, zone, { kind: 'new-season', season: 2 })?.id);
  assert.ok(plan.placements.some(placement => placement.trailer.id === ordinary.id));
  const newsSlot = news.slotId === slot.id ? slot : earlier;
  assert.equal(matchesTrailerPlacement(newsSlot, target, news, zone), true);
});

test('every introduced show says what it is, and the whole line fits the shortest slot', () => {
  const shortest = { ...slot, durationMs: minimumSlotMs, endsAtMs: slotStart + minimumSlotMs };
  for (const { showId, presenter, language } of introducedShows()) {
    const spec = trailerSpec({ ...target, showId, showTitle: 'Die Sendung mit dem Elefanten', audioLanguage: language }, shortest, zone)!;
    assert.equal(spec.presenter, presenter);
    assert.ok(spec.line.length <= 122, `${showId}: ${spec.line}`);
    assert.match(spec.line.slice(spec.timeAt), /^(Heute|Dnes)/);
    assert.ok(spec.timeAt > spec.title.length + 20, showId);
  }
  assert.equal(trailerSlot({ ...slot, durationMs: 5_000, endsAtMs: slotStart + 5_000 }), false);
  const rachel = trailerSpec({ ...target, showId: 'ms-rachel', showTitle: 'Ms Rachel / Songs for Littles', audioLanguage: 'en' }, slot, zone)!;
  assert.equal(rachel.title, 'Ms Rachel');
  assert.equal(rachel.line, 'Ms Rachel! Spievame, tlieskame a učíme sa prvé anglické slová. Dnes o 8:25.');
  assert.equal(rachel.presenter, 'haluschka');
});

test('footage loses side bars and the broadcaster logo in one 16:9 crop', () => {
  const marked16 = (showId: string) => sourceMarkBottom({ ...programme, showId, technical: {} });
  assert.equal(marked16('servus-kasperl'), 140);
  assert.equal(marked16('bluey'), 0);
  assert.deepEqual(cleanCrop(0, 0), { x: 0, y: 0, width: 1920, height: 1080 });
  for (const [bars, mark] of [[0, 124], [.125, 124], [.14, 0], [.125, 154]] as const) {
    const crop = cleanCrop(bars, mark);
    assert.ok(crop.y >= mark && crop.y + crop.height <= 1080);
    assert.ok(crop.x >= bars * 1920 - 1 && crop.x + crop.width <= 1920 - bars * 1920 + 1);
    assert.ok(Math.abs(crop.width / crop.height - 16 / 9) < .01);
  }
  const picture = (bar: number) => Buffer.concat([0, 1, 2, 3].map(frame => Buffer.from(Array.from({ length: 160 * 90 },
    (_, i) => i % 160 < bar || i % 160 >= 160 - bar ? (Math.floor(i / 160) < 45 ? 60 : 200) : 40 + (i * 7 + frame * 30) % 120))));
  assert.equal(sideBars(picture(20)), 23 / 160);
  assert.equal(sideBars(picture(0)), 0);
  const marked = picture(20);
  marked.fill(255, 5 * 160 + 12, 5 * 160 + 30);
  assert.equal(sideBars(marked), 0);
  assert.equal(sideBars(marked, 124), 23 / 160);
});

test('presenters share the shows evenly and keep their own language', () => {
  const counts = new Map<string, number>();
  for (const { presenter } of introducedShows()) counts.set(presenter, (counts.get(presenter) ?? 0) + 1);
  assert.equal(counts.size, 4);
  assert.ok(Math.max(...counts.values()) - Math.min(...counts.values()) <= 2);
  assert.deepEqual(trailerVoice('bluey', 'en'), { presenter: 'haluschka', language: 'sk' });
  assert.deepEqual(trailerVoice('der-kleine-maulwurf', 'zxx'), { presenter: 'schalinka', language: 'cs' });
  assert.equal(trailerVoice('bluey', 'de')?.language, 'de');
  assert.equal(trailerVoice('anything', 'fr'), undefined);
  assert.equal(trailerVoice('anything'), undefined);
});

test('Czech and Slovak times are spoken in words, while the screen keeps digits', () => {
  const say = (language: string, time: string) => spokenTime(trailerSpec({ ...target, showId: 'unknown', audioLanguage: language,
    startsAtMs: Date.parse(`2026-12-12T${time}:00+01:00`) }, slot, zone)!);
  assert.equal(say('cs', '19:00'), 'Dnes v devatenáct hodin.');
  assert.equal(say('cs', '15:29'), 'Dnes v patnáct dvacet devět.');
  assert.equal(say('cs', '12:54'), 'Dnes ve dvanáct padesát čtyři.');
  assert.equal(say('cs', '14:05'), 'Dnes ve čtrnáct nula pět.');
  assert.equal(say('cs', '09:12'), 'Dnes v devět dvanáct.');
  assert.equal(say('sk', '13:00'), 'Dnes o trinástej hodine.');
  assert.equal(say('sk', '07:30'), 'Dnes o siedmej tridsať.');
  assert.equal(say('sk', '13:45'), 'Dnes o trinástej štyridsaťpäť.');
  assert.equal(say('de', '18:50'), 'Heute um 18 Uhr 50.');
  const spec = trailerSpec(target, slot, zone)!;
  assert.match(spec.line, /8:25\.$/);
  assert.equal(trailerSpeechAtoms(spec)[0].text, spec.line.slice(0, spec.timeAt - 1));
});

test('a saved clip is reused only when it is intact, long enough and not for a new season', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lkp-trailer-clip-'));
  try {
    const spec = trailerSpec(target, slot, zone)!;
    const out = path.join(dir, 'public');
    fs.mkdirSync(out);
    fs.writeFileSync(path.join(dir, `${spec.showId}.mp4`), 'clip');
    fs.writeFileSync(path.join(dir, `${spec.showId}.json`), JSON.stringify({ showId: spec.showId, mediaId: 'm',
      sourceStartMs: 1000, sourceDurationMs: 9234, sha256: createHash('sha256').update('clip').digest('hex') }));
    assert.equal(savedTrailerFootage(spec, dir, 9234, out)?.mediaId, 'm');
    assert.equal(savedTrailerFootage(spec, dir, 11_000, out), undefined);
    assert.equal(savedTrailerFootage({ ...spec, announcement: { kind: 'new-season', season: 2 } }, dir, 9234, out), undefined);
    fs.writeFileSync(path.join(dir, `${spec.showId}.mp4`), 'changed');
    assert.equal(savedTrailerFootage(spec, dir, 9234, out), undefined);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('each day books up to four approved trailers, and unmade ones take no break from them', () => {
  const day = (offset: number) => offset * 24 * 3_600_000;
  const at = (entry: ScheduleEntry, id: string, ms: number): ScheduleEntry =>
    ({ ...entry, id, startsAtMs: entry.startsAtMs + ms, endsAtMs: entry.endsAtMs + ms });
  const entries = [0, 1].flatMap(offset => [at(slot, `slot-${offset}`, day(offset)), at(target, `target-${offset}`, day(offset))]);
  const approved = new Set([trailerSpec(target, slot, zone)!.id]);
  const plan = planTrailers(entries, [programme], zone, slotStart - 1000, approved);
  assert.deepEqual(plan.placements.map(placement => placement.slotId), ['slot-0', 'slot-1']);
  assert.equal(plan.unplaced.length, 0);

  const rival = item('unmade-show', 1, 120_000);
  const other: ScheduleEntry = { ...at(target, 'rival', -60_000), mediaId: rival.id, showId: rival.showId, showTitle: rival.showTitle };
  const contested = planTrailers([slot, other, target], [programme, rival], zone, slotStart - 1000, approved);
  assert.deepEqual(contested.placements.map(placement => placement.targetId), ['target']);
});

test('a short advertisement gives way to a trailer and keeps the break length', () => {
  const ident = { type: 'intermission' as const, mediaPath: '/ident.mp4', durationMs: 5000, intermissionId: 'ident' };
  const ad = (id: string, durationMs: number) => ({ type: 'ad' as const, mediaPath: `/${id}.mp4`, durationMs, adId: id });
  const segments = [{ type: 'ad-ident' as const, mediaPath: '/werbung.mp4', durationMs: 5000, character: 'sisi' as const },
    ad('first', 30_000), ad('last', 15_000), ident];
  const pod: ScheduleEntry = { ...slot, id: 'pod', showId: 'lkp-advertising', durationMs: 55_000, endsAtMs: slot.startsAtMs + 55_000,
    playoutPlan: { version: 1, programmeEventId: 'pod', sourceDurationMs: 55_000, durationMs: 55_000, segments, warnings: [] } };
  assert.deepEqual(trailerSlots(pod).map(view => [view.segment, view.startsAtMs - pod.startsAtMs]), [[2, 35_000]]);
  const approved = new Set([trailerSpec(target, trailerSlots(pod)[0]!, zone)!.id]);
  assert.deepEqual(planTrailers([pod, target], [programme], zone, slotStart - 1000, approved).placements.map(p => p.segment), [2]);
  const both = new Set([...approved, trailerSpec(target, slot, zone)!.id]);
  assert.deepEqual(planTrailers([pod, slot, target], [programme], zone, slotStart - 1000, both).placements.map(p => p.slotId), [slot.id]);

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lkp-trailer-ad-'));
  try {
    const app = config(dir);
    app.intermissions = { enabled: true, manifest: '/irrelevant', boundaryRate: .8, weights: { ident: 1, silent: 0, voiced: 0 } };
    const plan = planTrailers([pod, target], [programme], zone, slotStart - 1000, approved);
    const id = plan.placements[0]!.trailer.id, folder = path.join(trailerRoot(app), 'approved');
    fs.mkdirSync(folder, { recursive: true });
    const sha256 = 'a'.repeat(64), mediaPath = path.join(folder, `${id}-${sha256}.mp4`);
    fs.writeFileSync(mediaPath, 'approved fixture');
    const stat = fs.statSync(mediaPath);
    writeJsonAtomic(path.join(folder, `${id}.json`), { id, sha256, bytes: stat.size, modifiedMs: stat.mtimeMs });
    const db = { currentAt: (ms: number) => ms < pod.endsAtMs ? pod : ms === targetStart ? target : undefined };
    assert.equal(publishTrailers(app, db, plan, slotStart - 1000), 1);
    const aired = liveTrailers(app, db)(pod, slotStart).playoutPlan!.segments;
    assert.deepEqual(aired.map(s => [s.type, s.durationMs]), [['ad-ident', 5000], ['ad', 30_000], ['intermission', 4933], ['ad', 10_067], ['intermission', 5000]]);
    assert.equal(aired[3]!.mediaPath, mediaPath);
    // A film of the right length takes the place of the rest and the closing ident.
    const film = { id: 'film', title: 'Film', kind: 'silent' as const, mediaPath: '/film.mp4', durationMs: 10_000, languages: [], synopsis: '' };
    const merged = liveTrailers(app, db, undefined, () => [film])(pod, slotStart).playoutPlan!.segments;
    assert.deepEqual(merged.map(s => [s.type, s.durationMs]), [['ad-ident', 5000], ['ad', 30_000], ['ad', 10_067], ['intermission', 9933]]);
    assert.equal(merged[3]!.mediaPath, '/film.mp4');
    const bare = { ...pod, playoutPlan: { ...pod.playoutPlan!, segments: segments.slice(0, -1) } };
    assert.deepEqual(liveTrailers(app, db)(bare, slotStart).playoutPlan!.segments, bare.playoutPlan.segments);
    // Aired trailers stay on record, so a later refresh still counts them towards the day.
    publishTrailers(app, db, { placements: [], unplaced: [] }, pod.endsAtMs + 1);
    assert.equal(planTrailers([slot, target], [programme], zone, slotStart - 1000, both, new Map(), takenPlacements(app, db, pod.endsAtMs + 1)).placements.length, 0);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('a generated schedule gets its trailers booked, and a failure does not reach the generator', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lkp-trailer-booking-'));
  try {
    const app = config(dir);
    app.intermissions = { enabled: true, manifest: '/irrelevant', boundaryRate: .8, weights: { ident: 1, silent: 0, voiced: 0 } };
    const id = trailerSpec(target, slot, zone)!.id, folder = path.join(trailerRoot(app), 'approved');
    fs.mkdirSync(folder, { recursive: true });
    const sha256 = 'a'.repeat(64), mediaPath = path.join(folder, `${id}-${sha256}.mp4`);
    fs.writeFileSync(mediaPath, 'approved fixture');
    const stat = fs.statSync(mediaPath);
    writeJsonAtomic(path.join(folder, `${id}.json`), { id, sha256, bytes: stat.size, modifiedMs: stat.mtimeMs });
    const db = { currentAt: (ms: number) => ms === slotStart ? slot : ms === targetStart ? target : undefined,
      listSchedule: () => [slot, target], listMedia: () => [programme] };
    bookTrailers(db, app, slotStart - 3_600_000);
    assert.equal(bookedTrailerTimes(app, db, slotStart - 1).length, 1);
    assert.doesNotThrow(() => bookTrailers({ ...db, listMedia: () => { throw new Error('locked'); } }, app, slotStart - 3_600_000));
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('only a new time is made without review, within the recording limits', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lkp-trailer-produce-'));
  try {
    const app = config(dir);
    const plan = planTrailers([slot, target], [programme], zone, slotStart - 1000);
    const booking = { plan, approvals: new Map(), taken: [] };
    const trailer = plan.placements[0]!.trailer;
    // Without a saved clip from a reviewed trailer the show is left alone.
    assert.deepEqual(productionQueue(app, booking, slotStart - 1000), []);
    const queue = [{ trailer, characters: 20 }], asked: string[] = [];
    const make = async (_: typeof trailer, audio: 'cache' | 'tts') => { asked.push(audio); };
    fs.mkdirSync(trailerRoot(app), { recursive: true });
    assert.deepEqual((await produceTrailers(app, queue, 3, make, undefined, slotStart)).made, [trailer.id]);
    assert.deepEqual(asked, ['tts']);
    assert.equal(withinLimits([{ at: slotStart, characters: recordingLimits.day }], 1, slotStart + 1), false);
    writeJsonAtomic(path.join(trailerRoot(app), 'recordings.json'), [{ at: slotStart, characters: recordingLimits.day }]);
    assert.deepEqual((await produceTrailers(app, queue, 3, make, undefined, slotStart + 1)).made, []);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('a day is filled before shows are varied', () => {
  const minutes = (n: number) => n * 60_000;
  const at = (id: string, ms: number, durationMs = slot.durationMs): ScheduleEntry =>
    ({ ...slot, id, startsAtMs: slotStart + ms, endsAtMs: slotStart + ms + durationMs, durationMs });
  const shows = ['a-show', 'b-show', 'c-show'].map(id => item(id, 1, 120_000));
  const airing = (media: ReturnType<typeof item>, ms: number): ScheduleEntry =>
    ({ ...target, id: media.showId, mediaId: media.id, showId: media.showId, showTitle: media.showTitle, startsAtMs: slotStart + ms, endsAtMs: slotStart + ms + minutes(2) });
  const slots = [at('s0', 0), at('s1', minutes(20), 11_000), at('s2', minutes(40))];
  const [a, b, c] = [airing(shows[0]!, minutes(70)), airing(shows[1]!, minutes(12)), airing(shows[2]!, minutes(60))];
  // Show A can only use the middle break, which would block both others.
  const approved = new Set([trailerSpec(a, slots[1]!, zone)!.id, trailerSpec(b, slots[0]!, zone)!.id, trailerSpec(c, slots[2]!, zone)!.id]);
  const yesterday = (entry: ScheduleEntry) => ({ slotId: 'x', slotStartMs: slotStart - 24 * 3_600_000, slotEndMs: 0, slotMediaPath: '', targetId: 'x',
    targetStartMs: 0, trailer: trailerSpec(entry, slot, zone)! });
  const plan = planTrailers([...slots, a, b, c], shows, zone, slotStart - 1000, approved, new Map(), [yesterday(b), yesterday(c)]);
  assert.deepEqual(plan.placements.filter(p => approved.has(p.trailer.id)).map(p => p.slotId), ['s0', 's2']);
});

test('a trailer still to be made never blocks a finished one', () => {
  const minutes = (n: number) => n * 60_000;
  const at = (id: string, ms: number, durationMs = slot.durationMs): ScheduleEntry =>
    ({ ...slot, id, startsAtMs: slotStart + ms, endsAtMs: slotStart + ms + durationMs, durationMs });
  const shows = ['e-show', 't-show', 's-show'].map(id => item(id, 1, 120_000));
  const airing = (media: ReturnType<typeof item>, ms: number): ScheduleEntry =>
    ({ ...target, id: media.showId, mediaId: media.id, showId: media.showId, showTitle: media.showTitle, startsAtMs: slotStart + ms, endsAtMs: slotStart + ms + minutes(2) });
  const slots = [at('s0', 0), at('s2', minutes(40), 11_000), at('s3', minutes(60))];
  const [e, t, s] = [airing(shows[0]!, minutes(12)), airing(shows[1]!, minutes(58)), airing(shows[2]!, minutes(70))];
  // e takes t's only finished break; t's unfinished option is within half an hour of s's.
  const approved = new Set([e, t, s].map(entry => trailerSpec(entry, slot, zone)!.id));
  const yesterday = { slotId: 'x', slotStartMs: slotStart - 24 * 3_600_000, slotEndMs: 0, slotMediaPath: '', targetId: 'x',
    targetStartMs: 0, trailer: trailerSpec(s, slot, zone)! };
  const plan = planTrailers([...slots, e, t, s], shows, zone, slotStart - 1000, approved, new Map(), [yesterday]);
  assert.deepEqual(plan.placements.filter(p => approved.has(p.trailer.id)).map(p => p.slotId), ['s0', 's3']);
});
