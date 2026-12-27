import assert from 'node:assert/strict';
import { test } from 'node:test';
import { generateEpgXml } from '../src/epg.js';
import { trainMotion } from '../src/branding/Junction.js';
import { junctionFrame } from '../src/logo.js';
import fs from 'node:fs';
import { buildScheduleEntries } from '../src/schedule.js';
import { parseDateTime } from '../src/util.js';
import { config, item } from './helpers.js';

test('Europe/Prague date parsing respects both DST transitions', () => {
  const zone = 'Europe/Prague';
  assert.equal(parseDateTime('2026-03-30', zone) - parseDateTime('2026-03-29', zone), 23 * 3_600_000);
  assert.equal(parseDateTime('2026-10-26', zone) - parseDateTime('2026-10-25', zone), 25 * 3_600_000);
});

test('Junction runs backwards through P and settles exactly on the committed Classic mark', () => {
  const rest = fs.readFileSync('assets/logo/lkp-logo.svg', 'utf8');
  assert.equal(junctionFrame(0), rest);
  assert.equal(junctionFrame(1), rest);
  const corner = junctionFrame(0, true);
  assert.notEqual(corner, rest);
  assert.equal(junctionFrame(1, true), corner);
  assert.match(junctionFrame(.45, true), /M208 199Q255 178 255 144V35[^"]+" stroke="url\(#corner-1\)" stroke-dasharray/);
  assert.match(junctionFrame(.45), /M199 180Q228 163 228 127V25[^"]+" stroke="url\(#junction-1\)" stroke-dasharray/);
  const frames = Array.from({ length: 101 }, (_, i) => trainMotion(i / 100));
  assert.ok(frames.every(({ bounce }) => Math.abs(bounce) <= 2.1));
  assert.ok(frames.some(({ bounce }) => Math.abs(bounce) > 1));
  assert.equal(frames.at(-1)!.bounce, 0);
  assert.equal(frames.at(-1)!.wheelAngle, 4 * 360);
  assert.ok(frames.every((f, i) => !i || f.wheelAngle > frames[i - 1]!.wheelAngle));
  assert.match(junctionFrame(.25), /translate\(281 198\) rotate\(225\)/);
  assert.match(junctionFrame(.25), /translate\(334 198\) rotate\(225\)/);
});

test('EPG represents canonical full event times and descriptions', () => {
  const c = config('/tmp/lkp-test');
  const entry = buildScheduleEntries([item('a', 1, 1_470_500)], 'seed', Date.UTC(2026, 8, 19, 16), Date.UTC(2026, 8, 19, 16, 25))[0]!;
  const xml = generateEpgXml([entry], c);
  assert.match(xml, /start_time="2026-09-19 16:00:00"/);
  assert.match(xml, /duration="00:24:30"/);
  assert.match(xml, /Show a: Episode 1/);
  assert.match(xml, /Episode 1 description/);
});

test('fractional boundaries and hidden continuity produce a contiguous DVB guide', () => {
  const c = config('/tmp/lkp-test');
  const start = Date.UTC(2026, 8, 19, 16) + 700;
  const entries = buildScheduleEntries([item('a', 1, 1_470_500), item('b', 1, 1_362_300)], 'seed', start, start + 4_000_000);
  const first = entries[0]!;
  const hidden = { ...first, id: 'ident', showId: 'lkp-intermissions', startsAtMs: first.endsAtMs, endsAtMs: first.endsAtMs + 5056, durationMs: 5056, listingVisibility: 'hidden' as const };
  const later = entries.slice(1).map((e) => ({ ...e, startsAtMs: e.startsAtMs + 5056, endsAtMs: e.endsAtMs + 5056 }));
  const xml = generateEpgXml([first, hidden, ...later], c);
  const events = [...xml.matchAll(/start_time="([^"]+)" duration="(\d+):(\d+):(\d+)"/g)].map((m) => ({ start: Date.parse(m[1]!.replace(' ', 'T') + 'Z'), duration: (Number(m[2]) * 3600 + Number(m[3]) * 60 + Number(m[4])) * 1000 }));
  assert.equal(events.length, entries.length);
  for (let i = 1; i < events.length; i++) assert.equal(events[i]!.start, events[i - 1]!.start + events[i - 1]!.duration);
  assert.doesNotMatch(xml, /running_status="running"/);
});
