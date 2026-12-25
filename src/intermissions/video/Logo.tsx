import { Junction } from '../../branding/Junction.js';
import { brandColors } from '../../characters/brand.js';

const clamp = (x: number) => Math.max(0, Math.min(1, x));
const words = ['Lundenburg', 'Kids', 'Premium'];

// Keep the end card readable throughout the short one-second skit tail.
// On the voiced ident each word arrives at its own recorded cue.
export function Logo({ frame = 999, starts, fact, background = true }: {
  frame?: number; starts?: number[]; fact?: string; background?: boolean;
}) {
  const duration = starts ? (starts[2] ?? 66) + 22 : 30;
  const progress = clamp(frame / duration);
  return <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1920 1080" width="100%" height="100%"
    style={{ fontFamily: 'Fredoka, sans-serif' }}>
    {background && <>
      <rect width="1920" height="1080" fill="#fffcf4"/>
      {[0, 1].map(side => <g key={side} transform={`rotate(${side * 180} 960 540)`}>
        {[5, 0, 4].map((index, i) => <g key={index} transform={`translate(${-i * 43} ${-i * 43})`}>
          <path d="M-50 386Q88 360 152 188T442 -42" fill="none" stroke={brandColors[index]} strokeWidth="52"/>
          <path d="M-50 386Q88 360 152 188T442 -42" fill="none" stroke="white" strokeWidth="7"/>
          <circle cx="152" cy="188" r="13" fill="white"/>
        </g>)}
      </g>)}
    </>}
    <g transform="translate(485 175) scale(2.5)"><Junction progress={progress}/></g>
    <g fontSize="86" fontWeight="600" textAnchor="middle" fill="#004f4f">
      {words.map((word, i) => {
        const t = starts ? clamp((frame - (starts[i] ?? 0)) / 9) : 1;
        return <text key={word} x={[694, 1021, 1285][i]} y={828 + 36 * (1 - t) ** 3} opacity={t}>{word}</text>;
      })}
    </g>
    {fact && <text x="960" y="947" textAnchor="middle" fontSize="40" fill="#004f4f">{fact}</text>}
  </svg>;
}
