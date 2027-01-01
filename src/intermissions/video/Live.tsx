import { Actor as PlainActor } from './Actor.js';
import type { ComponentProps } from 'react';

/**
 * The skits' actor with life in it: breathing, a weight shift in each step,
 * arms that swing with the legs, and small nods while speaking. Each character
 * has its own phase, so two of them never blink or breathe in step. The
 * Christmas films keep the plain actor.
 */
const phase = { knurpsi: 0, sisi: 47, schalinka: 83, haluschka: 24, jeschischek: 110 } as const;
export function Actor(props: ComponentProps<typeof PlainActor>) {
  const { film, frame, id, y = 595, walk, freeze } = props, own = frame + phase[id];
  if (freeze !== undefined) return <PlainActor layered {...props}/>;
  const turn = walk ? props.stride ?? frame / 3 : 0, step = Math.sin(turn);
  const cue = film.cues.find(c => c.speaker === id && frame >= c.from && frame < c.from + c.frames);
  // Fade the nods in and out with the line, so the head never jumps.
  const talk = cue ? Math.min(1, (frame - cue.from) / 8, (cue.from + cue.frames - frame) / 8) : 0;
  const breath = walk ? 0 : .5 + .5 * Math.sin(own / 21);
  const swing = (hand: [number, number] | undefined, side: number): [number, number] | undefined =>
    walk && hand && hand[1] >= 199 ? [hand[0] + side * step * 16, hand[1] - Math.abs(step) * 7] : hand;
  const right = swing(props.rightHand, -1), left = swing(props.leftHand, -1);
  return <PlainActor layered {...props} freeze={own} y={y - Math.abs(step) * 5} crouch={(props.crouch ?? 0) + breath * .03}
    tilt={(props.tilt ?? 0) + talk * (Math.sin(own / 9) * 2.2 + Math.sin(own / 23) * 1.5) + step * 1.6}
    {...(right ? { rightHand: right } : {})} {...(left ? { leftHand: left } : {})}/>;
}
