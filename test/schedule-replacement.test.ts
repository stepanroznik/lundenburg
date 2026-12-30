import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { LkpDatabase } from '../src/database.js';
import { patientCheck, PlayoutBusy } from '../src/acquisition/io.js';
import type { ScheduleEntry } from '../src/types.js';

const entry = (id: string, sequence: number, minute: number, minutes = 1): ScheduleEntry => ({ id, sequence, mediaId: id, showId: 'show', showTitle: 'Show', episodeTitle: id,
  description: '', startsAtMs: minute * 60_000, endsAtMs: (minute + minutes) * 60_000, durationMs: minutes * 60_000, mediaPath: `/${id}.mkv`, subtitleLanguages: [], epgEventId: minute + 1 });

test('replacing part of the schedule keeps the later entries and their order', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'schedule-replacement-'));
  const db = new LkpDatabase(path.join(dir, 'live.sqlite'));
  try {
    const order = () => db.listSchedule(0, 3600_000).map(e => [e.id, e.sequence, e.epgEventId]);
    db.insertSchedule([0, 1, 2, 3, 4].map(i => entry(`old${i}`, i, i)));
    db.replaceSchedule(1, [entry('new1', 1, 1, 2)], 'old3');
    assert.deepEqual(order(), [['old0', 0, 1], ['new1', 1, 2], ['old3', 3, 4], ['old4', 4, 5]]);
    const three = [entry('a', 1, 1), entry('b', 2, 2, 0.5), entry('c', 3, 2.5, 0.5)].map((e, i) => ({ ...e, epgEventId: 100 + i }));
    assert.throws(() => db.replaceSchedule(1, three, 'old3'), /No room/);
    db.makeScheduleRoom(1, 3, 'old3', { slack: 2, chunk: 1, pauseMs: 0 });
    assert.deepEqual(order().map(row => row.slice(0, 2)), [['old0', 0], ['new1', 1], ['old3', 6], ['old4', 7]]);
    db.replaceSchedule(1, three, 'old3');
    assert.deepEqual(order().map(row => row.slice(0, 2)), [['old0', 0], ['a', 1], ['b', 2], ['c', 3], ['old3', 6], ['old4', 7]]);
    db.replaceSchedule(6, [entry('end', 6, 3)]);
    assert.deepEqual(order().map(row => row[0]), ['old0', 'a', 'b', 'c', 'end']);
  } finally { db.close(); fs.rmSync(dir, { recursive: true, force: true }); }
});

test('planning survives a short busy moment of playout but not a long one or another fault', () => {
  let fault: Error | undefined = new PlayoutBusy('busy');
  const check = patientCheck(() => { if (fault) throw fault; }, 40);
  check();
  fault = undefined; check();
  fault = new PlayoutBusy('busy'); check();
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 60);
  assert.throws(check, PlayoutBusy);
  fault = new Error('other');
  assert.throws(patientCheck(() => { throw fault; }), /other/);
});
