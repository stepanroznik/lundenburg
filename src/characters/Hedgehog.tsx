import type { CharacterProps } from './Character.js';
import type { ReactNode } from 'react';
import { Gift } from './ChristmasProps.js';

// Shared local attachment points keep the packing scene aligned with the rig.
export const hedgehogParcels = [
  {x:-116,y:-100,size:1.05,color:'#d94b49'},
  {x:-28,y:-104,size:1,color:'#399e88'},
  {x:-76,y:-161,size:.98,color:'#efb83d'},
  {x:-53,y:-207,size:.38,color:'#76bbd9'},
] as const;

const ink = '#334c49', fur = '#b17a45', cream = '#fff0cf';

function Paw({side, hand, prop, angle}: {
  side: 'left' | 'right';
  hand: [number, number] | undefined;
  prop: ReactNode;
  angle: number;
}) {
  const right = side === 'right';
  const [x, y] = hand ?? (right ? [79, 168] : [34, 169]);
  const sleeve = right
    ? `M70 111Q${107 + (x - 79) / 2} ${139 + (y - 168) / 2} ${x + 1} ${y - 3}`
    : `M17 112Q${10 + (x - 34) / 2} ${148 + (y - 169) / 2} ${x - 3} ${y - 2}`;
  return <g>
    <path d={sleeve} strokeWidth="38" fill="none"/>
    <path d={sleeve} stroke={cream} strokeWidth="31" fill="none"/>
    <g transform={`translate(${x} ${y}) rotate(${angle})`}>
      {prop}
      <ellipse rx="19" ry="18" fill={fur}/>
    </g>
  </g>;
}

function Face({frame, mouth, look, tilt, emotion, eyesClosed}: Required<Pick<CharacterProps, 'frame' | 'mouth' | 'look' | 'tilt' | 'emotion' | 'eyesClosed'>>) {
  const blink = eyesClosed || frame % 173 > 166;
  const gaze = Math.max(-4, Math.min(1.5, look * .5));
  const brow = emotion === 'surprised' ? 'M-17-37q18-15 34 0'
    : emotion === 'thinking' ? 'M-17-33l34-5' : 'M-17-35q19-8 34 0';
  return <g transform={`rotate(${tilt} 25 68)`}>
    <path d="M-26 48L-11 36-25 32-12 21-28 16Q-38-11-26-36Q-5-63 25-65L20-56Q39-66 60-62Q73-61 82-48Q87-20 107-15Q126-13 125 5Q122 40 95 59Q68 82 26 78Q-5 77-25 57L-15 49Z" fill="#ffe0ad"/>
    <path d="M-28 16Q-68 14-65-14C-63-38-33-41-23-17" fill={fur}/>
    <path d="M-38 4C-54 2-59-20-47-23Q-35-27-32-14Q-31-4-38 4Z" stroke="none" fill="#e8a08c"/>
    <g transform="translate(53 -10)">
      {blink ? <path d="M-19 2Q0-16 19 2" fill="none"/> : <>
        <ellipse rx="19.5" ry="25.25" fill="#fffdfa" strokeWidth="3"/>
        <g stroke="none">
          <ellipse cx={4.5 + gaze} cy="2.5" rx="11" ry="16.5" fill="#293634"/>
          <ellipse cx={7.5 + gaze} cy="-5" rx="4" ry="4.5" fill="white"/>
        </g>
      </>}
      <path d={brow} transform="rotate(-5 0 -35)" fill="none"/>
    </g>
    <ellipse cx="27" cy="27" rx="15" ry="8" fill="#ef9e90" stroke="none"/>
    <g transform="translate(117 -5)">
      <ellipse rx="15" ry="12.5" fill="#303134"/>
      <ellipse cy="-5" rx="6" ry="2.6" fill="#f6f0df" stroke="none"/>
    </g>
    {mouth === 'rest' || mouth === 'closed'
      ? <path d="M68 35Q82 53 103 36M66 38L70 32" fill="none"/>
      : <ellipse cx="85" cy="40" rx={mouth === 'round' ? 7 : 12} ry={mouth === 'open' ? 11 : 6} fill="#754238" strokeWidth="2.5"/>}
  </g>;
}

/** Ježíšek's swept quills run from his crown to his heel behind the snowflake cape. */
export function Hedgehog({
  frame, mouth = 'rest', wingFlap = 0, parcels = 3, look = 0, tilt = 0, emotion = 'happy',
  walk = false, stride, crouch = 0, bend = 0, rightHand, leftHand,
  rightProp, leftProp, rightPropAngle = 0, leftPropAngle = 0, eyesClosed = false,
}: CharacterProps) {
  const step = walk ? Math.sin(stride ?? frame / 5) : 0;
  const liftLeft = Math.max(0, step) * 9, liftRight = Math.max(0, -step) * 9;
  const legs = `M-49 241L${-52 + step * 13} ${281 - liftLeft}M49 241L${51 - step * 13} ${281 - liftRight}`;
  const bob = walk ? -Math.abs(step) * 2 : Math.sin(frame / 49) * .5;
  return <g stroke={ink} strokeWidth="4" strokeLinecap="round" strokeLinejoin="round">
    <g fill={fur}>
      <path d={legs} fill="none" strokeWidth="30"/>
      <path d={legs} fill="none" stroke={fur} strokeWidth="22"/>
      <ellipse cx={-47 + step * 13} cy={288 - liftLeft} rx="38" ry="17"/>
      <ellipse cx={57 - step * 13} cy={288 - liftRight} rx="38" ry="17"/>
    </g>
    <g transform={`translate(0 ${bob}) rotate(${bend} 0 265) translate(0 ${crouch * 30}) scale(1 ${1 - crouch * .11})`}>
      <path d="M82-45Q85-72 74-98Q65-94 61-81Q45-101 20-106Q20-95 25-86Q2-104-29-109Q-27-95-19-83Q-41-99-70-100L-59-80-111-94-98-75-143-82-125-56-154-51-141-33-179-23-162-6-185 13-168 23-189 51-172 55-190 85-176 88-188 121-169 112Q-167 144-181 173Q-164 166-155 154Q-151 189-165 217Q-144 206-137 192Q-132 228-148 254Q-122 249-113 234Q-104 254-109 275Q-76 271-49 246L-29 242Q56 177 44 14Z" fill="#9d6338"/>
      <path d="M-28-76l-7-9M13-76l-7-9M53-74l-7-9" stroke="#c28b50" fill="none"/>
      <path d="M-105-48l11 12 4-14M-77-62l11 12 4-14M-157 118l7 14 9-13M-131 156l6 15 11-13" stroke="#714a2e" strokeWidth="2.7" fill="none"/>
      {hedgehogParcels.slice(0, parcels).map((p, i) => <Gift key={i} {...p}/>)}
      <path d="M-48 83Q14 65 70 95Q93 161 100 258Q20 281-68 258L-62 144Z" fill="#275f46"/>
      {/* The wing root tucks underneath the cape at the shoulder seam. */}
      <g transform={`translate(-48 104) rotate(${21 - wingFlap * 30}) scale(.91)`} stroke="#c49751">
        <path d="M0 4C-4-34-34-81-70-102C-96-119-111-101-91-76L-76-57C-106-83-139-103-149-84C-160-62-124-34-107-23C-145-43-151-22-127-1L-108 12C-140 8-139 32-110 36L-72 41C-91 54-62 68-46 53Q-12 51 0 4Z" fill={cream}/>
        <path d="M-78-77Q-18-24-12 13M-125-61Q-80-18-27 25M-111 1Q-72 26-40 31M-76 40Q-52 45-27 34" fill="none" strokeWidth="2.8"/>
      </g>
      <path d="M-47 79Q-74 142-114 204Q-95 242-69 234Q-28 232-21 183Q-13 128 36 102Z" fill="#bf343e"/>
      <path d="M-114 204Q-97 231-72 225Q-39 221-32 182Q-25 127 17 102L37 103Q-9 131-15 186Q-23 240-68 244Q-106 251-124 218Z" fill={cream}/>
      <g transform="translate(-66 180)" stroke="#f0c34c" strokeWidth="3.3" fill="none">
        {[0, 60, 120].map(a => <path key={a} transform={`rotate(${a})`} d="M0-21V21M-5-16L0-11 5-16M-5 16L0 11 5 16"/>)}
      </g>
      <Paw side="right" hand={rightHand} prop={rightProp} angle={rightPropAngle}/>
      <Paw side="left" hand={leftHand} prop={leftProp} angle={leftPropAngle}/>
      <Face frame={frame} mouth={mouth} look={look} tilt={tilt} emotion={emotion} eyesClosed={eyesClosed}/>
      <path d="M-38 55Q13 82 80 63C101 57 108 75 94 82C99 97 82 103 72 98C68 111 53 112 43 105C33 117 15 118 7 108C-7 118-24 114-27 103C-44 111-59 101-55 90C-74 88-73 70-61 68C-63 56-49 48-38 55Z" fill={cream}/>
      <circle cx="52" cy="109" r="13" fill="#f3c343"/>
    </g>
  </g>;
}
