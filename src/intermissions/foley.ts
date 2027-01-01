import { play, room, writeStereo, type Note } from './ident-music.js';
import type { Film } from './model.js';

/**
 * Foley for the skits and the weather show: each sound is built from many small
 * physical events (drops, grains, struck modes), placed left to right where the
 * picture shows it, in the small room of the channel's music. Comic accents are
 * plucked notes, never noise. Deterministic: no samples, no network, no voices.
 */
const rate = 48_000;
export type Sound = 'drops' | 'splash' | 'pour' | 'rain' | 'grass' | 'snow' | 'leaves' | 'sand' | 'thud' | 'ball' | 'wood' | 'tin' | 'crack' | 'air' | 'wind' | 'cloth' | 'birds' | 'thunder' | 'train' | 'crunch';
export interface Foley { sound: Sound; at: number; level: number; length?: number; pan?: number }
export interface Score { foley: Foley[]; notes: Note[] }

type Random = () => number;
const seeded = (id: string): Random => {
  let seed = [...id].reduce((n, c) => Math.imul(n, 31) + c.charCodeAt(0), 7) >>> 0;
  return () => { seed = (seed + 0x6d2b79f5) >>> 0; let t = Math.imul(seed ^ seed >>> 15, seed | 1); t ^= t + Math.imul(t ^ t >>> 7, t | 61); return ((t ^ t >>> 14) >>> 0) / 2 ** 32; };
};

/** Noise through a resonant band whose centre may glide. */
function band(out: Float32Array, random: Random, from: number, length: number, level: number, centre: (p: number) => number, width: number, shape: (p: number) => number) {
  let low = 0, mid = 0;
  const first = Math.round(from * rate), count = Math.round(length * rate);
  for (let i = 0; i < count && first + i < out.length; i++) {
    const p = i / count, f = 2 * Math.sin(Math.PI * Math.min(.16, centre(p) / rate));
    low += f * mid; mid += f * ((random() * 2 - 1) - low - width * mid);
    out[first + i]! += mid * width * level * shape(p);
  }
}
function tone(out: Float32Array, from: number, length: number, level: number, hz: (t: number) => number, decay: number) {
  const first = Math.round(from * rate); let phase = 0;
  for (let i = 0; i < length * rate && first + i < out.length; i++) {
    const t = i / rate; phase += 2 * Math.PI * hz(t) / rate;
    out[first + i]! += Math.sin(phase) * level * Math.exp(-t / decay) * Math.min(1, t * 700) * Math.min(1, (length - t) * 200);
  }
}
const strike = (p: number) => Math.min(1, p * 30) * (1 - p) ** 3;
const swell = (p: number) => Math.sin(Math.PI * p) ** 2;
const sustain = (length: number) => (p: number) => { const e = Math.min(1, p * length / .5, (1 - p) * length / .7); return e * e * (3 - 2 * e); };
/** A bubble closing under the surface: a tiny tone that rises as it shrinks. */
const bubble = (out: Float32Array, random: Random, at: number, level: number, size = 1) => {
  const hz = (420 + random() ** 2 * 1700) / size, decay = .012 + random() * .03 * size;
  tone(out, at, decay * 5, level * (.35 + .65 * random()), t => hz * (1 + t * 6), decay);
};
/** Many short grains: crushed snow, leaves, sand, grass. */
const grains = (out: Float32Array, random: Random, length: number, perSecond: number, hz: [number, number], grain: [number, number], level: number, shape: (p: number) => number) => {
  for (let i = 0, count = Math.round(length * perSecond); i < count; i++) {
    const p = random(), f = hz[0] * (hz[1] / hz[0]) ** random();
    band(out, random, p * length, grain[0] + random() * (grain[1] - grain[0]), level * shape(p) * (.3 + .7 * random() ** 2), () => f, .55, strike);
  }
};
const modes = (out: Float32Array, hz: number, partials: [number, number, number][], level: number) => { for (const [ratio, gain, decay] of partials) tone(out, 0, decay * 6, level * gain, () => hz * ratio, decay); };

const lengths: Record<Sound, number> = { drops: 1.5, splash: 1.3, pour: 1.5, rain: 3, grass: .16, snow: .24, leaves: 1, sand: 3, thud: .4, ball: .5, wood: .3, tin: .7, crack: .25, air: .5, wind: 4, cloth: .6, birds: 3, thunder: 2.6, train: 2, crunch: .35 };
function make(e: Foley, random: Random): Float32Array {
  const length = e.length ?? lengths[e.sound], out = new Float32Array(Math.ceil((length + .3) * rate)), v = .92 + random() * .16;
  switch (e.sound) {
    case 'drops': for (let i = 0; i < length * 7; i++) bubble(out, random, random() * length, .8); break;
    case 'splash':
      band(out, random, 0, .5, .9, p => 2600 - 1500 * p, .9, p => Math.min(1, p * 14) * (1 - p) ** 2);
      tone(out, 0, .2, .5, t => 150 - 260 * t, .05);
      for (let i = 0; i < 46; i++) bubble(out, random, .04 + random() ** 1.8 * (length - .2), .55, 1.5); break;
    case 'pour': for (let i = 0; i < length * 55; i++) bubble(out, random, random() * length, .4, .8);
      band(out, random, 0, length, .12, () => 3400, .8, sustain(length)); break;
    case 'rain': grains(out, random, length, 150, [1800, 7000], [.004, .018], .5, sustain(length));
      band(out, random, 0, length, .16, () => 2600, 1.2, sustain(length));
      for (let i = 0; i < length * 5; i++) bubble(out, random, .3 + random() * Math.max(0, length - .6), .22, .7); break;
    case 'grass': grains(out, random, length, 110, [900, 3800], [.01, .03], .55, strike); tone(out, 0, .09, .5, () => 95 * v, .025); break;
    case 'snow': grains(out, random, length, 170, [600, 2600], [.008, .022], .7, swell); tone(out, 0, .1, .35, () => 110 * v, .03); break;
    case 'leaves': grains(out, random, length, 120, [1600, 6500], [.008, .035], .65, p => Math.min(1, p * 8) * (1 - p) ** 1.1); break;
    case 'sand': band(out, random, 0, length, .5, p => 5200 + 300 * Math.sin(p * 40), .8, sustain(length)); break;
    case 'thud': tone(out, 0, length, .9, t => 62 + 70 * Math.exp(-t * 30), .08); band(out, random, 0, .12, .35, () => 420, 1, strike); break;
    case 'ball': // An air-filled skin: a short pitched thump and its hollow ring.
      tone(out, 0, length, .8, t => (168 + 60 * Math.exp(-t * 45)) * v, .06); tone(out, 0, length, .22, () => 402 * v, .045); tone(out, 0, length, .1, () => 655 * v, .03);
      band(out, random, 0, .03, .3, () => 1900, 1, strike); break;
    case 'wood': modes(out, 410 * v, [[1, .7, .035], [2.57, .3, .018], [4.9, .12, .01]], 1); band(out, random, 0, .02, .25, () => 2400, 1, strike); break;
    case 'tin': modes(out, 690 * v, [[1, .35, .12], [1.52, .3, .09], [2.31, .2, .07], [3.47, .12, .05]], 1); band(out, random, 0, .02, .2, () => 3000, 1, strike); break;
    case 'crack': for (const at of [0, .035, .05, .11]) band(out, random, at, .03, at ? .6 : 1, () => 1500 + random() * 1400, .7, strike); modes(out, 620, [[1, .3, .02]], 1); break;
    case 'air': band(out, random, 0, length, 1, p => 320 + 620 * Math.sin(Math.PI * p), .5, swell); break;
    case 'wind': { const a = random() * 6, slow = sustain(length);
      band(out, random, 0, length, 1, p => 330 + 130 * Math.sin(a + p * length * .9) + 60 * Math.sin(p * length * 2.3), .32, p => slow(p) * (.65 + .35 * Math.sin(a + p * length * 1.1)));
      break; }
    case 'cloth': for (let t = 0; t < length; t += .07 + random() * .05) band(out, random, t, .07, .5 + .5 * random(), p => 900 - 400 * p, .8, swell); break;
    case 'birds': for (let t = .15 + random() * .5; t < length - .4; t += .7 + random() * 1.3) {
      const hz = 2500 + random() * 1300, calls = 2 + Math.floor(random() * 3), up = random() < .5 ? 1 : -1;
      for (let k = 0; k < calls; k++) tone(out, t + k * .12, .09, .5, x => hz * (1 + up * x * 2.2 + .03 * k), .05);
    } break;
    case 'thunder': for (let i = 0; i < 7; i++) band(out, random, i * length * .09 * random(), length * .6, 1 - i * .1, p => 110 - 50 * p, .7, p => Math.min(1, p * 9) * (1 - p) ** 2); break;
    case 'train': for (let t = 0; t + .3 < length; t += .58) for (const d of [0, .13]) { const first = Math.round((t + d) * rate), hit = new Float32Array(Math.round(.2 * rate)); tone(hit, 0, .15, .8, () => 190, .03); band(hit, random, 0, .05, .5, () => 1300, .8, strike); hit.forEach((x, i) => { if (first + i < out.length) out[first + i]! += x; }); } break;
    case 'crunch': for (const at of [0, .09, .2]) grains(out.subarray(Math.round(at * rate)) as Float32Array, random, .08, 260, [1200, 4200], [.004, .012], .8, strike); break;
  }
  let peak = 1e-6; for (const x of out) peak = Math.max(peak, Math.abs(x));
  return out.map(x => x / peak);
}

export function mixFoley(id: string, seconds: number, score: Score): { left: Float32Array; right: Float32Array } {
  const random = seeded(id), length = Math.ceil(seconds * rate), left = new Float32Array(length), right = new Float32Array(length), send = new Float32Array(length);
  const place = (sound: Float32Array, at: number, level: number, pan: number, wet: number) => {
    const from = Math.round(at * rate), angle = (pan + 1) * Math.PI / 4, l = Math.cos(angle) * 1.41 * level, r = Math.sin(angle) * 1.41 * level;
    for (let i = Math.max(0, -from); i < sound.length && from + i < length; i++) { const x = sound[i]!; left[from + i]! += x * l; right[from + i]! += x * r; send[from + i]! += x * level * wet; }
  };
  for (const e of score.foley) place(make(e, random), e.at, e.level, e.pan ?? 0, .22);
  for (const n of score.notes) place(play(n), n.at, n.level, n.pan, .3);
  const wetLeft = room(send, [1559, 1697, 1861, 2017]), wetRight = room(send, [1601, 1733, 1901, 2069]);
  for (let i = 0; i < length; i++) {
    const end = Math.min(1, i / 480, (length - i) / (.35 * rate));
    left[i] = Math.tanh((left[i]! + wetLeft[i]!) * end * 1.25) / 1.6; right[i] = Math.tanh((right[i]! + wetRight[i]!) * end * 1.25) / 1.6;
  }
  return { left, right };
}
export function writeFoley(id: string, seconds: number, score: Score, output: string): string { const { left, right } = mixFoley(id, seconds, score); return writeStereo(output, left, right); }

const ease = (p: number) => { const c = Math.max(0, Math.min(1, p)); return c * c * (3 - 2 * c); };
/** When a foot lands: every half turn of the same eased stride the picture uses. */
export function footfalls(start: number, duration: number, radians: number, eased = true): number[] {
  const falls: number[] = [];
  for (let t = 0, last = 0; t <= duration; t += 1 / 60) { const turn = Math.floor(radians * (eased ? ease(t / duration) : t / duration) / Math.PI); if (turn > last) { falls.push(start + t); last = turn; } }
  return falls;
}

/** Sounds for one skit, on the same timeline as video/Silent.tsx and video/Voiced.tsx. */
export function skitScore(f: Film): Score {
  const foley: Foley[] = [], notes: Note[] = [], over = f.logoFrom / f.fps;
  const s = (sound: Sound, at: number, level: number, pan = 0, length?: number) => foley.push({ sound, at, level, pan, ...(length ? { length } : {}) });
  const steps = (sound: Sound, falls: number[], level: number, from: number, to = from) => falls.forEach((at, i) => s(sound, at, level * (i % 2 ? .8 : 1), from + (to - from) * i / Math.max(1, falls.length - 1)));
  const pluck = (at: number, midis: number[], gap = .11, level = .13, pan = 0, instrument: Note['instrument'] = 'kalimba') => midis.forEach((midi, i) => notes.push({ instrument, at: at + i * gap, midi, level, pan }));
  const cue = (i: number) => (f.cues[i]?.from ?? f.logoFrom) / f.fps, cueEnd = (i: number) => cue(i) + (f.cues[i]?.frames ?? 0) / f.fps;
  switch (f.skit.scene) {
    case 'puddles':
      s('birds', 0, .035, .5, 3); steps('grass', footfalls(.2, 1.6, 18), .13, -.55, -.4);
      s('air', 1.8, .07, -.3, .6); s('splash', 3.05, .5, -.2); s('thud', 3.05, .2, -.2);
      s('rain', 3.9, .2, .25, .7); s('splash', 4.57, .26, -.2); s('drops', 4.9, .09, -.2, 2.2);
      pluck(4.75, [67, 63], .2, .13, -.2); pluck(5.55, [72, 76, 79], .1, .13, .3); break;
    case 'flowers':
      s('birds', .2, .035, .5, 9.5); steps('grass', footfalls(.25, 1.1, 20), .12, -.4, -.2);
      s('snow', 2.15, .16, 0, .3); s('thud', 2.4, .16); s('tin', 3.62, .1, .2); s('pour', 4.6, .15, .05, 1.65); s('tin', 7.18, .11, .2);
      pluck(7.45, [60, 64, 67, 72, 76, 79], .17, .12, .1); pluck(8.68, [84, 88], .09, .12, .3, 'celesta'); break;
    case 'pool':
      s('birds', .2, .03, -.5, 9); s('drops', .2, .045, 0, 9.2);
      for (let at = .05; at < over - .6; at += 25 / 30) { const p = ease((at - 1) / 6.5); s('splash', at, .13 + .05 * p, -.6 + p * 1.1, .7); }
      s('pour', 4.3, .07, .2, 3); pluck(7.5, [67, 72, 76], .1, .14, .6); break;
    case 'beachball':
      s('birds', .1, .03, .5, 9); s('ball', 1.25, .22, -.3); s('air', 1.3, .07, 0, .7); s('ball', 2.85, .34, .3); s('ball', 3.07, .13, .3);
      pluck(3.5, [67, 66], .24, .13, .3); s('air', 5.15, .05, .3, .4); s('ball', 5.3, .26, .3); s('ball', 6.9, .3, -.3);
      pluck(7.15, [67, 72, 76], .1, .14, -.2); break;
    case 'leaves':
      for (const at of [0, .5, 1, 1.5, 2]) s('leaves', at + .05, .15, -.3, .38);
      steps('leaves', footfalls(.8, 1.8, 30).map(t => t - .02), .11, .5, .35);
      s('air', 2.6, .08, .2, .9); s('thud', 3.68, .32); s('leaves', 3.65, .48, 0, 1.3); s('leaves', 4.3, .13, .1, 1.1);
      pluck(4.85, [64, 63], .24, .12, -.35); s('leaves', 5.7, .2, 0, 1.2); pluck(6.95, [72, 76, 79], .1, .14, .1); break;
    case 'kite':
      s('wind', .1, .11, -.2, 5.2); s('wind', 5, .2, .2, over - 5); steps('grass', footfalls(.35, 1.7, 28.9, false), .12, .5, .15);
      s('leaves', 2.2, .1, 0, .5); s('crack', 3.5, .2); s('cloth', 4.05, .09, -.05, .6); s('air', 5.4, .14, .1, 1.1); s('cloth', 5.5, .12, .2, 1.9);
      steps('grass', footfalls(6, .9, 15.3, false), .1, .15, .3); pluck(5.5, [60, 64, 67, 71, 74, 79], .2, .12, .2); pluck(7.6, [84], 0, .11, .3, 'celesta'); break;
    case 'snowballs':
      s('wind', 0, .05, 0, over); s('snow', .85, .11, -.4, .25); s('air', 1.47, .12, -.2, .55); s('snow', 2.6, .38, .5, .3); s('wood', 2.6, .1, .5);
      s('air', 3.35, .05, .3, .6); s('snow', 4, .34, .3, .4); s('thud', 4, .2, .3); pluck(4.3, [67, 66, 65, 60], .17, .13, .3); break;
    case 'snowman':
      s('wind', 0, .04, 0, over); steps('snow', footfalls(.25, .7, 12.6, false), .13, -.5, -.3);
      for (const at of [1.25, 1.55, 1.85, 2.15, 2.45]) s('snow', at, .14, -.1, .34); s('thud', 2.8, .17); s('snow', 2.8, .22, 0, .2);
      steps('snow', footfalls(3, .7, 11.2, false), .12, .45, .25); for (const at of [3.75, 4.05, 4.35, 4.65]) s('snow', at, .12, .1, .32); s('snow', 5, .24, 0, .22);
      s('wood', 6.13, .1, .05); steps('snow', footfalls(6.4, .7, 11.2, false), .11, .3, .5); steps('snow', footfalls(7.9, 1.2, 19.2, false), .11, .5, .25);
      s('snow', 9.08, .22, 0, .22); pluck(9.15, [72, 76, 79, 84], .09, .13, 0, 'celesta'); break;
    // Under speech everything stays quiet.
    case 'soap':
      s('rain', .1, .05, -.4, Math.max(1, over - .3)); steps('wood', footfalls(0, 1.2, 12), .05, .8, .35); pluck(cueEnd(2) + .25, [67, 63], .28, .09, -.3); break;
    case 'dam': { const i = f.cues.findIndex(c => c.text === 'Und eine Baugenehmigung?');
      s('drops', .1, .03, 0, over - .3); s('birds', .3, .016, .6, over - 1); s('wood', cue(i - 1) + .86, .16, -.1); s('wood', cue(i - 1) + .98, .07, 0);
      pluck(cue(i) + 1.5, [55, 54], .3, .1, -.3); break; }
    case 'vienna':
      s('birds', .2, .018, -.5, over - .6); s('train', cue(4), .06, 0, Math.max(1, cue(7) - cue(4))); steps('grass', footfalls(cue(8), Math.max(.5, over - cue(8)), 10 * (over - cue(8)), false), .08, -.3, -.9); break;
    case 'dragon': pluck(cue(8) + .1, [60, 63, 67, 72], .17, .07, 0, 'celesta'); pluck(cueEnd(4) + .05, [67, 66], .2, .06, .3); break;
    case 'biscuits':
      s('birds', .2, .018, .6, over - .6); s('tin', cue(2) + .2, .05, -.1); s('tin', cue(5) + .2, .05, -.1); s('wood', cueEnd(5), .07, .2);
      pluck(cueEnd(5) + .15, [67, 63], .22, .09, -.3); break;
    case 'quiet':
      s('birds', .2, .016, .6, Math.max(1, cueEnd(1) - .3)); s('sand', cueEnd(1), .03, 0, Math.max(.8, cue(2) - cueEnd(1)));
      pluck(cue(2), [72, 76, 79], .09, .08, -.3); pluck(cue(3) + .2, [67, 63], .24, .07, -.3); break;
  }
  return { foley, notes };
}
export const hasSkitScore = (f: Film) => f.skit.kind !== 'ident' && !f.skit.scene.startsWith('christmas-');
