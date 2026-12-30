import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { test } from 'node:test';
import { DateTime } from 'luxon';
import { LkpDatabase } from '../src/database.js';
import { loadStationConfig, profileConfig } from '../src/channels.js';
import { generateEpgXml } from '../src/epg.js';
import { afterDelay, leaveOut, maxCatchUpMs, maxLateMs, onTimeMs, pieceStartMs } from '../src/continuity.js';
import { refreshBroadcastEpg, runBroadcast, spliceSpan, startSeekMs } from '../src/playout.js';
import { prepareLogo } from '../src/logo.js';
import { config, item } from './helpers.js';
import type { ScheduleEntry } from '../src/types.js';

test('only a restart or a very long delay skips into a programme', () => {
  assert.deepEqual([-20, 0, 300, 5000, maxLateMs - 1].map(late => startSeekMs(late, false)), [0, 0, 0, 0, 0]);
  assert.equal(startSeekMs(maxLateMs + 4300, false), maxLateMs + 4300);
  assert.deepEqual([-20, 300, 125_000].map(late => startSeekMs(late, true)), [0, 300, 125_000], 'a restart joins at the exact position');
});

test('the next piece continues the clock of the last one after a short pause', () => {
  assert.equal(pieceStartMs(10_000, undefined), 10_000);
  assert.equal(pieceStartMs(10_000, 9800.4), 9800);
  assert.equal(pieceStartMs(10_000, 10_000 - maxCatchUpMs - 1), 10_000, 'a long pause stays a delay');
  assert.equal(pieceStartMs(10_000, 10_300), 10_000, 'never ahead of the clock');
});

/** Entries one after another, as [id, kind, seconds]. */
function row(...parts: Array<[string, 'programme' | 'ident' | 'gap' | 'handover' | 'outro' | 'ad' | 'clip' | 'trailer', number]>): ScheduleEntry[] {
  let at = 1_000_000;
  return parts.map(([id, kind, seconds], sequence) => {
    const startsAtMs = at; at += seconds * 1000;
    return { id, sequence, mediaId: id, showId: kind === 'ad' ? 'lkp-advertising' : kind === 'clip' || kind === 'trailer' ? 'lkp-intermissions' : kind === 'programme' ? 'show' : 'station-ln',
      showTitle: id, episodeTitle: id, description: '', startsAtMs, endsAtMs: at, durationMs: seconds * 1000, mediaPath: `/${id}`, subtitleLanguages: [],
      presentation: { profile: 'lkp' as const, kind: kind === 'ad' || kind === 'clip' ? 'programme' as const : kind === 'trailer' ? 'ident' as const : kind, ...(kind === 'trailer' ? { block: 'trailer' } : {}) } };
  });
}
const after = (entries: ScheduleEntry[], lateMs: number, shorter?: () => boolean) => {
  const result = afterDelay(entries[0], lateMs, entry => entries[entries.indexOf(entry) + 1], shorter);
  return { next: result.entry?.id, durationMs: result.entry?.durationMs, leftOut: result.leftOut.map(entry => entry.id) };
};

test('a delay is made up in idents and gaps, never in a programme, an ad or a trailer', () => {
  const show = row(['show', 'programme', 600]), next: Array<[string, 'programme', number]> = [['show', 'programme', 600]];
  assert.deepEqual(after(show, 40_000), { next: 'show', durationMs: 600_000, leftOut: [] });
  for (const kind of ['ad', 'trailer', 'handover'] as const) assert.equal(after(row(['x', kind, 5], ...next), 20_000).next, 'x', kind);
  assert.deepEqual(after(row(['ident', 'ident', 5], ...next), 5000), { next: 'show', durationMs: 600_000, leftOut: ['ident'] });
  assert.deepEqual(after(row(['outro', 'outro', 5], ['ident', 'ident', 5], ...next), 5000).leftOut, ['outro'], 'only as much as is late');
  assert.equal(after(row(['ident', 'ident', 5], ...next), 900).next, 'ident', 'a short delay is no reason to drop an ident');
  assert.equal(after(row(['clip', 'clip', 45], ...next), 5000).next, 'clip', 'leaving it out would run far ahead');
  assert.equal(after(row(['clip', 'clip', 6], ...next), 5000, () => true).next, 'clip', 'a shorter clip will play instead');
  assert.deepEqual(after(row(['gap', 'gap', 5], ...next), 3000), { next: 'gap', durationMs: 2000, leftOut: [] });
  assert.equal(after(row(['gap', 'gap', 5], ...next), 4500).next, 'show');
  assert.equal(leaveOut(5000, onTimeMs - 1), false);
});

test('after a long outage whole breaks go first', () => {
  const entries = row(['ad', 'ad', 40], ['clip', 'clip', 45], ['ident', 'ident', 5], ['show', 'programme', 600]);
  assert.deepEqual(after(entries, 100_000).leftOut, ['ad', 'clip', 'ident'], 'below the limit, the ident still makes up time');
  assert.deepEqual(after(row(['ad', 'ad', 40], ['ad-2', 'ad', 40], ['show', 'programme', 600]), 70_000).leftOut, ['ad'], 'ads air again as soon as the delay is small enough');
  assert.deepEqual(after(entries, 400_000), { next: 'show', durationMs: 600_000, leftOut: ['ad', 'clip', 'ident'] });
});

test('small delays do not add up over many programmes', () => {
  let late = 0, worst = 0;
  for (let programme = 0; programme < 500; programme++) {
    late += 300; worst = Math.max(worst, late);
    if (programme % 4 === 3) late -= after(row(['ident', 'ident', 5], ['show', 'programme', 600]), late).leftOut.length * 5000;
    assert.ok(late >= -onTimeMs);
  }
  assert.ok(worst < 7000, `worst delay ${worst} ms`);
});

/** A night on the evening channel, moved to the present. Every FFmpeg start is logged. */
function fixture(root: string, begin = '2026-10-16T21:00:00') {
  const app = config(root);
  app.video = { ...app.video, width: 320, height: 180, cpuAffinity: '', preset: 'ultrafast', bitrate: '300k', muxRate: 800000 };
  app.logo = { ...app.logo, path: path.resolve('assets/logo/lkp-logo.svg'), width: 40, left: 8, top: 8 };
  app.schedule.horizonDays = 1;
  app.station = loadStationConfig(path.resolve('.'))!; app.station.enabled = true;
  const clip = (name: string, seconds: number) => {
    const file = path.join(root, `${name}.mp4`);
    execFileSync('ffmpeg', ['-nostdin', '-v', 'error', '-f', 'lavfi', '-i', `testsrc2=s=320x180:r=30:d=${seconds}`, '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000',
      '-t', String(seconds), '-c:v', 'libx264', '-preset', 'ultrafast', '-threads', '1', '-c:a', 'aac', file], { stdio: 'pipe' });
    return file;
  };
  const files = { ident: clip('ident', 1), one: clip('one', 3), two: clip('two', 2), three: clip('three', 4) };
  app.station.assetManifest = path.join(root, 'assets.json');
  fs.writeFileSync(app.station.assetManifest, JSON.stringify({ version: 1, status: 'ready', fps: 30,
    assets: ['evening', 'morning', 'ident', 'outro', 'continuity', 'day-continuity'].map(id => ({ id, path: files.ident, durationMs: 1000, fullScreen: true, destination: 'ln' })) }));
  const real = spawnSync('sh', ['-c', 'command -v ffmpeg'], { encoding: 'utf8' }).stdout.trim(), bin = path.join(root, 'bin'), launches = path.join(root, 'launches.txt');
  fs.mkdirSync(bin); fs.writeFileSync(launches, '');
  fs.writeFileSync(path.join(bin, 'ffmpeg'), `#!/bin/sh\nfor arg do case "$arg" in */one.mp4|*/two.mp4|*/three.mp4) echo "\${arg##*/}" >> '${launches}'; break;; esac; done\nexec '${real}' "$@"\n`, { mode: 0o755 });
  prepareLogo(app); prepareLogo(profileConfig(app, 'ln'));
  const db = new LkpDatabase(app.storage.database), night = { profiles: ['ln' as const], recommendedAge: 16 as const, ratingSource: 'editorial' as const,
    category: 'science', topics: [], intensity: 'moderate' as const, timeOfNight: 'any' as const, retention: 'standard' as const, priority: 50 };
  const media = (['one', 'two', 'three'] as const).map((name, index) => ({ ...item(name, 1, [3000, 2000, 4000][index]!), mediaPath: files[name], broadcast: night }));
  db.upsertMedia(media);
  const start = DateTime.fromISO(begin, { zone: 'Europe/Prague' }).toMillis();
  let at = start, sequence = 0;
  const add = (name: 'one' | 'two' | 'three', durationMs: number, extra: Partial<ScheduleEntry> = {}): ScheduleEntry => {
    const from = media.find(m => m.mediaPath === files[name])!, startsAtMs = at; at += durationMs;
    return { id: `entry-${name}`, sequence: sequence++, mediaId: from.id, showId: from.showId, showTitle: from.showTitle, episodeTitle: name, description: '', startsAtMs,
      endsAtMs: at, durationMs, mediaPath: files[name], subtitleLanguages: [], presentation: { profile: 'ln', kind: 'programme' }, ...extra };
  };
  const station = (id: string, kind: 'ident' | 'handover', assetId: string, durationMs = 1000): ScheduleEntry => ({ ...add('one', durationMs), id, mediaId: `station-${assetId}`, showId: 'station-ln', mediaPath: files.ident, listingVisibility: 'hidden', presentation: { profile: 'ln', kind } });
  const tail = (): ScheduleEntry => ({ ...add('one', Math.max(10 * 86_400_000, Date.now() + 3 * 86_400_000 - at)), id: 'tail', mediaId: 'station-continuity', showId: 'station-ln', mediaPath: files.ident, presentation: { profile: 'ln', kind: 'gap', loop: true } });
  /** The machine hangs after the first programme: everything after it is late. */
  const hangAfterFirst = (ms: number) => {
    const finish = db.finishPlayback.bind(db); let hung = false;
    db.finishPlayback = (...args) => { finish(...args); if (!hung) { hung = true; const until = Date.now() + ms; while (Date.now() < until) { /* hangs */ } } };
  };
  return { app, db, files, media, start, add, station, tail, hangAfterFirst, bin, launches: () => fs.readFileSync(launches, 'utf8').trim().split('\n') };
}

test('a programme that follows a little late starts at its beginning, with the encoder that was waiting', { timeout: 60_000 }, async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'lkp-joins-')), originalPath = process.env.PATH, f = fixture(root);
  try {
    const plan = (entry: ScheduleEntry): ScheduleEntry => ({ ...entry, playoutPlan: { version: 1, programmeEventId: entry.id, sourceDurationMs: 4000, durationMs: 4000, warnings: [],
      segments: [0, 2000].map(fromMs => ({ type: 'content' as const, mediaId: entry.mediaId, mediaPath: entry.mediaPath, fromMs, toMs: fromMs + 2000, durationMs: 2000 })) } });
    f.db.insertSchedule([f.add('one', 3000), f.add('two', 2000), plan(f.add('three', 4000)), f.tail()]);
    // Every join is late by the time that the database needs, plus this.
    const startPlayback = f.db.startPlayback.bind(f.db), currentAt = f.db.currentAt.bind(f.db);
    f.db.currentAt = (ms: number) => { const until = Date.now() + 60; while (Date.now() < until) { /* a slow machine */ } return currentAt(ms); };
    f.db.startPlayback = startPlayback;
    process.env.PATH = `${f.bin}:${originalPath}`;
    const realStart = Date.now() + 500;
    await runBroadcast(f.db, f.app, { dryRun: true, once: false, rfAcknowledged: false, verbose: false, output: path.join(root, 'out.ts'), maxSeconds: 10.5, pastOffsetMs: realStart - f.start });
    const aired = f.db.listPlayback(f.start, f.start + 9000);
    assert.deepEqual(aired.slice(0, 3).map(a => [a.scheduleEntryId, a.status]), [['entry-one', 'completed'], ['entry-two', 'completed'], ['entry-three', 'completed']]);
    for (const attempt of aired.slice(1, 3)) {
      const late = attempt.actualStartMs - (realStart - f.start) - attempt.plannedStartMs;
      assert.ok(late > 20 && late < onTimeMs, `the join must be late for this test, was ${late} ms`);
      assert.equal(attempt.initialSeekMs, 0, `${attempt.scheduleEntryId} must not lose its beginning`);
    }
    assert.deepEqual(f.launches().slice(0, 4), ['one.mp4', 'two.mp4', 'three.mp4', 'three.mp4'], 'one encoder for each piece, none thrown away');
  } finally { process.env.PATH = originalPath; f.db.close(); fs.rmSync(root, { recursive: true, force: true }); }
});

test('a late programme ends uncut, the next starts at its beginning, and idents make up the time', { timeout: 60_000 }, async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'lkp-late-')), originalPath = process.env.PATH, f = fixture(root);
  try {
    f.db.insertSchedule([f.add('one', 3000), f.add('two', 2000), f.station('ident-1', 'ident', 'ident', 2000), f.station('ident-2', 'ident', 'ident', 2000), f.station('ident-3', 'ident', 'ident', 2000), f.add('three', 4000), f.tail()]);
    f.hangAfterFirst(maxCatchUpMs + 1000);
    process.env.PATH = `${f.bin}:${originalPath}`;
    const realStart = Date.now() + 500, shift = realStart - f.start;
    await runBroadcast(f.db, f.app, { dryRun: true, once: false, rfAcknowledged: false, verbose: false, output: path.join(root, 'out.ts'), maxSeconds: 16, pastOffsetMs: shift });
    const aired = f.db.listPlayback(f.start, f.start + 15_000).filter(a => a.scheduleEntryId !== 'tail');
    const named = (id: string) => aired.find(a => a.scheduleEntryId === `entry-${id}`)!, late = (id: string) => named(id).actualStartMs - shift - named(id).plannedStartMs;
    assert.ok(named('two').actualEndMs! - shift - named('two').plannedEndMs > 2500, 'the late programme must play to its end');
    assert.ok(late('two') > 2500, `carried forward, was ${late('two')} ms`);
    assert.ok(Math.abs(late('three')) <= onTimeMs + 300, `made up, was ${late('three')} ms`);
    assert.deepEqual(aired.slice(1).map(a => [a.initialSeekMs, a.status]), aired.slice(1).map(() => [0, 'completed']));
    assert.ok(aired.filter(a => a.scheduleEntryId.startsWith('ident')).length < 3);
    assert.deepEqual(f.launches().slice(0, 3), ['one.mp4', 'two.mp4', 'three.mp4'], 'no encoder thrown away');
  } finally { process.env.PATH = originalPath; f.db.close(); fs.rmSync(root, { recursive: true, force: true }); }
});

test('a short pause at a change of programme is caught up gradually', { timeout: 60_000 }, async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'lkp-catch-up-')), originalPath = process.env.PATH, f = fixture(root);
  try {
    f.db.insertSchedule([f.add('one', 3000), f.add('three', 4000), f.add('two', 2000), f.tail()]);
    f.hangAfterFirst(1500);
    process.env.PATH = `${f.bin}:${originalPath}`;
    const realStart = Date.now() + 500, shift = realStart - f.start, output = path.join(root, 'out.ts');
    await runBroadcast(f.db, f.app, { dryRun: true, once: false, rfAcknowledged: false, verbose: false, output, maxSeconds: 10.5, pastOffsetMs: shift });
    const [, three, two] = f.db.listPlayback(f.start, f.start + 9000);
    assert.deepEqual([three!.initialSeekMs, two!.initialSeekMs], [0, 0]);
    assert.ok(three!.actualStartMs - shift - three!.plannedStartMs > 1400, 'the pause must be there for this test');
    // At most 1.2 times real time, so that the encoder never starves the transmitter.
    const late = [three!, two!].map(piece => piece.actualEndMs! - shift - piece.plannedEndMs);
    assert.ok(late[0]! < 1100 && late[1]! < late[0]! - 200, `ended ${late.join(' and ')} ms late`);
    // The TV sees one steady clock: no step at the pause.
    const times = (JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_packets', '-show_entries', 'packet=pts_time', '-of', 'json', output], { encoding: 'utf8' })) as { packets: Array<{ pts_time: string }> }).packets.map(p => Number(p.pts_time));
    const steps = times.slice(1).map((time, index) => time - times[index]!);
    assert.ok(Math.min(...steps) > 0 && Math.max(...steps) < 0.2, `steps from ${Math.min(...steps)} to ${Math.max(...steps)} s`);
  } finally { process.env.PATH = originalPath; f.db.close(); fs.rmSync(root, { recursive: true, force: true }); }
});

test('a scrap after the last cut is left out, because it can lack a picture', () => {
  const segments = (...ranges: Array<[number, number]>) => ranges.map(([fromMs, toMs]) => ({ type: 'content' as const, mediaId: 'm', mediaPath: '/m', fromMs, toMs, durationMs: toMs - fromMs, spliceSource: true, spliceCuts: [] })) as unknown as Parameters<typeof spliceSpan>[0];
  assert.deepEqual(spliceSpan(segments([0, 458_600], [552_900, 937_600], [980_001, 980_008]), 0),
    { end: 3, durationMs: 843_300, ranges: [{ fromMs: 0, toMs: 458_600 }, { fromMs: 552_900, toMs: 937_600 }] });
  assert.deepEqual(spliceSpan(segments([0, 9000], [12_000, 12_400]), 0), { end: 2, durationMs: 9000, ranges: [{ fromMs: 0, toMs: 9000 }] }, 'still a cut programme, with its captions');
  assert.equal(spliceSpan(segments([0, 736_000], [837_000, 852_000]), 0).ranges!.length, 2);
});

test('an encoder that does not exit at the end holds the next programme up only briefly', { timeout: 60_000 }, async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'lkp-no-exit-')), originalPath = process.env.PATH, f = fixture(root);
  try {
    f.db.insertSchedule([f.add('one', 3000), f.add('three', 4000), f.add('two', 2000), f.tail()]);
    const wrapper = path.join(f.bin, 'ffmpeg'), script = fs.readFileSync(wrapper, 'utf8');
    fs.writeFileSync(wrapper, script.replace(/^exec ('.*') "\$@"$/m, `case " $* " in *"/one.mp4 "*) $1 "$@"; exec sleep 60;; esac\nexec $1 "$@"`));
    process.env.PATH = `${f.bin}:${originalPath}`;
    const realStart = Date.now() + 500, shift = realStart - f.start;
    await runBroadcast(f.db, f.app, { dryRun: true, once: false, rfAcknowledged: false, verbose: false, output: path.join(root, 'out.ts'), maxSeconds: 10.5, pastOffsetMs: shift });
    const [one, three] = f.db.listPlayback(f.start, f.start + 9000);
    assert.deepEqual([one!.status, three!.status, three!.initialSeekMs], ['completed', 'completed', 0]);
    const late = three!.actualStartMs - shift - three!.plannedStartMs;
    assert.ok(late > 800 && late < 2200, `the next one started ${late} ms late`);
  } finally { process.env.PATH = originalPath; f.db.close(); fs.rmSync(root, { recursive: true, force: true }); }
});

test('a locked database neither delays nor stops the broadcast, and the log follows later', { timeout: 60_000 }, async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'lkp-locked-')), originalPath = process.env.PATH, f = fixture(root);
  const other = new LkpDatabase(f.app.storage.database);
  try {
    f.db.insertSchedule([f.add('one', 3000), f.add('two', 2000), f.add('three', 4000), f.tail()]);
    process.env.PATH = `${f.bin}:${originalPath}`;
    const realStart = Date.now() + 500, shift = realStart - f.start;
    // Locked over two changes of programme, as while the schedule is replaced.
    const lock = setTimeout(() => other.db.exec('BEGIN IMMEDIATE'), 2000), unlock = setTimeout(() => other.db.exec('COMMIT'), 7000);
    await runBroadcast(f.db, f.app, { dryRun: true, once: false, rfAcknowledged: false, verbose: false, output: path.join(root, 'out.ts'), maxSeconds: 10.5, pastOffsetMs: shift });
    clearTimeout(lock); clearTimeout(unlock);
    const aired = f.db.listPlayback(f.start, f.start + 9000);
    assert.deepEqual(aired.map(a => [a.scheduleEntryId, a.status]), [['entry-one', 'completed'], ['entry-two', 'completed'], ['entry-three', 'completed']]);
    for (const a of aired.slice(1)) assert.ok(Math.abs(a.actualStartMs - shift - a.plannedStartMs) < 700, `${a.scheduleEntryId} started ${a.actualStartMs - shift - a.plannedStartMs} ms late`);
    assert.ok(Math.abs(aired[0]!.actualEndMs! - aired[1]!.actualStartMs) < 700, 'the time is when it happened, not when it was written');
    assert.equal(Number(f.db.db.pragma('busy_timeout', { simple: true })), 1500);
  } finally { process.env.PATH = originalPath; other.close(); f.db.close(); fs.rmSync(root, { recursive: true, force: true }); }
});

test('the last programme before the other channel is not cut either', { timeout: 60_000 }, async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'lkp-handover-')), originalPath = process.env.PATH, f = fixture(root, '2026-10-16T19:59:55');
  try {
    const kids = [1, 2].map(episode => { const mediaPath = path.join(root, `kids-${episode}.mp4`); fs.copyFileSync(f.files.one, mediaPath); return { ...item('kids', episode, 3000), mediaPath }; });
    f.db.upsertMedia(kids);
    const child = (index: number, durationMs: number): ScheduleEntry => ({ ...f.add('one', durationMs), id: `kids-${index}`, mediaId: kids[index]!.id, showId: 'kids', mediaPath: kids[index]!.mediaPath, presentation: { profile: 'lkp', kind: 'programme' } });
    f.db.insertSchedule([child(0, 2000), child(1, 3000), f.station('dusk', 'handover', 'evening'), f.add('two', 2000), f.tail()]);
    f.hangAfterFirst(maxCatchUpMs + 1000);
    process.env.PATH = `${f.bin}:${originalPath}`;
    const realStart = Date.now() + 500, shift = realStart - f.start;
    await runBroadcast(f.db, f.app, { dryRun: true, once: false, rfAcknowledged: false, verbose: false, output: path.join(root, 'out.ts'), maxSeconds: 16, pastOffsetMs: shift });
    const aired = f.db.listPlayback(f.start, f.start + 8000).slice(0, 4);
    assert.deepEqual(aired.slice(1).map(a => [a.scheduleEntryId, a.initialSeekMs, a.status]), [['kids-1', 0, 'completed'], ['dusk', 0, 'completed'], ['entry-two', 0, 'completed']]);
    assert.ok(aired[1]!.actualEndMs! - shift - aired[1]!.plannedEndMs > 2500, 'the last children\'s programme plays to its end');
  } finally { process.env.PATH = originalPath; f.db.close(); fs.rmSync(root, { recursive: true, force: true }); }
});

test('stopping in the middle of a programme ends at once', { timeout: 60_000 }, async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'lkp-stop-')), f = fixture(root);
  try {
    f.db.insertSchedule([{ ...f.tail() }]);
    let stoppedAt = 0;
    setTimeout(() => { stoppedAt = Date.now(); process.emit('SIGTERM'); }, 2500);
    await runBroadcast(f.db, f.app, { dryRun: true, once: false, rfAcknowledged: false, verbose: false, output: path.join(root, 'out.ts'), maxSeconds: 20, pastOffsetMs: Date.now() - f.start });
    assert.ok(stoppedAt && Date.now() - stoppedAt < 3000, `took ${Date.now() - stoppedAt} ms`);
  } finally { f.db.close(); fs.rmSync(root, { recursive: true, force: true }); }
});

test('the guide written while a programme runs is the same guide', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'lkp-guide-')), app = config(root), db = new LkpDatabase(app.storage.database);
  try {
    const media = item('a', 1, 3_600_000), first = Date.now() - 2 * 86_400_000;
    db.replaceMedia([media]);
    db.insertSchedule(Array.from({ length: 24 * 11 }, (_, index) => ({ id: `e${index}`, sequence: index, mediaId: media.id, showId: media.showId, showTitle: media.showTitle, episodeTitle: `Episode ${index}`,
      description: 'Popis', startsAtMs: first + index * 3_600_000, endsAtMs: first + (index + 1) * 3_600_000, durationMs: 3_600_000, mediaPath: media.mediaPath, subtitleLanguages: [] })));
    const now = Date.now();
    await refreshBroadcastEpg(db, app, 0);
    const expected = generateEpgXml(db.listSchedule(now - 86_400_000, now + app.schedule.epgDays * 86_400_000), app);
    assert.equal(fs.readFileSync(app.epg.output, 'utf8'), expected);
    assert.deepEqual(fs.readdirSync(path.dirname(app.epg.output)).filter(name => name.endsWith('.tmp')), []);
  } finally { db.close(); fs.rmSync(root, { recursive: true, force: true }); }
});
