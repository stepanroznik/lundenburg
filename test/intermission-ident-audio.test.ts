import assert from 'node:assert/strict';
import { test } from 'node:test';
import { effectsFor } from '../src/intermissions/audio.js';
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
test('ident effects include a soft rubber bonk at 2.447s and stay inside the film', () => {
  const effects = effectsFor(film);
  const bonk = effects.find(e => e.texture === 'rubber')!;
  assert.equal(bonk.at, 2.447);
  assert.ok(bonk.level <= .08);
  for (const e of effects) assert.ok(e.at >= 0 && e.at + e.duration <= identSync.duration + 1e-9 && e.level <= .08);
  assert.equal(effects.filter(e => !e.texture).length, 4);
});
test('other skits keep their effects unchanged', () => {
  const soap = catalogue.find(s => s.scene === 'soap')!;
  assert.equal(effectsFor({ ...film, skit: soap, logoFrom: 150 } as Film).length, 1);
});
