import type { ReactNode } from 'react';
import type { Film } from '../model.js';
import type { CharacterId } from '../../characters/types.js';
import { Actor } from './Actor.js';
import { smooth, ink } from './Scenery.js';
import { Room } from './FireplaceFilm.js';
import { lettersShots } from '../christmas-timing.js';

type P = [number, number];
type Stroke = { pts: P[]; color: string; w?: number };

// ---- Crayon drawings: wobbly polylines in paper units (-500..500 by -320..320) ----
const wob = (p: P, i: number, k = 5): P => [p[0] + Math.sin(i * 1.7 + p[1] * .05) * k, p[1] + Math.cos(i * 2.3 + p[0] * .04) * k];
const line = (a: P, b: P, n = 8): P[] => Array.from({ length: n + 1 }, (_, i) => wob([a[0] + (b[0] - a[0]) * i / n, a[1] + (b[1] - a[1]) * i / n], i, 3));
const poly = (pts: P[]): P[] => pts.flatMap((p, i) => i ? line(pts[i - 1]!, p, 6).slice(1) : [p]);
const ring = (cx: number, cy: number, rx: number, ry = rx, turns = 1.08, n = 26): P[] => Array.from({ length: n + 1 }, (_, i) => { const a = -Math.PI / 2 + i / n * Math.PI * 2 * turns; return wob([cx + Math.cos(a) * rx, cy + Math.sin(a) * ry], i, 2.5); });
const wave = (x0: number, x1: number, y: number, amp: number, waves: number, n = 40): P[] => Array.from({ length: n + 1 }, (_, i) => { const x = x0 + (x1 - x0) * i / n; return wob([x, y + Math.sin(i / n * Math.PI * 2 * waves) * amp], i, 2); });
const zig = (x0: number, x1: number, y: number, h: number, teeth: number): P[] => Array.from({ length: teeth * 2 + 1 }, (_, i) => [x0 + (x1 - x0) * i / (teeth * 2), y - (i % 2 ? h : 0)] as P);
const S = (pts: P[], color: string, w = 13): Stroke => ({ pts, color, w });

const RED = '#e0453f', BLUE = '#3d7fd0', GREEN = '#3f9a4f', YELLOW = '#f2b51c', BROWN = '#8a5a35', PINK = '#e77fae', ORANGE = '#f08a2c', PURPLE = '#8a62c9', GREY = '#6b7378';

const knurpsiTrain: Stroke[] = [
  S(poly([[-330, -10], [-330, -150], [-200, -150], [-200, -90], [-120, -90], [-120, -10], [-330, -10]]), RED),
  S(poly([[-300, -150], [-300, -205], [-250, -205], [-250, -150]]), GREY),
  S(ring(-275, -250, 22, 16), GREY, 9), S(ring(-235, -282, 28, 20), GREY, 9),
  S(poly([[-90, -10], [-90, -110], [40, -110], [40, -10], [-90, -10]]), BLUE),
  S(poly([[70, -10], [70, -110], [200, -110], [200, -10], [70, -10]]), YELLOW),
  ...[-290, -170, -60, 10, 100, 170].map(x => S(ring(x, 14, 26), BROWN, 11)),
  S(line([-400, 46], [300, 46], 14), BROWN, 9),
];
const knurpsiBridge: Stroke[] = [
  S(poly([[-420, 60], [-420, 250]]), BROWN, 15), S(poly([[320, 60], [320, 250]]), BROWN, 15),
  S(Array.from({ length: 21 }, (_, i) => wob([-420 + 740 * i / 20, 60 + Math.sin(i / 20 * Math.PI) * 150], i, 2) as P), BROWN, 14),
  ...[-300, -180, -50, 80, 200].map(x => S(line([x, 60], [x, 60 + Math.sin((x + 420) / 740 * Math.PI) * 150], 4), BROWN, 9)),
  S(wave(-480, 480, 270, 12, 5), BLUE, 11), S(wave(-460, 460, 300, 10, 6), BLUE, 9),
];
const sisiBox: Stroke[] = [
  S(poly([[-260, 220], [-260, 20], [140, 20], [140, 220], [-260, 220]]), PINK, 14),
  S(poly([[-260, 20], [-200, -120], [200, -120], [140, 20]]), PINK, 12),
  S(ring(-60, 120, 30), YELLOW, 10),
  S(poly([[-120, -10], [-120, -70], [-70, -60]]), PURPLE, 10), S(ring(-135, -10, 16, 12), PURPLE, 10),
  S(poly([[230, -180], [230, -250], [280, -240]]), PURPLE, 10), S(ring(215, -180, 16, 12), PURPLE, 10),
  S(ring(300, 40, 26, 30), YELLOW, 9), S(ring(300, 100, 18), BLUE, 10),
  S(ring(390, -40, 26, 30), YELLOW, 9), S(ring(390, 20, 18), RED, 10),
  S(wave(250, 450, 170, 14, 2), PURPLE, 8),
];
const schalinkaCrayons: Stroke[] = [
  S(poly([[-420, 230], [-420, 40], [-60, 40], [-60, 230], [-420, 230]]), YELLOW, 14),
  ...[RED, ORANGE, YELLOW, GREEN, BLUE, PURPLE, PINK, BROWN].map((c, i) => S(poly([[-390 + i * 42, 40], [-390 + i * 42, -90], [-375 + i * 42, -120], [-360 + i * 42, -90], [-360 + i * 42, 40]]), c, 9)),
  S([...wave(20, 380, 120, 40, 1.5, 30)], GREEN, 22),
  S(ring(420, 60, 60, 52), GREEN, 14),
  S(zig(60, 360, 75, 45, 5), GREEN, 10),
  S(ring(440, 45, 9), '#283f3d', 9),
  S(poly([[478, 90], [520, 70], [500, 110]]), RED, 9),
  S(poly([[40, 140], [0, 200], [30, 220]]), GREEN, 10),
];
const haluschkaScarf: Stroke[] = [
  S(wave(-420, 260, -60, 50, 1.2, 36), BLUE, 34),
  S(wave(-420, 260, 30, 50, 1.2, 36), BLUE, 34),
  ...[-360, -260, -160, -60, 40, 140, 230].map((x, i) => S(line([x, -80 + Math.sin(i) * 20], [x + 10, 50 + Math.sin(i) * 20], 4), RED, 11)),
  S(poly([[260, -40], [300, 120], [250, 240], [190, 120], [230, -40]]), BLUE, 18),
  S(ring(360, -120, 90, 80), GREY, 9), S(ring(355, -60, 34, 26), '#283f3d', 10),
];
const haluschkaCard: Stroke[] = [
  S(wave(-250, 150, -10, 30, 1.2, 28), ORANGE, 30), S(wave(-250, 150, 60, 30, 1.2, 28), ORANGE, 30),
  ...[-200, -100, 0, 90].map(x => S(line([x, -30], [x + 8, 80], 3), YELLOW, 10)),
  S(poly([[330, -90], [300, -130], [260, -110], [260, -60], [330, 10], [400, -60], [400, -110], [360, -130], [330, -90]]), RED, 12),
];
/** Ježíšek's present: all five friends by the tree, in crayon. Shown only as a finished, still drawing. */
const fiveByTheTree: Stroke[] = [
  S(poly([[0, -280], [-110, -60], [-50, -60], [-150, 120], [150, 120], [50, -60], [110, -60], [0, -280]]), GREEN, 14),
  S(poly([[0, -330], [12, -300], [44, -300], [18, -280], [28, -250], [0, -268], [-28, -250], [-18, -280], [-44, -300], [-12, -300], [0, -330]]), YELLOW, 9),
  S(poly([[-25, 120], [-25, 170], [25, 170], [25, 120]]), BROWN, 11),
  // Knurpsi: brown, round ears
  S(ring(-400, 30, 50), BROWN, 12), S(ring(-445, -15, 16), BROWN, 9), S(ring(-355, -15, 16), BROWN, 9), S(poly([[-430, 80], [-440, 240], [-360, 240], [-370, 80]]), ORANGE, 12),
  // Sisi: white with long ears and a crown
  S(ring(-240, 40, 46), GREY, 10), S(poly([[-260, 0], [-275, -110], [-245, -10]]), PINK, 9), S(poly([[-222, 0], [-205, -110], [-235, -10]]), PINK, 9), S(poly([[-275, 90], [-285, 240], [-195, 240], [-205, 90]]), PINK, 12),
  // Schalinka: green with a crown and a tail
  S(ring(230, 40, 48), GREEN, 12), S(zig(195, 265, -8, 26, 3), YELLOW, 8), S(poly([[195, 90], [185, 240], [275, 240], [265, 90]]), GREEN, 12), S(wave(275, 345, 220, 16, 1, 10), GREEN, 10),
  // Haluschka: fluffy white head, scarf
  S(Array.from({ length: 31 }, (_, i) => { const a = -Math.PI / 2 + i / 30 * Math.PI * 2.05, r = 52 + Math.sin(i * 2.1) * 9; return wob([400 + Math.cos(a) * r, 30 + Math.sin(a) * r], i, 1); }), GREY, 10),
  S(line([355, 85], [445, 85], 5), BLUE, 16), S(poly([[365, 95], [355, 240], [445, 240], [435, 95]]), BLUE, 12),
  // Ježíšek: brown spiky, red cape, in front
  S(zig(-90, 90, 200, 40, 6), BROWN, 10), S(ring(0, 230, 70, 46), BROWN, 12), S(poly([[-60, 250], [-80, 310], [80, 310], [60, 250]]), RED, 12),
  ...[[-400, 20], [-240, 30], [230, 30], [400, 25], [0, 225]].map(([x, y]) => S(ring(x! - 14, y!, 5), '#283f3d', 7)),
  ...[[-400, 20], [-240, 30], [230, 30], [400, 25], [0, 225]].map(([x, y]) => S(ring(x! + 14, y!, 5), '#283f3d', 7)),
  S(poly([[-60, -170], [-58, -168]]), RED, 14), S(poly([[50, -100], [52, -98]]), BLUE, 14), S(poly([[-70, 30], [-68, 32]]), YELLOW, 14), S(poly([[70, 60], [72, 62]]), RED, 14),
];

const lengthOf = (pts: P[]) => pts.reduce((s, p, i) => i ? s + Math.hypot(p[0] - pts[i - 1]![0], p[1] - pts[i - 1]![1]) : 0, 0);
/** Strokes drawn up to a fraction of their total length; also reports where the crayon tip is. */
function partial(strokes: Stroke[], progress: number): { strokes: Stroke[]; tip: P | undefined } {
  const total = strokes.reduce((s, st) => s + lengthOf(st.pts), 0);
  let budget = total * Math.max(0, Math.min(1, progress)), tip: P | undefined;
  const out: Stroke[] = [];
  for (const st of strokes) {
    if (budget <= 0) break;
    const len = lengthOf(st.pts);
    if (budget >= len) { out.push(st); budget -= len; tip = st.pts[st.pts.length - 1]; continue; }
    const pts: P[] = [st.pts[0]!];
    for (let i = 1; i < st.pts.length && budget > 0; i++) {
      const a = st.pts[i - 1]!, b = st.pts[i]!, d = Math.hypot(b[0] - a[0], b[1] - a[1]);
      if (budget >= d) { pts.push(b); budget -= d; } else { const u = budget / d; pts.push([a[0] + (b[0] - a[0]) * u, a[1] + (b[1] - a[1]) * u]); budget = 0; }
    }
    out.push({ ...st, pts }); tip = pts[pts.length - 1];
  }
  return { strokes: out, tip };
}
const pathOf = (pts: P[]) => pts.map((p, i) => `${i ? 'L' : 'M'}${p[0].toFixed(1)} ${p[1].toFixed(1)}`).join('');
function Crayon({ strokes }: { strokes: Stroke[] }) {
  return <g filter="url(#crayon-grain)" fill="none" strokeLinecap="round" strokeLinejoin="round">
    {strokes.map((s, i) => <g key={i}><path d={pathOf(s.pts)} stroke={s.color} strokeWidth={s.w ?? 13} opacity=".88"/>
      <path d={pathOf(s.pts)} stroke="#fff" strokeWidth={(s.w ?? 13) * .25} opacity=".22" transform="translate(2 -2)"/></g>)}
  </g>;
}
function CrayonDefs() {
  return <filter id="crayon-grain" x="-5%" y="-5%" width="110%" height="110%">
    <feTurbulence type="fractalNoise" baseFrequency=".9" numOctaves="2" seed="4" result="noise"/>
    <feDisplacementMap in="SourceGraphic" in2="noise" scale="5" xChannelSelector="R" yChannelSelector="G"/>
  </filter>;
}
function Paper({ strokes, w = 1000, h = 660, rotate = 0 }: { strokes: Stroke[]; w?: number; h?: number; rotate?: number }) {
  return <g transform={`rotate(${rotate})`}>
    <rect x={-w / 2 + 10} y={-h / 2 + 14} width={w} height={h} rx="10" fill="#5b4330" opacity=".25"/>
    <rect x={-w / 2} y={-h / 2} width={w} height={h} rx="10" fill="#fffaf0" stroke="#d9c7a0" strokeWidth="4"/>
    <g transform={`scale(${w / 1100})`}><Crayon strokes={strokes}/></g>
  </g>;
}

// ---- Who draws what ----
type Cast = 'knurpsi' | 'sisi' | 'haluschka' | 'schalinka';
const FUR: Record<Cast, string> = { knurpsi: '#b97844', sisi: '#ffffff', schalinka: '#77ad82', haluschka: '#fffaf0' };
const SEATS: Record<Cast, number> = { knurpsi: 640, sisi: 915, haluschka: 1190, schalinka: 1465 };
const ORDER: Cast[] = ['knurpsi', 'sisi', 'haluschka', 'schalinka'];
/** Which drawing each crayon insert adds to, in order of the drawing cues (1, 2, 3, 4, 6, 8). */
const INSERTS: { who: Cast; base: Stroke[]; adds: Stroke[]; crayon: string }[] = [
  { who: 'knurpsi', base: [], adds: knurpsiTrain, crayon: RED },
  { who: 'sisi', base: [], adds: sisiBox, crayon: PINK },
  { who: 'schalinka', base: [], adds: schalinkaCrayons, crayon: GREEN },
  { who: 'haluschka', base: [], adds: haluschkaScarf, crayon: BLUE },
  { who: 'knurpsi', base: knurpsiTrain, adds: knurpsiBridge, crayon: BROWN },
  { who: 'haluschka', base: [], adds: haluschkaCard, crayon: ORANGE },
];

const TABLE_TOP = 700, ACTOR_Y = 548, AS = .85, JEZ_X = 1740, JEZ_Y = 860 - 305 * .85;
type Cam = { x: number; y: number; z: number };
const wide: Cam = { x: 1215, y: 600, z: 1.35 };
const medium = (x: number, y = 610): Cam => ({ x, y, z: 2.05 });

function Table({ papers }: { papers: Partial<Record<Cast, Stroke[]>> }) {
  return <g stroke={ink} strokeWidth="5">
    {[540, 1580].map(x => <path key={x} d={`M${x} 760V1010`} stroke="#6b4630" strokeWidth="26"/>)}
    <path d={`M470 ${TABLE_TOP}H1650L1680 770H440Z`} fill="#c89768"/>
    <rect x="440" y="770" width="1240" height="56" rx="8" fill="#a87a52"/>
    {ORDER.map(who => <g key={who} transform={`translate(${SEATS[who]} 736) scale(.2 .06)`}>
      <rect x="-500" y="-330" width="1000" height="660" rx="10" fill="#fffaf0" stroke="#d9c7a0" strokeWidth="18"/>
      <g transform="scale(.9)"><Crayon strokes={papers[who] ?? []}/></g>
    </g>)}
    {[[520, RED], [780, BLUE], [1050, YELLOW], [1330, GREEN], [1590, PURPLE]].map(([x, c], i) => <g key={i} transform={`translate(${x} 752) rotate(${i % 2 ? 8 : -6})`}><rect x="-34" y="-6" width="68" height="12" rx="6" fill={c as string} strokeWidth="3"/></g>)}
  </g>;
}

/** Top-down insert: the paper fills the frame and a paw scribbles with a crayon. */
function Insert({ who, done, tip, crayon, frame }: { who: Cast; done: Stroke[]; tip: P | undefined; crayon: string; frame: number }) {
  const t: P = tip ?? [300, 200];
  const jitter: P = [Math.sin(frame * 1.9) * 4, Math.cos(frame * 2.3) * 4];
  const hx = 960 + (t[0] * 1100 / 1100) * 1.4 + jitter[0], hy = 540 + t[1] * 1.4 + jitter[1];
  return <g>
    <rect width="1920" height="1080" fill="#b98a5e"/>
    <g stroke="#a1764f" strokeWidth="5" opacity=".6">{Array.from({ length: 9 }, (_, i) => <path key={i} d={`M0 ${60 + i * 120}Q960 ${40 + i * 120} 1920 ${70 + i * 120}`} fill="none"/>)}</g>
    {[[180, 900, RED, 20], [1760, 160, BLUE, -30], [1700, 930, YELLOW, 60]].map(([x, y, c, r], i) => <g key={i} transform={`translate(${x} ${y}) rotate(${r})`} stroke={ink} strokeWidth="5"><rect x="-110" y="-20" width="220" height="40" rx="12" fill={c as string}/><path d="M110-14L150 0 110 14Z" fill="#f3d9b0"/></g>)}
    <g transform="translate(960 540) scale(1.54)"><Paper strokes={done} rotate={-2}/></g>
    {/* Paw from below, crayon tip on the line */}
    <g stroke={ink} strokeWidth="6" strokeLinecap="round">
      <path d={`M${hx + 260} 1180Q${hx + 170} ${hy + 220} ${hx + 70} ${hy + 90}`} stroke={ink} strokeWidth="132" fill="none"/>
      <path d={`M${hx + 260} 1180Q${hx + 170} ${hy + 220} ${hx + 70} ${hy + 90}`} stroke={FUR[who]} strokeWidth="120" fill="none"/>
      <g transform={`translate(${hx} ${hy}) rotate(-38)`}><rect x="0" y="-15" width="170" height="30" rx="8" fill={crayon}/><path d="M0-15L-34 0 0 15Z" fill="#f3d9b0"/><path d="M-34 0l10-4v8Z" fill={crayon} stroke="none"/></g>
      <ellipse cx={hx + 78} cy={hy + 70} rx="74" ry="66" fill={FUR[who]}/>
      <path d={`M${hx + 40} ${hy + 50}q30-14 60 0M${hx + 40} ${hy + 76}q30-14 60 0`} fill="none" strokeWidth="4"/>
    </g>
  </g>;
}

/** Briefe an Jeschischek: everyone scribbles their wish, then holds it up; Ježíšek gets a drawing of all five. */
export function LetterScene({ film, frame }: { film: Film; frame: number }) {
  const t = frame / film.fps;
  const cueIndex = film.cues.reduce((last, c, i) => frame >= c.from ? i : last, -1);
  const cueAt = (i: number) => (film.cues[i]?.from ?? 0) / film.fps, cueLen = (i: number) => (film.cues[i]?.frames ?? 0) / film.fps;
  const shots = lettersShots(film);
  // What each friend has drawn so far (finished inserts only); the running insert adds progressively.
  const papers: Partial<Record<Cast, Stroke[]>> = {};
  let insert: ReactNode = null, showing: Cast | undefined;
  shots.forEach((s, i) => {
    const job = INSERTS[i]!;
    if (t >= s.draw) papers[job.who] = [...job.base, ...job.adds];
    else if (t >= s.from) {
      const p = partial(job.adds, smooth((t - s.from) / (s.draw - s.from - .15)) * .98 + .02 * ((t - s.from) / (s.draw - s.from)));
      papers[job.who] = [...job.base, ...p.strokes];
      insert = <Insert who={job.who} done={[...job.base, ...p.strokes]} tip={p.tip} crayon={job.crayon} frame={frame}/>;
    }
    const next = shots[i + 1]?.from ?? Infinity;
    if (t >= s.draw && t < Math.min(s.until + .6, next) && job.who !== 'haluschka' || i === 3 && t >= s.draw && t < s.until + .6) showing = job.who;
    if (i === 5 && t >= s.draw && t < s.until + .3) showing = 'haluschka';
  });
  if (insert) return <g><CrayonDefs/>{insert}</g>;

  // Camera: wide for the group lines, medium on whoever speaks or shows.
  const speaker = film.cues[cueIndex]?.speaker as CharacterId | undefined;
  let cam = wide;
  if (showing) cam = medium(SEATS[showing], 560);
  else if (cueIndex === 7 || cueIndex === 9 || cueIndex === 11) cam = medium(JEZ_X - 80, 580);
  else if (cueIndex === 10) cam = { x: (SEATS.schalinka + JEZ_X) / 2, y: 590, z: 1.7 };
  else if (cueIndex === 12) cam = medium(SEATS.sisi, 600);
  else if (cueIndex === 13) cam = { x: JEZ_X - 110, y: JEZ_Y + 70, z: 2.0 };
  else if (cueIndex === 0) cam = { x: 1215, y: 600 - 10 * smooth((t - cueAt(0)) / 6), z: 1.35 + .03 * smooth((t - cueAt(0)) / 6) };

  // Envelope and the final drawing.
  const giving = cueIndex === 10, gaveAt = cueAt(10) + cueLen(10) * .7;
  const jezHasEnvelope = t >= gaveAt && (cueIndex < 13 || t < cueAt(13) + .9);
  const unfold = cueIndex >= 13 ? smooth((t - cueAt(13) - .6) / .9) : 0;
  const envelope = <g stroke={ink} strokeWidth="4"><rect x="-55" y="-36" width="110" height="72" rx="6" fill="#fff0ce"/><path d="M-55-36L0 6 55-36" fill="none"/><circle cx="0" cy="6" r="9" fill="#d8333f" strokeWidth="2"/></g>;

  return <g>
    <CrayonDefs/>
    <g transform={`translate(960 540) scale(${cam.z}) translate(${-cam.x} ${-cam.y})`}>
      <Room frame={frame} flicker={.9 + .06 * Math.sin(frame / 3)}/>
      <rect x="-400" y="-200" width="2800" height="1500" fill="url(#sofa-firelight)"/>
      {ORDER.map((who, i) => {
        const holding = showing === who, isS = who === 'schalinka';
        const proud = holding ? 1 : 0;
        const hands = holding ? { leftHand: [-122, 205] as P, rightHand: [122, 205] as P } : isS && giving && t > cueAt(10) + .4 ? { rightHand: [190, 120] as P, rightProp: envelope } : {};
        const lookAt = speaker === 'jeschischek' || cueIndex >= 10 ? 5 : speaker && speaker !== who ? (SEATS[speaker as Cast] ?? JEZ_X) > SEATS[who] ? 4 : -4 : 0;
        return <g key={who}>
          <Actor film={film} frame={frame} freeze={frame + i * 29} id={who} x={SEATS[who]} y={ACTOR_Y - proud * 105} scale={AS} shadow={false} arm={70} leftArm={-4}
            {...hands} {...(holding ? { tilt: Math.sin(t * 2) * 3 } : {})} look={holding ? 0 : lookAt} emotion="happy" outfit={who === 'haluschka' ? 'scarf' : 'everyday'}/>
          {holding && <g transform={`translate(${SEATS[who]} ${ACTOR_Y - 105 + 205 * AS}) scale(${AS * .24}) rotate(${Math.sin(t * 3) * 2})`}><Paper strokes={papers[who] ?? []}/></g>}
        </g>;
      })}
      <Table papers={papers}/>
      <Actor film={film} frame={frame} id="jeschischek" x={JEZ_X} y={JEZ_Y} scale={.85} flip parcels={2}
        {...(cueIndex === 0 && t < cueAt(0) + 2.2 ? { rightHand: [96, 40 + Math.sin(t * 12) * 18] as P }
          : jezHasEnvelope ? { rightHand: [112, 132] as P, rightProp: envelope }
          : unfold > 0 ? { rightHand: [150, 150] as P, leftHand: [60, 150] as P } : {})}
        emotion={cueIndex === 11 ? 'surprised' : 'happy'} look={cueIndex === 13 ? 1.5 : 1} tilt={cueIndex === 11 ? 6 : 0}/>
      {unfold > 0 && <g transform={`translate(${JEZ_X - 95} ${JEZ_Y + 160}) scale(${.12 + .2 * unfold} ${(.12 + .2 * unfold) * Math.max(.08, unfold)})`}><Paper strokes={fiveByTheTree}/></g>}
    </g>
  </g>;
}
