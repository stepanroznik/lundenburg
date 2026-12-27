import { brandColors } from '../../characters/brand.js';
import { RibbonL } from '../../characters/Mark.js';
import { markStart, ribbonColors, ribbonSize } from '../../characters/ribbon.js';
import { kidsLetters, lundenburgLetters, premiumLetters, type WordmarkLetter } from '../../characters/wordmark.js';

const cream = '#fffcf4', teal = brandColors[5];
const clamp = (x: number) => Math.max(0, Math.min(1, x));
const ease = (x: number) => 1 - (1 - clamp(x)) ** 3;
const glide = (x: number) => { const p = clamp(x); return p * p * (3 - 2 * p); };
const back = (x: number) => { const t = clamp(x) - 1; return 1 + 2.70158 * t ** 3 + 1.70158 * t ** 2; };

// The mark and wordmark share one height and are centred together on screen.
const icon = { x: 206, y: 244, scale: .62 };
const word = { x: 914, lundenburg: 353, kids: 700, premium: 829 };
const kidsColors = [brandColors[4], brandColors[3], brandColors[1], brandColors[0]];

function Letter({ letter, fill, y = 0, x = 0, scaleX = 1, scaleY = 1, opacity = 1 }: {
  letter: WordmarkLetter; fill: string; y?: number; x?: number; scaleX?: number; scaleY?: number; opacity?: number;
}) {
  return <path d={letter.d} fill={fill} opacity={opacity} transform={`translate(${letter.x + x} ${y}) scale(${scaleX} ${scaleY})`}/>;
}

/** Quiet concentric arcs in the corners; `drift` moves them for long holds. */
function Backdrop({ drift = 0 }: { drift?: number }) {
  return <><rect width="1920" height="1080" fill={cream}/>
    <g fill="none" strokeWidth="47" opacity=".1">
      {ribbonColors.map((c, i) => <circle key={c} cx="1930" cy="-40" r={(150 + i * 46) * (1 + .06 * Math.sin(drift))} stroke={c}/>)}
      {ribbonColors.map((c, i) => <circle key={`b${c}`} cx="-20" cy="1130" r={(150 + i * 46) * (1 + .06 * Math.cos(drift))} stroke={c}/>)}
    </g></>;
}

/**
 * The complete LKP lockup. `starts` are the frames at which the ribbon,
 * KIDS and PREMIUM begin; "Lundenburg" follows the ribbon unless a fourth
 * start is given. The default frame shows the finished logo.
 * `runIn` lets the ribbon fly in from the left edge of a full-screen film.
 */
export function Logo({ frame = 999, starts = [0, 42, 66], fact, background = true, runIn = background, drift = 0 }: {
  frame?: number; starts?: number[]; fact?: string; background?: boolean; runIn?: boolean; drift?: number;
}) {
  const [a, b, c] = [frame - starts[0]!, frame - starts[1]!, frame - starts[2]!];
  const name = frame - (starts[3] ?? starts[0]! + 6);
  const head = runIn ? glide((a + 4) / 27) : markStart + (1 - markStart) * glide(a / 17);
  const tail = runIn ? markStart * ease((a - 7) / 19) : markStart;
  const land = Math.sin(clamp((c - 2) / 14) * Math.PI) * .035;
  const centre = ribbonSize / 2;
  return <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1920 1080" width="100%" height="100%" style={{ fontFamily: 'Fredoka, sans-serif' }}>
    {background && <Backdrop drift={drift}/>}
    {head > tail && <g transform={`translate(${icon.x} ${icon.y}) scale(${icon.scale}) translate(${centre} ${centre}) scale(${1 + land}) translate(${-centre} ${-centre})`}>
      <RibbonL from={tail} to={head}/>
    </g>}
    <g transform={`translate(${word.x} ${word.lundenburg})`}>
      {lundenburgLetters.map((l, i) => { const p = (name - i * 1.2) / 11; return p > 0 && <Letter key={i} letter={l} fill={teal} y={(1 - back(p)) * 46} opacity={clamp(p * 2.5)}/>; })}
    </g>
    <g transform={`translate(${word.x} ${word.kids})`}>
      {kidsLetters.map((l, i) => {
        // Each letter springs up from the baseline, stretches and settles.
        const t = b - i * 2.5; if (t <= 0) return null;
        const spring = 1 - Math.exp(-t * .3) * Math.cos(t * .42);
        return <Letter key={i} letter={l} fill={kidsColors[i]!} opacity={clamp(t / 2)} scaleX={1 - (spring - 1) * .45} scaleY={Math.max(.02, spring)}/>;
      })}
    </g>
    <g transform={`translate(${word.x} ${word.premium})`} opacity={clamp(c / 5)}>
      {c > 0 && premiumLetters.map((l, i) => <Letter key={i} letter={l} fill={teal} x={(400 - l.x) * (1 - back(c / 17)) * .55}/>)}
    </g>
    {fact && <text x="960" y="969" textAnchor="middle" fontSize="38" fill={teal}>{fact}</text>}
  </svg>;
}

/** Frames until the rainbow fully covers the scene underneath. */
export const wipeFrames = 13;

/** End of every film: a rainbow opens from the lower left and leaves the logo. */
export function EndCard({ frame, fact }: { frame: number; fact?: string }) {
  if (frame >= wipeFrames + 5) return <Logo {...(fact ? { fact } : {})}/>;
  const radius = (i: number) => 2330 * glide((frame + 1 - i * .9) / (wipeFrames - 5));
  return <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1920 1080" width="100%" height="100%">
    <defs><clipPath id="end-card"><circle cx="-60" cy="1140" r={radius(5)}/></clipPath></defs>
    {ribbonColors.map((c, i) => <circle key={c} cx="-60" cy="1140" r={radius(i)} fill={c}/>)}
    <g clipPath="url(#end-card)"><Logo frame={frame} starts={[1, -99, -99, -99]} runIn={false} {...(fact ? { fact } : {})}/></g>
  </svg>;
}
