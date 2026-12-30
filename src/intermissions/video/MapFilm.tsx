import type { Film } from '../model.js';
import type { CharacterId } from '../../characters/types.js';
import { Actor } from './Actor.js';
import { smooth, ink } from './Scenery.js';
import { Couch } from './FireplaceFilm.js';
import { europe } from './Europe.js';
import { christmasMapBeats, christmasMapCue, type ChristmasMapMark, type MapSlide } from '../christmas-timing.js';
import {
  type P, type Stroke, S, line, poly, curve, circle, cloud, dot, smile, flake, STAR_PTS, Crayon, CrayonDefs,
  RED, BLUE, GREEN, YELLOW, BROWN, PINK, ORANGE, GREY,
} from './LettersFilm.js';

// ---- Crayon fills: one zigzag scribble that covers a shape, under its outline ----
const LBROWN = '#dcae78', LRED = '#f2948c', SKIN = '#f6cba3', LYELLOW = '#f8dd84', LBLUE = '#a9cdf0', CREAM = '#f1dfb0', LGREEN = '#a3d6a6', GOLD = '#d99a1c', LGREY = '#d5dadd', DARK = '#283f3d';
function hatch(rows: (y: number) => [number, number] | undefined, y0: number, y1: number, color: string, step = 13, w = 12): Stroke {
  const pts: P[] = [];
  for (let y = y0 + step / 2, k = 0; y < y1; y += step, k++) {
    const span = rows(y);
    if (!span) continue;
    const [a, b] = span;
    if (k % 2) pts.push([b, y], [a, y + step * .4]); else pts.push([a, y], [b, y + step * .4]);
  }
  return S(pts, color, w);
}
const fillEllipse = (cx: number, cy: number, rx: number, ry: number, color: string, step = 13) =>
  hatch(y => { const u = 1 - ((y - cy) / ry) ** 2; if (u <= 0) return undefined; const d = rx * Math.sqrt(u) * .94; return [cx - d, cx + d]; }, cy - ry, cy + ry, color, step);
/** Convex polygon fill. */
const fillPoly = (pts: P[], color: string, step = 13) => hatch(y => {
  const xs: number[] = [];
  pts.forEach((a, i) => { const b = pts[(i + 1) % pts.length]!; if ((a[1] - y) * (b[1] - y) <= 0 && a[1] !== b[1]) xs.push(a[0] + (b[0] - a[0]) * (y - a[1]) / (b[1] - a[1])); });
  if (xs.length < 2) return undefined;
  const lo = Math.min(...xs), hi = Math.max(...xs), inset = (hi - lo) * .03;
  return [lo + inset, hi - inset];
}, Math.min(...pts.map(p => p[1])), Math.max(...pts.map(p => p[1])), color, step);
const closed = (pts: P[]) => poly([...pts, pts[0]!]);
const move = (strokes: Stroke[], dx: number, dy: number, s = 1): Stroke[] => strokes.map(st => ({ ...st, w: (st.w ?? 13) * Math.max(.7, s), pts: st.pts.map(([x, y]) => [x * s + dx, y * s + dy] as P) }));
const eyes = (x: number, y: number, gap: number, size = 16): Stroke[] => [dot(x - gap, y, DARK, size), dot(x + gap, y, DARK, size)];
const cheeks = (x: number, y: number, gap: number): Stroke[] => [S(circle(x - gap, y, 11, 7, 14), PINK, 7), S(circle(x + gap, y, 11, 7, 14), PINK, 7)];
const star = (x: number, y: number, r: number): Stroke[] => [fillPoly(STAR_PTS(x, y, r * .7), LYELLOW, 9), S(STAR_PTS(x, y, r), YELLOW, 10)];

// ---- The drawings on the slides, each in a box of about ±250 ----
/** Ježíšek as the friends draw him: brown quills, a cream face, green tunic, red cape, little wings and his gold star. */
const jezisekDrawing: Stroke[] = [
  S(curve([[-60, 100], [-190, 60], [-230, 130], [-110, 150]], 6, .8), LBLUE, 12), S(curve([[60, 100], [190, 60], [230, 130], [110, 150]], 6, .8), LBLUE, 12),
  fillEllipse(0, -20, 165, 150, LBROWN, 15),
  S(Array.from({ length: 33 }, (_, i) => { const a = Math.PI * (.95 + i / 32 * 1.1), r = i % 2 ? 168 : 205; return [Math.cos(a) * r, -20 + Math.sin(a) * r * .95] as P; }), BROWN, 12),
  fillPoly([[-75, 95], [75, 95], [118, 235], [-118, 235]], LGREEN), S(closed([[-75, 95], [75, 95], [118, 235], [-118, 235]]), GREEN, 12),
  S(curve([[-75, 98], [-125, 170], [-118, 235]], 6, .6), RED, 20),
  fillEllipse(8, 5, 112, 98, SKIN), S(circle(8, 5, 112, 98), ORANGE, 11),
  ...eyes(8, -8, 40, 20), dot(10, 36, DARK, 26), smile(10, 58, 26), ...cheeks(8, 42, 66),
  S(curve([[-82, 96], [-40, 112], [0, 98], [40, 112], [82, 96]], 5, .6), CREAM, 22),
  ...star(0, 150, 28), ...flake(55, 195, 18),
];
/** The Christkind: golden curls, a halo, white wings and a little bell. */
const christkindDrawing: Stroke[] = [
  S(curve([[-35, 20], [-170, -70], [-210, 30], [-60, 80]], 8, .8), LBLUE, 13), S(curve([[35, 20], [170, -70], [210, 30], [60, 80]], 8, .8), LBLUE, 13),
  fillPoly([[-48, 10], [48, 10], [125, 235], [-125, 235]], LYELLOW), S(closed([[-48, 10], [48, 10], [125, 235], [-125, 235]]), GOLD, 12),
  fillEllipse(0, -75, 92, 86, LYELLOW, 15), S(cloud(0, -78, 84, 11), GOLD, 11),
  fillEllipse(0, -60, 58, 56, SKIN), S(circle(0, -60, 58, 56), ORANGE, 10),
  ...eyes(0, -66, 22, 15), smile(0, -38, 18), ...cheeks(0, -48, 36),
  S(circle(0, -168, 58, 15), YELLOW, 11),
  S(curve([[40, 50], [95, 85], [130, 95]], 5, .6), GOLD, 14),
  fillPoly([[150, 80], [190, 150], [110, 150]], LYELLOW, 10), S(curve([[150, 78], [125, 100], [110, 150], [190, 150], [175, 100], [150, 78]], 4, .6), GOLD, 10), dot(150, 160, GOLD, 16),
  ...[[-205, -150], [215, -120], [-230, 180]].flatMap(([x, y]) => star(x!, y!, 18)),
];
/** Santa in his red coat: beard, belt, hat with a bobble, and a sack. */
const santa = (sack: boolean): Stroke[] => [
  ...(sack ? [fillEllipse(185, 150, 62, 78, LBROWN), S(circle(185, 150, 62, 78), BROWN, 11), S(curve([[160, 78], [185, 90], [210, 78]], 3, .4), BROWN, 9)] : []),
  fillEllipse(0, 130, 122, 112, LRED), S(circle(0, 130, 122, 112), RED, 12),
  S(line([-118, 138], [118, 138], 10), DARK, 18), S(closed([[-20, 120], [20, 120], [20, 156], [-20, 156]]), YELLOW, 8),
  fillEllipse(0, -62, 60, 56, SKIN), S(circle(0, -62, 60, 56), ORANGE, 10),
  fillEllipse(0, -8, 74, 52, LGREY), S(cloud(0, -10, 66, 10), GREY, 10),
  ...eyes(0, -72, 22, 15), dot(0, -48, '#e26a6a', 20), ...cheeks(0, -56, 38),
  fillPoly([[-66, -98], [66, -98], [40, -175], [-20, -200]], LRED), S(curve([[-66, -98], [-30, -190], [40, -205], [95, -190]], 6, .8), RED, 12), S(curve([[66, -98], [62, -150], [95, -190]], 4, .6), RED, 12),
  S(line([-78, -100], [78, -100], 8), LGREY, 26), S(line([-78, -100], [78, -100], 8), GREY, 6), S(circle(100, -196, 22), GREY, 10),
];
const knock = (x: number, y: number): Stroke[] => [0, 1, 2].map(i => S(curve([[x + i * 18, y - 30 - i * 8], [x + 12 + i * 18, y - i * 8], [x + i * 18, y + 30 - i * 8]], 4, .4), BLUE, 7));
/** Joulupukki knocking on a front door. */
const joulupukkiDrawing: Stroke[] = [
  fillPoly([[-270, -215], [-95, -215], [-95, 240], [-270, 240]], LBROWN), S(closed([[-270, -215], [-95, -215], [-95, 240], [-270, 240]]), BROWN, 12),
  S(closed([[-245, -185], [-120, -185], [-120, -20], [-245, -20]]), BROWN, 7), S(closed([[-245, 20], [-120, 20], [-120, 210], [-245, 210]]), BROWN, 7),
  dot(-122, 10, GOLD, 22),
  ...move(santa(false), 110, 20, .78),
  S(curve([[60, 70], [0, 20], [-50, -15]], 5, .6), RED, 30), fillEllipse(-62, -22, 22, 20, SKIN, 9), S(circle(-62, -22, 22, 20), ORANGE, 8),
  ...knock(-80, -100),
];
const angelSmall = move(christkindDrawing.slice(0, 13), 0, 0, 1);
/** Poland: the Gwiazdor with his star on a pole, a little angel and St Nicholas the bishop. */
const polandDrawing: Stroke[] = [
  ...move([
    fillEllipse(0, 120, 100, 125, LBROWN), S(cloud(0, 120, 98, 13), BROWN, 11),
    fillEllipse(0, -60, 58, 55, SKIN), S(circle(0, -60, 58, 55), ORANGE, 10), ...eyes(0, -68, 22, 15), smile(0, -40, 17),
    fillEllipse(0, -112, 66, 34, LBROWN), S(cloud(0, -112, 60, 9), BROWN, 10),
    S(line([95, 230], [105, -150], 10), BROWN, 14), ...star(108, -190, 52),
  ], -175, 10, .62),
  ...move(angelSmall, 0, 40, .55),
  ...move([
    fillPoly([[-70, 20], [70, 20], [110, 235], [-110, 235]], LRED), S(closed([[-70, 20], [70, 20], [110, 235], [-110, 235]]), RED, 12),
    S(line([0, 30], [0, 230], 8), YELLOW, 14),
    fillEllipse(0, -55, 58, 55, SKIN), S(circle(0, -55, 58, 55), ORANGE, 10), fillEllipse(0, 0, 66, 48, LGREY), S(cloud(0, -2, 60, 10), GREY, 10), ...eyes(0, -64, 22, 15),
    fillPoly([[-48, -100], [48, -100], [36, -205], [0, -250], [-36, -205]], CREAM), S(closed([[-48, -100], [48, -100], [36, -205], [0, -250], [-36, -205]]), GOLD, 11), S(line([0, -125], [0, -200], 4), RED, 9), S(line([-18, -170], [18, -170], 3), RED, 9),
    S(line([105, 235], [105, -150], 10), GOLD, 13), S(curve([[105, -150], [110, -200], [150, -205], [160, -170], [135, -150]], 5, .5), GOLD, 13),
  ], 180, 15, .62),
];
/** Tió de Nadal: a log on two little legs, with a face and a red barretina. Faces right. */
const tioLog = (blanket: 'none' | 'on' | 'lifted'): Stroke[] => {
  const cover: P[] = blanket === 'lifted' ? [[-225, -110], [95, -78], [128, 104], [-150, 52]] : [[-225, -78], [95, -78], [128, 104], [-240, 104]];
  return [
    S(line([60, 70], [72, 150], 4), BROWN, 15), S(line([-140, 70], [-150, 150], 4), BROWN, 15), S(line([30, 150], [95, 150], 3), BROWN, 12), S(line([-180, 150], [-120, 150], 3), BROWN, 12),
    ...(blanket === 'lifted' ? [
      ...[[-270, 120, PINK], [-350, 150, BLUE], [-215, 150, YELLOW], [-430, 125, GREEN], [-500, 160, PINK]].flatMap(([x, y, c]) => [
        fillEllipse(x as number, y as number, 28, 22, c as string, 9), S(circle(x as number, y as number, 28, 22), c as string, 9),
        S(closed([[(x as number) - 28, y as number], [(x as number) - 54, (y as number) - 19], [(x as number) - 54, (y as number) + 19]]), c as string, 8),
        S(closed([[(x as number) + 28, y as number], [(x as number) + 54, (y as number) - 19], [(x as number) + 54, (y as number) + 19]]), c as string, 8)]),
      fillPoly([[-430, 0], [-320, 0], [-320, 90], [-430, 90]], LGREEN), S(closed([[-430, 0], [-320, 0], [-320, 90], [-430, 90]]), GREEN, 11), S(line([-375, 0], [-375, 90], 4), RED, 10), S(line([-430, 45], [-320, 45], 4), RED, 10),
      S(curve([[-375, 0], [-400, -30], [-375, -20], [-350, -30], [-375, 0]], 3, .4), RED, 9),
    ] : []),
    fillPoly([[-200, -55], [110, -55], [110, 85], [-200, 85]], LBROWN, 14),
    S(curve([[110, -55], [-200, -55], [-232, 15], [-200, 85], [110, 85]], 8, .8), BROWN, 13),
    S(curve([[-150, -20], [-60, -26], [20, -18]], 5, .6), BROWN, 6), S(curve([[-170, 40], [-80, 34], [40, 46]], 5, .6), BROWN, 6),
    ...(blanket !== 'none' ? [fillPoly(cover, LRED, 15), S(closed(cover), RED, 12), ...[0, 1, 2].map(k => { const u = (k + 1) / 4, a = cover[0]!, b = cover[1]!, c = cover[2]!, d = cover[3]!;
      return S(line([a[0] + (b[0] - a[0]) * u, a[1] + (b[1] - a[1]) * u], [d[0] + (c[0] - d[0]) * u, d[1] + (c[1] - d[1]) * u], 6), CREAM, 10); })] : []),
    fillEllipse(118, 15, 56, 74, '#f0c88f'), S(circle(118, 15, 56, 74), BROWN, 12), S(circle(118, 15, 28, 38), LBROWN, 6),
    ...eyes(118, 0, 18, 15), smile(118, 32, 17),
    fillPoly([[62, -55], [168, -55], [140, -118], [60, -126]], LRED), S(curve([[62, -55], [70, -112], [30, -140], [0, -118], [20, -95]], 6, .7), RED, 13), S(curve([[168, -55], [150, -120], [70, -128]], 5, .6), RED, 13),
  ];
};
const food: Stroke[] = move([fillEllipse(255, 92, 26, 26, ORANGE, 9), S(circle(255, 92, 26), ORANGE, 9), S(line([255, 66], [268, 52], 2), GREEN, 7),
  fillEllipse(305, 98, 36, 22, LBROWN, 9), S(circle(305, 98, 36, 22), BROWN, 9),
  S(curve([[200, 110], [215, 150], [340, 150], [360, 110], [200, 110]], 5, .5), BLUE, 11)], -60, 0);

// ---- The map, in crayon, on the left half of a slide ----
type MapView = { hi: string[]; center: P; zoom: number; at: P; clip: boolean; dot?: P };
const SLIDE_X = 730, SLIDE_Y = 290, SLIDE_S = .64;
const MAP_AT: P = [-260, 60];
const VIEWS: Partial<Record<MapSlide, MapView & { target: P }>> = {
  czech: { hi: ['Czechia'], center: [495, 421], zoom: 1.7, at: MAP_AT, clip: true, target: [495, 421] },
  slovakia: { hi: ['Czechia', 'Slovakia'], center: [560, 438], zoom: 1.55, at: MAP_AT, clip: true, target: [571, 443] },
  christkind: { hi: ['Austria'], center: [455, 462], zoom: 1.6, at: MAP_AT, clip: true, target: [455, 462] },
  germany: { hi: ['Germany'], center: [405, 395], zoom: 1.15, at: MAP_AT, clip: true, target: [405, 395] },
  finland: { hi: ['Finland'], center: [690, 140], zoom: .95, at: MAP_AT, clip: true, target: [690, 140] },
  poland: { hi: ['Poland'], center: [558, 381], zoom: 1.15, at: MAP_AT, clip: true, target: [558, 381] },
  tio: { hi: ['Spain'], center: [243, 572], zoom: 1.05, at: MAP_AT, clip: true, dot: [243, 572], target: [243, 572] },
};
const WHOLE: MapView = { hi: [], center: [470, 300], zoom: .62, at: [0, 0], clip: false };
const ALL = ['Czechia', 'Slovakia', 'Austria', 'Germany', 'Finland', 'Poland', 'Spain'];
const slideToWorld = ([x, y]: P): P => [SLIDE_X + x * SLIDE_S, SLIDE_Y + y * SLIDE_S];
const mapToSlide = (v: MapView, [x, y]: P): P => [v.at[0] + (x - v.center[0]) * v.zoom, v.at[1] + (y - v.center[1]) * v.zoom];

function CrayonMap({ view, id }: { view: MapView; id: string }) {
  const z = view.zoom;
  return <g>
    {view.clip && <clipPath id={`map-${id}`}><path d="M-480 -250Q-485 -258 -470 -258H-40Q-28 -258 -30 -245V245Q-28 258 -42 256H-470Q-484 258 -482 245Z"/></clipPath>}
    <pattern id={`hatch-${id}`} patternUnits="userSpaceOnUse" width={9 / z} height={9 / z} patternTransform="rotate(35)">
      <path d={`M0 0V${9 / z}`} stroke="#f2b51c" strokeWidth={5 / z}/></pattern>
    <g clipPath={view.clip ? `url(#map-${id})` : undefined}>
      <g filter="url(#crayon-grain)" stroke="#8fb8d8" strokeWidth="5" fill="none" opacity=".7" strokeLinecap="round">
        {[-200, -90, 30, 150].map(y => <path key={y} d={`M-490 ${y}q60-14 120 0t120 0t120 0t120 0t120 0t120 0t120 0t120 0`}/>)}
      </g>
      <g transform={`translate(${view.at[0]} ${view.at[1]}) scale(${z}) translate(${-view.center[0]} ${-view.center[1]})`} filter="url(#crayon-grain)" strokeLinejoin="round">
        {europe.map(c => <path key={c.name} d={c.d} fill={view.hi.includes(c.name) ? '#ffe7a0' : '#dcebd3'} stroke="#7d9c92" strokeWidth={Math.max(3, 3.2 / z)}/>)}
        {europe.filter(c => view.hi.includes(c.name)).map(c => <path key={c.name} d={c.d} fill={`url(#hatch-${id})`} stroke="#df8416" strokeWidth={Math.max(5, 5 / z)}/>)}
        {view.dot && <g><circle cx={view.dot[0]} cy={view.dot[1]} r={13 / z} fill={RED}/><circle cx={view.dot[0]} cy={view.dot[1]} r={22 / z} fill="none" stroke={RED} strokeWidth={4 / z}/></g>}
      </g>
    </g>
    {view.clip && <path d="M-480 -250Q-485 -258 -470 -258H-40Q-28 -258 -30 -245V245Q-28 258 -42 256H-470Q-484 258 -482 245Z" fill="none" stroke="#7aa6c8" strokeWidth="6" filter="url(#crayon-grain)"/>}
  </g>;
}
const LABEL: Partial<Record<MapSlide, string>> = { czech: 'Ježíšek', slovakia: 'Ježiško', christkind: 'Christkind', germany: 'Weihnachtsmann', finland: 'Joulupukki', poland: 'Gwiazdor · Andílek · Mikuláš', tio: 'Tió de Nadal' };
const ART: Partial<Record<MapSlide, Stroke[]>> = { czech: jezisekDrawing, slovakia: jezisekDrawing, christkind: christkindDrawing, germany: santa(true), finland: joulupukkiDrawing, poland: polandDrawing, tio: tioLog('none') };
/** Where Tió stands on the flip-book slides: in Ježíšek's reach on the left. */
const TIO_AT: P = [-130, 70], TIO_S = 1;
/** Tió faces left (towards Ježíšek), so the treats come out at the back, in the free right half. */
const tioTarget = slideToWorld([TIO_AT[0] - 40 * TIO_S, TIO_AT[1] + 10 * TIO_S]);

function Slide({ slide, jiggle }: { slide: MapSlide; jiggle: number }) {
  if (slide === 'europe' || slide === 'ending') return <g>
    <CrayonMap view={slide === 'ending' ? { ...WHOLE, hi: ALL, dot: [243, 572] } : WHOLE} id={slide}/>
    <Crayon strokes={[...star(-380, -190, 34), ...star(390, -170, 30), ...star(360, 170, 24), ...star(-400, 160, 22)]}/>
  </g>;
  if (slide.startsWith('tio-')) return <g>
    <g transform={`translate(${TIO_AT[0]} ${TIO_AT[1]}) scale(${-TIO_S} ${TIO_S}) rotate(${jiggle * 3} -45 80)`}>
      <Crayon strokes={[...tioLog(slide === 'tio-feed' ? 'none' : slide === 'tio-blanket' ? 'on' : 'lifted'), ...(slide === 'tio-treats' ? [] : food)]}/>
    </g>
    <Crayon strokes={slide === 'tio-treats' ? [...star(330, -170, 34), ...star(440, -60, 26), ...star(200, -150, 22)] : [...flake(330, -170, 30), ...flake(420, -60, 24), ...flake(250, -150, 20)]}/>
  </g>;
  const v = VIEWS[slide]!;
  return <g>
    <CrayonMap view={v} id={slide}/>
    <g transform="translate(250 -35) scale(.82)"><Crayon strokes={ART[slide]!}/></g>
    <text x="250" y="236" textAnchor="middle" fontFamily="Fredoka" fontWeight="700" fontSize={slide === 'poland' ? 40 : 58} fill={slide === 'czech' || slide === 'slovakia' ? '#9a5a2c' : '#c0423c'} filter="url(#crayon-grain)">{LABEL[slide]}</text>
  </g>;
}

// ---- The room ----
const FLOOR = 800, SCREEN = { x0: 390, x1: 1070, y0: 100, y1: 480 };
const LENS: P = [762, 902];
const GAP: P = [132, 600], SCARF_END: P = [150, 770];
function Room({ frame }: { frame: number }) {
  return <g>
    <rect x="-100" y="-100" width="2120" height="1300" fill="#223442"/>
    <g opacity=".5">{Array.from({ length: 26 }, (_, i) => <path key={i} d={`M${-40 + i * 80} 0V${FLOOR}`} stroke="#283e4e" strokeWidth="16"/>)}</g>
    {/* Window above the sofa: snow outside */}
    <g transform="translate(1500 210)"><rect x="-170" y="-140" width="340" height="250" rx="30" fill="#0d2233" stroke="#5f6f73" strokeWidth="12"/>
      <clipPath id="map-window"><rect x="-164" y="-134" width="328" height="238" rx="26"/></clipPath>
      <g clipPath="url(#map-window)"><circle cx="90" cy="-70" r="26" fill="#f2ecc4"/><path d="M-170 110Q-60 50 40 80T170 70V120H-170Z" fill="#b9cbd3"/>
        <g fill="#dfe8ec">{Array.from({ length: 16 }, (_, i) => <circle key={i} cx={-165 + (i * 61 + Math.sin(frame / 30 + i) * 10) % 330} cy={-140 + (i * 53 + frame * (1 + i % 3 * .4)) % 250} r={2 + i % 3}/>)}</g></g>
      <path d="M0-135V105M-165-15H165" stroke="#5f6f73" strokeWidth="9"/>
      <path d="M-200-160Q-170-30-205 130H-150Q-130-20-160-160Z" fill="#5a2f3a" stroke={ink} strokeWidth="4"/><path d="M200-160Q170-30 205 130H150Q130-20 160-160Z" fill="#5a2f3a" stroke={ink} strokeWidth="4"/>
    </g>
    <rect x="-100" y={FLOOR - 22} width="2120" height="30" fill="#1b2a35"/><path d={`M-100 ${FLOOR - 22}H2020`} stroke="#3c5463" strokeWidth="6"/>
    <path d={`M-100 ${FLOOR + 8}H2020V1200H-100Z`} fill="#5b4030"/>
    <g stroke="#4c3528" strokeWidth="3">{[850, 905, 975, 1055].map(y => <path key={y} d={`M-100 ${y}H2020`}/>)}</g>
    {/* The wardrobe, with the end of a red scarf caught in its doors */}
    <g stroke={ink} strokeWidth="5" strokeLinejoin="round">
      <rect x="12" y="232" width="244" height="26" rx="6" fill="#6b4530"/>
      <rect x="20" y="256" width="228" height={FLOOR - 256 - 10} fill="#7d5236"/>
      <rect x="34" y="272" width="96" height={FLOOR - 300} rx="6" fill="#8b5d3e"/><rect x="134" y="272" width="98" height={FLOOR - 300} rx="6" fill="#8b5d3e"/>
      <rect x="50" y="300" width="64" height="200" rx="8" fill="none" stroke="#6b4530" strokeWidth="4"/><rect x="150" y="300" width="66" height="200" rx="8" fill="none" stroke="#6b4530" strokeWidth="4"/>
      <rect x="50" y="540" width="64" height="200" rx="8" fill="none" stroke="#6b4530" strokeWidth="4"/><rect x="150" y="540" width="66" height="200" rx="8" fill="none" stroke="#6b4530" strokeWidth="4"/>
      <circle cx="120" cy="520" r="8" fill="#e0b85a"/><circle cx="145" cy="520" r="8" fill="#e0b85a"/>
      <path d={`M28 ${FLOOR - 10}v14M240 ${FLOOR - 10}v14`} strokeWidth="10"/>
    </g>
    {/* The pull-down screen */}
    <g stroke={ink} strokeWidth="4">
      <rect x={SCREEN.x0 - 14} y={SCREEN.y0 - 22} width={SCREEN.x1 - SCREEN.x0 + 28} height="24" rx="10" fill="#4b5459"/>
      <rect x={SCREEN.x0} y={SCREEN.y0} width={SCREEN.x1 - SCREEN.x0} height={SCREEN.y1 - SCREEN.y0} fill="#cfcbbf"/>
      <rect x={SCREEN.x0 - 6} y={SCREEN.y1 - 4} width={SCREEN.x1 - SCREEN.x0 + 12} height="14" rx="6" fill="#4b5459"/>
      <path d={`M${(SCREEN.x0 + SCREEN.x1) / 2 - 14} ${SCREEN.y1 + 10}q14 22 28 0`} fill="none" strokeWidth="5"/>
    </g>
  </g>;
}

/** The slide projector on its stool in the foreground, seen from behind; its lamp glows through the vents. */
function Projector({ on }: { on: number }) {
  return <g stroke={ink} strokeWidth="5" strokeLinejoin="round">
    <path d="M690 1000L668 1100M834 1000L856 1100M700 1040H824" stroke="#4a3426" strokeWidth="16" strokeLinecap="round"/>
    <rect x="640" y="985" width="244" height="26" rx="8" fill="#6b4a35"/>
    <path d="M668 906H856L872 986H652Z" fill="#cfc4ac"/><path d="M856 906L872 986" stroke="#a99d84" strokeWidth="10"/>
    <g stroke="none">{[0, 1, 2, 3, 4].map(i => <rect key={i} x={706 + i * 24} y="934" width="12" height="38" rx="5" fill={on > 0 ? '#ffd88a' : '#4b4a45'} opacity={.4 + .6 * on}/>)}</g>
    <ellipse cx="762" cy="900" rx="96" ry="22" fill="#6a6f72"/><ellipse cx="762" cy="895" rx="80" ry="15" fill="#83898b"/>
    <g stroke="#5a5f61" strokeWidth="3">{Array.from({ length: 12 }, (_, i) => { const a = i / 12 * Math.PI * 2; return <path key={i} d={`M${762 + Math.cos(a) * 30} ${895 + Math.sin(a) * 6}L${762 + Math.cos(a) * 78} ${895 + Math.sin(a) * 14}`}/>; })}</g>
    <circle cx="866" cy="960" r="7" fill={on > 0 ? '#e65a4a' : '#5a3a36'} strokeWidth="2"/>
  </g>;
}

// ---- Seated friends: Fireplace staging, scaled into the sofa ----
const K = .82, GX = 1478 - K * 1080, GY = 140 - K * 0;
const SEAT_TOP = 700, CS = .9, HEM = SEAT_TOP + 8, ACTOR_Y = HEM - 265 * CS, SEAT_W = 190;
const FRIENDS: CharacterId[] = ['schalinka', 'knurpsi', 'sisi', 'haluschka'];
const SEATS = FRIENDS.map((_, i) => 1080 + (i - 1.5) * SEAT_W);
const FUR: Record<string, string> = { knurpsi: '#b97844', sisi: '#ffffff', schalinka: '#77ad82', haluschka: '#fffaf0' };

// ---- Ježíšek and his rákoska ----
/** One fixed shot, a little closer than the whole room so the characters are bigger. */
const CAM = { x: 975, y: 556, z: 1.06 };
const JS = .82, JX = 320, FEET = 975, JY = FEET - 305 * JS;
const CANE = 595, GRIP = 115, REACH = 480;
const lerp = (a: number, b: number, u: number) => a + (b - a) * u;
const lerpP = (a: P, b: P, u: number): P => [lerp(a[0], b[0], u), lerp(a[1], b[1], u)];
const sub = (a: P, b: P): P => [a[0] - b[0], a[1] - b[1]];
const len = (a: P) => Math.hypot(a[0], a[1]);
/** Paw position that puts the cane tip exactly on target, with the paw a natural distance from the shoulder. */
function aim(shoulder: P, target: P): { paw: P; dir: P } {
  const d = sub(target, shoulder), dist = len(d), r = 82 * JS * 1.2;
  const u: P = [d[0] / dist, d[1] / dist];
  let paw: P;
  if (dist > REACH + r || dist < REACH - r) paw = [shoulder[0] + u[0] * Math.max(30, Math.min(r, dist - REACH)), shoulder[1] + u[1] * Math.max(30, Math.min(r, dist - REACH))];
  else {
    // Two circles: around the shoulder (arm) and around the target (cane). Take the lower, outer crossing.
    const a = (r * r - REACH * REACH + dist * dist) / (2 * dist), h = Math.sqrt(Math.max(0, r * r - a * a));
    const m: P = [shoulder[0] + u[0] * a, shoulder[1] + u[1] * a];
    const p1: P = [m[0] - u[1] * h, m[1] + u[0] * h], p2: P = [m[0] + u[1] * h, m[1] - u[0] * h];
    paw = p1[0] > p2[0] ? p1 : p2;
  }
  const t = sub(target, paw), tl = len(t);
  return { paw, dir: [t[0] / tl, t[1] / tl] };
}

export function MapFilm({ film, frame }: { film: Film; frame: number }) {
  const t = frame / film.fps, beats = christmasMapBeats(film);
  const cueIndex = film.cues.reduce((last, cue, i) => frame >= cue.from ? i : last, -1);
  const speaker = film.cues[cueIndex]?.speaker as CharacterId | undefined;
  const cue = (m: ChristmasMapMark) => christmasMapCue(film, m);
  const c = (i: number) => (film.cues[i]?.from ?? 0) / film.fps, e = (i: number) => c(i) + (film.cues[i]?.frames ?? 0) / film.fps;
  const inLine = (i: number) => cueIndex === i && frame < (film.cues[i]?.from ?? 0) + (film.cues[i]?.frames ?? 0);

  // Projector and slides
  const on = smooth((t - beats.projectorOn) / .25) * (1 - smooth((t - beats.projectorOff) / .3));
  const current = beats.slides.reduce<number>((last, s, i) => t >= s.at ? i : last, -1);
  const slide = current >= 0 ? beats.slides[current]! : undefined;
  // A slide change: the picture and the beam dim almost to dark and come back, with the clunk in the middle.
  const dip = Math.max(0, ...beats.slides.slice(1).map(s => smooth(1 - Math.abs(t - s.at) / .2)));
  const glow = on * (1 - .88 * dip);
  const taps = beats.taps.map(at => t < at ? smooth((t - (at - .3)) / .3) : 1 - smooth((t - at) / .26));
  const tapPulse = Math.max(0, ...taps), touching = beats.taps.some(at => Math.abs(t - at) < .06);

  // Ježíšek: points with the rákoska at each country, taps Tió three times.
  const slideAt = (s: MapSlide) => beats.slides.find(x => x.slide === s)!.at;
  const target = (s: MapSlide): P => s.startsWith('tio-') ? tioTarget : slideToWorld(mapToSlide(VIEWS[s]!, VIEWS[s]!.target));
  const windows: [number, number, P][] = [
    [c(cue('czech')) + .5, c(cue('czech')) + 3.3, target('czech')],
    [c(cue('slovakia')) + .7, e(cue('slovakia') + 1) - .5, target('slovakia')],
    [c(cue('christkind')) + .7, c(cue('christkind')) + 3.4, target('christkind')],
    [c(cue('germany')) + .7, e(cue('germany')) - .3, target('germany')],
    [c(cue('finland')) + .4, e(cue('finland')) - .3, target('finland')],
    [c(cue('poland')) + .4, e(cue('poland')) - .3, target('poland')],
    [c(cue('tio')) + .6, c(cue('tio')) + 3.6, target('tio')],
    [slideAt('tio-feed') + .5, e(cue('feeding')) - .2, tioTarget],
    [c(cue('taps')) + .8, beats.treats + 1.1, tioTarget],
  ];
  const weights = windows.map(([a, b]) => smooth((t - (a - .6)) / .6) * (1 - smooth((t - b) / .6)));
  const wSum = weights.reduce((s, w) => s + w, 0), pointing = Math.min(1, wSum);
  const aimAt: P = wSum > 0 ? windows.reduce<P>((acc, [, , p], i) => [acc[0] + p[0] * weights[i]! / wSum, acc[1] + p[1] * weights[i]! / wSum], [0, 0]) : tioTarget;
  const hover = smooth((t - c(cue('taps')) - .8) / .5) * (1 - smooth((t - beats.treats + .3) / .4));
  const tapOffset: P = [14 * (1 - tapPulse) * hover, -20 * (1 - tapPulse) * hover];

  // The ending: projector off, cane leaned on the wall, remote in the pocket, the navigation star out.
  const off = beats.projectorOff, lean = smooth((t - off - .35) / .8), released = t > off + 1.15;
  const toPocket = smooth((t - off - .4) / .5), remoteGone = t > off + .9, starOut = smooth((t - off - 1.2) / .7);
  const spin = smooth((t - beats.starTurns) / 1.2), beam = smooth((t - beats.starTurns - 1) / .4);
  const last = film.cues.length - 1, L0 = c(last);
  const turn = smooth((t - L0 - .2) / .3), facing = (turn < .5 ? 1 : -1) * JS, hop = Math.sin(turn * Math.PI) * 12;
  const step = smooth((t - L0 - .5) / .5), jx = lerp(JX, 285, step), walking = t > L0 + .5 && t < L0 + 1;
  const grab = L0 + 1.4, pull = smooth((t - grab - .1) / .8), fling = smooth((t - grab - 1) / .45);
  const dirX = facing >= 0 ? 1 : -1;
  const toWorld = ([x, y]: P): P => [jx + x * facing, JY + y * JS];
  const toLocal = ([x, y]: P): P => [(x - jx) / (facing || 1e-3), (y - JY) / JS];
  const shoulder = toWorld([70, 111]);

  // Right paw and the cane
  const restPaw = toWorld([100, 165]), restDir: P = [0, -1];
  const pose = aim(shoulder, [aimAt[0] + tapOffset[0], aimAt[1] + tapOffset[1]]);
  let pawR = lerpP(restPaw, pose.paw, pointing), dir = lerpP(restDir, pose.dir, pointing);
  const dl = len(dir); dir = [dir[0] / dl, dir[1] / dl];
  let butt: P = [pawR[0] - dir[0] * GRIP, pawR[1] - dir[1] * GRIP], tip: P = [pawR[0] + dir[0] * REACH, pawR[1] + dir[1] * REACH];
  const leanButt: P = [470, FEET + 3], leanTip: P = [470 - CANE * Math.sin(.14), FEET + 3 - CANE * Math.cos(.14)];
  if (t > off + .35) {
    butt = lerpP(butt, leanButt, lean); tip = lerpP(tip, leanTip, lean);
    const gripAt = lerpP(butt, tip, GRIP / CANE);
    pawR = released ? lerpP(gripAt, toWorld([88, 170]), smooth((t - off - 1.15) / .5)) : gripAt;
  }
  // After turning to the wardrobe: reach for the scarf, pull it out, fling it round the neck.
  let rightHand: P = toLocal(pawR);
  if (t > L0 + .2) {
    const reach = smooth((t - L0 - .9) / .5);
    const pawEnd = lerpP(toWorld([88, 170]), SCARF_END, reach);
    const pulled = lerpP(SCARF_END, toWorld([60, 150]), pull);
    rightHand = toLocal(t < grab ? pawEnd : fling > 0 ? lerpP(pulled, toWorld([70, 80]), Math.sin(fling * Math.PI) * .8) : pulled);
    if (fling >= 1) rightHand = lerpP([70, 80], [88, 170], smooth((t - grab - 1.45) / .4));
  }
  // Left paw: the remote, clicked at every slide; later the star, held high.
  const click = Math.max(0, ...[...beats.slides.map(s => s.at), off].map(at => 1 - Math.abs(t - at + .08) / .14));
  let leftHand: P = [44, 166 + click * 7];
  if (t > off + .4) leftHand = starOut > 0 ? lerpP([-22, 196], [-95, -60], starOut) : lerpP([44, 166], [-22, 196], toPocket);
  const pawL = toWorld(leftHand), starWorld: P = [pawL[0], pawL[1] - 34];
  const starAngle = t < beats.starTurns ? Math.sin(t * 2) * 6 : -450 * spin + Math.sin(t * 2) * 6 * (1 - spin);

  const jezEmotion = inLine(cue('surprise')) || inLine(cue('surprise') + 1) ? 'happy' : cueIndex === last && t < L0 + 1 ? 'surprised' : 'happy';
  const remote = !remoteGone ? <g><rect x="-14" y="-34" width="28" height="44" rx="8" fill="#3c4447" stroke={ink} strokeWidth="3"/><circle cx="0" cy="-20" r="6" fill={click > .3 ? '#ff6b5a' : '#a3433b'}/></g> : undefined;

  // Scarf: caught in the wardrobe door, pulled out, then wound round his neck.
  const sag = (a: P, b: P, s: number) => `M${a[0]} ${a[1]}Q${(a[0] + b[0]) / 2} ${Math.max(a[1], b[1]) + s} ${b[0]} ${b[1]}`;
  const pawWorld = toWorld(rightHand);
  const loose = t < grab ? sag(GAP, SCARF_END, 30) : fling < 1 ? sag(pull < 1 ? lerpP(GAP, [GAP[0] + 40, GAP[1] + 60], pull) : [GAP[0] + 40, GAP[1] + 60], pawWorld, 60 - 50 * fling) : undefined;
  const wound = fling > .6;

  const light = .22 + .08 * on + .1 * on * dip;
  return <g transform={`translate(960 540) scale(${CAM.z}) translate(${-CAM.x} ${-CAM.y})`}>
    <CrayonDefs/>
    <Room frame={frame}/>
    {/* The image on the screen */}
    <g>
      <rect x={SCREEN.x0} y={SCREEN.y0} width={SCREEN.x1 - SCREEN.x0} height={SCREEN.y1 - SCREEN.y0} fill="#fbf8ee" opacity={on * (1 - .5 * dip)}/>
      <clipPath id="map-screen"><rect x={SCREEN.x0} y={SCREEN.y0} width={SCREEN.x1 - SCREEN.x0} height={SCREEN.y1 - SCREEN.y0}/></clipPath>
      {slide && on > 0 && <g clipPath="url(#map-screen)" opacity={on}>
        <g transform={`translate(${SLIDE_X} ${SLIDE_Y}) scale(${SLIDE_S})`}>
          <Slide slide={slide.slide} jiggle={tapPulse > .9 ? Math.sin(t * 60) : 0}/></g>
        <rect x={SCREEN.x0} y={SCREEN.y0} width={SCREEN.x1 - SCREEN.x0} height={SCREEN.y1 - SCREEN.y0} fill="#1a1a1a" opacity={dip * .85}/>
      </g>}
      {touching && <g transform={`translate(${tioTarget[0]} ${tioTarget[1]})`}><path d="M0-26L6-6 26 0 6 6 0 26-6 6-26 0-6-6Z" fill="#ffe27a" stroke={ink} strokeWidth="3"/></g>}
    </g>
    {/* The friends on the sofa */}
    <g transform={`translate(${GX} ${GY}) scale(${K})`}>
      <Couch x={1080} seatCount={4} seatW={SEAT_W} part="back"/>
      {FRIENDS.map((id, i) => {
        // Their most recent line: gestures ease in as it starts and out as it ends, so nothing snaps back.
        const x = SEATS[i]!, li = film.cues.reduce((last, q, k) => k <= cueIndex && q.speaker === id ? k : last, -1);
        const recent = (k: number) => k === li && t >= c(k) && t < e(k) + .25;
        const talking = li >= 0 && inLine(li);
        const g = li >= 0 && recent(li) ? smooth((t - c(li) - .1) / .4) * (1 - smooth((t - e(li) + .2) / .4)) : 0;
        let leftHand: P = [-40, 236], rightHand: P = [40, 236], emotion: 'happy' | 'surprised' | 'thinking' | 'stunned' = 'happy';
        leftHand = lerpP(leftHand, [-92, 160], g);
        if (id === 'schalinka' && recent(cue('surprise'))) { emotion = 'surprised'; leftHand = lerpP([-40, 236], [-90, 130], g); rightHand = lerpP([40, 236], [90, 130], g); }
        if (id === 'schalinka' && recent(cue('wardrobe'))) leftHand = lerpP([-40, 236], [-170, 105], g);
        if (id === 'knurpsi' && recent(cue('tio') + 1)) { leftHand = lerpP([-40, 236], [-95, 130], g); rightHand = lerpP([40, 236], [95, 130], g); }
        if (id === 'knurpsi' && recent(cue('surprise') + 2)) { emotion = 'thinking'; leftHand = [-40, 236]; rightHand = lerpP([40, 236], [28, 112], g); }
        const sp = speaker && speaker !== id && FRIENDS.includes(speaker) ? SEATS[FRIENDS.indexOf(speaker)]! : undefined;
        const shock = t > e(cue('surprise') + 1) + .15 && t < c(cue('surprise') + 2) + .2;
        if (shock) emotion = 'stunned';
        const glance = shock && t > e(cue('surprise') + 1) + .9 ? (i % 2 ? -6 : 6) : -5;
        const look = t > beats.starTurns + .8 ? -7 : shock ? glance : sp !== undefined && !talking ? (sp > x ? 5 : -5) : -5;
        return <g key={id}>
          <clipPath id={`map-seated-${id}`}><rect x={x - 400} y="-300" width="800" height={HEM + 300}/></clipPath>
          <g clipPath={`url(#map-seated-${id})`}>
            <Actor film={film} frame={frame} freeze={frame + i * 29} id={id} x={x} y={ACTOR_Y + Math.sin(t * 1.7 + i * 1.3) * 2} scale={CS} shadow={false}
              crouch={.22} leftHand={leftHand} rightHand={rightHand} outfit={id === 'haluschka' ? 'scarf' : 'everyday'} emotion={emotion}
              look={look} tilt={lerp(id === 'sisi' ? -4 : 2, 3, g)}/>
          </g>
        </g>;
      })}
      <Couch x={1080} seatCount={4} seatW={SEAT_W} part="front"/>
      {FRIENDS.map((id, i) => <g key={id} stroke={ink} strokeWidth="4.5">{[-1, 1].map(side =>
        <ellipse key={side} cx={SEATS[i]! + side * 42 * CS} cy={HEM + 16} rx={41 * CS} ry={27 * CS} fill={FUR[id]}/>)}</g>)}
    </g>
    {/* The projector beam (drawn over the room, under Ježíšek and the projector) */}
    {on > 0 && <g opacity={glow}>
      <linearGradient id="map-beam" x1={LENS[0]} y1={LENS[1]} x2={(SCREEN.x0 + SCREEN.x1) / 2} y2={SCREEN.y1} gradientUnits="userSpaceOnUse">
        <stop offset="0" stopColor="#fff6d8" stopOpacity=".32"/><stop offset="1" stopColor="#fff6d8" stopOpacity=".06"/></linearGradient>
      <path d={`M${LENS[0]} ${LENS[1]}L${SCREEN.x0 + 20} ${SCREEN.y1 - 18}L${SCREEN.x0 + 20} ${SCREEN.y0 + 18}L${SCREEN.x1 - 20} ${SCREEN.y0 + 18}L${SCREEN.x1 - 20} ${SCREEN.y1 - 18}Z`} fill="url(#map-beam)"/>
      <g fill="#fff6d8">{Array.from({ length: 14 }, (_, i) => { const u = ((i * .137 + t * .03 * (1 + i % 3)) % 1), v = (i * .61) % 1;
        const y = lerp(LENS[1], SCREEN.y1, u), half = lerp(0, (SCREEN.x1 - SCREEN.x0) / 2 - 20, u);
        return <circle key={i} cx={LENS[0] + (v - .5) * 2 * half + ((SCREEN.x0 + SCREEN.x1) / 2 - LENS[0]) * u} cy={y} r={1.6 + i % 3} opacity={.35}/>; })}</g>
    </g>}
    {/* Ježíšek, his cane, the scarf */}
    {loose && <path d={loose} stroke="#c8343f" strokeWidth="26" fill="none" strokeLinecap="round"/>}
    {loose && <path d={loose} stroke="#fff0cf" strokeWidth="26" fill="none" strokeDasharray="10 34" strokeLinecap="butt" opacity=".9"/>}
    <ellipse cx={jx} cy={FEET + 4} rx="95" ry="14" fill="#000" opacity=".25"/>
    <g transform={`translate(${jx} ${JY - hop - (walking ? (1 - Math.cos(t * 12)) * 3 : 0)}) scale(${facing} ${JS})`}>
      <g transform={`scale(${1 / JS})`}>
        <Actor film={film} frame={frame} id="jeschischek" x={0} y={0} scale={JS} shadow={false} parcels={0} walk={walking} stride={t * 12}
          rightHand={rightHand} leftHand={leftHand} leftProp={t < off + .4 || !remoteGone ? remote : undefined}
          emotion={jezEmotion} look={t > beats.starTurns + .5 && t < L0 ? -3 : 1} tilt={pointing > .5 ? -4 : 0}/>
      </g>
      {wound && <g opacity={smooth((fling - .6) / .3)}>
        <path d="M-44 62Q20 100 98 72" stroke="#c8343f" strokeWidth="34" fill="none"/><path d="M-44 62Q20 100 98 72" stroke="#fff0cf" strokeWidth="34" fill="none" strokeDasharray="9 30" strokeLinecap="butt" opacity=".9"/>
        <path d="M70 84Q84 140 70 196" stroke="#c8343f" strokeWidth="30" fill="none"/><path d="M70 84Q84 140 70 196" stroke="#fff0cf" strokeWidth="30" fill="none" strokeDasharray="9 30" strokeLinecap="butt" opacity=".9"/>
      </g>}
    </g>
    {<g>
      <path d={`M${butt[0]} ${butt[1]}L${tip[0]} ${tip[1]}`} stroke={ink} strokeWidth="13" strokeLinecap="round"/>
      <path d={`M${butt[0]} ${butt[1]}L${tip[0]} ${tip[1]}`} stroke="#b07b45" strokeWidth="7" strokeLinecap="round"/>
      {[.3, .55, .8].map(u => { const p = lerpP(butt, tip, u); return <circle key={u} cx={p[0]} cy={p[1]} r="4.5" fill="#8a5a30"/>; })}
      {!released && <ellipse cx={pawR[0]} cy={pawR[1]} rx={19 * JS} ry={18 * JS} fill="#b17a45" stroke={ink} strokeWidth="4"/>}
    </g>}
    <Projector on={glow}/>
    {/* Low light: darker at the edges, the screen's light in the middle */}
    <radialGradient id="map-dark" cx="730" cy="330" r="1250" gradientUnits="userSpaceOnUse">
      <stop offset="0" stopColor="#0b1520" stopOpacity="0"/><stop offset=".45" stopColor="#0b1520" stopOpacity={light * .3}/><stop offset="1" stopColor="#0b1520" stopOpacity={light * .8}/></radialGradient>
    <rect x="-100" y="-100" width="2120" height="1300" fill="url(#map-dark)"/>
    {/* The navigation star in his paw, and its ray to the wardrobe (over everything, it glows) */}
    {starOut > 0 && <g>
      {beam > 0 && t < L0 + .5 && <g opacity={beam * (1 - turn)}>
        <linearGradient id="map-ray" x1={starWorld[0]} y1={starWorld[1]} x2={GAP[0]} y2={GAP[1] + 100} gradientUnits="userSpaceOnUse"><stop offset="0" stopColor="#fff1a8" stopOpacity=".95"/><stop offset="1" stopColor="#ffd75e" stopOpacity=".55"/></linearGradient>
        <path d={`M${starWorld[0] - 10} ${starWorld[1] - 6}L${GAP[0] + 20} ${GAP[1] + 70}Q${GAP[0]} ${GAP[1] + 120} ${GAP[0] + 22} ${GAP[1] + 175}L${starWorld[0] - 10} ${starWorld[1] + 6}Z`} fill="url(#map-ray)"/>
        <ellipse cx={GAP[0] + 12} cy={GAP[1] + 120} rx="44" ry="70" fill="#fff1a8" opacity=".35"/>
        {[.25, .5, .75].map(u => { const x = lerp(starWorld[0], GAP[0] + 20, u), y = lerp(starWorld[1], GAP[1] + 120, u) + Math.sin(t * 9 + u * 7) * 6;
          return <path key={u} d={`M${x} ${y - 9}l2.5 6.5 6.5 2.5-6.5 2.5-2.5 6.5-2.5-6.5-6.5-2.5 6.5-2.5Z`} fill="#fffbe0"/>; })}
      </g>}
      <circle cx={starWorld[0]} cy={starWorld[1]} r={80 * starOut} fill="#ffe9a0" opacity=".25"/>
      <g transform={`translate(${starWorld[0]} ${starWorld[1]}) rotate(${starAngle * dirX}) scale(${.4 + .6 * starOut})`} stroke="#b9861f" strokeWidth="4" strokeLinejoin="round">
        <path d={`M0-62L9-14 30-12 13 4 20 26 0 14-20 26-13 4-30-12-9-14Z`} fill="#ffd34d"/>
        <circle r="6" fill="#fff6d0" stroke="none"/>
      </g>
      <ellipse cx={pawL[0]} cy={pawL[1]} rx={19 * JS} ry={18 * JS} fill="#b17a45" stroke={ink} strokeWidth="4"/>
    </g>}
  </g>;
}
