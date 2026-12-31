import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import type { Film } from './model.js';
import { identVoiceStarts } from './ident-timing.js';
import { writeIdentMusic } from './ident-music.js';
import { christmasMapBeats, parcelStarts, presentsBeats as pb } from './christmas-timing.js';

export const publicRoot = path.resolve('runtime/weather/public');
export type Effect = { at: number; duration: number; frequency: number; level: number; noise?: number; bend?: number; texture?: 'water'|'leaves'|'wind'|'snow'|'rubber'|'soil'|'wood'|'fire' };

export function effectsFor(f: Film): Effect[] {
  const effects: Effect[] = [];
  const tone = (at: number, frequency = 450, duration = .16, level = .085, noise = 0, bend = -.6) => effects.push({ at, frequency, duration, level, noise, bend });
  const splash = (at: number, duration = .6, level = .07) => tone(at, 1500, duration, level, .9, -.8);
  const foley = (texture: NonNullable<Effect['texture']>, at: number, duration: number, level: number, frequency=220) => effects.push({at,duration,level,frequency,texture});
  const cue = (i: number) => (f.cues[i]?.from ?? 0) / 30;
  switch (f.skit.scene) {
    case 'christmas-presents':
      parcelStarts.forEach((t,i)=>{foley('snow',t+.1,.12,.03);foley('snow',t+.35,.12,.03);foley('wind',t+1.5,.14,.03,260);tone(t+pb.landAfter,520+i*120,.16,.05,0,.8);});
      tone(parcelStarts[3]+pb.landAfter,1100,.12,.035,0,.6); foley('wood',pb.buckle+.05,.35,.06,90);
      for(const at of pb.tries){for(let i=0;i<5;i++)foley('wind',at+.45+i*.11,.09,.04,170);foley('snow',at+1.1,.3,.12);tone(at+1.1,90,.25,.06,0,-.4);}
      tone(pb.catch,700,.18,.03,0,.5); foley('wood',pb.placed,.08,.035,320);
      foley('wind',pb.launch,.25,.06,200); tone(pb.launch,420,.12,.07,0,2.5); foley('snow',pb.launch,.4,.1);
      foley('wind',pb.dive+.3,.9,.05,140); tone(pb.grab,880,.14,.03,0,.4); foley('wind',pb.rise+.1,.9,.05,180); break;
    case 'christmas-fireplace': {
      // Soft crackle with rare pops, and a quiet original music-box tune.
      foley('fire',0,f.logoFrom/30,.03,85);
      for(const at of [2.1,6.9,11.6,16.8])foley('wood',at,.06,.014,420);
      const box=[1047,1319,1568,1319,1397,1175,988,1047,1175,1319,1047,784,880,988,1047];
      box.forEach((hz,i)=>tone(.6+i*.68,hz,.55,.014,0,0));
      box.forEach((hz,i)=>tone(11.2+i*.62,hz,.6,.011,0,0)); // once more, softer, into the quiet ending
      break;
    }
    case 'christmas-letters': tone(cue(10),880,1,.025,0,0);break;
    case 'christmas-map': {
      const beats=christmasMapBeats(f);
      // The slide projector: a clunk for every slide, and for switching it on and off.
      for(const {at} of beats.slides)foley('wood',at-.04,.07,.05,120);
      foley('wood',beats.projectorOff-.04,.07,.05,110);
      for(const at of beats.taps)foley('wood',at,.08,.03,300);
      tone(beats.treats+.25,620,.32,.03,0,0);tone(beats.treats+.45,760,.32,.03,0,0);tone(beats.treats+.65,900,.32,.03,0,0);
      tone(beats.starTurns,370,.25,.025,0,-.4);break;
    }
    case 'ident': break; // Composed music instead of effects: see ident-music.ts.
    case 'soap': splash(.3, f.logoFrom/30-.5, .025); break;
    case 'dam': foley('wood',.5,.12,.06,180); foley('wood',cue(f.cues.length-3)+.8,.14,.07,160); break;
    case 'biscuits': tone(cue(2)+.4,590,.12,.035); tone(cue(5)+.8,780,.15,.035); break;
    case 'puddles': foley('soil',.7,.12,.045); foley('soil',1.2,.12,.04); foley('water',3.05,.8,.16,870); foley('water',3.92,.2,.075,1800); foley('water',4.57,.5,.09,1250); break;
    case 'flowers': foley('soil',2.15,.45,.08); foley('wood',3.65,.08,.025,330); foley('water',4.7,1.45,.04,2300); foley('wood',7.2,.1,.035,280); break;
    case 'pool': foley('water',.5,8.5,.025,680); for(let i=0;i<8;i++)foley('water',1.2+i*.8,.26,.045,600+i%3*190); break;
    case 'beachball': foley('rubber',1.25,.2,.08,145); foley('rubber',2.85,.25,.06,185); foley('rubber',5.3,.18,.07,210); foley('rubber',6.9,.22,.065,130); break;
    case 'leaves': foley('leaves',.4,2,.055); foley('leaves',3.65,1.25,.16); foley('leaves',5.7,1.1,.075); break;
    case 'kite': foley('wind',.4,8.9,.04,95); foley('soil',.8,.1,.035); foley('soil',1.3,.1,.035); foley('wood',3.8,.14,.035,370); foley('leaves',5.4,.6,.028); break;
    case 'snowballs': foley('wind',1.5,.24,.025,130); foley('snow',2.6,.3,.14); foley('snow',4,.7,.13); break;
    case 'snowman': foley('snow',1.1,.35,.06); foley('snow',2.8,.3,.09); foley('snow',3.6,.24,.045); foley('snow',5,.25,.07); foley('snow',6.15,.14,.035); foley('snow',9.1,.3,.05); break;
  }
  return effects;
}

// Original procedural Foley. Silent clips use no network, voice, or speech cache.
export function writeEffects(film: Film, effects = effectsFor(film)): string {
  if (film.skit.kind === 'ident') return writeIdentMusic(path.join(publicRoot, film.sfx), film.durationInFrames / film.fps);
  return writeEffectTrack(film.skit.id, film.durationInFrames / film.fps, path.join(publicRoot, film.sfx), effects);
}

/** Shared original synthesis for programme Foley and station audio signatures. */
export function writeEffectTrack(id: string, durationSeconds: number, output: string, effects: Effect[]): string {
  const rate = 48000, samples = Math.ceil(durationSeconds * rate);
  const buffer = Buffer.alloc(44 + samples * 4);
  buffer.write('RIFF'); buffer.writeUInt32LE(buffer.length - 8, 4); buffer.write('WAVEfmt ', 8);
  buffer.writeUInt32LE(16,16); buffer.writeUInt16LE(1,20); buffer.writeUInt16LE(2,22);
  buffer.writeUInt32LE(rate,24); buffer.writeUInt32LE(rate*4,28); buffer.writeUInt16LE(4,32); buffer.writeUInt16LE(16,34);
  buffer.write('data',36); buffer.writeUInt32LE(samples*4,40);
  let seed = [...id].reduce((n,c)=>Math.imul(n,31)+c.charCodeAt(0),12877)>>>0;
  let previous = 0, low = 0, lastNoise = 0;
  for (let i = 0; i < samples; i++) {
    const t = i / rate;
    seed = (Math.imul(seed,1664525)+1013904223) >>> 0;
    const noise = seed/2147483648-1;
    previous = previous*.65 + noise*.35;
    low = low*.994 + noise*.006;
    const high=noise-lastNoise; lastNoise=noise;
    let value = 0;
    for (const e of effects) {
      const dt = t-e.at;
      if (dt < 0 || dt >= e.duration) continue;
      const p = dt/e.duration;
      const envelope = Math.min(1,dt*80) * (e.duration>1 ? Math.min(1,(e.duration-dt)*8) : Math.exp(-p*4)*(1-p));
      const phase = 2*Math.PI*e.frequency*(dt+(e.bend??0)*dt*dt/(2*e.duration));
      let wave=((1-(e.noise??0))*Math.sin(phase)+(e.noise??0)*previous);
      if(e.texture==='water') wave=previous*.9+Math.sin(phase*(1+.09*Math.sin(dt*43)))*.2*(.5+.5*Math.sin(dt*67))**8;
      if(e.texture==='leaves') wave=high*.34*(.18+.82*Math.abs(Math.sin(dt*37)*Math.sin(dt*91)))+previous*.12;
      if(e.texture==='wind') wave=low*5*(.55+.35*Math.sin(dt*2.6)+.1*Math.sin(dt*7));
      if(e.texture==='snow') wave=previous*.8*Math.exp(-p*2)+high*.13*(.5+.5*Math.sin(dt*143));
      if(e.texture==='rubber') wave=Math.sin(2*Math.PI*e.frequency*(dt-.27*dt*dt/e.duration))*.8+previous*.08;
      if(e.texture==='soil') wave=previous*.6+high*.12*(Math.sin(dt*97)>.6?1:0);
      if(e.texture==='fire') wave=previous*.22+high*.06+high*(noise>.996?1.8:0);
      if(e.texture==='wood') wave=Math.sin(phase)*.6+Math.sin(phase*2.73)*.18+high*.12*Math.exp(-dt*40);
      value += wave*e.level*envelope;
    }
    const sample = Math.round(Math.max(-.5,Math.min(.5,value))*32767);
    buffer.writeInt16LE(sample,44+i*4); buffer.writeInt16LE(sample,46+i*4);
  }
  fs.mkdirSync(path.dirname(output),{recursive:true}); fs.writeFileSync(output,buffer);
  return output;
}

export function mixAudio(film: Film, effects?: Effect[]): string {
  const sfx = writeEffects(film, effects);
  const output = path.join(publicRoot, `intermissions/audio/${film.skit.id}${film.preview?'.preview':''}.wav`);
  fs.mkdirSync(path.dirname(output),{recursive:true});
  const args = ['-v','error','-nostdin','-y','-i',sfx];
  const filters: string[] = [];
  let index = 1;
  for (const cue of film.cues) {
    if (!cue.asset.audio) continue;
    const file = path.join(publicRoot,cue.asset.audio);
    if (!fs.existsSync(file)) throw new Error(`Missing speech asset: ${file}`);
    args.push('-i',file);
    const start = film.skit.kind === 'ident' && identVoiceStarts[index-1] !== undefined ? identVoiceStarts[index-1]! : cue.from/film.fps;
    filters.push(`[${index}:a]adelay=${Math.round(start*1000)}:all=1[a${index}]`);
    index++;
  }
  filters.push(`[0:a]${Array.from({length:index-1},(_,i)=>`[a${i+1}]`).join('')}amix=inputs=${index}:normalize=0:duration=first,alimiter=limit=0.79:level=false:latency=true[out]`);
  args.push('-filter_complex',filters.join(';'),'-map','[out]','-ar','48000','-ac','2','-c:a','pcm_s16le',output);
  execFileSync('ffmpeg',args,{timeout:120000,stdio:'pipe'});
  return output;
}
