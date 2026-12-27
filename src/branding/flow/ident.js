import { createPen } from './pen.js';
// 6F. The paths are in the same coordinate system as assets/logo/lkp-premium.svg.
const {kids,star,premium,gap,fold,face}={
  "kids": [
    [
      293,
      1643,
      -8,
      "M0 -352 C10 -135 -6 109 1 338 M369 -292 Q248 -137 12 35 M157 -65 Q242 113 348 305"
    ],
    [
      949,
      1650,
      5,
      "M0 -98 Q-7 125 8 341"
    ],
    [
      1524,
      1622,
      3,
      "M240 -400 C229 -100 231 115 207 340 M222 91 C236 -227 -229 -193 -234 111 C-239 428 199 433 222 91Z"
    ],
    [
      2195,
      1627,
      -8,
      "M173 -120 C90 -183 -163 -190 -174 -43 C-186 120 222 11 187 215 C163 353 -87 383 -201 292"
    ]
  ],
  "star": "M0 -123 Q16 -125 25 -103 L49 -52 107 -42 Q141 -37 115 -7 L73 34 82 92 Q87 126 55 111 L0 84 -55 111 Q-88 128 -82 92 L-73 34 -115 -7 Q-141 -37 -107 -42 L-49 -52 -25 -103 Q-16 -125 0 -123Z",
  "premium": [
    [
      2988.5,
      1463.5912041522492,
      -3.0470834898441335,
      -172.5,
      "M0 432 V0 H196 C401 0 401 244 196 244 H0"
    ],
    [
      3586.5,
      1441.6576401384084,
      -1.1528971571613107,
      -172.5,
      "M0 432 V0 H196 C401 0 401 243 196 243 H0 M184 243 L353 432"
    ],
    [
      4162.5,
      1439.25,
      0.6740368979838924,
      -150.5,
      "M301 0 H0 V432 H301 M0 216 H248"
    ],
    [
      4789.5,
      1457.5089342560555,
      2.6610500935321757,
      -223.5,
      "M0 432 V0 L222 257 L447 0 V432"
    ],
    [
      5266,
      1485.9406505190311,
      4.167100429398171,
      0,
      "M0 0 V432"
    ],
    [
      5696.5,
      1522.4363252595156,
      5.522876823438818,
      -177.5,
      "M0 0 V251 C0 503 355 503 355 251 V0"
    ],
    [
      6350.5,
      1597.5128096885815,
      7.570228012430959,
      -223.5,
      "M0 432 V0 L222 257 L447 0 V432"
    ]
  ],
  "gap": [
    "M6728 452 C6656 883 6687 1306 6388 1368",
    "M6388 1368 C6169 1413 6154 1184 6329 1137 C6537 1081 6778 1354 6988 1088"
  ],
  "fold": "M7041 1877 C7042 1618 6827 1463 6491 1345 L6722 831 C7002 835 7152 900 7126 1075Z",
  "face": "M2290 1275 C3722 1016 5239 1261 6440 1370 C6885 1395 7102 1253 7126 1075 L7041 1877 C7001 2185 6768 2282 6298 2245 C4900 2154 3322 1993 2415 2173 C2278 2199 2217 2145 2222 2026 L2228 1375 Q2229 1295 2290 1275Z"
};
export function createIdent(canvas,master){
const {paint,position,openAt,readAt,clamp,mix,ease}=createPen();
const ctx=canvas.getContext('2d');
const layer=document.createElement('canvas');layer.width=1920;layer.height=1080;
const paper=layer.getContext('2d');
const image=new Image();image.src=master;
const rad=Math.PI/180,inkColor='#004f4f',S=.228;
const stage=(c,zoom=S)=>{c.translate(960,540);c.scale(zoom,zoom);c.translate(-3580,-1132)};
const ramp=(t,a,b)=>clamp((t-a)/(b-a)),smooth=(t,a,b)=>ease(ramp(t,a,b));
const bell=(t,a,b)=>Math.exp(-((t-a)**2)/(b*b));
const hop=(t,a,b)=>Math.sin(Math.PI*ramp(t,a,b));
const out=t=>1-(1-t)**3;
const p2=s=>new Path2D(s);
function stroke(c,d,w=162){
 c.lineWidth=w;c.lineCap='round';c.lineJoin='round';c.stroke(p2(d));
}
function brush(c,x,y,u,v,stops){
 const g=c.createLinearGradient(x,y,u,v);for(const [f,col] of stops)g.addColorStop(f,col);return g;
}
function write(t){
 // Use the pen's own progress for both axes. No separate camera or scale curves.
 const sec=mix(openAt,readAt,ramp(t,.095,1.22));
 const progress=position(sec);
 ctx.save();
 ctx.translate(960,540);
 ctx.scale(S,S);
 ctx.translate(-mix(470,3580,progress),-mix(517,1132,progress));
 paint(ctx,sec,true);ctx.restore();
}
function kidsBeat(t){
 ctx.save();stage(ctx);ctx.strokeStyle=inkColor;
 const impact=bell(t,1.627,.045)-.33*bell(t,1.71,.045);
 const tap=bell(t,2.447,.05)-.4*bell(t,2.53,.042);
 kids.forEach(([x,y,a,d],i)=>{
  let u=ramp(t,1.14+.077*i,1.38+.077*i);
  if(u===0)return;
  const enter=out(u),land=1.38+.077*i;
  const press=bell(t,land,.051)*.135-.057*bell(t,land+.086,.052);
  const height=enter*(1-press-(i===1?.183*impact:0));
  const width=enter*(1+.58*press+(i===1?.098*impact:0));
  const foot=[399,402,420,399][i];
  ctx.save();
  ctx.translate(x-(i===3?58*tap:0),y+foot+185*(1-enter)-105*hop(u,.06,1)**2);
  ctx.scale(width,height);ctx.translate(0,-foot);
  ctx.rotate((a+[12,-17,13,16][i]*(1-u)+(i===3?-6*tap:0))*rad);
  stroke(ctx,d);ctx.restore();
 });
 // The little star leaves the L, tumbles once, then compresses the i on contact.
 const z=ramp(t,1.183,1.627);
 if(z>0){
  const u=smooth(t,1.183,1.627);

  const bounce=85*hop(t,1.627,1.793)+24*hop(t,1.793,1.91);
  const toss=ramp(t,1.183,1.38),skip=ramp(t,1.38,1.627);
  const x=mix(212,637,toss)+354.62*skip+13*hop(t,1.627,1.793);
  const y=mix(873,1271,toss*toss)+skip*49-140*4*skip*(1-skip)-bounce+88*impact-60*smooth(t,1.63,1.695);
  const k=1.18*smooth(t,1.183,1.38);
  ctx.save();ctx.translate(x,y);
  ctx.rotate((-11+303*(u-1)+13*hop(t,1.627,1.793))*rad);
  ctx.scale(k*(1+.09*impact),k*(1-.09*impact));
  ctx.fillStyle=brush(ctx,-88,-122,25,118,[[0,'#ffd52a'],[1,'#ffac00']]);
  ctx.fill(p2(star));stroke(ctx,star,31);ctx.restore();
 }
 ctx.restore();
}
const tones=[[0,'#fdbf11'],[.075,'#f3c408'],[.205,'#9bba10'],[.375,'#3aaa3b'],[.57,'#009989'],[.765,'#0086c7'],[1,'#00517c']];
// Lay out all seven cutouts once, using the paths and rotations from the final SVG.
const lettering=document.createElement('canvas');
lettering.width=5100;lettering.height=1600;
{
 const c=lettering.getContext('2d');
 c.translate(-2100,-850);
 for(const [x,y,deg,dx,d] of premium){
  c.save();c.translate(x,y);c.rotate(deg*rad);c.translate(dx,0);
  stroke(c,d);c.restore();
 }
}
// Tabulate the two long edges of the ribbon. A letter keeps its distance from
// the moving yellow tip and its fractional height between those edges.
function edges(path){
 const p=path.match(/-?[\d.]+/g).map(Number);
 function curve(indices){
  const values=[];
  for(const [a,b,c,d] of indices){
   for(let i=0;i<=120;i++){
    const u=i/120,v=1-u;
    const at=k=>v*v*v*p[2*a+k]+3*u*v*v*p[2*b+k]+3*u*u*v*p[2*c+k]+u*u*u*p[2*d+k];
    const x=at(0);
    if(!values.length||x>values[values.length-1][0])values.push([x,at(1)]);
   }
  }
  let j=0;
  return x=>{
    while(j<values.length-2&&values[j+1][0]<x)j++;
    const [xa,ya]=values[j],[xb,yb]=values[j+1];
    return mix(ya,yb,clamp((x-xa)/(xb-xa)));
  };
 }
 return [curve([[0,1,2,3],[3,4,5,6]]),curve([[13,12,11,10],[10,9,8,7]])];
}
function printOnBand(c,path,band,left,a,bend){
 const m=c.getTransform();
 if(m.a<.0001)return;
 const [top,bottom]=edges(path),[top0,bottom0]=edges(face);
 const stretch=.78+.22*a+40*bend/4860;
 c.save();c.clip(band);c.resetTransform();c.globalCompositeOperation='destination-out';
 // Feed the lettering around the blue fold. Only the part currently turning
 // the corner foreshortens. The rest of the word travels at full weight.
 const start=Math.floor(m.e+left*m.a),end=Math.ceil(m.e+6950*m.a);
 const u=x=>{
   const z=clamp((x-6230)/720);
   return 2225+(x-left+(1-a)*545*z**3)/stretch;
 };
 for(let i=start;i<end;i++){
  const x=(i+.5-m.e)/m.a;
  const orig=u(x);
  if(orig<2690||orig>6750)continue;
  const upper=top(x),lower=bottom(x);
  // Guide the lettering underneath the g's loop as it comes off the roll.
  const tuck=bell(x,6370,356)*(1-smooth(a,.85,1));
  const y=upper+Math.max(0,1470-upper)*tuck*.75,h=lower-y;
  const ys=top0(orig),hs=bottom0(orig)-ys;
  c.globalAlpha=1-smooth(x,6770,6945);
  const x1=u(x-.5/m.a),x2=u(x+.5/m.a);
  c.drawImage(lettering,x1-2100,ys-850,x2-x1,hs,i,y*m.d+m.f,1,h*m.d);
 }
 c.restore();
}

function unfold(t){
 if(t<1.735)return;
 const c=paper;c.clearRect(0,0,1920,1080);c.save();stage(c);
 const lip=smooth(t,1.745,2.025);
 c.save();c.translate(6800,1100);c.scale(lip,lip);c.translate(-6800,-1100);
 c.fillStyle=brush(c,6491,1668,7094,986,[[0,'#002d4f'],[1,'#014b62']]);c.fill(p2(fold));
 const u=ramp(t,1.835,2.46),a=ease(u),speed=4*u*(1-u),bend=hop(t,2.46,2.66);
 if(lip>0){
  // The right-hand fold is attached to the g. The loose end describes an arc,
  // then sends a diminishing ripple back along the strip as it meets the s.
  const left=6610-4385*a-40*bend;
  const drop=smooth(t,1.923,2.16);
  const anchor=7085;
  const tip=(1-drop)*158+speed*144*Math.cos(Math.PI*1.95*u)-52*bend;
  let index=0,prevX=0;
  let path=face.replace(/-?[\d.]+/g,n=>{
   const value=+n;
   if(index++%2===0){
    prevX=value;
    return value>=6940?value:mix(7130-(7130-value)*.107,value,a)-40*bend*clamp((6960-value)/4700);
   }
   const f=clamp((7085-prevX)/4750);
   const roll=value+f*(1-drop)*60;
   const wave=180*speed*Math.sin(f*5.4-5.8*u)*Math.sin(f*Math.PI);
   return roll+tip*f+wave+55*bend*Math.sin(2*Math.PI*f);
  });
  const band=p2(path);
  c.save();
  c.fillStyle=brush(c,left,1625,anchor,1795,tones);c.fill(band);
  if(speed>.005){
    c.clip(band);
    c.globalAlpha=speed*.36;
    c.fillStyle=brush(c,left,0,left+680,0,[[0,'#a45204'],[.13,'#fff8bc'],[.29,'#ffe67a'],[.57,'rgba(100,77,0,.4)'],[1,'rgba(82,53,0,0)']]);
    c.fillRect(left-300,200,1040,2700);
  }
  c.restore();
  printOnBand(c,path,band,left,a,bend);
 }
 c.restore();c.globalCompositeOperation='destination-out';c.strokeStyle='#000';
 gap.forEach(d=>stroke(c,d,226));
 const [x,y,aS,d]=kids[3];c.save();c.translate(x,y);c.rotate(aS*rad);
 stroke(c,d,248);c.restore();
 c.fillStyle='#000';c.fillRect(2155,1515,140,345);
 c.restore();ctx.drawImage(layer,0,0);
}
function seek(t){
 ctx.save();ctx.fillStyle='#fffdf7';ctx.fillRect(0,0,1920,1080);
 if(t<2.83){
   unfold(t);write(t);kidsBeat(t);
 }
 if(t>=2.69){
  ctx.save();ctx.globalAlpha=smooth(t,2.69,2.83);
  // Blend only the small rasterisation differences. The hold uses the approved SVG.
  paper.save();paper.fillStyle='#fffdf7';paper.fillRect(0,0,1920,1080);stage(paper);
  paper.drawImage(image,-120,-108,7400,2480);paper.restore();ctx.drawImage(layer,0,0);
  ctx.restore();
 }
 ctx.restore();
}
return {seek,ready:image.decode()};
}
