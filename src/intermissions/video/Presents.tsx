import type { ReactNode } from 'react';
import type { Film } from '../model.js';
import { Gift } from '../../characters/ChristmasProps.js';
import { hedgehogParcels } from '../../characters/Hedgehog.js';
import { Actor } from './Actor.js';
import { Outdoor, Shadow, smooth, ink } from './Scenery.js';
import { parcelStarts, presentsBeats as B } from '../christmas-timing.js';
import { Star } from './Christmas.js';

type P = [number, number];
const S = 1.3, Y = 520, TABLE = 790;
/** Gifts wait on the table in pick-up order; the tiny one is last. */
const GIFT_X: number[] = [900, 1000, 1100, 1185];
const gx = (i: number): number => GIFT_X[i]!;
const giftY = (i: number) => TABLE - 28 * hedgehogParcels[i]!.size * S;
const STAND = GIFT_X.map(x => x - 170);
const START_X = 640, REST: P = [79, 168];

/** Piecewise smooth keyframes: [time, value] pairs, eased between neighbours. */
function key(t: number, frames: [number, number][]): number {
  if (t <= frames[0]![0]) return frames[0]![1];
  for (let i = 1; i < frames.length; i++) {
    const [t1, v1] = frames[i]!, [t0, v0] = frames[i - 1]!;
    if (t < t1) return v0 + (v1 - v0) * smooth((t - t0) / (t1 - t0));
  }
  return frames[frames.length - 1]![1];
}
const keyP = (t: number, frames: [number, P][]): P => [key(t, frames.map(([a, p]) => [a, p[0]])), key(t, frames.map(([a, p]) => [a, p[1]]))];
const bez = (a: P, c: P, b: P, u: number): P => [(1 - u) ** 2 * a[0] + 2 * (1 - u) * u * c[0] + u * u * b[0], (1 - u) ** 2 * a[1] + 2 * (1 - u) * u * c[1] + u * u * b[1]];
const clamp01 = (n: number) => Math.max(0, Math.min(1, n));
/** Decaying wobble after a moment, for squash and wobble follow-through. */
const ring = (t: number, at: number, amp: number, rate = 18, decay = 6) => t < at ? 0 : amp * Math.cos((t - at) * rate) * Math.exp(-(t - at) * decay);

/** Where a point of the hedgehog rig lands on screen for a given pose (mirrors Hedgehog.tsx transforms). */
function toWorld(p: P, pose: { x: number; y: number; crouch: number; bend: number; rotate?: number }): P {
  const sy = 1 - pose.crouch * .11;
  let [x, y] = [p[0], p[1] * sy + pose.crouch * 30];
  const a = pose.bend * Math.PI / 180, dy = y - 265;
  [x, y] = [x * Math.cos(a) - dy * Math.sin(a), 265 + x * Math.sin(a) + dy * Math.cos(a)];
  const r = (pose.rotate ?? 0) * Math.PI / 180;
  [x, y] = [x * Math.cos(r) - y * Math.sin(r), x * Math.sin(r) + y * Math.cos(r)];
  return [pose.x + x * S, pose.y + y * S];
}

function SnowPuff({ x, y, age, size = 1 }: { x: number; y: number; age: number; size?: number }) {
  if (age < 0 || age > .7) return null;
  const p = age / .7;
  return <g fill="#fbfdff" stroke="#cfdde3" strokeWidth="3" opacity={1 - p}>
    {[-1, -.55, -.15, .2, .6, 1].map((d, i) => <circle key={i} cx={x + d * (60 + 120 * p) * size} cy={y - Math.sin(Math.PI * Math.min(1, p * 1.4)) * (30 + i % 3 * 18) * size} r={(10 + i % 2 * 6) * (1 - p * .5) * size}/>)}
  </g>;
}
function Sparkle({ x, y, age }: { x: number; y: number; age: number }) {
  if (age < 0 || age > .5) return null;
  return <g opacity={1 - age / .5}>{[0, 1, 2, 3].map(n => {
    const a = n * Math.PI / 2 + .6, d = 30 + age * 150;
    return <Star key={n} x={x + Math.cos(a) * d} y={y + Math.sin(a) * d * .8} size={.22 - age * .2} rotate={age * 400}/>;
  })}</g>;
}

/** Ein Geschenk zu viel: he tosses each gift onto his spines, the tiny last one is the one too many. */
export function Presents({ film, frame }: { film: Film; frame: number }) {
  const t = frame / film.fps;
  const lands = parcelStarts.map(s => s + B.landAfter);
  const landed = lands.filter(l => t >= l).length - (t >= B.lean + .15 ? 1 : 0);

  // Walking from gift to gift along the front of the table.
  let x = START_X;
  parcelStarts.forEach((s, i) => { x += (STAND[i]! - (i ? STAND[i - 1]! : START_X)) * smooth((t - s) / B.step); });
  const walking = parcelStarts.some(s => t > s && t < s + B.step);

  // Load on his back: squash after each landing, the buckle, then two honest tries.
  const [t1, t2] = B.tries;
  let crouch = lands.slice(0, 3).reduce((c, l) => c + Math.max(0, ring(t, l, .12, 22, 9)), 0);
  if (t >= B.buckle - .05) crouch = key(t, [[B.buckle - .05, 0], [B.buckle + .2, .85], [B.buckle + .55, .62], [t1, .55], [t1 + .35, .68], [t1 + .5, .25], [t1 + 1, .25], [t1 + 1.12, .62], [t1 + 1.45, .5],
    [t2, .5], [t2 + .35, .7], [t2 + .5, .22], [t2 + 1, .22], [t2 + 1.12, .64], [t2 + 1.45, .5], [B.catch, .5], [B.catch + .25, -.06], [B.catch + .45, 0],
    [B.crouch, 0], [B.launch, .42], [B.launch + .12, -.15]]) + ring(t, B.buckle + .2, .1, 24, 4);
  const lift = key(t, [[t1 + .4, 0], [t1 + .62, -80], [t1 + .95, -62], [t1 + 1.1, 0], [t2 + .4, 0], [t2 + .62, -95], [t2 + .95, -70], [t2 + 1.1, 0]])
    + (t > t1 + .55 && t < t1 + .98 || t > t2 + .55 && t < t2 + .98 ? Math.sin(t * 70) * 3 : 0);
  const bend = ring(t, B.buckle + .2, 6, 9, 1.6) + key(t, [[B.lean - .05, 0], [B.lean + .3, 11], [B.catch - .1, 11], [B.catch + .2, 0]]);
  const launchU = clamp01((t - B.launch) / (B.gone - B.launch));
  const flyY = -1450 * launchU ** 2.2;

  // The swoop back for the forgotten tiny gift.
  const swooping = t >= B.dive && t < B.away + .1;
  // At the grab he is tipped well forward, so his feet trail above the table and only his paw dips down.
  const GRAB_TILT = 32, grabHand = toWorld([118, 305 - (14 + 24 * hedgehogParcels[3]!.size)], { x: 0, y: 0, crouch: 0, bend: 0, rotate: GRAB_TILT });
  const grabAt: P = [gx(3) - grabHand[0], giftY(3) - grabHand[1]];
  let swoop: P = [0, 0], swoopRot = 0;
  if (t < B.grab) { const u = smooth((t - B.dive) / (B.grab - B.dive)); swoop = bez([160, -520], [420, grabAt[1] - 20], grabAt, u); swoopRot = 10 + (GRAB_TILT - 10) * u; }
  else if (t < B.rise) { swoop = grabAt; swoopRot = GRAB_TILT; }
  else { const u = clamp01((t - B.rise) / (B.away - B.rise)) ** 1.6; swoop = bez(grabAt, [1500, grabAt[1] + 30], [1820, -520], u); swoopRot = GRAB_TILT - 44 * Math.min(1, u * 2.5); }

  const pose = swooping ? { x: swoop[0], y: swoop[1], crouch: 0, bend: 0, rotate: swoopRot }
    : { x, y: Y + lift + flyY, crouch, bend, rotate: 0 };
  const shake = [t1 + 1.1, t2 + 1.1].reduce((s, at) => s + ring(t, at, 12, 60, 10), 0);

  // Right paw: reach for each gift, lift, wind up and flick it over his shoulder.
  let hand: P = REST, held: number | undefined, leftHand: P | undefined;
  parcelStarts.forEach((s, i) => {
    const reachAt = s + B.step, liftAt = reachAt + B.reach, windAt = liftAt + B.lift, flickAt = windAt + B.windUp;
    if (t < s + B.step || t > flickAt + .45) return;
    const at: P = [(gx(i) - STAND[i]!) / S, (giftY(i) - Y) / S + 14];
    hand = keyP(t, [[reachAt, REST], [liftAt, at], [windAt, [112, 112]], [flickAt, [100, 150]], [flickAt + B.flick, [96, 18]], [flickAt + .45, REST]]);
    if (t >= liftAt - .02 && t < flickAt + B.flick * .6) held = i;
  });
  if (t >= B.lean + .15 && t < B.setDown + .45) { // catch the tiny gift in both paws, then set it down
    hand = keyP(t, [[B.lean + .1, REST], [B.lean + .45, [118, 92]], [B.setDown, [112, 96]], [B.placed, [131, (giftY(3) - Y) / S + 10]], [B.placed + .3, REST]]);
    leftHand = t < B.setDown + .1 ? keyP(t, [[B.lean + .1, [34, 169]], [B.lean + .45, [66, 98]]]) : undefined;
    if (t >= B.catch - .04 && t < B.placed) held = 3;
  }
  if (t >= B.rise - .45 && t < B.rise) hand = keyP(t, [[B.rise - .45, [100, 120]], [B.grab, [118, 305]]]);
  if (t >= B.grab) { hand = keyP(t, [[B.grab, [118, 305]], [B.rise + .3, [108, 150]]]); held = 3; }
  if (t >= B.launch - .05 && t < B.dive) hand = [70, 190];

  // Gift drawn in the paw, in rig units so it matches the parcels on his back.
  const prop: ReactNode = held === undefined ? undefined : <Gift y={-(14 + 24 * hedgehogParcels[held]!.size)} size={hedgehogParcels[held]!.size} color={hedgehogParcels[held]!.color}/>;

  const trembling = t >= B.buckle + .15 && t < t1 - .15; // knees only while the load first lands, never during a take-off try
  const trying = t >= t1 && t < t2 + 1.5, strain = trying && ((t - t1) % (t2 - t1)) < 1.1;
  const emotion = t >= B.buckle && t < B.buckle + .9 ? 'surprised' : strain || t >= B.buckle + .9 && t < t1 ? 'thinking' : t >= t2 + 1.2 && t < B.lookUp + .2 ? 'unimpressed'
    : t >= B.lookUp && t < B.lean + .3 ? 'thinking' : t >= B.catch && t < B.catch + .5 ? 'surprised' : t >= B.launch && t < B.gone ? 'surprised' : 'happy';
  // Effort shows in the mouth too: a tight 'o' while straining, a gasp at the buckle and at take-off.
  const mouth = t >= B.buckle && t < B.buckle + .6 || t >= B.launch && t < B.gone ? 'open' : strain || t >= B.buckle + .6 && t < t1 ? 'round' : 'rest';
  // Each try: the wings start first and build up hard (bigger, faster beats) before and through the lift.
  const tryAge = t >= t2 ? t - t2 : t - t1, inTry = strain;
  const flapAmp = inTry ? Math.min(1.35, .45 + tryAge * 1.4) : 0;
  const flapPhase = inTry ? tryAge * (26 + tryAge * 22) : 0;
  const wingFlap = inTry ? flapAmp * Math.sin(flapPhase) : t >= t1 + 1.1 && t < t2 || t >= t2 + 1.1 && t < t2 + 1.45 ? .3 * Math.sin(t * 9) * Math.max(0, 1 - (t >= t2 ? t - t2 - 1.1 : t - t1 - 1.1) * 2) : t >= B.crouch && t < B.launch ? -key(t, [[B.crouch, 0], [B.launch, 1]]) : t >= B.launch && t < B.gone ? key(t, [[B.launch, -1], [B.launch + .12, 1], [B.gone, .4]])
    : swooping ? Math.sin(t * 22) : t >= B.buckle + .9 && t < t1 ? Math.max(0, Math.sin((t - B.buckle) * 10)) * .25 : 0;
  const tilt = t >= B.lookUp && t < B.lean + .2 ? -key(t, [[B.lookUp, 0], [B.lookUp + .25, 16]]) : strain ? 6 : 0;
  const look = t < parcelStarts[0] ? 2 + Math.sin(t * 3) : held !== undefined || hand !== REST ? 1.5 : 0;

  // Gifts on the table and in flight.
  const gifts = hedgehogParcels.map((p, i) => {
    const s = parcelStarts[i]!, release = s + B.step + B.reach + B.lift + B.windUp + B.flick * .6, land = lands[i]!;
    const slot = toWorld([p.x, p.y], pose);
    if (i === 3 && t >= B.placed && t < B.grab) return <Gift key={i} x={gx(3)} y={giftY(3)} size={p.size * S} color={p.color}/>;
    if (t < s + B.step + B.reach) return <Gift key={i} x={gx(i)} y={giftY(i)} size={p.size * S} color={p.color}/>;
    if (i === 3 && t >= B.lean + .15 && t < B.catch) { // slides off the top of the stack into his paws
      const top = toWorld([p.x, p.y], pose), paws = toWorld([118, 72], pose), u = smooth((t - B.lean - .15) / (B.catch - B.lean - .15));
      const pos = bez(top, [top[0] + 150, top[1] - 120], paws, u);
      return <Gift key={i} x={pos[0]} y={pos[1]} size={p.size * S} color={p.color}/>;
    }
    if (t >= release && t < land) {
      const from = toWorld([96, 18 - 20 * p.size], { ...pose }), u = (t - release) / (land - release);
      const pos = bez(from, [(from[0] + slot[0]) / 2, Math.min(from[1], slot[1]) - 230], slot, u);
      return <g key={i} transform={`translate(${pos[0]} ${pos[1]}) rotate(${-360 * u})`}><Gift size={p.size * S} color={p.color}/></g>;
    }
    return null;
  });
  const feet = [pose.x + 5 * S, Y + 305 * S] as P;
  const aloft = Math.max(-lift, -flyY);
  // Camera: close on him for the whole film; it stays put when he shoots out of the top of the frame.
  const camX = Math.max(820, Math.min(1110, (t < B.launch ? x : STAND[3]!) + 110)), zoom = 1.25, camY = 540;
  return <g transform={`translate(${960 + shake} 540) scale(${zoom}) translate(${-camX} ${-camY})`}>
    <Outdoor season="winter" frame={frame}/>
    <linearGradient id="presents-dusk" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#1d3d66" stopOpacity=".92"/><stop offset=".55" stopColor="#5d6f9c" stopOpacity=".55"/><stop offset=".8" stopColor="#f0b58a" stopOpacity=".12"/></linearGradient>
    <rect width="1920" height="1080" fill="url(#presents-dusk)"/>
    <circle cx="1510" cy="185" r="95" fill="#fff3c4" opacity=".18"/><circle cx="1510" cy="185" r="62" fill="#fff3c4"/>
    {Array.from({ length: 16 }, (_, i) => <circle key={i} cx={(i * 263 + 80) % 1900} cy={40 + (i * 97) % 300} r={2 + i % 3} fill="#fff6d0" opacity={.4 + .6 * Math.sin(frame / 15 + i * 1.9) ** 2}/>)}
    <g transform="translate(1690 690)" stroke={ink} strokeWidth="4"><path d="M-110 120V-10L0-90 110-10V120Z" fill="#9c6b4f"/><path d="M-135 0L0-110 135 0" fill="none" stroke="#f6f6f6" strokeWidth="22"/>
      <rect x="-60" y="10" width="54" height="54" rx="6" fill="#ffd27a"/><rect x="18" y="40" width="44" height="80" rx="6" fill="#5d3b2c"/>
      <circle cx="-33" cy="37" r="70" fill="#ffd27a" opacity=".18" stroke="none"/></g>
    {/* Packing table, a step behind him so he can walk along its front. */}
    <g stroke={ink} strokeWidth="5"><path d={`M880 ${TABLE + 14}l-18 ${872 - TABLE}m382 ${TABLE - 872}l18 ${872 - TABLE}`} stroke="#956345" strokeWidth="22"/>
      <rect x="830" y={TABLE} width="450" height="34" rx="10" fill="#c29567"/><path d={`M860 ${TABLE + 15}H1252`} stroke="#e7c99d" strokeWidth="4"/></g>
    {gifts.slice(0, 3)}
    {swooping && swoop[1] > 0 && t < B.away - .35 && <Shadow x={swoop[0] + 10} y={916} r={Math.max(30, 110 - (470 - Math.min(470, swoop[1])) * .2)}/>}
    {!swooping && t < B.launch + .1 && <Shadow x={feet[0]} y={feet[1]} r={Math.max(40, 150 - aloft * .9)}/>}
    {(t < B.gone || swooping) && <Actor film={film} frame={frame} id="jeschischek" x={pose.x} y={pose.y} scale={S} rotate={pose.rotate} shadow={false}
      parcels={Math.max(0, landed)} crouch={pose.crouch} bend={pose.bend} walk={walking || trembling} stride={trembling ? t * 70 : t * 12.5}
      rightHand={hand} rightProp={prop} {...(leftHand ? { leftHand } : {})}
      wingFlap={wingFlap} emotion={emotion} mouth={mouth} tilt={tilt} look={look}/>}
    {gifts[3]}
    {t > B.buckle + .1 && t < B.lean && [0, 1].map(j => { const age = ((t - B.buckle) * 1.4 + j * .5) % 1, at = toWorld([-8 - j * 22, -40 + age * 50], pose);
      return <path key={j} transform={`translate(${at[0]} ${at[1]}) scale(${S})`} d="M0-14Q9 0 0 6Q-9 0 0-14Z" fill="#bfe6f5" stroke={ink} strokeWidth="2.5" opacity={1 - age}/>; })}
    {lands.map((l, i) => i < 3 || t < B.buckle + 1 ? <Sparkle key={i} age={t - l} x={toWorld([hedgehogParcels[i]!.x, hedgehogParcels[i]!.y], pose)[0]} y={toWorld([hedgehogParcels[i]!.x, hedgehogParcels[i]!.y], pose)[1]}/> : null)}
    {[t1 + 1.1, t2 + 1.1].map((at, i) => <SnowPuff key={i} x={feet[0]} y={feet[1]} age={t - at} size={1.5}/>)}
    <SnowPuff x={feet[0]} y={feet[1]} age={t - B.launch} size={1.5}/>
    {t > B.launch && t < B.gone + .5 && [0, 1, 2].map(j => <Star key={j} x={feet[0] - 60 + j * 60} y={feet[1] - 120 - (t - B.launch) * (500 + j * 160)} size={.4} rotate={frame * 6}/>)}
    {t > B.rise && t < B.away + .5 && [0, 1, 2, 3].map(j => { const lag = .12 + j * .08, u = clamp01((t - lag - B.rise) / (B.away - B.rise)) ** 1.6, q = bez(grabAt, [1500, grabAt[1] + 30], [1820, -520], u); return <Star key={j} x={q[0] - 60} y={q[1] + 230} size={.3 - j * .05} rotate={frame * 5}/>; })}
  </g>;
}
