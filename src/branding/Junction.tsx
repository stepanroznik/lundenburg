import { brandColors } from '../characters/brand.js';

// Route distances include the round leading cap. A fixed cab covers the first
// 21 units so each band emerges smoothly at the rear edge, behind the windows.
const rear = 259;
const origin = rear + 21;
const junction = 199;
const fork = origin - junction + 149; // Length of the K curve up to its fork.
const routes = [
  { d: `M${junction} 180Q228 163 228 127V25H272C330 25 330 87 272 87H228`, start: origin - junction, colour: 4 },
  { d: `M${junction} 180H68Q27 180 27 141V25`, start: origin - junction, colour: 5 },
  { d: `M${origin} 180H${junction}C150 155 174 70 116 67`, start: 0, colour: 0 },
  { d: 'M116 67L168 25', start: fork, colour: 0 },
  { d: 'M116 67L87 91V25', start: fork, colour: 0 },
  { d: 'M87 91V117', start: fork + 38, colour: 0 },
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
  return { travel, bounce, wheelAngle: travel * 4 * 360 };
}

function Wheels({ angle, id }: { angle: number; id: string }) {
  // At rest the two dots are solid. A tiny edge notch rolls out of sight
  // below the ground line each revolution. No separate rim or spokes.
  return <g clipPath={`url(#${id}-ground)`}>
    {[281, 334].map(x => <g key={x} transform={`translate(${x} 198) rotate(${angle % 360})`}>
      <path fill="white" d="M-2 5.45A5.8 5.8 0 1 1 2 5.45Q0 1 -2 5.45Z"/>
    </g>)}
  </g>;
}

/** One source for the live overlay, station artwork and Remotion end cards. */
export function Junction({ progress = 0, id = 'junction' }: { progress?: number; id?: string }) {
  const { travel, bounce, wheelAngle } = trainMotion(progress);
  const paint = (index: number) => `url(#${id}-${index})`;
  const moving = travel > 0 && travel < 1;
  return <g fill="none" strokeLinecap="round" strokeLinejoin="round">
    <defs>
      <clipPath id={`${id}-ground`}><rect width="380" height="201"/></clipPath>
      {brandColors.map((c, i) => <linearGradient key={c} id={`${id}-${i}`} gradientUnits="userSpaceOnUse"
        x1="0" x2="46" y1="30" y2="207">
        <stop stopColor={c}/><stop offset=".39" stopColor={c}/><stop offset="1" stopColor={shades[i]}/>
      </linearGradient>)}
    </defs>
    <g transform={`translate(0 ${bounce})`}>
      <g strokeWidth="42">
        {routes.map(({ d, start, colour }) => <g key={d}>
          <path d={d} stroke={paint(colour)}/>
          {moving && wave.map((c, i) => {
            const distance = travel * 910 - start - i * 83;
            if (distance <= 0) return null;
            // Each following band paints over the last. The tail restores the
            // route's own colour, including the return around the P's bowl.
            return <path key={c} d={d} stroke={paint(i === wave.length - 1 ? colour : c)}
              strokeDasharray={`${distance} 1200`}/>;
          })}
        </g>)}
      </g>
      <path fill={paint(0)} d={`M${rear} 159H326Q346 159 365 182Q379 201 355 201H${rear}Z`}/>
      <g stroke="white" strokeWidth="6">
        <path d={`M27 25V141Q27 180 68 180H${rear}`}/>
        <path d={routes[0]!.d}/>
        <path d={`M87 25V117M168 25L87 91M116 67C174 70 150 155 ${junction} 180`}/>
      </g>
      <g fill="white">
        <circle cx={junction} cy="180" r="10"/><circle cx="228" cy="87" r="10"/><circle cx="116" cy="67" r="10"/>
        <circle cx="27" cy="25" r="6"/><circle cx="168" cy="25" r="6"/><circle cx="87" cy="25" r="6"/>
        <path d="M325 167Q341 167 353 183H334Q328 183 325 177L321 170Q320 167 325 167Z"/>
        <rect x="273" y="174" width="15" height="10" rx="3"/><rect x="296" y="174" width="15" height="10" rx="3"/>
      </g>
      <Wheels angle={wheelAngle} id={id}/>
    </g>
  </g>;
}

export function JunctionSvg({ progress = 0 }: { progress?: number }) {
  return <svg xmlns="http://www.w3.org/2000/svg" width="760" height="416" viewBox="0 0 380 208"
    role="img" aria-label="Lundenburg Kids Premium">
    <title>Lundenburg Kids Premium</title><Junction progress={progress}/>
  </svg>;
}
