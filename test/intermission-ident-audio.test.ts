import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mixFoley, skitScore } from '../src/intermissions/foley.js';
import { effectsFor } from '../src/intermissions/audio.js';
import { identHits, identScore, renderIdentMusic } from '../src/intermissions/ident-music.js';
import { identSync, identVoiceStarts, identFrame } from '../src/intermissions/ident-timing.js';
import { catalogue } from '../src/intermissions/catalogue.js';
import type { Film } from '../src/intermissions/model.js';

const skit = catalogue.find(s => s.kind === 'ident')!;
const film = { skit, fps: 30, cues: identVoiceStarts.map((t, i) => ({ ...skit.lines[i]!, from: identFrame(t), frames: 30, asset: {} })), logoFrom: 120, durationInFrames: 150, sfx: 'x.wav' } as unknown as Film;

test('6F ident sync points are exact and the film stays five seconds', () => {
  assert.deepEqual([...identVoiceStarts], [0, 1.14, 1.745]);
  assert.equal(identSync.bonk, 2.447);
  assert.equal(identSync.holdFrom, 2.83);
  assert.equal(film.durationInFrames / film.fps, identSync.duration);
});
test('the ident plays composed music, with accents on the visible landings and no effects', () => {
  assert.equal(effectsFor(film).length, 0);
  const score = identScore(), at = (time: number) => score.some(note => Math.abs(note.at - time) < 1e-9);
  for (const time of [...identHits.letters, identHits.star, identHits.unrollFrom, identSync.bonk]) assert.ok(at(time), `note at ${time}`);
  for (const note of score) assert.ok(note.at >= 0 && note.at < identSync.duration && Math.abs(note.pan) <= 1);
});
test('the jingle is repeatable, leaves headroom for the voices and fades to silence', () => {
  const { left, right } = renderIdentMusic(), again = renderIdentMusic();
  assert.equal(left.length, Math.ceil(48_000 * identSync.duration));
  assert.deepEqual(left, again.left);
  const peak = [...left, ...right].reduce((a, x) => Math.max(a, Math.abs(x)), 0);
  assert.ok(peak > .35 && peak <= .4201);
  assert.ok(left.slice(-48).every(x => Math.abs(x) < .001));
});
test('every other skit has its own quiet, repeatable foley', () => {
  for (const skit of catalogue.filter(s => s.kind === 'silent' && !s.scene.startsWith('christmas-'))) {
    const clip = { ...film, skit, cues: [], logoFrom: (skit.seconds! - 1) * 30, durationInFrames: skit.seconds! * 30 } as Film, score = skitScore(clip);
    assert.ok(score.foley.length >= 5 && score.notes.length >= 2, skit.id);
    for (const e of [...score.foley, ...score.notes]) assert.ok(e.at >= 0 && e.at < skit.seconds! && Math.abs(e.pan ?? 0) <= 1, `${skit.id} at ${e.at}`);
  }
  const sample = () => mixFoley('sample', 1, { foley: [{ sound: 'splash', at: .1, level: .4 }], notes: [] }).left;
  assert.deepEqual(sample(), sample());
  assert.ok(sample().every(x => Math.abs(x) < .7));
});
