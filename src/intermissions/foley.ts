import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { play, room, writeStereo, type Note } from './ident-music.js';
import { gestures, water, type Gesture, type WaterSet } from './water.js';
import type { Film } from './model.js';

/**
 * Sounds for the skits and the Weather show. Steve's rule: real recordings, few
 * and soft. No birds or tone-like effects, and water from water.ts (Steve rejected the recordings); the only notes are
 * a short closing melody. Recordings are CC0, see assets/foley/README.md.
 */
const rate = 48_000;
const files = {
  grass: ['footstep_grass_000', 'footstep_grass_001', 'footstep_grass_002'], snow: ['footstep_snow_000', 'footstep_snow_001', 'footstep_snow_002'],
  rustle: ['leaves-1', 'leaves-3'], leaves: ['leaves-5', 'leaves-2'], wind: ['wind-2'], thunder: ['thunder-1'],
  thud: ['impactSoft_medium_000'], ball: ['impactSoft_heavy_000'], wood: ['impactWood_light_000'], cloth: ['cloth1'],
} as const;
export type Sound = keyof typeof files | Gesture;
const isWater = (sound: Sound): sound is Gesture => (gestures as readonly string[]).includes(sound);
const waterSet = (): WaterSet => process.env.LKP_WATER === 'musical' ? 'musical' : 'natural';
export interface Foley { sound: Sound; at: number; level: number; length?: number; pan?: number }
export interface Score { foley: Foley[]; notes: Note[] }

const recordings = new Map<string, Float32Array>();
/** One recording, softened at the top, with its loudest 50 ms at a common level. */
function recording(name: string): Float32Array {
  const known = recordings.get(name); if (known) return known;
  const raw = execFileSync('ffmpeg', ['-v', 'error', '-nostdin', '-i', path.resolve('assets/foley', `${name}.mp3`), '-af', 'highpass=f=60,lowpass=f=7000', '-f', 'f32le', '-ac', '1', '-ar', String(rate), '-'], { maxBuffer: 1 << 26, timeout: 30_000 });
  const sound = new Float32Array(raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.length - raw.length % 4)), window = rate / 20;
  let loudest = 1e-9;
  for (let from = 0; from < sound.length; from += window) { let power = 0; for (let i = from; i < Math.min(sound.length, from + window); i++) power += sound[i]! ** 2; loudest = Math.max(loudest, power / window); }
  const gain = .25 / Math.sqrt(loudest), levelled = sound.map(x => x * gain);
  recordings.set(name, levelled); return levelled;
}
function make(e: Foley, take: number): Float32Array {
  if (isWater(e.sound)) return water(waterSet(), e.sound, take, e.length);
  const names = files[e.sound], source = recording(names[take % names.length]!), length = Math.min(source.length, e.length ? Math.round(e.length * rate) : source.length);
  // Cut lengths fade in and out slowly; whole recordings keep their own attack.
  const rise = e.length && e.length > 1 ? .5 * rate : 96, fall = e.length ? Math.min(.6 * rate, length * .5) : 960;
  return source.slice(0, length).map((x, i) => x * Math.min(1, i / rise, (length - i) / fall));
}

export function mixFoley(seconds: number, score: Score): { left: Float32Array; right: Float32Array } {
  const length = Math.ceil(seconds * rate), left = new Float32Array(length), right = new Float32Array(length), send = new Float32Array(length);
  const place = (sound: Float32Array, at: number, level: number, pan: number, wet: number) => {
    const from = Math.round(at * rate), angle = (pan + 1) * Math.PI / 4, l = Math.cos(angle) * 1.41 * level, r = Math.sin(angle) * 1.41 * level;
    for (let i = Math.max(0, -from); i < sound.length && from + i < length; i++) { const x = sound[i]!; left[from + i]! += x * l; right[from + i]! += x * r; send[from + i]! += x * level * wet; }
  };
  score.foley.forEach((e, i) => place(make(e, i), e.at, e.level, e.pan ?? 0, .12));
  for (const n of score.notes) place(play(n), n.at, n.level, n.pan, .3);
  const wetLeft = room(send, [1559, 1697, 1861, 2017]), wetRight = room(send, [1601, 1733, 1901, 2069]);
  for (let i = 0; i < length; i++) {
    const end = Math.min(1, i / 480, (length - i) / (.35 * rate));
    left[i] = Math.tanh((left[i]! + wetLeft[i]!) * end * 1.25) / 1.6; right[i] = Math.tanh((right[i]! + wetRight[i]!) * end * 1.25) / 1.6;
  }
  return { left, right };
}
export function writeFoley(seconds: number, score: Score, output: string): string { const { left, right } = mixFoley(seconds, score); return writeStereo(output, left, right); }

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
  const pluck = (at: number, midis: number[], gap = .12, level = .1, pan = 0) => midis.forEach((midi, i) => notes.push({ instrument: 'kalimba', at: at + i * gap, midi, level, pan }));
  const cue = (i: number) => (f.cues[i]?.from ?? f.logoFrom) / f.fps;
  switch (f.skit.scene) {
    case 'puddles':
      steps('grass', footfalls(.2, 1.6, 18), .12, -.5, -.4); s('splash', 3.05, .42, -.2); s('plop', 3.92, .2, .2); s('plop', 4.57, .26, -.2); s('drips', 5, .13, -.2);
      pluck(5.55, [72, 76, 79]); break;
    case 'flowers':
      steps('grass', footfalls(.25, 1.1, 20), .12, -.4, -.2); s('thud', 2.35, .16); s('pour', 4.65, .2, .05, 1.6); s('wood', 7.18, .08, .2);
      pluck(8.5, [72, 76, 79, 84]); break;
    case 'pool':
      // Each stroke: the hand goes in, pulls through, then drips or a kick; no two are the same.
      [1.1, 2.4, 3.7, 5, 6.3].forEach((at, i) => { const pan = -.5 + i * .2; s('reach', at, .22 - i % 2 * .04, pan); s('pull', at + .36, .15, pan); s(i % 2 ? 'kick' : 'drips', at + .88, i % 2 ? .15 : .12, pan + .1); });
      s('settle', 7.4, .13, .5); pluck(8.3, [67, 72, 76]); break;
    case 'beachball': s('ball', 1.25, .16, -.3); s('ball', 2.85, .3, .3); s('ball', 5.3, .2, .3); s('ball', 6.9, .26, -.3); pluck(7.5, [67, 72, 76]); break;
    case 'leaves':
      for (const at of [.05, 1.05]) s('rustle', at, .13, -.3); s('leaves', 3.35, .5); s('thud', 3.7, .22); s('rustle', 5.8, .2); pluck(7, [72, 76, 79]); break;
    case 'kite':
      steps('grass', footfalls(.35, 1.7, 28.9, false).filter((_, i) => i % 2 === 0), .11, .5, .15); s('wood', 3.5, .12); s('cloth', 4.1, .13); s('wind', 4.4, .32, .1, 5); pluck(7.9, [67, 72, 76, 79]); break;
    case 'snowballs': s('snow', .85, .12, -.4); s('snow', 2.6, .4, .5); s('snow', 4, .4, .3); s('thud', 4, .2, .3); pluck(5, [67, 72, 76]); break;
    case 'snowman':
      steps('snow', footfalls(.25, .7, 12.6, false), .1, -.5, -.3); for (const at of [1.3, 1.9, 2.5]) s('snow', at, .16, -.1); s('thud', 2.8, .15);
      for (const at of [3.8, 4.4]) s('snow', at, .15, .1); s('snow', 5, .2); s('snow', 9.08, .2); pluck(9.25, [72, 76, 79, 84]); break;
    // Under speech only what the picture shows.
    case 'soap': s('shower', .1, .035, -.4, Math.max(1, over - .3)); break;
    case 'dam': { const i = f.cues.findIndex(c => c.text === 'Und eine Baugenehmigung?'); s('wood', cue(i - 1) + .86, .18, -.1); break; }
    case 'vienna': steps('grass', footfalls(cue(8), Math.max(.5, over - cue(8)), 10 * (over - cue(8)), false).filter((_, i) => i % 2 === 0), .07, -.3, -.9); break;
    case 'dragon': pluck(cue(8) + .1, [60, 67, 72], .17, .05); break;
    case 'biscuits': s('wood', cue(5) + .25, .06, -.1); break;
    case 'quiet': break;
  }
  return { foley, notes };
}
export const hasSkitScore = (f: Film) => f.skit.kind !== 'ident' && !f.skit.scene.startsWith('christmas-');
