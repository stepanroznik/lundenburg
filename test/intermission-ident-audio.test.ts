import assert from 'node:assert/strict';
import { test } from 'node:test';
import { effectsFor } from '../src/intermissions/audio.js';
import { identHits, identScore, renderIdentMusic } from '../src/intermissions/ident-music.js';
import { identSync, identVoiceStarts, identFrame } from '../src/intermissions/ident-timing.js';
import { catalogue } from '../src/intermissions/catalogue.js';
import type { Film } from '../src/intermissions/model.js';

const skit = catalogue.find(s => s.kind === 'ident')!;
const film = { skit, fps: 30, cues: identVoiceStarts.map((t, i) => ({ ...skit.lines[i]!, from: identFrame(t), frames: 30, asset: {} })), logoFrom: 83, durationInFrames: 113, sfx: 'x.wav' } as unknown as Film;

test('6F ident sync points are exact and the film fits its stored schedule slot', () => {
  assert.deepEqual([...identVoiceStarts], [0, 1.14, 1.745]);
  assert.equal(identSync.bonk, 2.447);
  assert.equal(identSync.holdFrom, 2.83);
  assert.equal(film.durationInFrames / film.fps, identSync.duration);
  assert.ok(identSync.duration <= 3.78);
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
test('other skits keep their effects unchanged', () => {
  const soap = catalogue.find(s => s.scene === 'soap')!;
  assert.equal(effectsFor({ ...film, skit: soap, logoFrom: 150 } as Film).length, 1);
});
