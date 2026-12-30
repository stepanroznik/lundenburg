import type { Film } from '../model.js';
import type { CharacterId } from '../../characters/types.js';
import { Actor } from './Actor.js';
import { Shadow, smooth, ink } from './Scenery.js';
import { Flames, Star } from './Christmas.js';
import { fireplaceBeats as B } from '../christmas-timing.js';

type Cam = { x: number; y: number; z: number };
const SEAT_TOP = 700, SOFA_X = 1080, SPACING = 262;
const seats = [-1.5, -.5, .5, 1.5].map(n => SOFA_X + n * SPACING);
const cast: CharacterId[] = ['knurpsi', 'sisi', 'schalinka', 'haluschka'];
const FUR: Record<string, string> = { knurpsi: '#b97844', sisi: '#ffffff', schalinka: '#77ad82', haluschka: '#fffaf0' };
/** Hem rests just on the seat; the shared standing legs are clipped off and seated legs drawn instead. */
const HEM = SEAT_TOP + 8, ACTOR_Y = HEM - 265;
const CHAIR_X = 1885, JEZ_S = .85, JEZ_FLOOR_Y = 893 - 305 * JEZ_S, JEZ_SEAT_Y = 486;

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
  [0, 1080, 590, 1.2], [B.pushIn, 1100, 585, 1.22], [B.pushedIn, 1342, 545, 1.72], [B.pullBack, 1342, 545, 1.75],
  [B.pulledBack, 1280, 590, 1.12], [B.wideOut, 1290, 590, 1.1], [B.wide, 1045, 548, .95],
];

/** Seated legs: thighs over the cushion, shins down the front edge, feet just below it. */
function SeatedLegs({ x, fur, swing }: { x: number; fur: string; swing: number }) {
  return <g stroke={ink} strokeWidth="4.5" strokeLinecap="round">
    {[-1, 1].map(side => { const sx = x + side * 46, foot = HEM + 100 + (side < 0 ? swing : -swing);
      return <g key={side}>
        <path d={`M${sx} ${HEM + 22}L${sx + side * 4} ${foot - 8}`} strokeWidth="38" fill="none"/>
        <path d={`M${sx} ${HEM + 22}L${sx + side * 4} ${foot - 8}`} stroke={fur} strokeWidth="30" fill="none"/>
        <ellipse cx={sx} cy={HEM + 16} rx="42" ry="27" fill={fur}/>
        <ellipse cx={sx + side * 6} cy={foot} rx="40" ry="19" fill={fur}/>
      </g>; })}
  </g>;
}

function Armchair({ part }: { part: 'back' | 'front' }) {
  const x = CHAIR_X;
  if (part === 'back') return <g stroke={ink} strokeWidth="5">
    <path d={`M${x - 125} ${SEAT_TOP}V500Q${x - 125} 440 ${x} 436Q${x + 125} 440 ${x + 125} 500V${SEAT_TOP}Z`} fill="#9c4c46"/>
    <rect x={x - 100} y="470" width="200" height="225" rx="44" fill="#b25c52"/>
    <circle cx={x} cy="530" r="6" fill="#7e3a37" strokeWidth="2.5"/>
    <rect x={x - 110} y={SEAT_TOP - 26} width="220" height="70" rx="26" fill="#c26b5c"/>
  </g>;
  return <g stroke={ink} strokeWidth="5">
    <rect x={x - 110} y={SEAT_TOP + 30} width="220" height="64" rx="22" fill="#b25c52"/>
    <rect x={x - 130} y={SEAT_TOP + 88} width="260" height="52" rx="16" fill="#8a423e"/>
    {[x - 110, x + 110].map(fx => <path key={fx} d={`M${fx - 14} ${SEAT_TOP + 138}h28l-5 32h-18Z`} fill="#6b4630"/>)}
    {[x - 150, x + 150].map((ax, i) => <g key={ax}>
      <path d={`M${ax - 45} ${SEAT_TOP + 140}V590Q${ax - 45} 540 ${ax} 540Q${ax + 45} 540 ${ax + 45} 590V${SEAT_TOP + 140}Z`} fill="#a9554c"/>
      <ellipse cx={ax + (i ? -5 : 5)} cy="588" rx="37" ry="40" fill="#bf6658"/>
    </g>)}
  </g>;
}

function Sofa({ part }: { part: 'back' | 'front' }) {
  const left = SOFA_X - 2 * SPACING - 40, right = SOFA_X + 2 * SPACING + 40;
  if (part === 'back') return <g stroke={ink} strokeWidth="5">
    {/* High back with a curved top and one deep cushion per seat */}
    <path d={`M${left + 30} ${SEAT_TOP}V420Q${left + 30} 330 ${left + 140} 325Q${SOFA_X} 300 ${right - 140} 325Q${right - 30} 330 ${right - 30} 420V${SEAT_TOP}Z`} fill="#9c4c46"/>
    {seats.map(x => <rect key={x} x={x - 122} y="390" width="244" height="300" rx="46" fill="#b25c52"/>)}
    {seats.map(x => [-50, 50].map(dx => <circle key={`${x}${dx}`} cx={x + dx} cy="470" r="6" fill="#7e3a37" strokeWidth="2.5"/>))}
    {/* Seat cushions */}
    {seats.map(x => <rect key={`s${x}`} x={x - 128} y={SEAT_TOP - 26} width="256" height="70" rx="26" fill="#c26b5c"/>)}
  </g>;
  return <g stroke={ink} strokeWidth="5">
    {/* Cushion fronts, skirt and short wooden feet */}
    {seats.map(x => <rect key={x} x={x - 128} y={SEAT_TOP + 30} width="256" height="64" rx="22" fill="#b25c52"/>)}
    <rect x={left + 50} y={SEAT_TOP + 88} width={right - left - 100} height="52" rx="16" fill="#8a423e"/>
    {[left + 90, right - 90, SOFA_X - 260, SOFA_X + 260].map(x => <path key={x} d={`M${x - 16} ${SEAT_TOP + 138}h32l-5 34h-22Z`} fill="#6b4630"/>)}
    {/* Rolled armrests */}
    {[left, right].map((x, i) => <g key={x}>
      <path d={`M${x - 55} ${SEAT_TOP + 140}V560Q${x - 55} 500 ${x} 500Q${x + 55} 500 ${x + 55} 560V${SEAT_TOP + 140}Z`} fill="#a9554c"/>
      <ellipse cx={x + (i ? -6 : 6)} cy="555" rx="44" ry="48" fill="#bf6658"/>
      <path d={`M${x + (i ? -6 : 6)} 530q14 25 0 50q-14-25 0-50`} fill="none" strokeWidth="3"/>
    </g>)}
  </g>;
}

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

/** The blanket unrolls from the right end of the sofa to the left, with one twinkling star. */
function Blanket({ t }: { t: number }) {
  const u = smooth((t - B.spread) / (B.spreadEnd - B.spread));
  if (u <= 0) return null;
  const right = SOFA_X + 2 * SPACING + 20, full = right - (SOFA_X - 2 * SPACING - 20), left = right - full * u;
  const flutter = (1 - u) * 22 * Math.sin(t * 9);
  // Top edge rises over each lap and dips between friends; it hangs over the seat front in soft folds.
  const xs = Array.from({ length: 33 }, (_, i) => right - (right - left) * i / 32);
  const top = xs.map(x => { const d = Math.min(...seats.map(sx => Math.abs(sx - x))); return 640 + 26 * (d / (SPACING / 2)) ** 2 + flutter * Math.sin(x / 90); });
  const bottom = xs.map((x, i) => SEAT_TOP + 108 + 10 * Math.sin(x / 55) + (i === 32 ? 0 : 0));
  const d = `M${xs[0]} ${top[0]}` + xs.map((x, i) => `L${x.toFixed(1)} ${top[i]!.toFixed(1)}`).join('') + `Q${left - 18} ${(top[32]! + bottom[32]!) / 2} ${left + 4} ${bottom[32]}`
    + [...xs].reverse().map((x, i) => `L${x.toFixed(1)} ${bottom[32 - i]!.toFixed(1)}`).join('') + `Q${right + 20} ${(top[0]! + bottom[0]!) / 2} ${xs[0]} ${top[0]}Z`;
  const twinkle = t > B.twinkle ? Math.max(0, Math.sin((t - B.twinkle) * 5)) : 0;
  return <g>
    <path d={d} fill="#4f8a74" stroke={ink} strokeWidth="5" strokeLinejoin="round"/>
    <clipPath id="blanket-clip"><path d={d}/></clipPath>
    <g clipPath="url(#blanket-clip)">
      <g stroke="#e7d39a" strokeWidth="10" opacity=".5">{Array.from({ length: 12 }, (_, i) => <path key={i} d={`M${560 + i * 100} 600V840`}/>)}</g>
      <g stroke="#2f6655" strokeWidth="14" opacity=".45">{[680, 740].map(y => <path key={y} d={`M500 ${y}H1700`}/>)}</g>
      {seats.slice(0, 3).map(x => <path key={x} d={`M${x + SPACING / 2} 680q-10 60 6 120`} stroke="#2f6655" strokeWidth="6" fill="none" opacity=".6"/>)}
    </g>
    {u > .97 && <g>
      <circle cx={SOFA_X} cy="735" r={28 + 40 * twinkle} fill="#fff4a8" opacity={.5 * twinkle}/>
      <Star x={SOFA_X} y={735} size={.7 + .15 * twinkle} rotate={twinkle * 20}/>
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
  const jx = 2160 + (1730 - 2160) * walkIn + (1790 - 1730) * toChair + (CHAIR_X - 1790) * hop;
  const tiptoe = t >= B.enter && t < B.arrive || t >= B.toChair && t < B.hop;
  const seated = t >= B.seated, climbing = t >= B.hop && t < B.seated;
  const bob = tiptoe ? (1 - Math.cos(t * 6.5)) * 4 : 0;
  const jy = seated ? JEZ_SEAT_Y + breathe(5) * .5 : climbing ? JEZ_FLOOR_Y + (JEZ_SEAT_Y - JEZ_FLOOR_Y) * hop - Math.sin(hop * Math.PI) * 55 : JEZ_FLOOR_Y - bob;
  const spreading = t >= B.arrive && t < B.spreadEnd + .3;
  const ownBlanket = smooth((t - B.ownBlanket) / .8);
  const jezisek = t >= B.enter ? <Actor film={film} frame={frame} id="jeschischek" x={jx} y={jy} scale={JEZ_S} flip shadow={false} parcels={0}
      walk={tiptoe} stride={t * 6.5} crouch={seated ? .2 : tiptoe ? .1 : 0} eyesClosed={t >= B.sleepJez}
      {...(t < B.spread ? { rightHand: [96, 150] as [number, number], leftHand: [48, 152] as [number, number],
        rightProp: <rect x="-10" y="-58" width="70" height="52" rx="10" fill="#4f8a74" stroke={ink} strokeWidth="4"/> }
        : spreading ? { rightHand: [112, 70] as [number, number], leftHand: [70, 74] as [number, number] }
        : seated ? { rightHand: [92, 196] as [number, number], leftHand: [40, 200] as [number, number] } : {})}
      emotion="happy" look={2} tilt={seated ? 6 * smooth((t - B.sleepJez + .5) / 1) : tiptoe ? -4 : 0}/> : null;
  return <g transform={`translate(960 540) scale(${cam.z}) translate(${-cam.x} ${-cam.y})`}>
    <Room frame={frame} flicker={flicker}/>
    <Sofa part="back"/>
    <Armchair part="back"/>
    {cast.map((id, i) => {
      const isH = id === 'haluschka', isS = id === 'schalinka', x = seats[i]!;
      return <g key={id}>
        <clipPath id={`seated-${id}`}><rect x={x - 400} y="-300" width="800" height={HEM + 2 + 300}/></clipPath>
        <g clipPath={`url(#seated-${id})`}>
          <Actor film={film} frame={frame + i * 31} id={id} x={x} y={ACTOR_Y + breathe(i)} scale={1} shadow={false}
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
    {cast.map((id, i) => <SeatedLegs key={id} x={seats[i]!} fur={FUR[id]!} swing={asleep[id] ? 0 : Math.sin(t * 1.3 + i * 2) * 3}/>)}
    <Blanket t={t}/>
    {/* Ježíšek's own armchair, and him in it */}
    {!seated && !climbing && t >= B.enter && <Shadow x={jx} y={893} r={95}/>}
    {seated && jezisek}
    <Armchair part="front"/>
    {!seated && jezisek}
    {ownBlanket > 0 && <g opacity={Math.min(1, ownBlanket * 2)} transform={`translate(${CHAIR_X - 8} ${SEAT_TOP + 26 + (1 - ownBlanket) * 50})`} stroke={ink} strokeWidth="4">
      <path d="M-105-40Q0-58 105-40L112 66Q0 80-112 66Z" fill="#c0504a"/>
      <g stroke="#f1d39a" strokeWidth="7" opacity=".55">{[-60, -10, 40, 85].map(x => <path key={x} d={`M${x} -46V70`}/>)}<path d="M-108 10H108"/></g>
    </g>}
    <rect x="-400" y="-200" width="2800" height="1500" fill="url(#sofa-firelight)"/>
  </g>;
}
