import React from 'react';
import { BeaverHead, BeaverMuzzle, BeaverTail } from './Knurpsi.js';
import { Hedgehog } from './Hedgehog.js';
import { presenter, personalities } from './registry.js';
import type { Mouth, CharacterId as Presenter } from './types.js';

// Keep the tongue or teeth inside the outline, even on the narrow vowels.
const speechShapes = {
  open:  {rx: 22, ry: 22, detail: 'M-14 14Q0 2 14 14Q0 25-14 14Z'},
  round: {rx: 12, ry: 20, detail: 'M-8 11Q0 2 8 11Q0 25-8 11Z'},
  wide:  {rx: 28, ry: 10, detail: 'M-12 6Q0-4 12 6Q0 10-12 6Z'},
  teeth: {rx: 22, ry: 10, detail: 'M-16-2Q0-12 16-2V1H-16Z'},
};

export interface CharacterProps {
  wingFlap?: number; parcels?: number;
  id: Presenter; frame: number; mouth?: Mouth;
  outfit?: 'everyday' | 'scarf' | 'raincoat' | 'summer' | 'bathing' | 'swimsuit';
  prop?: 'none' | 'umbrella' | 'fan' | 'pointer';
  pointing?: boolean; target?: [number, number]; ambient?: 'snow' | 'wind';
  look?: number; tilt?: number; arm?: number; leftArm?: number;
  /** 'stunned': raised brows and a flat mouth, a quiet shock. */
  emotion?: 'happy' | 'surprised' | 'unimpressed' | 'thinking' | 'stunned';
  /** Eyes shut (sleeping) without freezing the rest of the pose. */
  eyesClosed?: boolean;
  rightProp?: React.ReactNode; leftProp?: React.ReactNode; walk?: boolean;
  grounded?: boolean; crouch?: number; bend?: number; stride?: number;
  rightHand?: [number, number]; leftHand?: [number, number];
  rightPropAngle?: number; leftPropAngle?: number;
  foregroundHands?: boolean;
  foregroundRightHand?: boolean;
  /** Arms and what they hold are drawn over clothes and head. The Christmas films keep the old order. */
  layered?: boolean;
}
export function Character({ id, frame, wingFlap = 0, parcels = 3, mouth = 'rest', outfit = 'everyday', prop = 'none', pointing = false, target = [400, -100], ambient, look, tilt, arm, leftArm = 0, emotion = 'happy', rightProp, leftProp, walk = false, grounded = false, crouch = 0, bend = 0, stride, rightHand, leftHand, rightPropAngle = 0, leftPropAngle = 0, eyesClosed = false, foregroundHands = false, foregroundRightHand = false, layered = false }: CharacterProps) {
  if(id==='jeschischek') return <Hedgehog id={id} frame={frame} mouth={mouth} wingFlap={wingFlap} parcels={parcels} look={look??0} tilt={tilt??0} emotion={emotion} walk={walk} crouch={crouch} bend={bend} rightProp={rightProp} leftProp={leftProp} rightPropAngle={rightPropAngle} leftPropAngle={leftPropAngle} eyesClosed={eyesClosed} {...(rightHand?{rightHand}:{})} {...(leftHand?{leftHand}:{})} {...(stride===undefined?{}:{stride})}/>;
  const p = presenter(id);
  const style = { outfit, prop };
  const blink = eyesClosed || frame % 137 > 130;
  const energy = personalities[id].energy;
  const bob = grounded ? 0 : Math.sin(frame / 17) * 2 * energy;
  const fur = id === 'knurpsi' ? '#b97844' : id === 'schalinka' ? '#77ad82' : id === 'sisi' ? '#ffffff' : '#fffaf0';
  const angle = arm ?? (pointing ? Math.atan2(target[1] - 115, target[0] - 65) * 180 / Math.PI : 58 + Math.sin(frame / 19) * 7 * energy);
  const gaze = look ?? (pointing ? 7 : Math.sin(frame / 53) * 2);
  // Sisi's larger blue irises have less room to travel than her pupils.
  const pupil = id === 'sisi' ? Math.max(-8, Math.min(4, gaze)) : gaze;
  const iris = Math.max(-5, Math.min(1, pupil));
  const sway = grounded ? 0 : Math.sin(frame / 43) * energy * .8;
  const headTilt = tilt ?? ((pointing ? 3 : -1) + Math.sin(frame / 29) * energy * 1.4);
  const lips = mouth === 'rest' || mouth === 'closed' ? null : speechShapes[mouth];
  const grip = { x: -116, y: 178 };
  const step = walk ? Math.sin(stride ?? frame / 3) : 0;
  const heldArm = (side: number, hand: [number, number], held: React.ReactNode, propAngle: number) => {
    const shoulder = side * 67;
    const elbowX = (shoulder + hand[0]) / 2 + side * 22;
    const elbowY = Math.max(145, (115 + hand[1]) / 2 + 36);
    const d = `M${shoulder} 115Q${elbowX} ${elbowY} ${hand[0]} ${hand[1]}`;
    return <g><path d={d} fill="none" stroke="#334c49" strokeWidth="38" strokeLinecap="round"/><path d={d} fill="none" stroke={fur} strokeWidth="31" strokeLinecap="round"/>
      <g transform={`translate(${hand[0]} ${hand[1]}) rotate(${propAngle})`}>{held}<ellipse rx="17" ry="18" fill={fur}/><path d="M-10-4q10-6 20 0m-20 8q10-6 20 0" fill="none" strokeWidth="2"/></g></g>;
  };

  const leftLimb = leftHand ? !foregroundHands && heldArm(-1, leftHand, leftProp, leftPropAngle) : <g transform={`rotate(${leftArm + (grounded?0:Math.sin(frame / 39) * 1.5)} -70 117)`}>
      <path d={style.prop === 'umbrella' || style.prop === 'fan' ? `M-70 117Q-125 132 ${grip.x} ${grip.y}` : 'M-70 117Q-120 163-94 211'} stroke="#334c49" strokeWidth="38" fill="none" strokeLinecap="round"/>
      <path d={style.prop === 'umbrella' || style.prop === 'fan' ? `M-70 117Q-125 132 ${grip.x} ${grip.y}` : 'M-70 117Q-120 163-94 211'} stroke={fur} strokeWidth="32" fill="none" strokeLinecap="round"/>
      {style.prop === 'umbrella' && <g transform={`translate(${grip.x} ${grip.y})`}>
        <path d="M0-280V30q0 20-17 10" fill="none" stroke="#004f4f" strokeWidth="6"/>
        <path d="M-91-263Q0-385 91-263Q61-281 30-263Q0-281-30-263Q-61-281-91-263" fill="#02aafd"/>
        <path d="M0-324Q-25-303-30-263M0-324Q25-303 30-263" fill="none" stroke="#e8f7f5" strokeWidth="2"/>
        <ellipse cy="0" rx="17" ry="20" fill={fur}/><path d="M-9-8q14-5 19 3m-19 6q14-5 19 3" fill="none" strokeWidth="2"/>
      </g>}
      {leftProp && <g transform={`translate(${grip.x} ${grip.y})`}>{leftProp}</g>}
      {style.prop === 'fan' && <g transform={`translate(${grip.x} ${grip.y}) rotate(${Math.sin(frame/5)*9})`}><path d="M0 0l-36-63q40-24 71 0Z" fill="#fdbf11"/><path d="M0 0v-65m0 65l-20-63m20 63l20-63" stroke="#edac3b" strokeWidth="2"/><ellipse rx="13" ry="15" fill={fur}/></g>}
    </g>;
  const rightLimb = rightHand ? !(foregroundHands || foregroundRightHand) && heldArm(1, rightHand, rightProp, rightPropAngle) : <g transform={`translate(67 115) rotate(${angle})`}>
      <path d="M0 0Q38-12 79 0" fill="none" stroke="#334c49" strokeWidth="38" strokeLinecap="round"/>
      <path d="M0 0Q38-12 79 0" fill="none" stroke={fur} strokeWidth="32" strokeLinecap="round"/>
      <ellipse cx="90" cy="0" rx="21" ry="19" fill={fur}/>
      {rightProp && <g transform="translate(90 0)">{rightProp}</g>}
      {pointing && <path d="M94 0h140" stroke="#40544c" strokeWidth="6" strokeLinecap="round"/>}
    </g>;

  return <g transform={`rotate(${sway} 0 283) translate(0 ${bob})`} stroke="#334c49" strokeWidth="4" strokeLinejoin="round">
    {grounded && <g fill="none" strokeLinecap="round"><path d={`M-46 ${240+crouch*20}Q${-60-crouch*35} ${256-crouch*13} ${-47+step*22} ${283-Math.max(0,step)*12}M46 ${240+crouch*20}Q${60+crouch*35} ${256-crouch*13} ${49-step*22} ${283-Math.max(0,-step)*12}`} stroke={fur} strokeWidth="31"/></g>}
    <ellipse cx={-47+(grounded?step*22:0)} cy={283-(grounded?Math.max(0,step)*12:-step*13)} rx="47" ry="22" fill={fur}/><ellipse cx={49-(grounded?step*22:0)} cy={283-(grounded?Math.max(0,-step)*12:step*13)} rx="47" ry="22" fill={fur}/>
    <g transform={`translate(0 265) scale(1 ${1-crouch*.36}) rotate(${bend}) translate(0 -265)`}>
    {id === 'knurpsi' && <BeaverTail frame={frame}/>}
    {id === 'schalinka' && <g transform={`rotate(${Math.sin(frame / 16) * 5} -65 200)`}><path d="M-65 175Q-190 280-175 150Q-245 325-70 275" fill={fur}/></g>}
    <path d="M-72 87Q-100 158-88 265Q0 299 91 265Q102 170 70 87Z" fill={style.outfit === 'bathing' ? fur : style.outfit === 'swimsuit' ? '#02aafd' : style.outfit === 'raincoat' ? '#f2c85b' : style.outfit === 'scarf' ? '#678fa1' : p.color}/>
    {!layered && leftLimb}
    {!['bathing', 'swimsuit'].includes(outfit) && id === 'sisi' && <><path d="M-72 160Q0 190 78 160M-86 252Q0 275 88 252" stroke="#faf0db" strokeWidth="9" fill="none"/><circle cy="99" r="12" fill="#f3d074"/></>}
    {!['bathing', 'swimsuit'].includes(outfit) && id === 'knurpsi' && <><path d="M-40 100v113h80V100" fill="#5f8892"/><rect x="-27" y="156" width="54" height="43" rx="9" fill="#87b1ba"/></>}
    {!['bathing', 'swimsuit'].includes(outfit) && id === 'schalinka' && <path d="M-26 107L8 147-4 163l34 43-4-44 17-11-30-47" fill="#ffe8ac" stroke="none"/>}
    {!['bathing', 'swimsuit'].includes(outfit) && id === 'haluschka' && <path d="M-52 100Q0 145 56 100L72 147Q0 189-71 147Z" fill="#ded4ea"/>}
    {!layered && rightLimb}
    {style.outfit === 'scarf' && <><path d="M-72 83Q0 120 74 83l-9 29Q0 142-67 113Z" fill="#eaa178"/><path d="M40 114l-5 78 31 6 6-85" fill="#eaa178"/></>}
    <g transform={`rotate(${headTilt} 0 80)`}>
    {id === 'sisi' && <>
      <g transform="rotate(-10 -48 -124)">
        <ellipse cx="-48" cy="-124" rx="28" ry="86" fill={fur}/>
        <ellipse cx="-48" cy="-129" rx="11" ry="60" fill="#e2b9bd" stroke="none"/>
      </g>
      <g transform="rotate(12 45 -125)">
        <ellipse cx="45" cy="-125" rx="28" ry="87" fill={fur}/>
        <ellipse cx="45" cy="-130" rx="11" ry="61" fill="#e2b9bd" stroke="none"/>
      </g>
    </>}
    {id === 'haluschka' && [-1, 1].map(side => <g key={side} transform={`scale(${side} 1) rotate(-20 98 -25)`}>
      <ellipse cx="98" cy="-25" rx="40" ry="22" fill="#d4baa8"/>
      <path d="M110-20Q117-29 126-26" fill="none" stroke="#b48b78" strokeWidth="3" strokeLinecap="round"/>
    </g>)}
    {id === 'knurpsi' ? <BeaverHead fur={fur}/> : <ellipse cy="0" rx={id === 'schalinka' ? 101 : 89} ry="88" fill={fur}/>}
    {id === 'haluschka' && <>
      <path d="M-88-13Q-115-35-87-57Q-89-91-57-90Q-41-121-14-101Q10-126 33-102Q68-110 75-82Q109-75 96-48Q124-21 89-5" fill="#fffaf0" strokeWidth="3.5" strokeLinecap="round"/>
      <path d="M-62-67q-11 13 3 18M-28-86q-12 15 5 18M7-89q-7 16 11 18M53-79q-9 14 6 19" fill="none" stroke="#bdcfc4" strokeWidth="2.5" strokeLinecap="round"/>
    </>}
    {id === 'schalinka' && <>
      <path d="M-73-61L-67-96-41-81-22-110 1-88 26-104 35-82" fill="#b2c783" strokeLinecap="round"/>
      <ellipse cx="27" cy="30" rx="82" ry="46" fill="#a5c89e"/>
      <g fill="#334c49" stroke="none">
        <ellipse cx="39" cy="24" rx="5" ry="4"/>
        <ellipse cx="70" cy="17" rx="4.5" ry="4"/>
      </g>
    </>}
    {blink && id !== 'knurpsi'
      ? <path d="M-51-22q18-10 36 0M17-22q18-10 36 0" fill="none" strokeLinecap="round"/>
      : <g fill="#fff" strokeWidth="3"><ellipse cx="-33" cy="-13" rx="20" ry={blink ? 2 : 26}/><ellipse cx="35" cy="-13" rx="20" ry={blink ? 2 : 26}/></g>}
    {!blink && id === 'sisi' && <g fill="#279bd8" stroke="#176b96" strokeWidth="1.5"><ellipse cx={-31 + iris} cy="-11.5" rx="14" ry="20"/><ellipse cx={37 + iris} cy="-11.5" rx="14" ry="20"/></g>}
    {!blink && <g fill="#283f3d" stroke="none"><ellipse cx={-31 + pupil} cy="-10" rx="9" ry="14"/><ellipse cx={37 + pupil} cy="-10" rx="9" ry="14"/><circle cx={-34 + pupil} cy="-16" r="3" fill="white"/><circle cx={34 + pupil} cy="-16" r="3" fill="white"/></g>}
    <path d={emotion === 'unimpressed' ? 'M-53-46l34 4M18-42l34-4' : emotion === 'surprised' || emotion === 'stunned' ? 'M-53-56q19-15 34 0M18-56q19-15 34 0' : emotion === 'thinking' ? 'M-53-55q19-8 34 0M18-42l34-4' : 'M-53-48q19-8 34 0'} fill="none" strokeLinecap="round"/>
    {id === 'knurpsi' ? <BeaverMuzzle mouth={mouth} emotion={emotion}/> : <>
      {id !== 'schalinka' && <path d="M-11 15C-11 7 11 7 11 15Q11 20 0 26Q-11 20-11 15Z" fill={id === 'sisi' ? '#d9a4af' : '#48534a'}/>}
      <g transform={id === 'schalinka' ? 'translate(12 54)' : 'translate(0 54)'}>
        {lips
          ? <g transform={id === 'schalinka' && lips.ry > 10 ? 'scale(1 .72)' : undefined}>
            <ellipse rx={lips.rx} ry={lips.ry} fill="#654443"/>
            <path d={lips.detail} fill={mouth === 'teeth' ? 'white' : '#d99691'} stroke="none"/>
          </g>
          : <path d={emotion === 'unimpressed' ? 'M-18 5h36' : emotion === 'stunned' ? 'M-12 5q12 2 24 0' : 'M-20-1Q0 12 20-1'} fill="none" strokeLinecap="round"/>}
      </g>
    </>}
    {id === 'sisi' && <path d="M-29-85l-5-25 21 11 14-20 13 20 21-11-5 25Z" fill="#edc86d"/>}
    {style.outfit === 'summer' && id !== 'sisi' && <><ellipse cy="-80" rx="106" ry="13" fill="#ecdca4"/><path d="M-63-84q4-74 65-57 54-16 61 57" fill="#f1e3b5"/></>}
    </g>
    {layered && <>{leftLimb}{rightLimb}</>}
    {(foregroundHands || foregroundRightHand) && rightHand && heldArm(1, rightHand, rightProp, rightPropAngle)}
    {foregroundHands && leftHand && heldArm(-1, leftHand, leftProp, leftPropAngle)}
    </g>
    {ambient === 'snow' && [0, 1, 2, 3].map(i => <g key={i} transform={`translate(${-155+i*95} ${-180+(frame*1.3+i*93)%380}) rotate(${frame/2+i*17})`} stroke="#3098bc" strokeWidth="2.4" strokeLinecap="round"><path d="M-9 0H9M-4.5-8l9 16M-4.5 8l9-16"/><circle r="2" fill="white" strokeWidth="1"/></g>)}
    {ambient === 'wind' && <path d={`M-170 ${-110 + Math.sin(frame / 12) * 9}q60-20 100 0m-80 30h65`} fill="none" stroke="#c2d9d5" strokeWidth="7" strokeLinecap="round"/>}
  </g>;
}
