import type { WeatherState } from '../model.js';

const wet: Partial<Record<WeatherState, number>> = { drizzle: 14, showers: 22, rain: 28, 'heavy-rain': 44, thunderstorm: 34 };
const tint: Partial<Record<WeatherState, [string, number]>> = {
  clear: ['#ffeeb0', .28], hot: ['#ffd58a', .42], cloudy: ['#cfdcdf', .55], fog: ['#dfe6e6', .7], drizzle: ['#cbdbe0', .55], showers: ['#c6d8df', .5],
  rain: ['#b9cdd6', .65], 'heavy-rain': ['#a5bdc9', .75], thunderstorm: ['#93a9b8', .8], snow: ['#dfeaf2', .8], cold: ['#d5e8f3', .7], windy: ['#d6e8ea', .5],
};
function Cloud({ x, y, scale, fill }: { x: number; y: number; scale: number; fill: string }) {
  return <path d="M-72 23C-110 22-111-24-75-28C-67-72-11-73 3-45C36-75 76-43 73-16C116-10 110 27 73 28Z" transform={`translate(${x} ${y}) scale(${scale})`} fill={fill} stroke="#a9c4c6" strokeOpacity=".7" strokeWidth="3"/>;
}
function HappySun({ x, y, frame, scale }: { x: number; y: number; frame: number; scale: number }) {
  return <g transform={`translate(${x} ${y}) scale(${scale})`}><g transform={`rotate(${Math.sin(frame / 60) * 4})`} stroke="#fdbf11" strokeWidth="9" strokeLinecap="round">{Array.from({ length: 8 }, (_, i) => <path key={i} d="M0-56v-16" transform={`rotate(${i * 45})`}/>)}</g><circle r="43" fill="#ffda59"/><path d="M-15-4v5m30-5v5" stroke="#004f4f" strokeWidth="6" strokeLinecap="round"/><path d="M-13 16q13 14 26 0" stroke="#b88327" strokeWidth="3" fill="none"/><circle cx="-26" cy="12" r="6" fill="#f6b662"/><circle cx="26" cy="12" r="6" fill="#f6b662"/></g>;
}

/** The sky over the presenter, behind the landmarks; its tint covers the whole frame, so it has no edge. */
export function Sky({ state, frame }: { state: WeatherState; frame: number }) {
  const shade = tint[state], sunny = ['clear', 'hot', 'partly-cloudy', 'cold', 'windy', 'showers'].includes(state);
  const dark = state === 'thunderstorm' ? '#9fb0b8' : state === 'heavy-rain' ? '#b7c6cc' : ['rain', 'drizzle', 'showers', 'snow'].includes(state) ? '#dbe5e7' : '#fffef8';
  const clouds: [number, number, number][] = state === 'clear' || state === 'hot' ? [] : state === 'cold' ? [[141, 247, .8]] : ['partly-cloudy', 'windy', 'showers'].includes(state) ? [[141, 247, 1.1], [540, 292, .75]] : [[120, 232, 1.2], [330, 200, 1.35], [555, 246, 1.15]];
  const drift = (i: number) => Math.sin(frame / (state === 'windy' ? 45 : 170) + i * 2) * (state === 'windy' ? 22 : 12);
  return <><g>{shade && <rect width="1920" height="1080" fill={shade[0]} opacity={shade[1]}/>}</g><g clipPath="url(#place-clip)">
    {sunny && <HappySun x={478} y={235} frame={frame} scale={state === 'hot' ? 1.25 : state === 'cold' ? .85 : 1}/>}
    {clouds.map(([x, y, s], i) => <Cloud key={i} x={x + drift(i)} y={y} scale={s} fill={dark}/>)}
    {state === 'thunderstorm' && <path d="M168 256l-26 44h22l-14 40 46-56h-24l16-28Z" fill="#fdbf11" stroke="#d3942e" strokeWidth="3" strokeLinejoin="round"/>}
  </g></>;
}

/** What falls, drifts or blows in front of the landmarks but behind the presenter. */
export function Air({ state, frame }: { state: WeatherState; frame: number }) {
  const drops = wet[state] ?? 0, fast = state === 'heavy-rain' || state === 'thunderstorm' ? 15 : state === 'drizzle' ? 8 : 12;
  return <g clipPath="url(#place-clip)" strokeLinecap="round">
    {drops > 0 && <g stroke="#6fa8c0" strokeWidth={state === 'drizzle' ? 3 : 4} opacity=".55">{Array.from({ length: drops }, (_, i) => { const p = (i * 173 + frame * fast * (1 + i % 3 * .12)) % 700; return <path key={i} d={`M${(i * 97) % 700 - p * .12 + 30} ${270 + p}l-3 ${state === 'drizzle' ? 12 : 22}`}/>; })}</g>}
    {state === 'snow' && <>
      <path d="M0 872Q143 800 294 858T690 842V1010H0Z" fill="#fdfefe" opacity=".8"/>
      {Array.from({ length: 34 }, (_, i) => { const p = (i * 131 + frame * (1.5 + i % 3 * .4)) % 740; return <circle key={i} cx={(i * 89) % 690 + Math.sin(frame / 34 + i) * 14} cy={230 + p} r={4 + i % 3 * 1.6} fill="#fff" stroke="#b9d2de" strokeWidth="1.5"/>; })}
    </>}
    {state === 'cold' && <g stroke="#8fbfd6" strokeWidth="3" opacity=".7">{[[70, 420], [600, 360], [40, 660], [630, 620], [560, 480]].map(([x, y], i) => <path key={i} d="M-10 0H10M-5-9L5 9M-5 9L5-9" transform={`translate(${x} ${y}) scale(${.8 + .25 * Math.sin(frame / 25 + i * 2)})`}/>)}</g>}
    {state === 'fog' && <g fill="#f4f8f7" opacity=".62">{[520, 620, 720, 810].map((y, i) => <rect key={y} x={-120 + Math.sin(frame / 120 + i * 1.7) * 50 + i % 2 * 80} y={y} width="780" height="46" rx="23"/>)}</g>}
    {state === 'windy' && <g fill="none" stroke="#a9c9c9" strokeWidth="6" opacity=".75">{[380, 500, 640, 760].map((y, i) => { const x = (i * 260 + frame * 7) % 1000 - 260; return <path key={y} d={`M${x} ${y}q50-22 100 0t100-4q28-8 20-26q-12-14-26-2`}/>; })}</g>}
  </g>;
}
