import { brandColors } from './brand.js';
import { markStart, ribbonStrands, ribbonWidth } from './ribbon.js';

const stripe = ribbonWidth / 5;

/** `edge` is the surface colour behind the ribbon; it separates the crossings. */
export function RibbonL({ from = markStart, to = 1, edge = '#fffcf4', edgeWidth = 13 }: {
  from?: number; to?: number; edge?: string; edgeWidth?: number;
}) {
  return <g fill="none" strokeLinejoin="round">
    {ribbonStrands(from, to).map((strand, i) => <g key={i}>
      <path d={strand.edge} stroke={edge} strokeWidth={ribbonWidth + edgeWidth * 2}/>
      {strand.stripes.map(s => <path key={s.color} d={s.d} stroke={s.color} strokeWidth={stripe + 1}/>)}
    </g>)}
  </g>;
}

/** The on-air bug and channel icon: opaque badge, transparent corners. */
export function ChannelIcon() {
  return <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1200 1200" width="1200" height="1200" role="img" aria-label="Lundenburg Kids Premium">
    <title>Lundenburg Kids Premium</title>
    <rect width="1200" height="1200" rx="330" fill={brandColors[5]}/>
    <g transform="translate(125 130) scale(.99)"><RibbonL edge={brandColors[5]}/></g>
  </svg>;
}
