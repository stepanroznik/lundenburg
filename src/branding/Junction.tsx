import { brandColors } from '../characters/brand.js';

// Distances run backwards from the cab. The P branches at the first station,
// the K splits at the second, and the long route turns up the L.
const routes = [
  { d: 'M228 180V25H272C330 25 330 87 272 87H228', start: 92, colour: 4 },
  { d: 'M220 180H68Q27 180 27 141V25', start: 100, colour: 5 },
  { d: 'M320 180H228C146 180 174 70 116 67', start: 0, colour: 0 },
  { d: 'M116 67L168 25', start: 261, colour: 0 },
  { d: 'M116 67L87 91V25', start: 261, colour: 0 },
  { d: 'M87 91V117', start: 299, colour: 0 },
];
const shades = ['#d60d48', '#ee4808', '#ffa108', '#42a822', '#007ad6', '#00313c'];
const wave = [1, 2, 3, 4, 5, 0];
const stop = (p: number) => Math.min(1, Math.max(0, p));

export function trainMotion(progress: number) {
  const t = stop(progress);
  const travel = t * t * (3 - 2 * t);
  const phase = travel * Math.PI * 2;
  const bounce = t === 0 || t === 1 ? 0 : Math.sin(t * Math.PI) *
    (1.55 * Math.sin(phase * 7) + .55 * Math.sin(phase * 11));
  return { travel, bounce };
}

/** One source for the live overlay, station artwork and Remotion end cards. */
export function Junction({ progress = 0, id = 'junction' }: { progress?: number; id?: string }) {
  const { travel, bounce } = trainMotion(progress);
  const paint = (index: number) => `url(#${id}-${index})`;
  const moving = travel > 0 && travel < 1;
  return <g fill="none" strokeLinecap="round" strokeLinejoin="round">
    <defs>{brandColors.map((c, i) => <linearGradient key={c} id={`${id}-${i}`} gradientUnits="userSpaceOnUse"
      x1="0" x2="46" y1="30" y2="207">
      <stop stopColor={c}/><stop offset=".39" stopColor={c}/><stop offset="1" stopColor={shades[i]}/>
    </linearGradient>)}</defs>
    <g transform={`translate(0 ${bounce})`}>
      <g strokeWidth="42">
        {routes.map(({ d, start, colour }) => <g key={d}>
          <path d={d} stroke={paint(colour)}/>
          {moving && wave.map((c, i) => {
            const distance = travel * 960 - start - i * 83;
            if (distance <= 0) return null;
            // Each following band paints over the last. The tail restores the
            // route's own colour, including the return around the P's bowl.
            return <path key={c} d={d} stroke={paint(i === wave.length - 1 ? colour : c)}
              strokeDasharray={`${distance} 1200`}/>;
          })}
        </g>)}
      </g>
      <path fill={paint(0)} d="M301 159H326Q346 159 365 182Q379 201 355 201H301Z"/>
      <g stroke="white" strokeWidth="6">
        <path d="M27 25V141Q27 180 68 180H259"/>
        <path d={routes[0]!.d}/>
        <path d="M87 25V117M168 25L87 91M116 67C174 70 146 180 228 180"/>
      </g>
      <g fill="white">
        <circle cx="228" cy="180" r="10"/><circle cx="228" cy="87" r="10"/><circle cx="116" cy="67" r="10"/>
        <circle cx="27" cy="25" r="6"/><circle cx="168" cy="25" r="6"/><circle cx="87" cy="25" r="6"/>
        <path d="M325 167Q341 167 353 183H334Q328 183 325 177L321 170Q320 167 325 167Z"/>
        <rect x="273" y="174" width="15" height="10" rx="3"/><rect x="296" y="174" width="15" height="10" rx="3"/>
        <circle cx="281" cy="193" r="4.5"/><circle cx="334" cy="193" r="4.5"/>
      </g>
    </g>
  </g>;
}

export function JunctionSvg({ progress = 0 }: { progress?: number }) {
  return <svg xmlns="http://www.w3.org/2000/svg" width="760" height="416" viewBox="0 0 380 208"
    role="img" aria-label="Lundenburg Kids Premium">
    <title>Lundenburg Kids Premium</title><Junction progress={progress}/>
  </svg>;
}
