import type { Film } from '../model.js';
import type { CharacterId } from '../../characters/types.js';
import { Actor } from './Actor.js';
import { smooth, ink } from './Scenery.js';
import { Flames, Star, sleepFrame } from './Christmas.js';
import { fireplaceBeats as B } from '../christmas-timing.js';

type Cam = { x: number; y: number; z: number };
const SEAT_TOP = 700, SOFA_X = 1080, SPACING = 262;
const seats = [-1.5, -.5, .5, 1.5].map(n => SOFA_X + n * SPACING);
const cast: CharacterId[] = ['knurpsi', 'sisi', 'schalinka', 'haluschka'];
const ACTOR_Y = SEAT_TOP + 22 - 265, SCALE = 1; // hem sinks into the cushion, feet hang over the front
const CUSHION_X = 1775;

function key(t: number, frames: [number, number][]): number {
  if (t <= frames[0]![0]) return frames[0]![1];
  for (let i = 1; i < frames.length; i++) {
    const [t1, v1] = frames[i]!, [t0, v0] = frames[i - 1]!;
    if (t < t1) return v0 + (v1 - v0) * smooth((t - t0) / (t1 - t0));
  }
  return frames[frames.length - 1]![1];
}

/** Hard cuts between three set-ups, then one slow pull-back to the whole room and the fire. */
function camera(t: number): Cam {
  if (t < B.closeUp) return { x: SOFA_X, y: 585, z: 1.22 + t * .01 };
  if (t < B.blanket) return { x: (seats[2]! + seats[3]!) / 2, y: 520, z: 1.95 + (t - B.closeUp) * .015 };
  if (t < B.pullBack) return { x: SOFA_X + 120, y: 590, z: 1.12 };
  const u = smooth((t - B.pullBack) / (B.end - B.pullBack));
  return { x: SOFA_X + 120 + (1010 - SOFA_X - 120) * u, y: 590 - 50 * u, z: 1.12 - .12 * u };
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

function Room({ frame, flicker }: { frame: number; flicker: number }) {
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

/** Weihnachten am Kamin: Haluschka nods off on Schalinka, Ježíšek tucks everyone in. */
export function Fireplace({ film, frame }: { film: Film; frame: number }) {
  const t = frame / film.fps, cam = camera(t);
  const flicker = .82 + .1 * Math.sin(frame / 3.1) + .08 * Math.sin(frame / 1.7);
  // Haluschka: heavy eyelids, two nods, then she leans onto Schalinka's shoulder and sleeps.
  const nod = key(t, [[B.nod1, 0], [B.nod1 + .25, 9], [B.nod1 + .5, 0], [B.nod2, 0], [B.nod2 + .3, 12], [B.nod2 + .55, 2]]);
  const lean = key(t, [[B.lean, 0], [B.lean + .7, 1]]);
  const haluschkaAsleep = t >= B.nod1 + .1 && t < B.nod1 + .45 || t >= B.nod2 + .1 && t < B.nod2 + .5 || t >= B.lean;
  // Schalinka freezes, glances across, then smiles and lets her stay.
  const noticed = t >= B.notice, accepts = t >= B.accept;
  const jezX = key(t, [[B.enter, 2140], [B.arrive, CUSHION_X - 40], [B.toCushion, CUSHION_X - 40], [B.sit, CUSHION_X]]);
  const tiptoe = t >= B.enter && t < B.arrive || t >= B.toCushion && t < B.sit;
  const spreading = t >= B.arrive && t < B.spreadEnd + .2;
  const jezAsleep = t >= B.sleep;
  const sitting = t >= B.sit;
  return <g transform={`translate(960 540) scale(${cam.z}) translate(${-cam.x} ${-cam.y})`}>
    <Room frame={frame} flicker={flicker}/>
    <Sofa part="back"/>
    <Sofa part="front"/>
    {cast.map((id, i) => {
      const isH = id === 'haluschka', isS = id === 'schalinka';
      return <Actor key={id} film={film} frame={frame} id={id} x={seats[i]!} y={ACTOR_Y} scale={SCALE} shadow={false}
        crouch={isH ? .38 + .2 * lean : .38} arm={78} leftArm={-6} outfit={isH ? 'scarf' : 'everyday'}
        {...(isH && haluschkaAsleep || id === 'knurpsi' && t >= B.sleep + .3 || id === 'sisi' && t >= B.sleep + .8 || id === 'schalinka' && t >= B.sleep + .5 ? { freeze: sleepFrame } : { freeze: frame + i * 31 })}
        bend={isH ? -15 * lean : isS && accepts ? 4 : 0}
        tilt={isH ? nod - 16 * lean : isS ? (accepts ? 8 : noticed ? -3 : -1) : id === 'sisi' ? -4 : 3}
        look={isS ? (noticed ? 6 : -3) : id === 'knurpsi' ? -6 : id === 'sisi' ? (t >= B.arrive ? 5 : -4) : -4}
        emotion={isS && noticed && !accepts ? 'surprised' : 'happy'}
        mouth={id === 'sisi' && t > 1.2 && t < 2 ? 'open' : 'rest'}/>;
    })}
    <Blanket t={t}/>
    {/* Floor cushion at the end of the sofa, where Ježíšek settles */}
    <ellipse cx={CUSHION_X} cy="890" rx="150" ry="38" fill="#c78869" stroke={ink} strokeWidth="5"/>
    {t >= B.enter && <Actor film={film} frame={frame} id="jeschischek" x={jezX} y={sitting ? 640 : 618 - (tiptoe ? Math.abs(Math.sin(t * 6)) * 10 : 0)} scale={.9} flip
      shadow={!sitting} parcels={0} walk={tiptoe} stride={t * 6} crouch={sitting ? .3 : tiptoe ? .12 : 0}
      {...(jezAsleep ? { freeze: 170 } : {})}
      {...(t < B.spread ? { rightHand: [96, 150] as [number, number], leftHand: [48, 152] as [number, number],
        rightProp: <rect x="-10" y="-58" width="70" height="52" rx="10" fill="#3f7468" stroke={ink} strokeWidth="4"/> } : spreading ? { rightHand: [112, 70] as [number, number], leftHand: [70, 74] as [number, number] } : {})}
      emotion="happy" look={sitting ? 0 : 2} tilt={sitting ? 8 : tiptoe ? -4 : 0}/>}
    <rect x="-400" y="-200" width="2800" height="1500" fill="url(#sofa-firelight)"/>
  </g>;
}
