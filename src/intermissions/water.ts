/**
 * Water, built from small events: soft plops, bubbles and a low wash. Steve chose
 * this set over recordings and a musical one (1 Jan 2027). Deterministic.
 */
const rate = 48_000;
export const gestures = ['splash', 'plop', 'reach', 'pull', 'drips', 'kick', 'settle', 'pour', 'shower'] as const;
export type Gesture = typeof gestures[number];
type Random = () => number;
const seeded = (seed: number): Random => () => { seed = (seed + 0x6d2b79f5) >>> 0; let t = Math.imul(seed ^ seed >>> 15, seed | 1); t ^= t + Math.imul(t ^ t >>> 7, t | 61); return ((t ^ t >>> 14) >>> 0) / 2 ** 32; };

/** A bubble: a round, short tone that bends up as it closes. Big ones are low and loud. */
function bubble(out: Float32Array, at: number, hz: number, level: number, decay = 14 / hz + .018, bend = 3.2) {
  const first = Math.round(at * rate), count = Math.round(decay * 6 * rate); let phase = 0;
  for (let i = 0; i < count && first + i < out.length; i++) {
    const t = i / rate; phase += 2 * Math.PI * hz * (1 + bend * Math.min(t, .12)) / rate;
    out[first + i]! += (Math.sin(phase) + .12 * Math.sin(2 * phase)) * level * (1 - Math.exp(-t * 420)) * Math.exp(-t / decay);
  }
}
/** Moving water: noise kept low, broken up by its own slow ripples so that it never hisses. */
function wash(out: Float32Array, random: Random, at: number, length: number, level: number, from: number, to: number, shape: (p: number) => number) {
  const first = Math.round(at * rate), count = Math.round(length * rate); let low = 0, mid = 0, soft = 0, ripple = 1, goal = 1;
  for (let i = 0; i < count && first + i < out.length; i++) {
    const p = i / count; if (i % 1700 === 0) goal = .35 + .95 * random(); ripple += (goal - ripple) * .0016;
    const f = 2 * Math.sin(Math.PI * (from + (to - from) * p) * (.75 + .35 * ripple) / rate);
    low += f * mid; mid += f * (random() * 2 - 1 - low - 1.1 * mid); soft += (mid - soft) * .16;
    out[first + i]! += soft * level * ripple * shape(p);
  }
}
const burst = (p: number) => Math.min(1, p * 18) * (1 - p) ** 2.2, swell = (p: number) => Math.sin(Math.PI * p) ** 1.6;
const steady = (length: number) => (p: number) => Math.min(1, p * length / .35, (1 - p) * length / .5);

function make(gesture: Gesture, random: Random, length: number): Float32Array {
  const out = new Float32Array(Math.ceil((length + .5) * rate)), v = .88 + random() * .26;
  // Bubbles thin out and get smaller over time, as the surface calms.
  const scatter = (count: number, from: number, to: number, low: number, high: number, level: number) => { for (let i = 0; i < count; i++) { const p = random() ** 1.5, hz = low * (high / low) ** (random() * .7 + p * .3); bubble(out, from + p * (to - from), hz, level * (1 - .7 * p) * (.4 + .6 * random()) * (low / hz) ** .35); } };
  switch (gesture) {
    case 'splash': bubble(out, 0, 105, .75, .055, -2.5); wash(out, random, .01, .85, 1.5, 1500, 520, burst); bubble(out, .1, 210 * v, .6, .06, 5.5); bubble(out, .19, 320 * v, .3, .045, 4.5); scatter(17, .16, 1.15, 380, 1150, .24); break;
    case 'plop': bubble(out, 0, 250 * v, .65, .05, 6); wash(out, random, 0, .32, .7, 1300, 650, burst); scatter(6, .07, .5, 480, 1200, .24); break;
    case 'reach': bubble(out, 0, 215 * v, .6, .05, 5); bubble(out, .09, 350 * v, .25); wash(out, random, 0, .4, .7, 900, 500, burst); scatter(3, .12, .4, 450, 900, .2); break;
    case 'pull': wash(out, random, 0, .75, 1.5, 420, 820 * v, swell); scatter(6, .15, .7, 260, 620, .24); break;
    case 'drips': { let at = 0; for (let i = 0; i < 4; i++) { bubble(out, at, (900 - i * 120) * v * (.94 + random() * .12), .42 - i * .07, .03, 4); at += .1 + i * .05 + random() * .05; } break; }
    case 'kick': for (const at of [0, .17]) { bubble(out, at, (at ? 190 : 165) * v, .5, .045, 4); wash(out, random, at, .28, .8, 1100, 600, burst); } scatter(5, .1, .55, 450, 1000, .2); break;
    case 'settle': for (let i = 0; i < 3; i++) wash(out, random, i * length * .27, length * .42, 1 - i * .3, 380, 560, swell); scatter(5, .1, length * .8, 300, 700, .2); break;
    case 'pour': wash(out, random, 0, length, .5, 900, 1050, steady(length)); for (let t = .05; t < length - .15; t += .035 + random() * .06) bubble(out, t, 420 + random() ** 1.6 * 620 + 140 * t / length, .3 * (.4 + .6 * random()), .026); break;
    case 'shower': { // Steady and dense like falling water. Any slow change in level would rustle like leaves.
      let pink = 0, slow = 0, body = 0;
      for (let i = 0; i < length * rate; i++) {
        const white = random() * 2 - 1, edge = steady(length)(i / (length * rate));
        pink += (white - pink) * .3; slow += (pink - slow) * .035; body += (white - body) * .05;
        out[i]! += ((pink - slow) * .5 + body * .9) * edge;
      }
      // Hundreds of droplets a second on the tray, and now and then one that can be heard alone.
      for (let t = 0; t < length - .1; t -= Math.log(1 - random()) / 420) bubble(out, t, 900 + random() ** 2 * 2600, .09 * (.3 + random()) * steady(length)(t / length), .004, 1);
      for (let t = .3; t < length - .4; t += .25 + random() * .5) bubble(out, t, 420 + random() * 520, .12 * (.4 + .6 * random()), .03);
      break;
    }
  }
  return out;
}

const lengths: Record<Gesture, number> = { splash: 1.3, plop: .6, reach: .5, pull: .8, drips: .8, kick: .7, settle: 1.6, pour: 1.7, shower: 3.3 };
const cache = new Map<string, Float32Array>();
/** Every take of a gesture is a little different, so repeats never sound the same. */
export function water(gesture: Gesture, take: number, length = lengths[gesture]): Float32Array {
  const key = `${gesture} ${take} ${length}`, known = cache.get(key); if (known) return known;
  const random = seeded(take * 7919 + gestures.indexOf(gesture) * 104729), sound = make(gesture, random, length);
  let loudest = 1e-9; const window = rate / 20;
  for (let from = 0; from < sound.length; from += window) { let power = 0; for (let i = from; i < Math.min(sound.length, from + window); i++) power += sound[i]! ** 2; loudest = Math.max(loudest, power / window); }
  const levelled = sound.map((x, i) => x * .25 / Math.sqrt(loudest) * Math.min(1, (sound.length - i) / 2400)); cache.set(key, levelled); return levelled;
}
