import fs from 'node:fs';
import path from 'node:path';
import { identSync } from './ident-timing.js';

// Original five-second jingle for the channel ident, in C major. Modelled
// felt piano and tuned bars, so no samples, network or licences.
// Every accent sits on a visible event; nothing in it is a noise effect.
const rate = 48_000;
export type Lead = 'felt' | 'kalimba';
type Instrument = Lead | 'bass' | 'marimba' | 'celesta' | 'pad';
export interface Note { instrument: Instrument; at: number; midi: number; level: number; pan: number; length?: number }

/** Landing times drawn by src/branding/flow/ident.js. */
export const identHits = { letters: [1.38, 1.457, 1.534, 1.611], star: 1.627, unrollFrom: 1.835, tap: identSync.bonk } as const;

export function identScore(lead: Lead = 'felt'): Note[] {
  const notes: Note[] = [];
  const add = (instrument: Instrument, at: number, midi: number, level: number, pan = 0, length?: number) =>
    notes.push({ instrument, at, midi, level, pan, ...(length ? { length } : {}) });
  // The pen writes "Lundenburg": a light line that walks to the right.
  add('bass', .02, 48, .5);
  [67, 72, 76, 74, 79, 76, 81, 83].forEach((midi, i) => {
    add(lead, .1 + i * .14, midi, .3 + .02 * (i % 2 ? 0 : 1), -.5 + i * .13);
    if (i % 2 === 0) add('marimba', .1 + i * .14, midi - 12, .2, -.4 + i * .1);
  });
  add('bass', .66, 45, .34);
  // K, i, d, s each land on their own marimba bar.
  add('bass', identHits.letters[0], 41, .46);
  [72, 76, 79, 84].forEach((midi, i) => add('marimba', identHits.letters[i]!, midi, .42 + i * .03, -.4 + i * .1));
  // The star settles on the i: one small bell and its octave.
  add('celesta', identHits.star, 88, .2, -.3);
  add('celesta', identHits.star + .083, 91, .13, -.25);
  // The ribbon unrolls right to left: a soft run up to the final chord.
  const run = [55, 59, 62, 65, 67, 71, 74, 77, 79, 83, 86];
  run.forEach((midi, i) => {
    const p = i / run.length;
    add(lead, identHits.unrollFrom + (identHits.tap - identHits.unrollFrom) * p ** .9, midi, .16 + .14 * p, .55 - .65 * p);
  });
  add('bass', identHits.unrollFrom, 43, .36);
  [55, 62, 65, 71].forEach((midi, i) => add('pad', 1.76, midi, .045, -.4 + i * .27, .72));
  // The ribbon taps the s: a warm C major landing, then a three-note tag.
  const tap = identHits.tap;
  add('bass', tap, 36, .62);
  add('bass', tap, 48, .34);
  [60, 64, 67, 72, 76].forEach((midi, i) => {
    add(lead, tap + i * .012, midi, .34, -.4 + i * .2);
    add('marimba', tap, midi, .26, -.3 + i * .15);
  });
  [48, 55, 60, 64, 67].forEach((midi, i) => add('pad', tap - .02, midi, .05, -.5 + i * .25, 1.7));
  add('celesta', tap, 84, .17, .1);
  add('celesta', tap + .28, 79, .13, -.15);
  add('celesta', tap + .42, 84, .14, 0);
  add('celesta', tap + .56, 88, .17, .2);
  return notes;
}

export const hertz = (midi: number) => 440 * 2 ** ((midi - 69) / 12);

/** Felt piano: two barely detuned strings, a cushioned hammer, dark overtones. */
function felt(midi: number, seconds: number): Float32Array {
  const f = hertz(midi), out = new Float32Array(Math.ceil(seconds * rate)), sustain = 1.1 * 2 ** ((60 - midi) / 26);
  for (const detune of [-.0004, .0004]) for (let n = 1; n <= 7; n++) {
    const partial = f * n * (1 + detune) * Math.sqrt(1 + .00025 * n * n);
    if (partial > 5_000) continue;
    const step = 2 * Math.PI * partial / rate, level = 1 / n ** 1.75, decay = sustain / n ** .8;
    for (let i = 0; i < out.length; i++) out[i]! += level * Math.sin(step * i) * Math.exp(-i / rate / decay);
  }
  return soften(out, .012);
}

/** Rounds the onset, so no note starts with a click. */
function soften(sound: Float32Array, attack: number): Float32Array {
  for (let i = 0; i < Math.min(sound.length, attack * rate); i++) sound[i]! *= .5 - .5 * Math.cos(Math.PI * i / (attack * rate));
  return sound;
}

/** Struck bars: each partial has its own decay, as in a real instrument. */
function bar(midi: number, seconds: number, partials: readonly (readonly [number, number, number])[], attack: number): Float32Array {
  const f = hertz(midi), out = new Float32Array(Math.ceil(seconds * rate));
  for (const [ratio, level, decay] of partials) {
    if (f * ratio > 17_000) continue;
    const step = 2 * Math.PI * f * ratio / rate;
    for (let i = 0; i < out.length; i++) out[i]! += level * Math.sin(step * i) * Math.exp(-i / rate / decay) * Math.min(1, i / rate / attack);
  }
  return out;
}

/** Soft ensemble: detuned, mellow voices with a slow swell. */
function pad(midi: number, seconds: number): Float32Array {
  const f = hertz(midi), tail = .7, out = new Float32Array(Math.ceil((seconds + tail) * rate));
  for (const [voice, detune] of [-.0035, .0004, .0041].entries()) for (let h = 1; h <= 6; h++) {
    const step = 2 * Math.PI * f * (1 + detune) * h / rate, level = 1 / h ** 1.9;
    for (let i = 0; i < out.length; i++) out[i]! += level * Math.sin(step * i + voice * 2.1 + h);
  }
  for (let i = 0; i < out.length; i++) {
    const t = i / rate, rise = Math.min(1, t / .22), fall = Math.min(1, Math.max(0, (seconds + tail - t) / tail));
    out[i]! *= rise * rise * (3 - 2 * rise) * fall * fall;
  }
  return out;
}

function perform(note: Note): Float32Array {
  const decay = 2 ** ((72 - note.midi) / 24);
  switch (note.instrument) {
    case 'felt': return felt(note.midi, 2.4);
    case 'kalimba': return soften(bar(note.midi, 1.8, [[1, 1, .5 * decay], [2.01, .14, .22 * decay], [5.4, .07, .05]], .001), .007);
    case 'bass': return soften(bar(note.midi, 1.7, [[1, 1, .55], [2, .32, .35], [3, .1, .18]], .001), .014);
    case 'marimba': return bar(note.midi, 1.5, [[1, 1, .34 * decay], [3.93, .1, .07 * decay]], .005);
    case 'celesta': return bar(note.midi, 2.2, [[1, 1, .75 * decay], [2.003, .18, .4 * decay], [4.02, .06, .12]], .006);
    case 'pad': return pad(note.midi, note.length ?? 1);
  }
}

/** Equal attack loudness, so the score's levels compare across instruments. */
export function play(note: Note): Float32Array {
  const sound = perform(note), window = Math.min(sound.length, .2 * rate), skip = note.instrument === 'pad' ? .2 * rate : 0;
  let power = 0;
  for (let i = skip; i < skip + window; i++) power += sound[i]! ** 2;
  const gain = .25 / Math.sqrt(power / window + 1e-9);
  return sound.map(x => x * gain);
}

/** A small wooden room, slightly different on each side. */
function room(input: Float32Array, combs: readonly number[]): Float32Array {
  const out = new Float32Array(input.length);
  for (const delay of combs) {
    const line = new Float32Array(delay); let damped = 0;
    for (let i = 0, k = 0; i < input.length; i++, k = (k + 1) % delay) {
      const x = line[k]!; damped = x * .62 + damped * .38;
      line[k] = input[i]! + damped * .8; out[i]! += x / combs.length;
    }
  }
  for (const delay of [241, 557]) {
    const line = new Float32Array(delay);
    for (let i = 0, k = 0; i < out.length; i++, k = (k + 1) % delay) {
      const x = line[k]!, y = x - .5 * out[i]!; line[k] = out[i]! + .5 * y; out[i] = y;
    }
  }
  return out;
}

export function renderIdentMusic(seconds: number = identSync.duration, lead?: Lead): { left: Float32Array; right: Float32Array } {
  const length = Math.ceil(seconds * rate), left = new Float32Array(length), right = new Float32Array(length), send = new Float32Array(length);
  for (const note of identScore(lead)) {
    const sound = play(note), from = Math.round(note.at * rate), angle = (note.pan + 1) * Math.PI / 4;
    const l = Math.cos(angle) * note.level, r = Math.sin(angle) * note.level, wet = note.level * (note.instrument === 'bass' ? .06 : .3);
    for (let i = 0; i < sound.length && from + i < length; i++) {
      const fade = Math.min(1, (sound.length - i) / 2400), x = sound[i]! * fade;
      left[from + i]! += x * l; right[from + i]! += x * r; send[from + i]! += x * wet;
    }
  }
  const wetLeft = room(send, [1559, 1697, 1861, 2017]), wetRight = room(send, [1601, 1733, 1901, 2069]);
  let peak = 1e-6;
  for (let i = 0; i < length; i++) {
    const end = Math.min(1, (length - i) / (.9 * rate)), fade = end * end * (3 - 2 * end);
    left[i] = (left[i]! + wetLeft[i]!) * fade; right[i] = (right[i]! + wetRight[i]!) * fade;
    peak = Math.max(peak, Math.abs(left[i]!), Math.abs(right[i]!));
  }
  // Leaves headroom for the three voices above it.
  const gain = .42 / peak;
  return { left: left.map(x => x * gain), right: right.map(x => x * gain) };
}

export function writeIdentMusic(output: string, seconds?: number, lead?: Lead): string {
  const { left, right } = renderIdentMusic(seconds, lead), data = Buffer.alloc(44 + left.length * 4);
  data.write('RIFF'); data.writeUInt32LE(data.length - 8, 4); data.write('WAVEfmt ', 8);
  data.writeUInt32LE(16, 16); data.writeUInt16LE(1, 20); data.writeUInt16LE(2, 22);
  data.writeUInt32LE(rate, 24); data.writeUInt32LE(rate * 4, 28); data.writeUInt16LE(4, 32); data.writeUInt16LE(16, 34);
  data.write('data', 36); data.writeUInt32LE(left.length * 4, 40);
  left.forEach((x, i) => { data.writeInt16LE(Math.round(x * 32767), 44 + i * 4); data.writeInt16LE(Math.round(right[i]! * 32767), 46 + i * 4); });
  fs.mkdirSync(path.dirname(output), { recursive: true }); fs.writeFileSync(output, data);
  return output;
}
