// Paths, counters and joins of the approved 01 initial and 3B lettering.
const art={
  "initial": [
    "M164.18 127.6C227 195.33 319 254 415.15 292.55C507 329.4 602 349.56 667.45 332.9C745.6 313 800.6 264.5 811.64 204.7C820.7 155.55 801.4 105.6 761.85 78.35C712.5 44.35 640.7 48.55 563.6 93.65",
    "M563.6 93.65C493.7 134.54 445.8 206 415.15 292.55C377.5 398.85 367.8 536.7 387.38 659.94C394 701.61 396.55 738.6 395.1 772.22C389.65 898.59 342.5 964.02 239.26 988.15C156.4 1007.51 82.27 964.4 60.68 894.48",
    "M60.68 894.48C43.2 837.86 68 773.65 151.7 740.95C238.3 707.12 310.69 727.4 395.1 772.22C520.39 838.74 664.3 968.44 875.46 876.1"
  ],
  "masks": {
    "north": "M-200 -200H1500V1500H-200ZM345.2 164.49C360.4 173.57 376.14 182.18 392.21 190.21C409.97 199.09 428.13 207.26 446.41 214.58C465.96 222.42 485.5 229.37 504.49 235.15C523.48 240.94 541.91 245.57 559.1 248.85C560.91 249.19 562.71 249.52 564.5 249.84C557.01 260.79 549.84 273.1 543.14 286.7C536.42 300.34 530.17 315.26 524.5 331.27C520.11 343.65 516.08 356.96 512.51 371C509.41 383.15 506.65 395.85 504.27 408.95C488.02 405.2 471.76 400.8 455.51 395.85C431.48 388.53 407.51 379.99 383.87 370.51C361.3 361.46 338.98 351.43 317.11 340.5C306.36 335.12 295.72 329.54 285.21 323.74C286.01 320.39 286.84 317.05 287.69 313.71C292.88 293.34 298.89 273.34 305.81 253.82C314.23 230.03 323.9 206.74 335.05 184.13C338.3 177.52 341.69 170.97 345.2 164.49Z",
    "south": "M-200 -200H1500V1500H-200ZM442.41 934.08C451.38 916.48 458.45 897.83 463.86 878.53C472.86 846.4 477.45 812.33 479.02 775.84C479.46 765.71 479.59 755.45 479.43 745.04C479.26 734.62 478.81 724.06 478.07 713.33C477.41 703.72 476.52 693.98 475.41 684.08C466.97 679.26 458.35 674.46 449.5 669.76C426.01 657.3 402.04 645.76 376.73 635.96C351.63 626.24 325.15 618.23 297.06 613.31C297.67 620.15 298.35 626.98 299.11 633.78C300.58 646.98 302.35 660.1 304.42 673.12C305.9 682.46 307.14 691.43 308.15 700.05C309.15 708.67 309.92 716.93 310.46 724.86C311.01 732.79 311.33 740.39 311.45 747.67C311.56 754.95 311.47 761.92 311.18 768.6C310.03 795.3 306.68 816.79 302.08 833.23C299.93 840.91 297.55 847.45 295.01 853.11C308.45 858.44 323.7 865.65 340.7 874.67C357.38 883.53 376.71 895.03 398.21 907.92C412.03 916.2 426.74 925.05 442.41 934.08Z",
    "d-cut": "M-3500 -3500H12000V4500H-3500ZM519.66 241.18L517.64 254.34L515.7 267.34L513.85 280.19L512.08 292.89L510.38 305.47L508.75 317.92L507.18 330.28L505.66 342.54L504.18 354.73L502.74 366.85L501.33 378.92L499.95 390.95L498.58 402.95L497.22 414.93L495.87 426.91L494.51 438.89L493.15 450.89L491.76 462.91L490.35 474.98L488.91 487.08L487.43 499.25L485.9 511.48L484.31 523.78L482.67 536.17L480.96 548.65L479.17 561.23L477.3 573.92L475.34 586.72L473.28 599.65L471.11 612.71L468.84 625.9L466.45 639.24L463.93 652.74L461.27 666.39L458.48 680.22L455.55 694.21L238.45 647.79L241.04 635.45L243.5 623.26L245.84 611.21L248.07 599.27L250.2 587.45L252.22 575.71L254.15 564.05L256 552.46L257.76 540.93L259.46 529.43L261.09 517.95L262.66 506.49L264.18 495.04L265.66 483.57L267.1 472.07L268.5 460.55L269.88 448.97L271.24 437.34L272.59 425.63L273.93 413.85L275.28 401.98L276.63 390L278 377.92L279.39 365.72L280.81 353.38L282.26 340.92L283.76 328.3L285.31 315.53L286.91 302.6L288.58 289.49L290.32 276.21L292.14 262.74L294.04 249.07L296.04 235.2L298.14 221.12L300.34 206.82Z",
    "d-loop": "M-3500 -3500H12000V4500H-3500ZM519.66 241.18L517.64 254.34L515.7 267.34L513.85 280.19L512.08 292.89L510.38 305.47L508.75 317.92L507.18 330.28L505.66 342.54L504.18 354.73L502.74 366.85L501.33 378.92L499.95 390.95L498.58 402.95L497.22 414.93L495.87 426.91L494.51 438.89L493.15 450.89L491.76 462.91L490.35 474.98L488.91 487.08L487.43 499.25L485.9 511.48L484.31 523.78L482.67 536.17L480.96 548.65L479.17 561.23L477.3 573.92L475.34 586.72L473.28 599.65L471.11 612.71L468.84 625.9L466.45 639.24L463.93 652.74L461.27 666.39L458.48 680.22L455.55 694.21L238.45 647.79L241.04 635.45L243.5 623.26L245.84 611.21L248.07 599.27L250.2 587.45L252.22 575.71L254.15 564.05L256 552.46L257.76 540.93L259.46 529.43L261.09 517.95L262.66 506.49L264.18 495.04L265.66 483.57L267.1 472.07L268.5 460.55L269.88 448.97L271.24 437.34L272.59 425.63L273.93 413.85L275.28 401.98L276.63 390L278 377.92L279.39 365.72L280.81 353.38L282.26 340.92L283.76 328.3L285.31 315.53L286.91 302.6L288.58 289.49L290.32 276.21L292.14 262.74L294.04 249.07L296.04 235.2L298.14 221.12L300.34 206.82Z",
    "b-cut": "M-3500 -3500H12000V4500H-3500ZM296.77 539.84L296.32 537.79L295.94 536.56L295.72 536.01L295.71 535.99L295.93 536.31L296.34 536.81L296.84 537.32L297.31 537.7L297.59 537.89L297.5 537.85L296.89 537.59L295.63 537.17L293.59 536.69L290.7 536.26L286.92 535.98L282.23 535.97L276.62 536.36L270.12 537.23L262.76 538.69L254.57 540.82L245.59 543.7L235.89 547.38L225.5 551.94L214.48 557.42L202.87 563.87L190.72 571.33L178.07 579.84L164.98 589.44L151.48 600.16L137.62 612.03L123.43 625.09L108.96 639.35L94.25 654.84L79.33 671.59L64.24 689.63L49.01 708.98L-129.01 573.02L-109.71 548.5L-90.25 525.24L-70.65 503.23L-50.91 482.45L-31.07 462.89L-11.12 444.54L8.92 427.38L29.05 411.4L49.24 396.6L69.5 382.96L89.82 370.49L110.19 359.18L130.61 349.03L151.08 340.06L171.59 332.27L192.15 325.69L212.75 320.35L233.38 316.27L254.03 313.5L274.68 312.1L295.31 312.14L315.85 313.67L336.23 316.79L356.37 321.57L376.13 328.07L395.36 336.35L413.85 346.42L431.4 358.27L447.8 371.82L462.83 386.95L476.31 403.49L488.09 421.25L498.1 440L506.28 459.53L512.64 479.64L517.23 500.16Z",
    "descender": "M-3500 -3500H12000V4500H-3500ZM83.53 1423.71L59.29 1427.97L35.45 1430.67L11.99 1431.8L-11.08 1431.28L-33.73 1429.07L-55.89 1425.1L-77.49 1419.31L-98.37 1411.65L-118.35 1402.09L-137.25 1390.67L-154.82 1377.47L-170.85 1362.6L-185.14 1346.26L-197.55 1328.68L-207.95 1310.09L-216.29 1290.76L-222.58 1270.91L-226.83 1250.77L-229.1 1230.52L-229.47 1210.31L-227.99 1190.29L-224.75 1170.56L-219.8 1151.23L-213.22 1132.39L-205.05 1114.12L-195.35 1096.51L-184.18 1079.64L-171.57 1063.6L-157.6 1048.48L-142.31 1034.36L-125.78 1021.33L-108.07 1009.46L-89.27 998.81L-69.44 989.46L-48.67 981.45L-27.04 974.83L-27.1 974.85L-0.74 968.9L25.32 965.17L50.88 963.42L75.82 963.38L100.05 964.8L123.56 967.42L146.36 971.03L168.48 975.4L189.95 980.37L210.81 985.76L231.09 991.43L250.82 997.25L270.02 1003.07L288.68 1008.8L306.81 1014.31L324.39 1019.5L341.39 1024.28L357.8 1028.56L373.56 1032.27L388.64 1035.33L402.99 1037.71L416.59 1039.37L429.41 1040.29L441.47 1040.49L452.79 1039.98L463.48 1038.76L473.66 1036.83L483.53 1034.16L493.29 1030.65L503.18 1026.15L513.4 1020.44L524.11 1013.28L535.42 1004.38L547.36 993.47L559.93 980.29L573.09 964.61L748.91 1103.39L726.93 1129.58L704.09 1153.51L680.37 1175.16L655.77 1194.51L630.35 1211.49L604.24 1226.06L577.62 1238.17L550.69 1247.85L523.72 1255.17L496.92 1260.25L470.5 1263.28L444.61 1264.47L419.36 1264.07L394.81 1262.31L370.97 1259.41L347.86 1255.59L325.44 1251.04L303.7 1245.94L282.61 1240.43L262.15 1234.68L242.31 1228.82L223.07 1222.97L204.44 1217.26L186.44 1211.79L169.07 1206.68L152.39 1202.01L136.42 1197.88L121.23 1194.36L106.85 1191.51L93.34 1189.37L80.76 1187.96L69.12 1187.28L58.42 1187.29L48.6 1187.96L39.55 1189.25L31.1 1191.15L31.04 1191.17L24.39 1193.2L18.63 1195.42L13.7 1197.74L9.52 1200.11L6.01 1202.46L3.11 1204.75L0.74 1206.93L-1.16 1208.98L-2.64 1210.86L-3.75 1212.54L-4.55 1213.99L-5.08 1215.17L-5.39 1216.06L-5.53 1216.62L-5.57 1216.82L-5.56 1216.66L-5.57 1216.12L-5.67 1215.23L-5.92 1214.02L-6.39 1212.57L-7.08 1210.96L-7.99 1209.33L-9.06 1207.8L-10.19 1206.51L-11.2 1205.56L-11.91 1205.02L-12.08 1204.91L-11.5 1205.18L-9.94 1205.74L-7.23 1206.45L-3.24 1207.16L2.15 1207.67L8.99 1207.82L17.33 1207.41L27.15 1206.28L38.47 1204.29Z"
  },
  "letters": [
    {
      "x": 1041,
      "y": 54,
      "line": [
        "M65 403 C3 619 -69 890 105 864 C245 843 366 562 405 403 ",
        "M405 403 C346 632 276 930 456 852"
      ]
    },
    {
      "x": 1729,
      "y": 54,
      "line": [
        "M53 412 C46 528 5 738 -29 853 ",
        "M-29 853 C25 662 182 359 325 406 C465 452 231 895 443 862"
      ]
    },
    {
      "x": 2446,
      "y": 54,
      "line": [
        "M372 468 C257 295 6 439 -7 695",
        "M-7 695 C-19 938 289 946 372 516",
        "M380 493 C638 317 760 145 641 44 C546 -36 433 52 410 224",
        "M410 224 C384 390 381 512 347 671 C309 849 406 919 553 817"
      ]
    },
    {
      "x": 3177,
      "y": 54,
      "line": [
        "M-3 675 C230 688 490 406 313 358 C169 319 -22 504 -3 675 C7 829 126 897 267 853"
      ]
    },
    {
      "x": 3699,
      "y": 54,
      "line": [
        "M53 412 C46 528 5 738 -29 853 ",
        "M-29 853 C25 662 182 359 325 406 C465 452 231 895 443 862"
      ]
    },
    {
      "x": 4402,
      "y": 54,
      "line": [
        "M-12 605 C236 421 413 193 323 61 C222 -87 90 77 54 264 C32 378 10 485 -12 605",
        "M-12 605 C-87 1014 302 872 391 661 C503 395 193 337 -12 605"
      ]
    },
    {
      "x": 5081,
      "y": 54,
      "line": [
        "M65 403 C3 619 -69 890 105 864 C245 843 366 562 405 403 ",
        "M405 403 C346 632 276 930 456 852",
        "M456 852 C532 819 592 723 640 646"
      ]
    },
    {
      "x": 5767,
      "y": 54,
      "line": [
        "M-46 646 C51 491 58 328 125 378 C232 458 346 324 294 474 C205 731 168 919 356 853"
      ]
    },
    {
      "x": 6327,
      "y": 54,
      "line": [
        "M382 497 C294 296 49 406 0 655 C-47 894 176 975 369 548",
        "M401 398 C329 829 360 1252 61 1314",
        "M61 1314 C-158 1359 -173 1130 2 1083 C210 1027 451 1300 661 1034"
      ]
    }
  ]
};
// Timeline in seconds. A single event, independent of the player's loop.
const openAt=.70, readAt=3.55, closeAt=6.55, homeAt=8.65, duration=9.30;
const clamp=t=>Math.max(0,Math.min(1,t));
const mix=(a,b,t)=>a+(b-a)*t;
const ease=t=>t*t*(3-2*t);
function travel(t){
  // Short acceleration ramps with steady handwriting between them.
  const r=.18;
  return t<r?t*t/(2*r*(1-r)):t>1-r?1-(1-t)**2/(2*r*(1-r)):(t-r/2)/(1-r);
}
function position(t){
  return travel(clamp(Math.min((t-openAt)/(readAt-openAt),(homeAt-t)/(homeAt-closeAt))));
}
const palette=['004f4f','02aafd','79c718','fdbf11','fd6f04','fb1143']
  .map(c=>c.match(/../g).map(h=>parseInt(h,16)));
function rgb(t){
  let q=5*clamp(t),i=Math.min(4,Math.floor(q));
  return 'rgb('+palette[i].map((v,j)=>Math.round(mix(v,palette[i+1][j],q-i))).join(',')+')';
}
// The approved 3B gradient starts just before the bottom crossing.
function ink(t){
  if(t<=.122)return 0;
  if(t<.144){let x=(t-.122)/.022;return .141*x*(1.2-.2*x)}
  if(t<.151)return .141+(t-.144)*5;
  if(t<.198)return .176+(t-.151)*(.022/.047);
  return t;
}
export function createPen(){
const clips=Object.fromEntries(Object.entries(art.masks).map(([k,d])=>[k,new Path2D(d)]));
const strokes=[];
function iSpacing(d){
  if(d.startsWith('M-46 '))return 2.8;
  return 8;
}
// Only open a crossover once the overlying stroke reaches it.
// Truncate each side of the original cutout at the travelling nib.
function crossing(id,front){
  const window={'d-cut':[.365,.374],'d-loop':[.365,.374],'b-cut':[.608,.657],descender:[.941,1]}[id];
  if(!window||front>=window[1])return clips[id];
  if(front<=window[0])return null;
  const [outside,strip]=art.masks[id].split('ZM');
  const xy=strip.slice(0,-1).split('L').map(p=>p.split(' ').map(Number));
  const mid=xy.length/2, z=(front-window[0])/(window[1]-window[0]);
  const n=Math.min(mid,1+Math.ceil((mid-1)*z));
  const pts=id==='b-cut'?xy.slice(mid-n,mid+n):xy.slice(0,n).concat(xy.slice(-n));
  return new Path2D(outside+'ZM'+pts.map(p=>p.join(' ')).join('L')+'Z');
}
function pen(x,y,d,a,b,opts={}){
  const axis=document.createElementNS('http://www.w3.org/2000/svg','path');
  axis.setAttribute('d',d);
  let length=axis.getTotalLength(),count=Math.ceil(length/(iSpacing(d)));
  const points=[];
  for(let i=0;i<=count;i++){
    const u=i/count,s=u*length,pt=axis.getPointAtLength(s);
    const A=axis.getPointAtLength(Math.max(0,s-.8)),B=axis.getPointAtLength(Math.min(length,s+.8));
    let dx=B.x-A.x,dy=B.y-A.y,n=Math.hypot(dx,dy);
    points.push({x:pt.x,y:pt.y,tx:dx/n,ty:dy/n,w:mix(81,opts.endWidth??81,ease(u))});
  }
  strokes.push({x,y,a,b,points,length,begin:a,finish:b,...opts});
}
const lBreaks=[0,.041,.103,.144];
art.initial.forEach((d,i)=>pen(0,0,d,lBreaks[i],lBreaks[i+1],{initial:true,cut:[['north','south'],['south'],[]][i]}));
let total=0;
for(const s of strokes){s.offset=total;total+=s.length}
pen(0,0,'M875.46 876.1 C968 835.6 1017 739 1072 587',.144,.151,{endWidth:74,finish:.166});
const joins=['M456 852 C562 805 650 692 727 494','M443 862 C554 845 644 713 718 600',
 'M553 817 C642 755 700 676 744 593','M267 853 C382 817 496 685 554 571',
 'M443 862 C554 845 644 713 718 600','M343 747 C460 825 592 794 691 610',null,
 'M356 853 C438 824 517 713 575 602'];
const stops=[[.151,.198,.221],[.23,.245,.296],[.305,.318,.341,.359,.381],[.392,.46],
 [.472,.484,.544],[.556,.608,.657],[.67,.716,.738,.756],[.756,.819],[.834,.89,.941,1]];
// A connector meets the next pen stroke partway down. Grow both ways from
// that junction so that a new letter never floats ahead of the nib.
art.letters.forEach(({x,y,line},i)=>{
  const P=stops[i];
  const draw=(j,opts={})=>pen(x,y,line[j],P[j],P[j+1],opts);
  switch('undenburg'[i]){
    case 'u':
      draw(0,{fork:i===0?.19:.16,begin:i===0?.165:.669});draw(1);
      if(i===6)draw(2);break;
    case 'n':
      draw(0,{fork:i===1?.06:.33});draw(1);break;
    case 'd':
      draw(0,{reverse:true,finish:.338,cut:['d-cut']});
      draw(1,{begin:.305});draw(2,{cut:['d-loop'],finish:.365});draw(3,{begin:.365});break;
    case 'b':
      draw(0,{reverse:true,cut:['b-cut']});
      for(const d of ['M-12 605 C-87 1014 302 872 391 661','M-12 605 C193 337 503 395 391 661'])
        pen(x,y,d,P[1],P[2]);break;
    case 'g':
      draw(0,{fork:.45,finish:.882});
      draw(1,{fork:.082,begin:.882,cut:['descender']});draw(2);break;
    default:draw(0);
  }
  if(joins[i])pen(x,y,joins[i],P.at(-1),stops[i+1][0],{endWidth:61});
});
function sample(s,v){
  const p=s.points,k=v*(p.length-1),i=Math.min(p.length-2,Math.floor(k)),u=k-i;
  const A=p[i],B=p[i+1];
  return {x:mix(A.x,B.x,u),y:mix(A.y,B.y,u),tx:mix(A.tx,B.tx,u),ty:mix(A.ty,B.ty,u),w:mix(A.w,B.w,u)};
}
function paint(ctx,seconds,placed=false){
  const W=ctx.canvas.width,H=ctx.canvas.height,scale=placed?.29:W/7380;
  if(!placed)ctx.clearRect(0,0,W,H);
  ctx.save();if(!placed){ctx.scale(scale,scale);ctx.translate(154,116);}
  const z=position(seconds),front=mix(.144,1,z),tail=(1-z)**4;
  const edge=mix(.141,1,tail);
  const spread=z>0?(1-edge)/(ink(front)-.141):0;
  for(const s of strokes){
    const t=s.initial?1:clamp((front-s.begin)/(s.finish-s.begin));
    if(!t)continue;
    let lo=s.reverse?1-t:0,hi=s.reverse?1:t;
    if(s.fork){
      lo=Math.max(0,s.fork-t*(1-s.fork));hi=mix(s.fork,1,t);
    }
    const color=u=>{
      const target=ink(mix(s.a,s.b,u));
      return rgb(s.initial?mix(target,(s.offset+u*s.length)/total,tail):edge+spread*(target-.141));
    };
    ctx.save();ctx.translate(s.x,s.y);
    for(const id of s.cut||[]){
      const mask=crossing(id,front);
      if(mask)ctx.clip(mask,'evenodd');
    }
    const N=s.points.length-1;
    const A=sample(s,lo),B=sample(s,hi);
    function cap(pt,c,r){
      ctx.beginPath();ctx.arc(pt.x,pt.y,r,0,Math.PI*2);ctx.fillStyle=c;ctx.fill();
    }
    // A round nib comes up to pressure over its first few millimetres.
    const pressure=s.initial?1:Math.min(1,.75+t*s.length/180);
    if(s.a===0||s.a>.144)cap(A,color(lo),A.w*pressure);
    if(s.b>=.144)cap(B,color(hi),B.w*pressure);
    let p=A,left=color(lo);
    for(let i=Math.floor(lo*N);i<Math.ceil(hi*N);i++){
      const end=Math.min((i+1)/N,hi),q=end===hi?B:s.points[i+1],right=color(end);
      if(s.initial&&i===0&&s.a>0) {
        const seam=strokes[strokes.indexOf(s)-1].points.at(-1);
        p={...A,tx:seam.tx,ty:seam.ty};
      }
      if(left===right)ctx.fillStyle=left;
      else {
        const g=ctx.createLinearGradient(p.x,p.y,q.x,q.y);
        g.addColorStop(0,left);g.addColorStop(1,right);ctx.fillStyle=g;
      }
      // Overlap adjacent cross sections slightly for clean subpixel edges.
      const k=1.35/scale;
      ctx.beginPath();
      ctx.moveTo(p.x-p.ty*p.w-p.tx*k,p.y+p.tx*p.w-p.ty*k);
      ctx.lineTo(q.x-q.ty*q.w+q.tx*k,q.y+q.tx*q.w+q.ty*k);
      ctx.lineTo(q.x+q.ty*q.w+q.tx*k,q.y-q.tx*q.w+q.ty*k);
      ctx.lineTo(p.x+p.ty*p.w-p.tx*k,p.y-p.tx*p.w-p.ty*k);
      ctx.closePath();ctx.fill();
      left=right;p=q;
    }
    ctx.restore();
  }
  ctx.restore();
}

return {paint,position,openAt,readAt,clamp,mix,ease};
}
