import type { Film } from '../model.js';
import { Gift } from '../../characters/ChristmasProps.js';
import { Presents } from './Presents.js';
import { Fireplace } from './FireplaceFilm.js';
import { LetterScene } from './LettersFilm.js';
import { ink } from './Scenery.js';
import { MapFilm } from './MapFilm.js';

export function Star({ x=0, y=0, size=1, rotate=0 }: {x?:number;y?:number;size?:number;rotate?:number}) {
  return <g transform={`translate(${x} ${y}) scale(${size}) rotate(${rotate})`}><path d="M0-28L8-9 29-9 13 5 19 26 0 14-19 26-13 5-29-9-8-9Z" fill="#fdbf11" stroke="#ae9153" strokeWidth="3"/></g>;
}
export function ChristmasRoom({ frame, fireplaceX=1650 }: {frame:number;fireplaceX?:number}) {
  return <><rect width="1920" height="1080" fill="#174f58"/>
    <path d="M0 810H1920V1080H0Z" fill="#c39c79"/><path d="M0 812H1920" stroke="#f6dbad" strokeWidth="18"/>
    <g stroke="#997455" strokeWidth="3" opacity=".5">{[860,940,1030].map(y=><path key={y} d={`M0 ${y}H1920`}/>)}{[150,620,1120,1640].map(x=><path key={x} d={`M${x} 820L${x-150} 1080`}/>)}</g>
    <ellipse cx="975" cy="965" rx="760" ry="80" fill="#934756"/><ellipse cx="975" cy="962" rx="700" ry="54" fill="none" stroke="#e5bd83" strokeWidth="5"/>
    <g transform={`translate(${fireplaceX} 370)`} stroke={ink} strokeWidth="5"><rect x="-236" y="-95" width="472" height="495" rx="15" fill="#d9b594"/>
      <path d="M-155 390V125Q-155-30 0-30T155 125V390Z" fill="#282f35"/><rect x="-260" y="-115" width="520" height="49" rx="9" fill="#f1dbc0"/>
      <path d="M-110 335l213 33m-190 1l190-36" stroke="#8e6247" strokeWidth="30" strokeLinecap="round"/>
      {[0,1,2].map(i=>{const x=-70+i*63,tip=180+Math.sin(frame/(9+i)+i)*17;return <g key={i} stroke="none">
        <path d={`M${x-38} 340C${x-70} 308 ${x-33} 271 ${x-21} 245Q${x-22} 280 ${x+4} 262Q${x+19} 245 ${x+6} ${tip}C${x+72} 260 ${x+58} 314 ${x+30} 340Z`} fill={i===1?'#fdbf11':'#ee792d'}/>
        <path d={`M${x-15} 340Q${x-37} 309 ${x+3} 277Q${x+27} 316 ${x+15} 340Z`} fill="#ffe2a2"/>
      </g>;})}
      <path d="M-190-98Q0-10 192-98" fill="none" stroke="#3c8264" strokeWidth="25"/>{[-150,-75,0,75,150].map((x,i)=><circle key={x} cx={x} cy={-80+Math.cos(i)*8} r="10" fill="#fdbf11" stroke="none"/>)}</g>
    <g transform="translate(315 757)" stroke={ink} strokeWidth="4"><path d="M-24-90H24V57H-24Z" fill="#a77350"/>
      <path d="M0-550L-118-340H-76L-183-180H-124L-235 5H235L124-180H183L76-340H118Z" fill="#347c61"/>
      <path d="M-88-327Q0-265 91-329M-148-163Q0-85 149-164M-207-4Q0 62 205-5" fill="none" stroke="#e2be70" strokeWidth="9"/>
      {Array.from({length:18},(_,i)=>{const y=-430+(i%6)*76,x=Math.sin(i*4.1)*(65+(i%6)*21);return <circle key={i} cx={x} cy={y} r={8+i%3*2} fill={['#fdbf11','#fb6580','#a9e5f5'][i%3]} opacity={.6+.4*Math.sin(frame/23+i)**2} stroke="none"/>;})}<Star y={-550} size={1.3}/>
      <Gift x={-120} y={40} size={1.1}/><Gift x={115} y={40} color="#02aafd"/></g>
    <g transform="translate(790 270)" stroke="#e9d4af" strokeWidth="11"><rect x="-155" y="-145" width="310" height="310" rx="70" fill="#19394e"/><path d="M0-140V165M-150 10H155"/>{[[-90,-90],[76,-55],[-60,95],[100,109]].map(([x,y],i)=><circle key={i} cx={x} cy={y} r="4" fill="#fff4d4" stroke="none"/>)}</g>
  </>;
}
export const sleepFrame=133; // inside the rig's blink window: eyes closed
export function Flames({frame,x,y,s=1}:{frame:number;x:number;y:number;s?:number}) {
  return <g transform={`translate(${x} ${y}) scale(${s})`}>{[0,1,2,3].map(i=>{const dx=-95+i*62,tip=-150-Math.sin(frame/(7+i)+i*2)*26-(i%3===1?40:0);
    return <g key={i}><path d={`M${dx-46} 0C${dx-80} -40 ${dx-40} -90 ${dx-22} ${tip*.55}Q${dx-20} ${tip*.35} ${dx+4} ${tip*.5}Q${dx+20} ${tip*.75} ${dx+6} ${tip}C${dx+80} ${tip*.45} ${dx+62} -30 ${dx+36} 0Z`} fill={i%2?'#fdbf11':'#ee792d'}/>
      <path d={`M${dx-18} 0Q${dx-36} -38 ${dx+3} ${tip*.42}Q${dx+30} -40 ${dx+16} 0Z`} fill="#ffe7a8"/></g>;})}</g>;
}
export function ChristmasScene({film,frame}:{film:Film;frame:number}) {
  switch(film.skit.scene) {
    case 'christmas-presents': return <Presents film={film} frame={frame}/>;
    case 'christmas-fireplace': return <Fireplace film={film} frame={frame}/>;
    case 'christmas-letters': return <LetterScene film={film} frame={frame}/>;
    case 'christmas-map': return <MapFilm film={film} frame={frame}/>;
    default: return null;
  }
}
