import { brandColors } from '../characters/brand.js';
import { trainMotion } from './Junction.js';

// Optical size for the small programme overlay. Keep it separate from the
// full-size ident so tuning the corner does not invalidate rendered films.
const radius = 23;
const rear = 264;
const origin = rear + radius;
const junction = 208;
const split = origin - junction;
const fork = split + 142;
const bowl = 'M208 199Q255 178 255 144V35H300C367 35 367 123 300 123H255';
const left = 'M208 199H79Q33 199 33 156V35';
const leg = 'M208 199C171 170 174 80 137 76';
const arm = 'M137 76L190 35';
const stem = 'M137 76L105 101V35';
const foot = 'M105 101V131';
const cab = `M${rear} 176H323Q347 176 366 201Q381 222 354 222H${rear}Z`;
const routes = [
  { d: bowl, start: split, colour: 4 },
  { d: left, start: split, colour: 5 },
  { d: `M${origin} 199H${junction}C171 170 174 80 137 76`, start: 0, colour: 0 },
  { d: arm, start: fork, colour: 0 },
  { d: stem, start: fork, colour: 0 },
  { d: foot, start: fork + 44, colour: 0 },
];
const tones = ['#ff2146', brandColors[1], brandColors[2], brandColors[3], '#039dfc', '#007071'];
const shades = ['#d51241', '#ee4808', '#ffa108', '#42a822', '#0565df', '#004457'];
const wave = [1, 2, 3, 4, 5, 0];
const paint = (index: number) => `url(#corner-${index})`;

export function JunctionCornerSvg({ progress = 0 }: { progress?: number }) {
  const { travel, bounce, wheelAngle } = trainMotion(progress);
  const moving = travel > 0 && travel < 1;
  return <svg xmlns="http://www.w3.org/2000/svg" width="768" height="468" viewBox="0 0 384 234"
    fill="none" strokeLinecap="round" strokeLinejoin="round" role="img" aria-label="Lundenburg Kids Premium">
    <title>Lundenburg Kids Premium</title>
    <defs>
      <clipPath id="corner-ground"><rect width="384" height="222"/></clipPath>
      {tones.map((c, i) => <linearGradient key={c} id={`corner-${i}`} gradientUnits="userSpaceOnUse"
        x1="0" x2="46" y1="30" y2="220">
        <stop stopColor={c}/><stop offset=".39" stopColor={c}/><stop offset="1" stopColor={shades[i]}/>
      </linearGradient>)}
      {/* Keep the train's rail bright, but let the letter shapes dominate at a distance. */}
      <linearGradient id="corner-rail" gradientUnits="userSpaceOnUse" x1="0" x2="0" y1="0" y2="205">
        <stop offset=".56" stopColor="white" stopOpacity=".45"/><stop offset=".95" stopColor="white"/>
      </linearGradient>
    </defs>
    <g transform={`translate(0 ${bounce})`}>
      {/* A 1.56 px keyline at 120 px. The counters and gaps stay transparent. */}
      <g stroke="white" strokeWidth={radius * 2 + 10}>
        {routes.map(({ d }) => <path key={d} d={d}/>)}
        <path d={cab} fill="white" strokeWidth="10"/>
      </g>
      <g strokeWidth={radius * 2}>
        {routes.map(({ d, start, colour }) => <g key={d}>
          <path d={d} stroke={paint(colour)}/>
          {moving && wave.map((c, i) => {
            const distance = travel * 910 - start - i * 83;
            if (distance <= 0) return null;
            return <path key={c} d={d} stroke={paint(i === wave.length - 1 ? colour : c)}
              strokeDasharray={`${distance} 1200`}/>;
          })}
        </g>)}
      </g>
      <path d={cab} fill={paint(0)}/>
      <path stroke="url(#corner-rail)" strokeWidth="8" d={`${left}${bowl}${stem}${foot}${arm}${leg}M208 199H260`}/>
      <g fill="white">
        <circle cx="208" cy="199" r="11"/>
        <circle cx="137" cy="76" r="10" opacity=".9"/><circle cx="255" cy="123" r="10" opacity=".9"/>
        <path d="M325 185Q341 185 355 202H333Q329 202 325 196L321 189Q319 185 325 185Z"/>
        <rect x="276" y="191" width="15" height="11" rx="3"/><rect x="298" y="191" width="15" height="11" rx="3"/>
        <g clipPath="url(#corner-ground)">
          {[284, 335].map(x => <path key={x} transform={`translate(${x} 219) rotate(${wheelAngle % 360})`}
            d="M-2 5.65A6 6 0 1 1 2 5.65Q0 1 -2 5.65Z"/>)}
        </g>
      </g>
    </g>
  </svg>;
}
