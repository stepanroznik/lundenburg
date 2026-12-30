import type { Film } from '../model.js';
import type { CharacterId } from '../../characters/types.js';
import { Actor } from './Actor.js';
import { smooth, ink } from './Scenery.js';
import { Room } from './FireplaceFilm.js';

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
const fluffy = (cx: number, cy: number, r: number): P[] => Array.from({ length: 33 }, (_, i) => {
  const a = -Math.PI / 2 + i / 32 * Math.PI * 2.04, rr = r + Math.sin(i * 2.1) * r * .16;
  return wob([cx + Math.cos(a) * rr, cy + Math.sin(a) * rr], i, 1);
});
/** Haluschka, wrapped up to the nose in a long striped scarf whose end hangs down with fringes. */
const haluschkaScarf: Stroke[] = [
  S(fluffy(-40, -110, 150), GREY, 10),
  S(ring(-205, -150, 30, 22), GREY, 9), S(ring(125, -150, 30, 22), GREY, 9),
  S(ring(-90, -130, 9), '#283f3d', 10), S(ring(10, -130, 9), '#283f3d', 10),
  S(wave(-200, 120, -50, 10, 1, 24), BLUE, 40), S(wave(-210, 130, 0, 10, 1, 24), BLUE, 40),
  ...[-170, -110, -50, 10, 70].map(x => S(line([x, -80], [x + 6, 26], 3), RED, 12)),
  S(poly([[60, 10], [90, 150], [110, 250]]), BLUE, 52),
  ...[60, 120, 180].map(y => S(line([62 + y * .2 - 26, y], [62 + y * .2 + 26, y + 4], 3), RED, 12)),
  ...[-20, -6, 8, 22].map(dx => S(line([110 + dx, 274], [112 + dx * 1.3, 318], 2), BLUE, 7)),
  S(poly([[-120, 40], [-140, 250], [40, 250], [30, 40]]), PURPLE, 12),
];
const STAR_PTS = (cx: number, cy: number, r: number): P[] => Array.from({ length: 11 }, (_, i) => { const a = -Math.PI / 2 + i * Math.PI / 5, rr = i % 2 ? r * .45 : r; return [cx + Math.cos(a) * rr, cy + Math.sin(a) * rr] as P; });
/** The fifth letter: all five by the tree, drawn together. Each friend adds themselves; Schalinka adds Ježíšek. */
const groupParts: Stroke[][] = [
  // Knurpsi starts with a bridge (of course), then himself
  [S(line([-330, 250], [330, 250], 10), BROWN, 14),
   S(Array.from({ length: 17 }, (_, i) => wob([-310 + 620 * i / 16, 330 - Math.sin(i / 16 * Math.PI) * 76], i, 2) as P), BROWN, 12),
   ...[-200, -80, 40, 160].map(x => S(line([x, 250], [x, 330 - Math.sin((x + 310) / 620 * Math.PI) * 76], 3), BROWN, 8)),
   S(wave(-380, 380, 340, 8, 4, 30), BLUE, 9),
   S(ring(-400, 20, 50), BROWN, 12), S(ring(-445, -25, 15), BROWN, 9), S(ring(-355, -25, 15), BROWN, 9),
   S(ring(-414, 14, 5), '#283f3d', 7), S(ring(-386, 14, 5), '#283f3d', 7), S(poly([[-410, 48], [-410, 58], [-390, 58], [-390, 48]]), GREY, 5),
   S(poly([[-435, 70], [-450, 230], [-350, 230], [-365, 70]]), ORANGE, 12)],
  // Sisi adds the tree with its star, then herself
  [S(poly([[0, -250], [-120, -40], [-55, -40], [-160, 120], [160, 120], [55, -40], [120, -40], [0, -250]]), GREEN, 14),
   S(poly([[-22, 120], [-22, 150], [22, 150], [22, 120]]), BROWN, 10), S(poly(STAR_PTS(0, -275, 34)), YELLOW, 9),
   S(ring(-245, 30, 45), GREY, 10), S(poly([[-265, -10], [-285, -120], [-250, -14]]), PINK, 9), S(poly([[-228, -12], [-208, -120], [-240, -14]]), PINK, 9),
   S(zig(-268, -222, -14, 16, 2), YELLOW, 6), S(ring(-258, 24, 5), BLUE, 7), S(ring(-232, 24, 5), BLUE, 7),
   S(poly([[-275, 76], [-300, 230], [-190, 230], [-215, 76]]), PINK, 12)],
  [S(fluffy(245, 25, 50), GREY, 10), S(ring(232, 20, 5), '#283f3d', 7), S(ring(258, 20, 5), '#283f3d', 7),
   S(line([205, 78], [285, 78], 4), ORANGE, 16), S(poly([[212, 92], [200, 230], [290, 230], [278, 92]]), BLUE, 12)],
  // Schalinka: herself, then Ježíšek in the middle, holding hands with everyone
  [S(ring(400, 25, 48), GREEN, 12), S(zig(372, 428, -20, 20, 3), YELLOW, 7), S(ring(388, 18, 5), '#283f3d', 7), S(ring(414, 18, 5), '#283f3d', 7),
   S(poly([[370, 76], [355, 230], [445, 230], [430, 76]]), GREEN, 12), S(wave(445, 500, 215, 14, 1, 10), GREEN, 10),
   S(zig(-75, 75, 150, 40, 6), BROWN, 10), S(ring(0, 178, 60, 40), BROWN, 12), S(ring(-13, 170, 5), '#283f3d', 7), S(ring(13, 170, 5), '#283f3d', 7),
   S(poly([[-50, 210], [-66, 240], [66, 240], [50, 210]]), RED, 11),
   S(wave(-350, -300, 150, 8, 1, 8), GREY, 7), S(wave(-190, -62, 205, 10, 1, 10), GREY, 7), S(wave(62, 200, 205, 10, 1, 10), GREY, 7), S(wave(290, 355, 150, 8, 1, 8), GREY, 7)],
];
const fiveByTheTree = groupParts.flat();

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
const WISH: Record<Cast, { cue: number; strokes: Stroke[]; crayon: string; tiltPaper: number }> = {
  knurpsi: { cue: 1, strokes: knurpsiTrain, crayon: RED, tiltPaper: -5 },
  sisi: { cue: 2, strokes: sisiBox, crayon: PINK, tiltPaper: 4 },
  schalinka: { cue: 3, strokes: schalinkaCrayons, crayon: GREEN, tiltPaper: -3 },
  haluschka: { cue: 4, strokes: haluschkaScarf, crayon: BLUE, tiltPaper: 6 },
};
const GROUP_CRAYON: Record<Cast, string> = { knurpsi: GREEN, sisi: PINK, haluschka: BLUE, schalinka: BROWN };

// ---- Staging: one fixed shot of the table, Ježíšek comes in from the right ----
const TABLE_TOP = 700, PAPER_Y = 738, ACTOR_Y = 548, AS = .85, JEZ_X = 1740, JEZ_S = .85, JEZ_Y = 860 - 305 * JEZ_S;
const PW = .2, PH = .07, HS = .27, PILE_X = 1600, PILE_Y = 744;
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

/** Briefe an Jeschischek: the friends draw their wishes; Ježíšek collects five letters for four friends. */
export function LetterScene({ film, frame }: { film: Film; frame: number }) {
  const t = frame / film.fps;
  const cueIndex = film.cues.reduce((last, c, i) => frame >= c.from ? i : last, -1);
  const c = (i: number) => (film.cues[i]?.from ?? 0) / film.fps, e = (i: number) => c(i) + (film.cues[i]?.frames ?? 0) / film.fps;
  const speaker = film.cues[cueIndex]?.speaker as CharacterId | undefined;

  // The fifth letter, drawn together right after the last wish: each adds themselves and passes it on.
  const G0 = e(4) + .25, PART = .78;
  const groupAt = (u: number) => { const j = Math.min(3, Math.floor((u - G0) / PART)); return { j, local: (u - G0 - j * PART) / PART }; };
  const groupDone = G0 + 4 * PART, sealFifth = groupDone + .1;
  // Ježíšek: walks in as the fifth letter lands on the pile.
  const J0 = c(5) - 1.3, walkIn = smooth((t - J0) / 1.7), jx = lerp(2160, JEZ_X, walkIn), walking = t > J0 && t < J0 + 1.7;
  const toWorld = (l: P): P => [jx - l[0] * JEZ_S, JEZ_Y + l[1] * JEZ_S];
  const toLocal = (w: P): P => [(jx - w[0]) / JEZ_S, (w[1] - JEZ_Y) / JEZ_S];
  const pickUp = smooth((t - c(6)) / .5);
  // Recorded line: numbers at 2.4, 3.6, 5.1, 6.0 s and "pět?" at 8.0 s of 10.7 s.
  const countTimes = [2.4, 3.6, 5.1, 6.0, 8.0].map(s => c(6) + (e(6) - c(6)) * s / 10.7);
  const counted = countTimes.filter(x => t >= x).length;
  // During Sisi's line he sets four letters down on the pile and opens the fifth; it comes out as he answers.
  const reach = smooth((t - c(9)) / .3), carry = smooth((t - c(9) - .3) / .55), dropped = t >= c(9) + .85;
  const grip = smooth((t - c(9) - .95) / .35), opened = smooth((t - c(9) - 1.4) / .5);
  const slideOut = smooth((t - e(9) + .5) / .6), unfold = smooth((t - e(9) - .1) / .6), envAway = smooth((t - e(9) - .1) / .45);

  // Envelopes on the pile at the table's right end.
  const SLIDE_Y = 757;
  const arrivals = ORDER.map(who => e(WISH[who].cue) + 1.25).concat(sealFifth + .7);
  const onPile = t < c(6) ? arrivals.filter(a => t >= a).length : !dropped ? 0 : envAway >= 1 ? 5 : 4;

  const actors = ORDER.map((who, i) => {
    const w = WISH[who], seat = SEATS[who];
    const drawStart = .2 + i * .35, drawEnd = c(w.cue) - .3;
    const progress = clamp01((t - drawStart) / (drawEnd - drawStart));
    const grab = t < e(w.cue) ? smooth((t - c(w.cue)) / .25) : 0;
    const lift = t < e(w.cue) ? smooth((t - c(w.cue) - .25) / .45) : 0;
    const raise = smooth((t - c(w.cue) - .25) / .45) * (1 - smooth((t - e(w.cue) - .35) / .5));
    const actorY = ACTOR_Y - 105 * raise;
    const fold = smooth((t - e(w.cue)) / .3), folding = t >= e(w.cue) && t < e(w.cue) + .3;
    const held: P = [seat, actorY + 200 * AS];
    // The envelope: in both paws, set on the table edge, then pushed along it to the pile.
    const place = smooth((t - e(w.cue) - .3) / .3), slide = smooth((t - e(w.cue) - .6) / .65);
    const envPos: P | undefined = t >= e(w.cue) + .3 && t < e(w.cue) + 1.25
      ? (slide > 0 ? [lerp(seat + 70, PILE_X, slide), lerp(SLIDE_Y, PILE_Y, smooth((slide - .8) / .2))] : [lerp(seat, seat + 70, place), lerp(held[1], SLIDE_Y, place)]) : undefined;
    let hands: Record<string, unknown> = {}, tilt = 0, look = 0;
    const g = groupAt(t), myGroupTurn = t >= G0 && t < groupDone && ORDER[g.j] === who;
    let drawArm: { paw: P; color?: string } | undefined;
    if (grab > 0 && lift < 1 || lift >= 1 && t < e(w.cue)) {
      // Reach for the corners of the sheet on the table, then lift it with it.
      const hx = lerp(118, 150, lift), hy = lift > 0 ? (lerp(PAPER_Y + 20, held[1], lift) - actorY) / AS : lerp(215, (PAPER_Y + 20 - actorY) / AS, grab);
      hands = { leftHand: [-hx, hy] as P, rightHand: [hx, hy] as P };
    } else if (folding) hands = { leftHand: [-lerp(150, 30, fold), 200] as P, rightHand: [lerp(150, 30, fold), 200] as P };
    else if (envPos && slide < .5) { const [ex, ey] = envPos; hands = { rightHand: [(ex - 30 - seat) / AS, (ey - actorY) / AS] as P }; }
    else if (t >= G0 && t < groupDone && g.local > .75 && (ORDER[g.j] === who || ORDER[g.j + 1] === who)) {
      // Passing the shared sheet: the giver pushes it halfway, the next one pulls it over.
      const u = smooth((g.local - .75) / .25), from = SEATS[ORDER[g.j]!], to = SEATS[ORDER[g.j + 1] ?? 'schalinka'], sx = lerp(from, to, u);
      const giver = ORDER[g.j] === who;
      if (giver ? u < .5 : u >= .5) {
        const paw: P = [sx + (giver ? -55 : 55), PAPER_Y + 4];
        hands = { rightHand: [(paw[0] - seat) / AS, (paw[1] - actorY) / AS] as P };
        drawArm = { paw };
      }
    } else if (myGroupTurn && g.local <= .75) {
      const tip = partial(groupParts[g.j]!, clamp01(g.local / .75)).tip ?? [0, 0];
      const [wx, wy] = onTable(seat, tip, 0);
      const paw: P = [wx + Math.sin(frame * 1.7) * 3, wy + Math.cos(frame * 2.1) * 3];
      hands = { rightHand: [(paw[0] - seat) / AS, (paw[1] - actorY) / AS] as P };
      drawArm = { paw, color: GROUP_CRAYON[who] };
      tilt = 9;
    } else if (progress > 0 && progress < 1 && t < c(w.cue)) {
      const tip = partial(w.strokes, progress).tip ?? [0, 0];
      const [wx, wy] = onTable(seat, tip, w.tiltPaper);
      const paw: P = [wx + Math.sin(frame * 1.9 + i) * 4, wy + Math.cos(frame * 2.3 + i) * 4];
      hands = { rightHand: [(paw[0] - seat) / AS, (paw[1] - actorY) / AS] as P };
      drawArm = { paw, color: w.crayon };
      tilt = cueIndex === 0 && who !== 'knurpsi' ? 4 : 9;
    } else if (who === 'schalinka' && cueIndex === 7) hands = { rightHand: [150, 70] as P };
    else if (who === 'knurpsi' && cueIndex === 11 && t < e(11) + .6) hands = { rightHand: [190, 40] as P };
    if (!tilt) {
      const target = speaker === 'jeschischek' || (t > J0 && cueIndex >= 5) ? JEZ_X : speaker ? SEATS[speaker as Cast] ?? JEZ_X : seat;
      look = target === seat ? 0 : target > seat ? 5 : -5;
    }
    return { who, i, seat, lift, held, progress, fold, folding, envPos, slide, drawArm, actor:
      <Actor key={who} film={film} frame={frame} freeze={frame + i * 29} id={who} x={seat} y={actorY} scale={AS} shadow={false} arm={70} leftArm={-4}
        {...hands} tilt={lift > .02 ? Math.sin(t * 2) * 3 : tilt} look={look} emotion="happy" outfit={who === 'haluschka' ? 'scarf' : 'everyday'}/> };
  });

  // The passing sheet, on the table during the group drawing.
  const g = groupAt(t);
  const groupSheet = t >= G0 && t < sealFifth ? (() => {
    const done = groupParts.slice(0, Math.max(0, g.j)).flat(), cur = t < groupDone ? partial(groupParts[g.j]!, clamp01(g.local / .75)).strokes : groupParts[3]!;
    const sx = t >= groupDone ? SEATS.schalinka : g.local > .75 ? lerp(SEATS[ORDER[g.j]!], SEATS[ORDER[g.j + 1] ?? 'schalinka'], smooth((g.local - .75) / .25)) : SEATS[ORDER[g.j]!];
    const fresh = smooth((t - G0) / .25);
    return <g transform={`translate(${sx} ${PAPER_Y}) scale(${PW * fresh} ${PH * fresh})`}><Paper strokes={[...done, ...cur]}/></g>;
  })() : null;

  // Ježíšek's paws and what they hold.
  const stack = (n: number) => n > 0 ? <g transform="scale(.75)">{Array.from({ length: n }, (_, k) => <g key={k} transform={`translate(0 ${-k * 9})`}><Envelope/></g>)}</g> : null;
  const pileLocal = toLocal([PILE_X, PILE_Y - 10]);
  const envHold: P = [140, 62], pictureHold: P = [205, 172];
  let jezHands: Record<string, unknown> = {};
  let fifthEnvelope: P | undefined, picture: { at: P; sx: number; sy: number } | undefined;
  if (t >= c(6) && t < c(9)) jezHands = { rightHand: [120, lerp(170, 140, pickUp)] as P, leftHand: [55, 150] as P, rightProp: stack(5 - counted), leftProp: stack(counted) };
  else if (t >= c(9) && !dropped) {
    // Right paw takes four letters off the stack in the left paw and puts them on the pile.
    const r: P = carry > 0 ? [lerp(70, pileLocal[0], carry), lerp(145, pileLocal[1], carry)] : [lerp(120, 70, reach), lerp(140, 145, reach)];
    jezHands = { rightHand: r, leftHand: [55, 150] as P, rightProp: carry > 0 ? stack(4) : null, leftProp: stack(carry > 0 ? 1 : 5) };
  } else if (dropped && t < e(9) + .1) {
    fifthEnvelope = toWorld([lerp(55, envHold[0], grip), lerp(150, envHold[1], grip)]);
    jezHands = { rightHand: [lerp(pileLocal[0], envHold[0] + 48, grip), lerp(pileLocal[1], envHold[1] + 6, grip)] as P, leftHand: [lerp(55, envHold[0] - 48, grip), envHold[1] + 6] as P };
    if (slideOut > 0) picture = { at: toWorld([envHold[0], envHold[1] - 34 * slideOut]), sx: .09, sy: .06 * slideOut };
  } else if (t >= e(9) + .1) {
    const half = lerp(48, 104, unfold) / JEZ_S;
    const at = toWorld([lerp(envHold[0], pictureHold[0], unfold), lerp(envHold[1] - 34, pictureHold[1], unfold)]);
    picture = { at, sx: lerp(.09, .2, unfold), sy: lerp(.06, .2, unfold) };
    const pawY = (at[1] + 6 - JEZ_Y) / JEZ_S, cx = toLocal(at)[0];
    jezHands = { rightHand: [cx + half, pawY] as P, leftHand: [cx - half, pawY] as P };
    if (envAway < 1) fifthEnvelope = [lerp(toWorld(envHold)[0], PILE_X, envAway), lerp(toWorld(envHold)[1], PILE_Y - 24, envAway)];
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
      {actors.map(a => { if (!a.drawArm) return null; const [px, py] = a.drawArm.paw, sh: P = [a.seat + (px < a.seat - 20 ? -62 : 62) * AS, ACTOR_Y + 120 * AS], col = a.drawArm.color;
        const d = `M${sh[0]} ${sh[1]}Q${(sh[0] + px) / 2 + 22} ${Math.max(sh[1], py) - 10} ${px} ${py}`;
        return <g key={a.who} strokeLinecap="round">
          <path d={d} stroke={ink} strokeWidth="34" fill="none"/><path d={d} stroke={FUR[a.who]} strokeWidth="26" fill="none"/>
          {col && <g transform={`translate(${px - 4} ${py - 4}) rotate(-60)`} stroke={ink} strokeWidth="3"><rect x="0" y="-6" width="52" height="12" rx="4" fill={col}/><path d="M0-6L-14 0 0 6Z" fill="#f3d9b0"/></g>}
          <ellipse cx={px + 6} cy={py - 2} rx="17" ry="14" fill={FUR[a.who]} stroke={ink} strokeWidth="4"/>
        </g>; })}
      {/* Pile, then envelopes on their way along the front edge */}
      {Array.from({ length: onPile }, (_, k) => <g key={k} transform={`translate(${PILE_X + (k % 2 ? 4 : -3)} ${PILE_Y - k * 6}) scale(.6 .3)`}><Envelope/></g>)}
      {actors.map(a => a.envPos && <g key={a.who} transform={`translate(${a.envPos[0]} ${a.envPos[1]}) scale(.6 ${lerp(.6, .3, smooth(a.slide * 3))})`}><Envelope/></g>)}
      {t >= sealFifth && t < sealFifth + .7 && <g transform={`translate(${lerp(SEATS.schalinka + 70, PILE_X, smooth((t - sealFifth) / .7))} ${lerp(SLIDE_Y, PILE_Y, smooth((t - sealFifth - .5) / .2))}) scale(.6 .3)`}><Envelope/></g>}
      {/* Pictures held up (paws come from the rig, drawn over the sheet) */}
      {actors.map(a => a.lift > 0 && <g key={a.who}>
        <g transform={sheetTransform([a.seat, PAPER_Y], a.held, a.lift, WISH[a.who].tiltPaper)}><Paper strokes={WISH[a.who].strokes}/></g>
        {[-1, 1].map(s => <ellipse key={s} cx={a.seat + s * lerp(118, 150, a.lift) * AS} cy={lerp(PAPER_Y + 20, a.held[1], a.lift) + 2} rx="19" ry="16" fill={FUR[a.who]} stroke={ink} strokeWidth="4"/>)}
      </g>)}
      {actors.map(a => { const w = WISH[a.who];
        return a.folding && <g key={`f${a.who}`}>
          <g transform={`translate(${a.held[0]} ${a.held[1]}) scale(${lerp(HS, .07, a.fold)} ${lerp(HS, .05, a.fold)})`}><Paper strokes={w.strokes}/></g>
          {[-1, 1].map(s => <ellipse key={s} cx={a.seat + s * lerp(150, 30, a.fold) * AS} cy={a.held[1] + 2} rx="19" ry="16" fill={FUR[a.who]} stroke={ink} strokeWidth="4"/>)}
        </g>; })}
      {/* Ježíšek: the picture and the fifth envelope sit behind his paws */}
      {fifthEnvelope && <g transform={`translate(${fifthEnvelope[0]} ${fifthEnvelope[1]}) scale(${lerp(.9, .6, envAway)} ${lerp(.9, .3, envAway)})`}><Envelope sealed={opened < .2} open={opened * (1 - envAway)}/></g>}
      {t > J0 && <Actor film={film} frame={frame} id="jeschischek" x={jx} y={JEZ_Y - (walking ? (1 - Math.cos(t * 7)) * 3 : 0)} scale={JEZ_S} flip parcels={2}
        walk={walking} stride={t * 7} {...jezHands} emotion={jezEmotion} look={1} tilt={jezEmotion === 'surprised' ? 6 : holdingPicture ? -3 : 0}/>}
      {picture && <g transform={`translate(${picture.at[0]} ${picture.at[1]}) scale(${picture.sx} ${picture.sy})`}><Paper strokes={fiveByTheTree}/></g>}
      {unfold > 0 && !!jezHands.rightHand && [jezHands.rightHand as P, jezHands.leftHand as P].map((h, k) => { const [px, py] = toWorld(h);
        return <ellipse key={k} cx={px} cy={py} rx={15} ry={14} fill="#b17a45" stroke={ink} strokeWidth="4"/>; })}
    </g>
  </g>;
}
