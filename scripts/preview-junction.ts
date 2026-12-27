// Standalone, silent artwork review. No database, media drive or playout.
import fs from 'node:fs';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { junctionFrame } from '../src/logo.js';
import { Logo } from '../src/intermissions/video/Logo.js';

const dir = 'runtime/design-review/classic';
fs.mkdirSync(dir, { recursive: true });
const font = fs.readFileSync('assets/weather/fonts/Fredoka.ttf').toString('base64');
const motion = Array.from({ length: 67 }, (_, i) => junctionFrame(i / 66));
const corner = motion.map((_, i) => junctionFrame(i / 66, true));
fs.writeFileSync(dir + '/corner.svg', corner[0]!);
const ident = Array.from({ length: 111 }, (_, frame) =>
  renderToStaticMarkup(createElement(Logo, { frame, starts: [0, 35, 54] })));
fs.writeFileSync(dir + '/index.html', `<!doctype html><html lang="en"><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><title>Junction Classic · LKP</title>
<style>@font-face{font-family:Fredoka;src:url(data:font/ttf;base64,${font});font-weight:300 700}
*{box-sizing:border-box}body{margin:0 auto;max-width:1060px;padding:24px;color:#004f4f;background:#f1f5f4;font:18px Fredoka,sans-serif}
header,nav,footer{display:flex;align-items:center;gap:12px;flex-wrap:wrap}header{justify-content:space-between}
h1{font-size:26px;font-weight:550}button{font:inherit;background:white;color:inherit;border:0;border-radius:22px;padding:9px 18px;cursor:pointer}
button[aria-pressed=true],#run{color:white;background:#004f4f}main{background:#fffcf4;aspect-ratio:16/9;display:grid;place-items:center;overflow:hidden;border-radius:16px;margin:12px 0 20px}
svg{display:block;width:100%;height:auto}main[data-mode="0"] svg{width:63%}main[data-mode="2"]{background:linear-gradient(130deg,#1d645a,#42729e 45%,#942245);place-items:start;padding:5%}
main[data-mode="2"] svg{width:6.944%;opacity:.88}input{flex:1;accent-color:#004f4f;min-width:80px}output{font-variant-numeric:tabular-nums}p{font-size:15px}</style>
<header><h1>Junction Classic</h1><nav><button>Train</button><button>Ident</button><button>On screen</button></nav></header>
<main></main><footer><button id="run">Replay</button><input type="range" min="0" aria-label="Frame"><output></output></footer>
<p>Silent design preview · 30 fps · The ident uses sample voice timings. On screen shows the relative size of a 120 px logo at 1080p.</p>
<script>
const motion=${JSON.stringify(motion)}, corner=${JSON.stringify(corner)}, ident=${JSON.stringify(ident)};
const stage=document.querySelector('main'), buttons=[...document.querySelectorAll('nav button')], slider=document.querySelector('input'), run=document.querySelector('#run');
let frames, tick, start, playing=false;
function draw(i){
 stage.innerHTML=frames[i]; slider.value=i;
 document.querySelector('output').textContent=(i/30).toFixed(2)+' s';
}
function pause(){cancelAnimationFrame(tick);playing=false;run.textContent=+slider.value===frames.length-1?'Replay':'Play'}
function step(now){
 const i=Math.max(0,Math.min(frames.length-1,Math.floor((now-start)*.03)));
 draw(i); if(i===frames.length-1)pause();else tick=requestAnimationFrame(step);
}
function play(){
 start=performance.now()-(+slider.value===frames.length-1?0:+slider.value*1000/30);
 playing=true;run.textContent='Pause';tick=requestAnimationFrame(step);
}
function select(i){
 frames=i===1?ident:i===2?corner:motion;stage.dataset.mode=i;slider.max=frames.length-1;
 buttons.forEach((b,j)=>b.setAttribute('aria-pressed',j===i));draw(frames.length-1);pause();
 if(!matchMedia('(prefers-reduced-motion: reduce)').matches)play();
}
buttons.forEach((b,i)=>b.onclick=()=>select(i));slider.oninput=()=>{pause();draw(+slider.value)};
run.onclick=()=>playing?pause():play();select(location.hash==='#ident'?1:location.hash==='#cover'?2:0);
</script></html>`);
