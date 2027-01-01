import type { Presenter } from '../model.js';

const ink = '#5f7f78', line = { stroke: ink, strokeWidth: 3, strokeLinejoin: 'round' as const };
const Trees = ({ at, fill = '#9cc48a' }: { at: [number, number, number][]; fill?: string }) => <g fill={fill}>{at.map(([x, y, s]) => <path key={x} d="M-34 0Q-46-26-24-36Q-20-62 4-58Q30-60 30-34Q48-20 34 0Z" transform={`translate(${x} ${y}) scale(${s})`}/>)}</g>;

/** Where each presenter stands. Still and muted, so presenter and map stay in front. */
export function Backdrop({ id }: { id: Presenter }) {
  if (id === 'knurpsi') return <g>{/* Lundenburg castle: the battlemented tower over the arcaded, half-ruined wings. */}
    <path d="M0 640V850H640V600H560V578H534V600H500V578H474V600H200V622H174V600H140V622H114V600H80V640Z" fill="#ecdcbc" {...line}/>
    {[30, 104, 178, 440, 506].map(x => <path key={x} d={`M${x} 820V748Q${x} 716 ${x + 25} 716T${x + 50} 748V820Z`} fill="#c8b48f" {...line}/>)}
    {[42, 116, 190, 452, 518].map(x => <path key={x} d={`M${x} 690v-30q13-16 26 0v30Z`} fill="#a9c9cc" {...line} strokeWidth={2.5}/>)}
    <path d="M572 850V372H562V330H582V350H600V330H620V350H638V330H658V372H648V850Z" fill="#e3cfa8" {...line}/>
    <path d="M572 388H648M572 560H648" fill="none" {...line} strokeWidth={2.5}/>
    {[430, 500, 610].map(y => <path key={y} d={`M598 ${y + 34}v-30q12-18 24 0v30Z`} fill="#8fb4b8" {...line} strokeWidth={2.5}/>)}
    <Trees at={[[20, 850, 1.1], [560, 856, .9], [655, 860, 1]]}/>
  </g>;
  if (id === 'sisi') return <g>{/* The vineyards above Vienna: the city with St Stephen's and the Giant Wheel below. */}
    <path d="M0 640Q160 560 340 612T680 570V860H0Z" fill="#cfe3d3"/>
    <g fill="#dfe3d6" stroke="#9db5ab" strokeWidth="2.5" strokeLinejoin="round">
      {[[0, 640, 44], [44, 622, 36], [80, 646, 50], [430, 640, 42], [472, 622, 34], [618, 628, 50]].map(([x, y, w]) => <path key={x} d={`M${x} 720V${y}h${w}V720Z`}/>)}
      <path d="M130 720V560l12-150 12 150v44h44l14-24 14 24V720Z" fill="#d6cfbb"/><path d="M154 604h72v-22l-14-16h-46l-12 16Z" fill="#b9c77c"/>
      <circle cx="556" cy="600" r="74" fill="none" strokeWidth="5"/>{Array.from({ length: 12 }, (_, i) => { const a = i * Math.PI / 6, x = 556 + Math.cos(a) * 74, y = 600 + Math.sin(a) * 74; return <g key={i}><path d={`M556 600L${x} ${y}`} strokeWidth="1.5"/><rect x={x - 8} y={y - 2} width="16" height="12" rx="2" fill="#e0685f"/></g>; })}
      <path d="M556 600l-32 120m32-120l32 120" fill="none" strokeWidth="5"/>
    </g>
    <path d="M0 738Q190 668 380 716T680 690V1010H0Z" fill="#c3d99f"/>
    <g fill="none" stroke="#86ab62" strokeWidth="9" strokeLinecap="round" strokeDasharray="2 17">{[0, 1, 2, 3, 4].map(i => <path key={i} d={`M-10 ${768 + i * 30}Q190 ${698 + i * 30} 380 ${746 + i * 30}T690 ${720 + i * 30}`}/>)}</g>
  </g>;
  if (id === 'schalinka') return <g>{/* Brno reservoir: wooded hills, Veveří castle and one of the boats. */}
    <path d="M0 620Q110 500 250 572Q400 470 520 560Q610 520 680 570V760H0Z" fill="#a9cba0"/>
    <g fill="#eadfc6" {...line} strokeWidth={2.5}><path d="M520 560V500h34v-38h24v38h56v60Z"/><path d="M516 500l21-26 21 26ZM550 462l16-34 16 34ZM578 500l12-18h36l12 18Z" fill="#c9775b"/></g>
    <Trees at={[[30, 640, 1.2], [110, 620, 1.3], [470, 612, 1.1], [540, 606, 1], [630, 606, 1.2]]} fill="#86b27d"/>
    <path d="M0 640Q330 612 680 640V880H0Z" fill="#9fd3de"/>
    <g stroke="#e4f6f7" strokeWidth="5" strokeLinecap="round"><path d="M30 690h70M130 745h60M480 780h80M590 705h60M30 800h50"/></g>
    <g {...line}><path d="M462 690H640L622 728H480Z" fill="#fffcf4"/><path d="M462 690H640L636 700H467Z" fill="#fb1143" stroke="none"/><path d="M488 690V662H606V690Z" fill="#fffcf4"/><path d="M480 662H616" strokeWidth="6"/>{[500, 528, 556, 584].map(x => <rect key={x} x={x} y="669" width="16" height="13" fill="#a9d9e4" strokeWidth="2"/>)}</g>
    <g {...line} strokeWidth={2.5}><path d="M66 720h62l-10 16H76Z" fill="#fd6f04"/><path d="M96 716V640l34 68ZM90 712V656l-24 54Z" fill="#fffdf6"/></g>
    <path d="M0 850Q200 800 400 846T680 830V1000H0Z" fill="#d6e9ce"/>
  </g>;
  return <g>{/* The meadow as before; Bratislava castle, the SNP bridge and the Danube far away. */}
    <path d="M0 712Q90 640 190 690Q300 730 420 700Q560 640 680 696V850H0Z" fill="#cfe3cf"/>
    <g fill="#f4efe2" stroke="#9db5ab" strokeWidth="2.5" strokeLinejoin="round"><path d="M44 682V622h92v60Z"/><path d="M34 682v-76h18v76ZM128 682v-76h18v76Z"/><path d="M44 622l10-16h72l10 16ZM31 606l12-20 12 20ZM125 606l12-20 12 20Z" fill="#cf8468"/>{[62, 84, 106].map(x => <rect key={x} x={x} y="642" width="9" height="13" fill="#a9c9cc" strokeWidth="1.5"/>)}</g>
    <path d="M0 742Q340 722 680 748V778Q340 756 0 772Z" fill="#9fd3de"/>
    <g fill="none" stroke="#9db5ab" strokeWidth="4"><path d="M450 738H680"/><path d="M606 740l-16-88m32 88l-16-88M598 662L470 738M598 662L540 738" strokeWidth="2.5"/><ellipse cx="598" cy="648" rx="26" ry="8" fill="#e9efe9" strokeWidth="2.5"/></g>
    <path d="M0 774Q170 748 340 784T680 766V860H0Z" fill="#d6e9ce"/>
  </g>;
}
