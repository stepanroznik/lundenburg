import type { Film } from '../model.js';
import type { CharacterId } from '../../characters/types.js';
import { Actor } from './Actor.js';
import { Shadow, smooth, ink } from './Scenery.js';
import { Flames, Star } from './Christmas.js';
import { fireplaceBeats as B } from '../christmas-timing.js';

type Cam = { x: number; y: number; z: number };
const SEAT_TOP = 700, SOFA_X = 1080, SPACING = 240;
const seats = [-1.5, -.5, .5, 1.5].map(n => SOFA_X + n * SPACING);
const cast: CharacterId[] = ['knurpsi', 'sisi', 'schalinka', 'haluschka'];
const FUR: Record<string, string> = { knurpsi: '#b97844', sisi: '#ffffff', schalinka: '#77ad82', haluschka: '#fffaf0' };
/** Cast and Ježíšek at nearly the same scale, so the friends don't tower over him. */
const CS = .9, JEZ_S = 1;
/** Hem rests just on the seat; the standing legs are clipped off and only the knees show. */
const HEM = SEAT_TOP + 8, ACTOR_Y = HEM - 265 * CS, CHEST = ACTOR_Y + 178 * CS;
const CHAIR_X = 1880, CHAIR_W = 220, JEZ_FLOOR_Y = 893 - 305 * JEZ_S, JEZ_SEAT_Y = HEM + 2 - 265 * JEZ_S;

function key(t: number, frames: [number, number][]): number {
  if (t <= frames[0]![0]) return frames[0]![1];
  for (let i = 1; i < frames.length; i++) {
    const [t1, v1] = frames[i]!, [t0, v0] = frames[i - 1]!;
    if (t < t1) return v0 + (v1 - v0) * smooth((t - t0) / (t1 - t0));
  }
  return frames[frames.length - 1]![1];
}

/** One continuous, slow camera: drift in on the two dozing friends, ease back for Ježíšek, then out to the whole room. */
function camera(t: number): Cam {
  const k = (pick: (c: [number, number, number, number]) => number) => key(t, CAM.map(c => [c[0], pick(c)] as [number, number]));
  return { x: k(c => c[1]), y: k(c => c[2]), z: k(c => c[3]) };
}
const CAM: [number, number, number, number][] = [
  [0, 1080, 590, 1.2], [B.pushIn, 1100, 585, 1.22], [B.pushedIn, 1320, 560, 1.78], [B.pullBack, 1320, 560, 1.81],
  [B.pulledBack, 1300, 595, 1.14], [B.wideOut, 1310, 595, 1.12], [B.wide, 1110, 555, .95],
];

/** Seated: only the knees show, resting on the cushion edge, and they read as feet. */
function Knees({ x, fur }: { x: number; fur: string }) {
  return <g stroke={ink} strokeWidth="4.5">{[-1, 1].map(side =>
    <ellipse key={side} cx={x + side * 42 * CS} cy={HEM + 16} rx={41 * CS} ry={27 * CS} fill={fur}/>)}</g>;
}

const UPH = { back: '#a24f48', backLight: '#b8625a', pillow: '#bd6a5d', pillowLight: '#d08374', seatTop: '#c97767', seatFront: '#b05c4e', arm: '#a8564c', armFace: '#be6a5c', base: '#7f3d39', wood: '#5f3d2a' };

/** A rolled, scrolled arm: tall rounded column, a fat roll on top and a spiral on its face. */
function ScrollArm({ x, top }: { x: number; top: number }) {
  const r = 40, cy = top + 46;
  return <g>
    <path d={`M${x - 52} ${SEAT_TOP + 134}V${top + 40}Q${x - 52} ${top - 8} ${x} ${top - 8}Q${x + 52} ${top - 8} ${x + 52} ${top + 40}V${SEAT_TOP + 134}Z`} fill={UPH.arm}/>
    <circle cx={x} cy={cy} r={r} fill={UPH.armFace}/>
    <path d={`M${x} ${cy}m-5 0a6 6 0 1 1 10 2a14 14 0 1 1 -22 -6a24 24 0 1 1 36 18`} fill="none" strokeWidth="3.5" strokeLinecap="round"/>
    <path d={`M${x - 30} ${cy + 62}V${SEAT_TOP + 116}`} fill="none" stroke={UPH.armFace} strokeWidth="8" strokeLinecap="round" opacity=".7"/>
  </g>;
}

/**
 * A camelback couch in two layers: 'back' (frame, plump back pillows, seat tops) behind the sitters,
 * 'front' (rounded seat fronts with piping, scroll arms, base and turned feet) in front of them.
 */
function Couch({ x, seatCount, seatW, part, h = 1 }: { x: number; seatCount: number; seatW: number; part: 'back' | 'front'; h?: number }) {
  const l = x - seatCount * seatW / 2, r = x + seatCount * seatW / 2, top = SEAT_TOP - 330 * h;
  const centers = Array.from({ length: seatCount }, (_, i) => l + seatW * (i + .5));
  if (part === 'back') return <g stroke={ink} strokeWidth="5" strokeLinejoin="round">
    <path d={`M${l - 16} ${SEAT_TOP}V${top + 70}Q${l - 16} ${top + 18} ${l + 54} ${top + 14}Q${x} ${top - 34 * h} ${r - 54} ${top + 14}Q${r + 16} ${top + 18} ${r + 16} ${top + 70}V${SEAT_TOP}Z`} fill={UPH.back}/>
    <path d={`M${l + 24} ${top + 36}Q${x} ${top - 8 * h} ${r - 24} ${top + 36}`} fill="none" stroke={UPH.backLight} strokeWidth="12" strokeLinecap="round"/>
    {centers.map(cx => { const w = seatW / 2;
      return <g key={cx}>
        <path d={`M${cx - w + 10} ${SEAT_TOP - 16}Q${cx - w} ${top + 150 * h} ${cx - w + 18} ${top + 72 * h}Q${cx} ${top + 50 * h} ${cx + w - 18} ${top + 72 * h}Q${cx + w} ${top + 150 * h} ${cx + w - 10} ${SEAT_TOP - 16}Z`} fill={UPH.pillow}/>
        <ellipse cx={cx - w * .34} cy={top + 112 * h} rx={w * .3} ry={24 * h} fill={UPH.pillowLight} stroke="none" opacity=".8"/>
        <path d={`M${cx - 18} ${top + 160 * h}q18 9 36 0`} fill="none" strokeWidth="3" strokeLinecap="round"/>
      </g>; })}
    {centers.map(cx => { const w = seatW / 2;
      return <path key={`s${cx}`} d={`M${cx - w + 4} ${SEAT_TOP + 34}Q${cx - w - 2} ${SEAT_TOP - 16} ${cx - w + 26} ${SEAT_TOP - 22}H${cx + w - 26}Q${cx + w + 2} ${SEAT_TOP - 16} ${cx + w - 4} ${SEAT_TOP + 34}Z`} fill={UPH.seatTop}/>; })}
  </g>;
  return <g stroke={ink} strokeWidth="5" strokeLinejoin="round">
    {centers.map(cx => { const w = seatW / 2;
      return <g key={cx}>
        <path d={`M${cx - w + 4} ${SEAT_TOP + 28}H${cx + w - 4}Q${cx + w + 3} ${SEAT_TOP + 60} ${cx + w - 6} ${SEAT_TOP + 92}H${cx - w + 6}Q${cx - w - 3} ${SEAT_TOP + 60} ${cx - w + 4} ${SEAT_TOP + 28}Z`} fill={UPH.seatFront}/>
        <path d={`M${cx - w + 16} ${SEAT_TOP + 42}H${cx + w - 16}`} fill="none" stroke={UPH.seatTop} strokeWidth="5" strokeLinecap="round"/>
      </g>; })}
    <path d={`M${l - 70} ${SEAT_TOP + 88}H${r + 70}V${SEAT_TOP + 126}Q${r + 70} ${SEAT_TOP + 140} ${r + 56} ${SEAT_TOP + 140}H${l - 56}Q${l - 70} ${SEAT_TOP + 140} ${l - 70} ${SEAT_TOP + 126}Z`} fill={UPH.base}/>
    {[l - 40, r + 40, ...(seatCount > 2 ? [x] : [])].map(fx =>
      <path key={fx} d={`M${fx - 16} ${SEAT_TOP + 140}h32l-4 10q9 7 0 14l-7 14h-10l-7-14q-9-7 0-14Z`} fill={UPH.wood}/>)}
    <ScrollArm x={l - 40} top={SEAT_TOP - 178 * h}/>
    <ScrollArm x={r + 40} top={SEAT_TOP - 178 * h}/>
  </g>;
}
const Sofa = ({ part }: { part: 'back' | 'front' }) => <Couch x={SOFA_X} seatCount={4} seatW={SPACING} part={part}/>;
const Armchair = ({ part }: { part: 'back' | 'front' }) => <Couch x={CHAIR_X} seatCount={1} seatW={CHAIR_W} part={part} h={.9}/>;

export function Room({ frame, flicker }: { frame: number; flicker: number }) {
  return <>
    <rect x="-400" y="-200" width="2800" height="1500" fill="#2c4b55"/>
    {/* Wallpaper: soft vertical stripes with small diamonds */}
    <g opacity=".35">{Array.from({ length: 34 }, (_, i) => <g key={i}><path d={`M${-380 + i * 80} -200V860`} stroke="#3e6570" strokeWidth="14"/>
      {Array.from({ length: 9 }, (_, j) => <path key={j} d={`M${-340 + i * 80} ${-120 + j * 110}l9 12-9 12-9-12Z`} fill="#5d8790"/>)}</g>)}</g>
    <rect x="-400" y="780" width="2800" height="80" fill="#244149"/><path d="M-400 780H2400" stroke="#4f7a82" strokeWidth="8"/>
    {/* Floor */}
    <path d="M-400 860H2400V1300H-400Z" fill="#9a7154"/><path d="M-400 862H2400" stroke="#5b3f33" strokeWidth="12"/>
    <g stroke="#83604a" strokeWidth="3">{[920, 990, 1070, 1160].map(y => <path key={y} d={`M-400 ${y}H2400`}/>)}</g>
    <ellipse cx="1050" cy="1000" rx="900" ry="80" fill="#8c3c48"/><ellipse cx="1050" cy="997" rx="840" ry="55" fill="none" stroke="#e5bd83" strokeWidth="5"/>
    {/* Window with snow */}
    <g transform="translate(1790 300)"><rect x="-150" y="-160" width="300" height="300" rx="50" fill="#0e2638" stroke="#e9d4af" strokeWidth="12"/>
      <clipPath id="sofa-window"><rect x="-144" y="-154" width="288" height="288" rx="45"/></clipPath>
      <g clipPath="url(#sofa-window)"><circle cx="60" cy="-80" r="30" fill="#fff5c6"/><path d="M-150 140Q-50 70 40 105T150 90V150H-150Z" fill="#dce9ef"/>
        <g fill="#fff">{Array.from({ length: 18 }, (_, i) => <circle key={i} cx={-145 + (i * 61 + Math.sin(frame / 30 + i) * 10) % 290} cy={-160 + (i * 53 + frame * (1.1 + i % 3 * .4)) % 300} r={2.5 + i % 3}/>)}</g></g>
      <path d="M0-155V135M-145-10H145" stroke="#e9d4af" strokeWidth="10"/></g>
    {/* A framed picture above the sofa */}
    <g transform={`translate(${SOFA_X} 190)`} stroke={ink} strokeWidth="5"><rect x="-120" y="-80" width="240" height="160" rx="8" fill="#e9d4af"/><rect x="-100" y="-62" width="200" height="124" fill="#cfe3e6"/>
      <path d="M-100 40Q-40 0 10 30T100 20V62H-100Z" fill="#f7fbfb"/><path d="M-30 40L0-30 30 40Z" fill="#347c61"/><Star x={0} y={-36} size={.35}/></g>
    {/* Fireplace on the left with stockings and garland */}
    <g transform="translate(240 450)" stroke={ink} strokeWidth="5">
      <rect x="-250" y="-100" width="500" height="510" rx="14" fill="#c9a07f"/>
      <g stroke="#a98262" strokeWidth="3" fill="none">{[-30, 50, 130, 210, 290].map(y => <path key={y} d={`M-248 ${y}H248`}/>)}</g>
      <path d="M-160 410V160Q-160 10 0 10T160 160V410Z" fill="#1f1d1f"/>
      <path d="M-120 392l230 18m-222 4l212-28" stroke="#6e4735" strokeWidth="28" strokeLinecap="round"/>
      <g stroke="none"><Flames frame={frame} x={0} y={388} s={1}/></g>
      <rect x="-285" y="-125" width="570" height="48" rx="10" fill="#efd8bb"/>
      <path d="M-245-102Q-120-52 0-102T245-102" fill="none" stroke="#3c8264" strokeWidth="22"/>
      {[-180, -90, 0, 90, 180].map((x, i) => <circle key={x} cx={x} cy={-76 + (i % 2) * 12} r="9" fill={['#fdbf11', '#fb6580'][i % 2]} opacity={.55 + .45 * Math.sin(frame / 13 + i) ** 2} stroke="none"/>)}
      {(['#b97844', '#f5f5f5', '#77ad82', '#fffaf0', '#bf343e'] as const).map((c, i) => <g key={i} transform={`translate(${-200 + i * 100} -78) rotate(${Math.sin(frame / 50 + i) * 2})`}>
        <path d="M-18 0V70Q-18 92 8 94H32Q45 92 43 79Q41 67 20 67H16V0Z" fill={c}/><rect x="-22" y="-4" width="42" height="18" rx="6" fill="#fff0cf"/></g>)}
    </g>
    <radialGradient id="sofa-firelight" cx="240" cy="700" r="1500" gradientUnits="userSpaceOnUse"><stop offset="0" stopColor="#ffb760" stopOpacity={.5 * flicker}/><stop offset=".5" stopColor="#ff9a4a" stopOpacity={.16 * flicker}/><stop offset="1" stopColor="#ff9a4a" stopOpacity="0"/></radialGradient>
  </>;
}

/**
 * Ježíšek holds two corners and flings the blanket: it sails out leftwards in an arc from his paws,
 * hangs in the air for a moment, then floats down from the middle outwards and settles over the
 * friends with its top edge on their chests. The star glints once.
 */
function Blanket({ t, paw }: { t: number; paw: [number, number] }) {
  const len = B.spreadEnd - B.spread;
  const out = smooth((t - B.spread) / (len * .5));
  if (out <= 0) return null;
  const fall = smooth((t - B.spread - len * .38) / (len * .62));
  const leftEnd = SOFA_X - 2 * SPACING - 26, rightEnd = SOFA_X + 2 * SPACING + 26, N = 48;
  const release = smooth(fall * 1.6);
  const rx = paw[0] + (rightEnd - paw[0]) * release;
  const reach = rx - (rx - leftEnd) * out;
  const xs = Array.from({ length: N + 1 }, (_, i) => rx - (rx - reach) * i / N);
  // The far (leading) end lands first, then the sheet drapes back towards him.
  const settle = (u: number, f: number) => smooth(f * 1.5 - (1 - u) * .5);
  const top = xs.map((x, i) => {
    const u = i / N, d = Math.min(...seats.map(sx => Math.abs(sx - x)));
    const rest = CHEST + 34 * (d / (SPACING / 2)) ** 2;
    // In the air: a lifting arc from the paws, the leading edge rippling as it flies.
    // In the air: a thin, billowing sheet that sails up over their heads from his paws.
    const air = paw[1] - 30 - Math.sin(Math.min(1, u * 1.6) * Math.PI * .5) * 300 + Math.sin(u * 8 - t * 10) * 18 * (1 - fall) * u;
    const v = settle(u, fall);
    return air + (rest - air) * v + Math.sin(u * 6 + t * 3) * 6 * v * (1 - v);
  });
  const bottom = xs.map((x, i) => {
    const u = i / N, rest = SEAT_TOP + 104 + 8 * Math.sin(x / 55);
    const air = top[i]! + 36 + 40 * Math.min(1, u * 2) + Math.sin(u * 7 - t * 9) * 14 * (1 - fall);
    return air + (rest - air) * settle(u, fall * .97);
  });
  const p = (x: number, y: number) => `${x.toFixed(1)} ${y.toFixed(1)}`;
  const d = `M${p(xs[0]!, top[0]!)}` + xs.map((x, i) => `L${p(x, top[i]!)}`).join('')
    + `Q${p(reach - 14, (top[N]! + bottom[N]!) / 2)} ${p(reach, bottom[N]!)}`
    + xs.map((_, j) => { const i = N - j; return `L${p(xs[i]!, bottom[i]!)}`; }).join('')
    + `Q${p(xs[0]! + 14, (top[0]! + bottom[0]!) / 2)} ${p(xs[0]!, top[0]!)}Z`;
  const glint = t > B.twinkle && t < B.twinkle + .63 ? Math.sin((t - B.twinkle) * 5) : 0;
  const starIn = smooth((t - B.spreadEnd + .15) / .3);
  return <g>
    <path d={d} fill="#4f8a74" stroke={ink} strokeWidth="5" strokeLinejoin="round"/>
    <clipPath id="blanket-clip"><path d={d}/></clipPath>
    <g clipPath="url(#blanket-clip)">
      <g stroke="#e7d39a" strokeWidth="10" opacity=".5">{Array.from({ length: 14 }, (_, i) => <path key={i} d={`M${510 + i * 90} 300V900`}/>)}</g>
      <g stroke="#2f6655" strokeWidth="14" opacity=".45">{[46, 100].map(dy => <path key={dy} d={`M300 ${CHEST + dy}H1900`}/>)}</g>
      {seats.slice(0, 3).map(x => <path key={x} d={`M${x + SPACING / 2} ${CHEST + 40}q-10 70 6 150`} stroke="#2f6655" strokeWidth="6" fill="none" opacity={.6 * fall}/>)}
      <path d={`M300 ${CHEST + 10}H1900`} stroke="#fff0cf" strokeWidth="14" opacity={.85 * fall}/>
    </g>
    {starIn > 0 && <g opacity={starIn}>
      {glint > 0 && <circle cx={SOFA_X} cy={SEAT_TOP + 30} r={28 + 40 * glint} fill="#fff4a8" opacity={.5 * glint}/>}
      <Star x={SOFA_X} y={SEAT_TOP + 30} size={.62 + .15 * glint} rotate={glint * 20}/>
    </g>}
  </g>;
}

/** Weihnachten am Kamin: Haluschka dozes off on Schalinka, Ježíšek tucks everyone in and settles in his own armchair. */
export function Fireplace({ film, frame }: { film: Film; frame: number }) {
  const t = frame / film.fps, cam = camera(t);
  const flicker = .84 + .08 * Math.sin(frame / 7.3) + .05 * Math.sin(frame / 4.1);
  const breathe = (i: number) => Math.sin(t * 1.7 + i * 1.3) * 2;
  // Haluschka: a slow blink, a long droop, a small jerk awake, then the slow lean onto Schalinka.
  const nod = key(t, [[B.droop, 0], [B.droop + 1, 14], [B.jerk, 14], [B.jerk + .4, -2], [B.jerk + .9, 0]]);
  const lean = key(t, [[B.lean, 0], [B.lean + 1.6, 1]]);
  const hClosed = t >= B.blink && t < B.blink + .45 || t >= B.droop + .2 && t < B.jerk + .05 || t >= B.lean - .55;
  // Schalinka glances across, a little startled, then smiles and leans her head towards her.
  const sLook = key(t, [[B.notice, -3], [B.notice + .4, 6]]), sAccept = key(t, [[B.accept, 0], [B.accept + .9, 1]]);
  const asleep: Record<string, boolean> = { haluschka: hClosed, knurpsi: t >= B.sleepKnurpsi, sisi: t >= B.sleepSisi, schalinka: t >= B.sleepSchalinka };
  // Ježíšek: tiptoes in on the floor, spreads the blanket, climbs into his armchair.
  const walkIn = smooth((t - B.enter) / (B.arrive - B.enter)), toChair = smooth((t - B.toChair) / (B.hop - B.toChair)), hop = smooth((t - B.hop) / (B.seated - B.hop));
  const jx = 2200 + (1720 - 2200) * walkIn + (1790 - 1720) * toChair + (CHAIR_X - 1790) * hop;
  const tiptoe = t >= B.enter && t < B.arrive || t >= B.toChair && t < B.hop;
  const seated = t >= B.seated, climbing = t >= B.hop && t < B.seated;
  const bob = tiptoe ? (1 - Math.cos(t * 6.5)) * 4 : 0;
  const jy = seated ? JEZ_SEAT_Y + breathe(5) * .5 : climbing ? JEZ_FLOOR_Y + (JEZ_SEAT_Y - JEZ_FLOOR_Y) * hop - Math.sin(hop * Math.PI) * 55 : JEZ_FLOOR_Y - bob;
  const spreading = t >= B.arrive && t < B.spreadEnd + .3;
  const ownBlanket = smooth((t - B.ownBlanket) / .8);
  // The throw: paws dip, swing up and forward, and let go as the blanket starts to fall.
  const swing = key(t, [[B.arrive, 0], [B.spread - .05, -1], [B.spread + .45, 1], [B.spreadEnd, .4]]);
  const throwHand: [number, number] = [100 + 30 * Math.max(0, swing), 120 - 80 * swing];
  const paw: [number, number] = [jx - throwHand[0] * JEZ_S, JEZ_FLOOR_Y + throwHand[1] * JEZ_S];
  const jezisek = t >= B.enter ? <Actor film={film} frame={frame} id="jeschischek" x={jx} y={jy} scale={JEZ_S} flip shadow={false} parcels={0}
      walk={tiptoe} stride={t * 6.5} crouch={seated ? .2 : tiptoe ? .1 : 0} eyesClosed={t >= B.sleepJez}
      {...(t < B.spread ? { rightHand: [96, 150] as [number, number], leftHand: [48, 152] as [number, number],
        rightProp: <rect x="-10" y="-58" width="70" height="52" rx="10" fill="#4f8a74" stroke={ink} strokeWidth="4"/> }
        : spreading ? { rightHand: throwHand, leftHand: [throwHand[0] - 40, throwHand[1] + 4] as [number, number] }
        : seated ? { rightHand: [92, 196] as [number, number], leftHand: [40, 200] as [number, number] } : {})}
      emotion="happy" look={2} tilt={seated ? 6 * smooth((t - B.sleepJez + .5) / 1) : tiptoe ? -4 : 0}/> : null;
  return <g transform={`translate(960 540) scale(${cam.z}) translate(${-cam.x} ${-cam.y})`}>
    <Room frame={frame} flicker={flicker}/>
    <Sofa part="back"/>
    <Armchair part="back"/>
    {cast.map((id, i) => {
      const isH = id === 'haluschka', isS = id === 'schalinka', x = seats[i]!;
      return <g key={id}>
        <clipPath id={`seated-${id}`}><rect x={x - 400} y="-300" width="800" height={HEM + 300}/></clipPath>
        <g clipPath={`url(#seated-${id})`}>
          <Actor film={film} frame={frame + i * 31} id={id} x={x} y={ACTOR_Y + breathe(i)} scale={CS} shadow={false}
            crouch={isH ? .22 + .18 * lean : .22} leftHand={[-40, 236]} rightHand={[40, 236]} outfit={isH ? 'scarf' : 'everyday'}
            eyesClosed={asleep[id]!} bend={isH ? -15 * lean : isS ? 4 * sAccept : 0}
            tilt={isH ? nod - 16 * lean : isS ? -1 + 9 * sAccept : id === 'sisi' ? -4 : 3}
            look={isS ? sLook : id === 'knurpsi' ? -6 : id === 'sisi' ? key(t, [[B.enter + .5, -4], [B.enter + 1.2, 5]]) : -4}
            emotion={isS && t >= B.notice && t < B.accept ? 'surprised' : 'happy'}
            mouth={id === 'sisi' && t > B.yawn && t < B.yawn + .8 ? 'open' : 'rest'}/>
        </g>
      </g>;
    })}
    <Sofa part="front"/>
    {cast.map((id, i) => <Knees key={id} x={seats[i]!} fur={FUR[id]!}/>)}
    <Blanket t={t} paw={paw}/>
    {/* Ježíšek's own armchair, and him in it */}
    {!seated && !climbing && t >= B.enter && <Shadow x={jx} y={893} r={95}/>}
    {seated && jezisek}
    <Armchair part="front"/>
    {!seated && jezisek}
    {ownBlanket > 0 && <g opacity={Math.min(1, ownBlanket * 2)} transform={`translate(${CHAIR_X - 8} ${SEAT_TOP + 26 + (1 - ownBlanket) * 50})`} stroke={ink} strokeWidth="4">
      <path d="M-104-86Q0-104 104-86L114 70Q0 84-114 70Z" fill="#c0504a"/>
      <g stroke="#f1d39a" strokeWidth="7" opacity=".55">{[-60, -10, 40, 85].map(x => <path key={x} d={`M${x} -94V74`}/>)}<path d="M-110-10H110"/></g>
      <path d="M-104-78Q0-96 104-78" fill="none" stroke="#fff0cf" strokeWidth="10"/>
    </g>}
    <rect x="-400" y="-200" width="2800" height="1500" fill="url(#sofa-firelight)"/>
  </g>;
}
