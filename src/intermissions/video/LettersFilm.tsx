import type { Film } from '../model.js';
import type { CharacterId } from '../../characters/types.js';
import { Actor } from './Actor.js';
import { smooth, ink } from './Scenery.js';
import { Room } from './FireplaceFilm.js';

export type P = [number, number];
export type Stroke = { pts: P[]; color: string; w?: number };

// ---- Crayon drawings: wobbly polylines in paper units (-500..500 by -320..320) ----
export const wob = (p: P, i: number, k = 5): P => [p[0] + Math.sin(i * 1.7 + p[1] * .05) * k, p[1] + Math.cos(i * 2.3 + p[0] * .04) * k];
export const line = (a: P, b: P, n = 8): P[] => Array.from({ length: n + 1 }, (_, i) => wob([a[0] + (b[0] - a[0]) * i / n, a[1] + (b[1] - a[1]) * i / n], i, 3));
export const poly = (pts: P[]): P[] => pts.flatMap((p, i) => i ? line(pts[i - 1]!, p, 6).slice(1) : [p]);
export const ring = (cx: number, cy: number, rx: number, ry = rx, turns = 1.08, n = 26): P[] => Array.from({ length: n + 1 }, (_, i) => { const a = -Math.PI / 2 + i / n * Math.PI * 2 * turns; return wob([cx + Math.cos(a) * rx, cy + Math.sin(a) * ry], i, 2.5); });
export const wave = (x0: number, x1: number, y: number, amp: number, waves: number, n = 40): P[] => Array.from({ length: n + 1 }, (_, i) => { const x = x0 + (x1 - x0) * i / n; return wob([x, y + Math.sin(i / n * Math.PI * 2 * waves) * amp], i, 2); });
export const zig = (x0: number, x1: number, y: number, h: number, teeth: number): P[] => Array.from({ length: teeth * 2 + 1 }, (_, i) => [x0 + (x1 - x0) * i / (teeth * 2), y - (i % 2 ? h : 0)] as P);
export const S = (pts: P[], color: string, w = 13): Stroke => ({ pts, color, w });

export const RED = '#e0453f', BLUE = '#3d7fd0', GREEN = '#3f9a4f', YELLOW = '#f2b51c', BROWN = '#8a5a35', PINK = '#e77fae', ORANGE = '#f08a2c', PURPLE = '#8a62c9', GREY = '#6b7378';

const knurpsiTrain: Stroke[] = [
  S(poly([[-330, -10], [-330, -150], [-200, -150], [-200, -90], [-120, -90], [-120, -10], [-330, -10]]), RED),
  S(poly([[-300, -150], [-300, -205], [-250, -205], [-250, -150]]), GREY),
  S(poly([[-90, -10], [-90, -110], [40, -110], [40, -10], [-90, -10]]), BLUE),
  S(poly([[70, -10], [70, -110], [200, -110], [200, -10], [70, -10]]), YELLOW),
  ...[-290, -170, -60, 10, 100, 170].map(x => S(ring(x, 14, 26), BROWN, 11)),
  // The bridge he will build: a flat deck on one arch, over water
  S(line([-440, 46], [360, 46], 14), BROWN, 14),
  S(Array.from({ length: 21 }, (_, i) => wob([-420 + 760 * i / 20, 250 - Math.sin(i / 20 * Math.PI) * 170], i, 2) as P), BROWN, 13),
  ...[-300, -180, -50, 80, 210].map(x => S(line([x, 46], [x, 250 - Math.sin((x + 420) / 760 * Math.PI) * 170], 4), BROWN, 9)),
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
/** A smooth hand-drawn curve through the given points (Catmull-Rom), with only a slight wobble. */
export const curve = (pts: P[], n = 8, k = 1.2): P[] => {
  const out: P[] = [];
  for (let i = 0; i < pts.length - 1; i++) {
    const p0 = pts[Math.max(0, i - 1)]!, p1 = pts[i]!, p2 = pts[i + 1]!, p3 = pts[Math.min(pts.length - 1, i + 2)]!;
    for (let j = i ? 1 : 0; j <= n; j++) {
      const u = j / n, u2 = u * u, u3 = u2 * u;
      const f = (a: number, b: number, c: number, d: number) => .5 * (2 * b + (-a + c) * u + (2 * a - 5 * b + 4 * c - d) * u2 + (-a + 3 * b - 3 * c + d) * u3);
      out.push(wob([f(p0[0], p1[0], p2[0], p3[0]), f(p0[1], p1[1], p2[1], p3[1])], out.length, k));
    }
  }
  return out;
};
export const circle = (cx: number, cy: number, rx: number, ry = rx, n = 30): P[] => Array.from({ length: n + 2 }, (_, i) => { const a = -Math.PI / 2 + i / n * Math.PI * 2; return wob([cx + Math.cos(a) * rx, cy + Math.sin(a) * ry], i, 1); });
/** A scalloped cloud outline: Haluschka's fleece. */
export const cloud = (cx: number, cy: number, r: number, bumps = 10): P[] => Array.from({ length: bumps * 6 + 1 }, (_, i) => {
  const a = -Math.PI / 2 + i / (bumps * 6) * Math.PI * 2, rr = r * (1 + .12 * Math.abs(Math.sin(i / 6 * Math.PI)));
  return [cx + Math.cos(a) * rr, cy + Math.sin(a) * rr] as P;
});
export const dot = (x: number, y: number, color = '#283f3d', w = 14): Stroke => S([[x, y], [x + 1, y + 1]], color, w);
export const smile = (x: number, y: number, w: number, color = '#283f3d'): Stroke => S(curve([[x - w, y], [x, y + w * .55], [x + w, y]], 5, .5), color, 7);
export const flake = (x: number, y: number, r: number): Stroke[] => [0, 60, 120].map(a => { const c = Math.cos(a * Math.PI / 180) * r, d = Math.sin(a * Math.PI / 180) * r; return S([[x - c, y - d], [x + c, y + d]], BLUE, 6); });

/** Haluschka, wrapped up to the nose in a long striped scarf whose end hangs down with fringes. */
const haluschkaScarf: Stroke[] = [
  S(cloud(-30, -100, 135, 11), GREY, 10),
  S(curve([[-180, -150], [-235, -170], [-250, -130], [-195, -115]]), GREY, 9), S(curve([[120, -150], [175, -170], [190, -130], [135, -115]]), GREY, 9),
  dot(-75, -120), dot(15, -120), S(curve([[-95, -148], [-75, -156], [-55, -150]], 4, .5), '#283f3d', 5), S(curve([[-5, -150], [15, -156], [35, -148]], 4, .5), '#283f3d', 5),
  // The scarf, wound twice round, right up over the nose
  S(curve([[-170, -70], [-30, -40], [110, -70]], 10, .8), BLUE, 46), S(curve([[-175, -20], [-30, 10], [115, -20]], 10, .8), BLUE, 46),
  ...[-130, -70, -10, 50].map(x => S(curve([[x, -88], [x + 4, -40], [x + 2, 5]], 4, .5), RED, 11)),
  // The long end, striped, with fringes
  S(curve([[80, -10], [110, 90], [125, 210]], 8, .8), BLUE, 56),
  ...[50, 110, 170].map(y => S(curve([[78 + y * .2, y], [104 + y * .2, y + 4], [130 + y * .2, y + 2]], 3, .4), RED, 11)),
  ...[-24, -8, 8, 24].map(dx => S(curve([[126 + dx, 240], [128 + dx * 1.25, 280]], 2, .4), BLUE, 7)),
  S(curve([[-130, 30], [-150, 160], [-145, 250], [40, 250], [60, 160], [45, 30]], 8, .8), PURPLE, 12),
  ...flake(-360, -200, 34), ...flake(330, -230, 28), ...flake(-380, 140, 26), ...flake(380, 80, 32),
];
export const STAR_PTS = (cx: number, cy: number, r: number): P[] => Array.from({ length: 11 }, (_, i) => { const a = -Math.PI / 2 + i * Math.PI / 5, rr = i % 2 ? r * .45 : r; return [cx + Math.cos(a) * rr, cy + Math.sin(a) * rr] as P; });
export const body = (x: number, top: number, color: string, w = 44): Stroke => S(curve([[x - w * .55, top], [x - w, 215], [x + w, 215], [x + w * .55, top]], 6, .6), color, 12);
/** The fifth letter: all five by the tree, drawn together. Knurpsi starts with his bridge; each adds themselves; Schalinka adds Ježíšek. */
const groupParts: Stroke[][] = [
  // Knurpsi: his bridge (out of place, on purpose), then himself
  [S(curve([[-330, 252], [330, 252]], 12, 1), BROWN, 14),
   S(curve([[-310, 330], [-160, 270], [0, 258], [160, 270], [310, 330]], 6, 1), BROWN, 12),
   ...[-200, -80, 40, 160].map(x => S([[x, 252], [x, 265 + Math.abs(x) * .14]], BROWN, 8)),
   S(wave(-380, 380, 345, 8, 4, 30), BLUE, 9),
   S(circle(-390, 30, 46), BROWN, 12), S(circle(-428, -10, 15), BROWN, 9), S(circle(-352, -10, 15), BROWN, 9),
   dot(-405, 22), dot(-375, 22), S([[-396, 52], [-396, 64], [-384, 64], [-384, 52]], GREY, 5), smile(-390, 42, 14),
   body(-390, 78, ORANGE)],
  // Sisi: the tree with its star, then herself
  [S(curve([[0, -235], [-80, -110], [-40, -110], [-125, 10], [-70, 10], [-160, 120], [160, 120], [70, 10], [125, 10], [40, -110], [80, -110], [0, -235]], 3, 1), GREEN, 13),
   S([[-20, 120], [-20, 150], [20, 150], [20, 120]], BROWN, 10), S(STAR_PTS(0, -262, 34), YELLOW, 9),
   S(circle(-230, 30, 44), GREY, 10), S(curve([[-250, -8], [-268, -70], [-255, -120], [-236, -10]], 5, .6), PINK, 9), S(curve([[-212, -10], [-200, -120], [-188, -70], [-206, -8]], 5, .6), PINK, 9),
   S(zig(-252, -208, -12, 14, 2), YELLOW, 6), dot(-244, 24, BLUE), dot(-216, 24, BLUE), smile(-230, 44, 13), body(-230, 76, PINK)],
  // Haluschka: herself, and baubles on the tree
  [S(cloud(230, 28, 44, 9), GREY, 9), dot(216, 24), dot(244, 24), smile(230, 44, 12),
   S(curve([[190, 78], [230, 86], [270, 78]], 4, .5), ORANGE, 16), body(230, 86, BLUE),
   ...([[-40, -70, RED], [45, -40, BLUE], [-70, 50, YELLOW], [60, 70, RED], [0, 0, PINK]] as const).map(([x, y, col]) => S(circle(x, y, 10), col, 9))],
  // Schalinka: herself, then Ježíšek in front of the tree, holding hands with everyone
  [S(circle(390, 30, 46), GREEN, 12), S(circle(420, 44, 22, 16), GREEN, 8), S(zig(368, 412, -14, 16, 3), YELLOW, 7),
   dot(378, 22), dot(402, 22), smile(388, 52, 12), body(390, 78, GREEN), S(curve([[432, 200], [470, 210], [492, 190]], 4, .6), GREEN, 10),
   S(curve([[-62, 150], [-50, 104], [-24, 92], [0, 86], [24, 92], [50, 104], [62, 150]], 4, .8), BROWN, 22),
   S(circle(0, 140, 42), ORANGE, 10), dot(-14, 134), dot(14, 134), smile(0, 154, 11), S(circle(-38, 146, 5), '#283f3d', 8),
   S(curve([[-32, 182], [-46, 228], [46, 228], [32, 182]], 4, .6), RED, 12),
   S(curve([[-346, 130], [-300, 138], [-274, 130]], 3, .5), GREY, 7), S(curve([[-186, 130], [-110, 160], [-44, 196]], 4, .5), GREY, 7),
   S(curve([[44, 196], [110, 160], [186, 130]], 4, .5), GREY, 7), S(curve([[274, 130], [300, 138], [346, 130]], 3, .5), GREY, 7)],
];
const fiveByTheTree = groupParts.flat();

const lengthOf = (pts: P[]) => pts.reduce((s, p, i) => i ? s + Math.hypot(p[0] - pts[i - 1]![0], p[1] - pts[i - 1]![1]) : 0, 0);
/** Strokes drawn up to a fraction of their total length; also reports where the crayon tip is. */
export function partial(strokes: Stroke[], progress: number): { strokes: Stroke[]; tip: P | undefined } {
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
export function Crayon({ strokes }: { strokes: Stroke[] }) {
  return <g filter="url(#crayon-grain)" fill="none" strokeLinecap="round" strokeLinejoin="round">
    {strokes.map((s, i) => <g key={i}><path d={pathOf(s.pts)} stroke={s.color} strokeWidth={s.w ?? 13} opacity=".88"/>
      <path d={pathOf(s.pts)} stroke="#fff" strokeWidth={(s.w ?? 13) * .25} opacity=".22" transform="translate(2 -2)"/></g>)}
  </g>;
}
export function CrayonDefs() {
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
const WISH: Record<Cast, { cue: number; strokes: Stroke[]; crayon: string; tiltPaper: number }> = {
  knurpsi: { cue: 1, strokes: knurpsiTrain, crayon: RED, tiltPaper: -5 },
  sisi: { cue: 2, strokes: sisiBox, crayon: PINK, tiltPaper: 4 },
  schalinka: { cue: 3, strokes: schalinkaCrayons, crayon: GREEN, tiltPaper: -3 },
  haluschka: { cue: 4, strokes: haluschkaScarf, crayon: BLUE, tiltPaper: 6 },
};
const GROUP_CRAYON: Record<Cast, string> = { knurpsi: GREEN, sisi: PINK, haluschka: BLUE, schalinka: BROWN };

// ---- Staging: one fixed shot of the table, Ježíšek comes in from the right ----
const TABLE_TOP = 700, PAPER_Y = 738, ACTOR_Y = 548, AS = .85, JEZ_X = 1740, JEZ_S = .85, JEZ_Y = 860 - 305 * JEZ_S;
const PW = .2, PH = .07, HS = .36, PILE_X = 1600, PILE_Y = 744;
/** Held up: they stand tall and hold the big sheet below their chin, paws on its side edges. */
const RISE = 150, HOLD_Y = 282, HOLD_X = HS * 500 / AS;
const CAM = { x: 1190, y: 610, z: 1.25 };
const lerp = (a: number, b: number, u: number) => a + (b - a) * u;
const clamp01 = (u: number) => Math.max(0, Math.min(1, u));

/** A sheet between lying upside down on the table (k=0, as seen from across) and held up facing us (k=1). */
function sheetTransform(table: P, held: P, k: number, tilt: number, hold = HS) {
  return `translate(${lerp(table[0], held[0], k)} ${lerp(table[1], held[1], k)}) scale(${lerp(PW, hold, k)} ${lerp(PH, hold, k)}) rotate(${(180 + tilt) * (1 - k)})`;
}
/** Paper-unit point on a sheet lying on the table, in world coordinates. */
const onTable = (sx: number, tip: P, tilt: number): P => {
  const a = (180 + tilt) * Math.PI / 180, x = tip[0] * 1000 / 1100, y = tip[1] * 1000 / 1100;
  return [sx + (x * Math.cos(a) - y * Math.sin(a)) * PW, PAPER_Y + (x * Math.sin(a) + y * Math.cos(a)) * PH];
};
const Envelope = ({ sealed = true, open = 0 }: { sealed?: boolean; open?: number }) => <g stroke={ink} strokeWidth="4">
  <rect x="-55" y="-36" width="110" height="72" rx="6" fill="#fff0ce"/>
  <path d={`M-55-36L0 ${6 - open * 70} 55-36`} fill={open > 0 ? '#f6e2b8' : 'none'}/>
  {sealed && <circle cx="0" cy="6" r="9" fill="#d8333f" strokeWidth="2"/>}
</g>;

/** Pen position along the strokes, moving through the gaps between strokes instead of jumping. */
function penAt(strokes: Stroke[], progress: number): P {
  const segs: [P, P, boolean][] = [];
  strokes.forEach((st, si) => {
    if (si) segs.push([strokes[si - 1]!.pts[strokes[si - 1]!.pts.length - 1]!, st.pts[0]!, false]);
    for (let i = 1; i < st.pts.length; i++) segs.push([st.pts[i - 1]!, st.pts[i]!, true]);
  });
  const lens = segs.map(([a, b, ink]) => Math.hypot(b[0] - a[0], b[1] - a[1]) * (ink ? 1 : .6));
  const total = lens.reduce((x, y) => x + y, 0);
  let budget = total * clamp01(progress);
  for (let i = 0; i < segs.length; i++) {
    const [a, b] = segs[i]!;
    if (budget <= lens[i]!) { const u = lens[i]! ? budget / lens[i]! : 0; return [a[0] + (b[0] - a[0]) * u, a[1] + (b[1] - a[1]) * u]; }
    budget -= lens[i]!;
  }
  const last = strokes[strokes.length - 1]?.pts;
  return last?.[last.length - 1] ?? [0, 0];
}
/** The paw follows the pen calmly: an average of where the pen was over the last third of a second. */
function calmPen(strokes: Stroke[], at: (u: number) => number, t: number): P {
  let x = 0, y = 0;
  for (let k = 0; k < 8; k++) { const [px, py] = penAt(strokes, at(t - k * .045)); x += px; y += py; }
  return [x / 8, y / 8];
}

/** Briefe an Jeschischek: the friends draw their wishes; Ježíšek collects five letters for four friends. */
export function LetterScene({ film, frame }: { film: Film; frame: number }) {
  const t = frame / film.fps;
  const cueIndex = film.cues.reduce((last, c, i) => frame >= c.from ? i : last, -1);
  const c = (i: number) => (film.cues[i]?.from ?? 0) / film.fps, e = (i: number) => c(i) + (film.cues[i]?.frames ?? 0) / film.fps;
  const speaker = film.cues[cueIndex]?.speaker as CharacterId | undefined;

  // The fifth letter, drawn together right after the last wish: each adds themselves and passes it on.
  // Each friend: catches the sheet, draws for .75 s, then pushes it on (it glides over in .4 s).
  const G0 = e(4) + .25, PART = 1.2, DRAW = .75, PUSH = .8;
  const groupAt = (u: number) => { const j = Math.max(0, Math.min(3, Math.floor((u - G0) / PART))); return { j, local: (u - G0 - j * PART) / PART }; };
  const groupDone = G0 + 3 * PART + DRAW, sealFifth = groupDone + .3;
  const sheetX = (u: number) => { const { j } = groupAt(u), s0 = G0 + j * PART; const from = SEATS[ORDER[j]!], to = SEATS[ORDER[j + 1] ?? ORDER[j]!]; return j < 3 ? lerp(from, to, smooth((u - s0 - PUSH) / (PART - PUSH))) : from; };
  // Ježíšek: walks in as the fifth letter lands on the pile.
  const J0 = c(5) - 1.3, walkIn = smooth((t - J0) / 1.7), jx = lerp(2160, JEZ_X, walkIn), walking = t > J0 && t < J0 + 1.7;
  const toWorld = (l: P): P => [jx - l[0] * JEZ_S, JEZ_Y + l[1] * JEZ_S];
  const toLocal = (w: P): P => [(jx - w[0]) / JEZ_S, (w[1] - JEZ_Y) / JEZ_S];
  const pickUp = smooth((t - c(6)) / .5);
  // Recorded line (8.4 s): numbers at 1.82, 2.66, 3.46, 4.43 s and "pět?" at 5.48 s.
  const countTimes = [1.82, 2.66, 3.46, 4.43, 5.48].map(s => c(6) + (e(6) - c(6)) * s / 8.4);
  const counted = countTimes.filter(x => t >= x).length;
  // During Sisi's line he sets four letters on the pile and keeps the fifth; as he answers, he pulls the picture out and holds it up high.
  const A = c(9), B = e(9);
  const kf = (frames: [number, number][]) => { // smooth keyframes
    if (t <= frames[0]![0]) return frames[0]![1];
    for (let i = 1; i < frames.length; i++) { const [t1, v1] = frames[i]!, [t0, v0] = frames[i - 1]!; if (t < t1) return v0 + (v1 - v0) * smooth((t - t0) / (t1 - t0)); }
    return frames[frames.length - 1]![1];
  };
  const kp = (frames: [number, number, number][]): P => [kf(frames.map(f => [f[0], f[1]])), kf(frames.map(f => [f[0], f[2]]))];
  const setDown = A + .55, opened = smooth((t - A - 1.3) / .5), envDropped = B + .5, unfold = smooth((t - B - .6) / .7);
  const PIC_S = .38, PIC_CENTER: P = [20, -215];
  // Envelopes on the pile at the table's right end.
  const SLIDE_Y = 757;
  const arrivals = ORDER.map(who => e(WISH[who].cue) + 1.25).concat(sealFifth + .7);
  const onPile = t < c(6) ? arrivals.filter(a => t >= a).length : t < setDown ? 0 : t < envDropped ? 4 : 5;

  const actors = ORDER.map((who, i) => {
    const w = WISH[who], seat = SEATS[who];
    const drawStart = .2 + i * .35, drawEnd = c(w.cue) - .3;
    const progress = clamp01((t - drawStart) / (drawEnd - drawStart));
    const grab = t < e(w.cue) ? smooth((t - c(w.cue)) / .25) : 0;
    const lift = t < e(w.cue) ? smooth((t - c(w.cue) - .25) / .45) : 0;
    const raise = smooth((t - c(w.cue) - .25) / .45) * (1 - smooth((t - e(w.cue) - .35) / .5));
    const actorY = ACTOR_Y - RISE * raise;
    const fold = smooth((t - e(w.cue)) / .3), folding = t >= e(w.cue) && t < e(w.cue) + .3;
    const held: P = [seat, actorY + HOLD_Y * AS];
    // The envelope: in both paws, set on the table edge, then pushed along it to the pile.
    const place = smooth((t - e(w.cue) - .3) / .3), slide = smooth((t - e(w.cue) - .6) / .65);
    const envPos: P | undefined = t >= e(w.cue) + .3 && t < e(w.cue) + 1.25
      ? (slide > 0 ? [lerp(seat + 70, PILE_X, slide), lerp(SLIDE_Y, PILE_Y, smooth((slide - .8) / .2))] : [lerp(seat, seat + 70, place), lerp(held[1], SLIDE_Y, place)]) : undefined;
    let hands: Record<string, unknown> = {}, tilt = 0, look = 0;
    let drawArm: { side: 1 | -1; hand: P; color?: string } | undefined;
    // Paws rest on the table's back edge; every action blends in from there and back, so a paw never jumps.
    const R0: P = [72, 178], L0: P = [-72, 178];
    const toLocalA = (wp: P): P => [(wp[0] - seat) / AS, (wp[1] - actorY) / AS];
    const win = (a: number, b: number, fin = .35, fout = .35) => smooth((t - a) / fin) * (1 - smooth((t - b) / fout));
    let right: P = R0, crayon: string | undefined;
    const layer = (wgt: number, target: P) => { if (wgt > 0) right = [lerp(right[0], target[0], wgt), lerp(right[1], target[1], wgt)]; };
    const scribble = (wp: P): P => toLocalA([wp[0] + Math.sin(t * 13 + i) * 2.5, wp[1] + Math.cos(t * 11 + i) * 2]);
    // Own wish
    if (t > drawStart - .4 && t < drawEnd + .5) {
      const tip = calmPen(w.strokes, u => clamp01((u - drawStart) / (drawEnd - drawStart)), t);
      layer(win(drawStart - .35, drawEnd), scribble(onTable(seat, tip, w.tiltPaper)));
      if (t > drawStart && t < drawEnd) { crayon = w.crayon; tilt = cueIndex === 0 && who !== 'knurpsi' ? 4 : 9; }
    }
    // The shared sheet
    const s0 = G0 + i * PART, gEnd = i < 3 ? s0 + PUSH + .25 : s0 + DRAW + .1;
    if (t > s0 - .7 && t < gEnd + .4) {
      const sx = sheetX(t), catchAt: P = [sx + 45, PAPER_Y + 4], pushAt: P = [sx - 50, PAPER_Y + 4];
      const pen = onTable(SEATS[ORDER[i]!], calmPen(groupParts[i]!, u => clamp01((u - s0) / DRAW), t), 0);
      const intoDraw = i ? smooth((t - s0) / .25) : 1, intoPush = i < 3 ? smooth((t - s0 - DRAW + .1) / .25) : 0;
      const target: P = [lerp(lerp(catchAt[0], pen[0], intoDraw), pushAt[0], intoPush), lerp(lerp(catchAt[1], pen[1], intoDraw), pushAt[1], intoPush)];
      layer(win(i ? s0 - .4 : s0 - .35, gEnd), intoPush > 0 ? toLocalA(target) : scribble(target));
      if (t > s0 + .1 && t < s0 + DRAW) { crayon = GROUP_CRAYON[who]; tilt = 9; }
    }
    // Envelope onto the table edge and a push towards the pile
    if (envPos) layer(slide < .5 ? 1 : 1 - smooth((slide - .5) / .3), toLocalA([envPos[0] - 30, envPos[1]]));
    if (who === 'schalinka') layer(win(c(7), e(7) + .3, .3, .4), [150, 70]);
    if (who === 'knurpsi') layer(win(c(11), e(11) + .6, .3, .4), [190, 40]);
    let left: P = L0;
    if (grab > 0 && lift < 1 || lift >= 1 && t < e(w.cue)) {
      // Reach for the corners of the sheet on the table, then lift it with it.
      const cornerY = (PAPER_Y + 20 - actorY) / AS;
      const hx = lift > 0 ? lerp(118, HOLD_X, lift) : lerp(R0[0], 118, grab), hy = lift > 0 ? (lerp(PAPER_Y + 20, held[1], lift) - actorY) / AS : lerp(R0[1], cornerY, grab);
      right = [hx, hy]; left = [-hx, hy];
    } else if (folding) { right = [lerp(HOLD_X, 30, fold), HOLD_Y]; left = [-lerp(HOLD_X, 30, fold), HOLD_Y]; }
    else if (t >= e(w.cue) + .3 && t < e(w.cue) + .8) { const u = smooth((t - e(w.cue) - .3) / .45); left = [lerp(-30, L0[0], u), lerp(HOLD_Y, L0[1], u)]; }
    hands = { rightHand: right, leftHand: left };
    if (right[1] * AS + actorY > 690 && !(lift > 0) && !folding) drawArm = { side: 1, hand: right, ...(crayon ? { color: crayon } : {}) };
    if (!tilt) {
      const target = speaker === 'jeschischek' || (t > J0 && cueIndex >= 5) ? JEZ_X : speaker ? SEATS[speaker as Cast] ?? JEZ_X : seat;
      look = target === seat ? 0 : target > seat ? 5 : -5;
    }
    return { who, i, seat, actorY, lift, held, progress, fold, folding, envPos, slide, drawArm, actor:
      <Actor key={who} film={film} frame={frame} freeze={frame + i * 29} id={who} x={seat} y={actorY} scale={AS} shadow={false} arm={70} leftArm={-4}
        {...hands} tilt={lift > .02 ? Math.sin(t * 2) * 3 : tilt} look={look} emotion="happy" outfit={who === 'haluschka' ? 'scarf' : 'everyday'}/> };
  });

  // The passing sheet, on the table during the group drawing.
  const g = groupAt(t);
  const groupSheet = t >= G0 && t < sealFifth ? (() => {
    const done = groupParts.slice(0, g.j).flat(), cur = partial(groupParts[g.j]!, clamp01((t - G0 - g.j * PART) / DRAW)).strokes;
    const fresh = smooth((t - G0) / .25);
    return <g transform={`translate(${sheetX(t)} ${PAPER_Y}) scale(${PW * fresh} ${PH * fresh})`}><Paper strokes={[...done, ...cur]}/></g>;
  })() : null;

  // Ježíšek's paws and what they hold. Counting moves each letter from his back paw to his front paw.
  const stack = (n: number) => n > 0 ? <g transform="scale(.75)">{Array.from({ length: n }, (_, k) => <g key={k} transform={`translate(0 ${-k * 9})`}><Envelope/></g>)}</g> : null;
  const pileLocal = toLocal([PILE_X, PILE_Y - 14]);
  const R = kp([[A, 120, 140], [A + .45, pileLocal[0], pileLocal[1]], [A + .6, pileLocal[0], pileLocal[1]], [A + 1.1, 178, 66], [B - .6, 178, 66], [B, 165, -8], [B + .6, 165, -12], [B + 1.3, PIC_CENTER[0] + 100, PIC_CENTER[1] + 660 * PIC_S / 2 / JEZ_S - 10]]);
  const L = kp([[A, 55, 150], [A + .6, 55, 150], [A + 1.1, 104, 66], [B, 104, 66], [B + .5, pileLocal[0] - 10, pileLocal[1] - 10], [B + .6, pileLocal[0] - 10, pileLocal[1] - 10], [B + 1.3, PIC_CENTER[0] - 100, PIC_CENTER[1] + 660 * PIC_S / 2 / JEZ_S - 10]]);
  let jezHands: Record<string, unknown> = {};
  let fifthEnvelope: P | undefined, picture: { at: P; sx: number; sy: number } | undefined;
  if (t >= c(6) && t < A) jezHands = { rightHand: [120, lerp(170, 140, pickUp)] as P, leftHand: [55, 150] as P, rightProp: stack(counted), leftProp: stack(5 - counted) };
  else if (t >= A && t < setDown) jezHands = { rightHand: R, leftHand: L, rightProp: stack(5) };
  else if (t >= setDown) {
    jezHands = { rightHand: R, leftHand: L };
    if (t < envDropped) { const u = smooth((t - A - .6) / .5); fifthEnvelope = toWorld([lerp(R[0], 141, u), lerp(R[1] - 8, 62, u)]); }
    if (t >= B && t < envDropped) fifthEnvelope = toWorld([L[0] + 30, L[1] - 6]);
    if (t >= B - .6) {
      const small: P = [R[0], R[1] - 30];
      const at = unfold > 0 ? toWorld([lerp(small[0], PIC_CENTER[0], unfold), lerp(small[1], PIC_CENTER[1], unfold)]) : toWorld(small);
      picture = { at, sx: lerp(.08, PIC_S, unfold), sy: lerp(.055, PIC_S, unfold) };
    }
  } else if (cueIndex === 8) jezHands = { leftHand: [40, 150] as P };
  const jezEmotion = (cueIndex === 6 && counted >= 5) || cueIndex === 8 ? 'surprised' : 'happy';
  const holdingPicture = unfold > .5;

  return <g>
    <CrayonDefs/>
    <g transform={`translate(960 540) scale(${CAM.z}) translate(${-CAM.x} ${-CAM.y})`}>
      <Room frame={frame} flicker={.9 + .06 * Math.sin(frame / 3)}/>
      <rect x="-400" y="-200" width="2800" height="1500" fill="url(#sofa-firelight)"/>
      {actors.map(a => a.actor)}
      {/* Table, with each sheet lying upside down until it is lifted */}
      <g stroke={ink} strokeWidth="5">
        {[540, 1580].map(x => <path key={x} d={`M${x} 760V1010`} stroke="#6b4630" strokeWidth="26"/>)}
        <path d={`M470 ${TABLE_TOP}H1650L1680 770H440Z`} fill="#c89768"/>
        <rect x="440" y="770" width="1240" height="56" rx="8" fill="#a87a52"/>
        {[[520, RED], [790, BLUE], [1060, YELLOW], [1335, GREEN], [1545, PURPLE]].map(([x, col], i) => <g key={i} transform={`translate(${x} 752) rotate(${i % 2 ? 8 : -6})`}><rect x="-34" y="-6" width="68" height="12" rx="6" fill={col as string} strokeWidth="3"/></g>)}
      </g>
      {actors.map(a => {
        const w = WISH[a.who];
        if (a.lift > 0 || t >= e(w.cue)) return null;
        return <g key={a.who} transform={sheetTransform([a.seat, PAPER_Y], a.held, 0, w.tiltPaper)}><Paper strokes={partial(w.strokes, a.progress).strokes}/></g>;
      })}
      {groupSheet}
      {/* Drawing arms reach over the table top onto the paper */}
      {actors.map(a => { if (!a.drawArm) return null;
        // Exactly the rig's own held arm, redrawn over the table top so it is one continuous arm.
        const { side, hand: [hx, hy], color: col } = a.drawArm, sh = side * 67;
        const d = `M${sh} 115Q${(sh + hx) / 2 + side * 22} ${Math.max(145, (115 + hy) / 2 + 36)} ${hx} ${hy}`;
        return <g key={a.who} transform={`translate(${a.seat} ${a.actorY}) scale(${AS})`} strokeLinecap="round">
          <path d={d} stroke={ink} strokeWidth="38" fill="none"/><path d={d} stroke={FUR[a.who]} strokeWidth="31" fill="none"/>
          <g transform={`translate(${hx} ${hy})`} stroke={ink}>
            {col && <g transform="rotate(-60)" strokeWidth="3"><rect x="4" y="-7" width="58" height="14" rx="5" fill={col}/><path d="M4-7L-12 0 4 7Z" fill="#f3d9b0"/></g>}
            <ellipse rx="17" ry="18" fill={FUR[a.who]} strokeWidth="4"/><path d="M-10-4q10-6 20 0m-20 8q10-6 20 0" fill="none" strokeWidth="2"/>
          </g>
        </g>; })}
      {/* Pile, then envelopes on their way along the front edge */}
      {Array.from({ length: onPile }, (_, k) => <g key={k} transform={`translate(${PILE_X + (k % 2 ? 4 : -3)} ${PILE_Y - k * 6}) scale(.6 .3)`}><Envelope/></g>)}
      {actors.map(a => a.envPos && <g key={a.who} transform={`translate(${a.envPos[0]} ${a.envPos[1]}) scale(.6 ${lerp(.6, .3, smooth(a.slide * 3))})`}><Envelope/></g>)}
      {t >= sealFifth && t < sealFifth + .7 && <g transform={`translate(${lerp(SEATS.schalinka + 70, PILE_X, smooth((t - sealFifth) / .7))} ${lerp(SLIDE_Y, PILE_Y, smooth((t - sealFifth - .5) / .2))}) scale(.6 .3)`}><Envelope/></g>}
      {/* Pictures held up (paws come from the rig, drawn over the sheet) */}
      {actors.map(a => a.lift > 0 && <g key={a.who}>
        <g transform={sheetTransform([a.seat, PAPER_Y], a.held, a.lift, WISH[a.who].tiltPaper)}><Paper strokes={WISH[a.who].strokes}/></g>
        {[-1, 1].map(s => <ellipse key={s} cx={a.seat + s * lerp(118, HOLD_X, a.lift) * AS} cy={lerp(PAPER_Y + 20, a.held[1], a.lift) + 2} rx="19" ry="16" fill={FUR[a.who]} stroke={ink} strokeWidth="4"/>)}
      </g>)}
      {actors.map(a => { const w = WISH[a.who];
        return a.folding && <g key={`f${a.who}`}>
          <g transform={`translate(${a.held[0]} ${a.held[1]}) scale(${lerp(HS, .07, a.fold)} ${lerp(HS, .05, a.fold)})`}><Paper strokes={w.strokes}/></g>
          {[-1, 1].map(s => <ellipse key={s} cx={a.seat + s * lerp(HOLD_X, 30, a.fold) * AS} cy={a.held[1] + 2} rx="19" ry="16" fill={FUR[a.who]} stroke={ink} strokeWidth="4"/>)}
        </g>; })}
      {/* Ježíšek: the picture and the fifth envelope sit behind his paws */}
      {fifthEnvelope && (() => { const away = smooth((t - B - .25) / .25), grow = smooth((t - A - .6) / .5); return <g transform={`translate(${fifthEnvelope[0]} ${fifthEnvelope[1]}) scale(${lerp(lerp(.64, .9, grow), .6, away)} ${lerp(lerp(.64, .9, grow), .3, away)})`}><Envelope sealed={opened < .2} open={opened * (1 - away)}/></g>; })()}
      {t > J0 && <Actor film={film} frame={frame} id="jeschischek" x={jx} y={JEZ_Y - (walking ? (1 - Math.cos(t * 7)) * 3 : 0)} scale={JEZ_S} flip parcels={2}
        walk={walking} stride={t * 7} {...jezHands} emotion={jezEmotion} look={1} tilt={jezEmotion === 'surprised' ? 6 : holdingPicture ? -3 : 0}/>}
      {picture && <g transform={`translate(${picture.at[0]} ${picture.at[1]}) scale(${picture.sx} ${picture.sy})`}><Paper strokes={fiveByTheTree}/></g>}
      {picture && unfold > 0 && [R, L].map((h, k) => { const [px, py] = toWorld(h);
        return <ellipse key={k} cx={px} cy={py} rx={15} ry={14} fill="#b17a45" stroke={ink} strokeWidth="4"/>; })}
    </g>
  </g>;
}
