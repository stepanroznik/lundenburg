import { nacht } from './identity.js';

export function Moon({ id = 'ln-moon', phase = 1, color = nacht.colors.gold }: { id?: string; phase?: number; color?: string }) {
  const m = nacht.mark.moon;
  return <g>
    <defs><mask id={id} maskUnits="userSpaceOnUse" x="0" y="0" width={nacht.mark.width} height={nacht.mark.height}>
      <rect width={nacht.mark.width} height={nacht.mark.height} fill="white"/>
      <circle cx={m.cutX + (1 - phase) * 200} cy={m.cutY - (1 - phase) * 150} r={m.cutRadius} fill="black"/>
    </mask></defs>
    <circle cx={m.x} cy={m.y} r={m.radius} fill={color} mask={`url(#${id})`}/>
  </g>;
}

export function NachtMark({ id = 'ln', letters = 1, moon = 1, monochrome = false }: {
  id?: string; letters?: number; moon?: number; monochrome?: boolean;
}) {
  return <g>
    <path d={nacht.mark.letters} fill={nacht.colors.ivory} opacity={letters}/>
    <g opacity={moon}><Moon id={`${id}-cut`} color={monochrome ? nacht.colors.ivory : nacht.colors.gold}/></g>
  </g>;
}

/** Fully transparent, with generous crop-safe bounds. No opaque crescent cutout. */
export function LogoSvg({ monochrome = false }: { monochrome?: boolean }) {
  return <svg xmlns="http://www.w3.org/2000/svg" viewBox={`0 0 ${nacht.mark.width} ${nacht.mark.height}`} width={nacht.mark.width} height={nacht.mark.height} role="img" aria-label={nacht.name}>
    <title>{nacht.name}</title><NachtMark monochrome={monochrome}/>
  </svg>;
}
