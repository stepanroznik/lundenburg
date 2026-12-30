import type { CharacterProps } from './Character.js';
import type { Mouth } from './types.js';

export function BeaverTail({frame}: {frame: number}) {
  return <g transform={`rotate(${Math.sin(frame / 20) * 5} -75 215)`}>
    <path d="M-58 200C-92 199-132 177-170 211C-204 242-174 291-132 280C-102 272-92 241-56 227Z" fill="#8e644c"/>
    <path d="M-172 224l43 43M-151 207l46 46M-121 199l29 29M-170 251l48-48M-149 268l56-56"
      fill="none" strokeWidth="3.5" opacity=".5" strokeLinecap="round"/>
  </g>;
}

export function BeaverHead({fur}: {fur: string}) {
  return <>
    {[-72, 72].map(x => <g key={x} transform={`translate(${x} -56)`}>
      <circle r="20" fill={fur}/>
      <circle r="11" fill="#925534" stroke="none"/>
    </g>)}
    <path d="M0-88C-53-88-85-54-92 0C-99 54-62 88 0 88S99 54 92 0C85-54 53-88 0-88Z" fill={fur}/>
    <path d="M0 19C-28 9-65 19-65 43C-65 61-48 69-30 70Q0 87 30 70C48 69 65 61 65 43C65 19 28 9 0 19Z"
      fill="#e0b37e" stroke="none"/>
  </>;
}

// Each jaw starts and ends at the two upper corners of the same pair of incisors.
const jaw: Record<Mouth, string | null> = {
  rest: null,
  closed: null,
  open: 'M-15 46Q-22 45-28 40C-28 62-18 76 0 76S28 62 28 40Q22 45 15 46',
  wide: 'M-15 46Q-24 45-32 37Q-26 68 0 68T32 37Q24 45 15 46',
  round: 'M-15 46C-21 62-12 76 0 76S21 62 15 46',
  teeth: 'M-15 46Q-21 46-25 43Q-23 59 0 59T25 43Q21 46 15 46',
};

export function BeaverMuzzle({mouth, emotion}: {mouth: Mouth; emotion: CharacterProps['emotion']}) {
  const opening = jaw[mouth];
  return <g strokeLinecap="round">
    <path d="M0 26V43" fill="none" strokeWidth="3"/>
    <path d="M-19 17C-19 7 19 7 19 17Q18 28 0 29Q-18 28-19 17Z" fill="#313c39"/>
    <ellipse cx="-5" cy="15" rx="6" ry="2.5" fill="#fffdf3" stroke="none"/>
    {[-1, 1].map(side => <g key={side} transform={`scale(${side} 1)`} fill="#98623f" stroke="none">
      <circle cx="39" cy="31" r="2.5"/><circle cx="50" cy="37" r="2.5"/><circle cx="40" cy="44" r="2.5"/>
    </g>)}
    {opening && <path d={opening} fill="#654443" strokeWidth="3.5"/>}
    {(mouth === 'open' || mouth === 'round') &&
      <path d={mouth === 'open' ? 'M-14 69Q0 60 14 69Q0 79-14 69Z' : 'M-9 71Q0 64 9 71Q0 79-9 71Z'} fill="#d99691" stroke="none"/>}
    <path d="M-15 46Q-7 48 0 43Q7 48 15 46L14 60Q14 63 10 63H4Q1 63 0 61Q-1 63-4 63H-10Q-14 63-14 60ZM0 43V61"
      fill="#fff7df" strokeWidth="2.8"/>
    {!opening && <path d={emotion === 'unimpressed' || emotion === 'stunned' || mouth === 'closed'
      ? 'M-24 46H-15M15 46H24'
      : 'M-28 40Q-22 45-15 46M15 46Q22 45 28 40'} fill="none" strokeWidth="3.5"/>}
  </g>;
}
