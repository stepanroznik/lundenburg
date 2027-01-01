import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { SpeechCache } from '../weather/speech.js';
import { loadWeatherConfig } from '../weather/config.js';
import type { SpeechAtom as Atom } from '../weather/speech.js';
import { catalogue, validateCatalogue } from './catalogue.js';
import { identFrame, identSync, identVoiceStarts } from './ident-timing.js';
import type { Film, Skit } from './model.js';

export async function prepareFilm(skit: Skit, mode: 'tts' | 'cache' | 'silent' = 'cache'): Promise<Film> {
  validateCatalogue([skit]);
  const fps = 30;
  const cues: Film['cues'] = [];
  let cursor = Math.round((skit.lead ?? .5) * fps);
  // Silent skits never construct a speech provider and cannot spend TTS credits.
  if (skit.kind !== 'silent') {
    const cache = new SpeechCache(loadWeatherConfig(), mode);
    for (const [i, l] of skit.lines.entries()) {
      const atom: Atom = { id: `${skit.id}-${i}`, presenter: l.speaker, language: l.language, text: l.text, purpose: 'reaction', period: 'current' };
      let asset = await cache.get(atom, l.direction);
      // The ident is a quick exchange: discard TTS padding and modestly tighten delivery.
      if (skit.kind === 'ident' && asset.audio) {
        const voiced = asset.cues.filter(c => c.value !== 'rest');
        const first = Math.max(0, (voiced[0]?.start ?? 0) - .045);
        const last = Math.min(asset.duration, (voiced.at(-1)?.end ?? asset.duration) + .075);
        const speed = 1.12;
        const audio = `intermissions/ident/${asset.key}-tight-v1.wav`;
        const file = path.join('runtime/weather/public', audio);
        fs.mkdirSync(path.dirname(file), {recursive:true});
        if (!fs.existsSync(file)) execFileSync('ffmpeg', ['-v','error','-nostdin','-i',path.join('runtime/weather/public',asset.audio),'-af',`atrim=start=${first}:end=${last},asetpts=PTS-STARTPTS,atempo=${speed}`,'-ar','48000','-ac','2',file]);
        const duration = Number(execFileSync('ffprobe',['-v','error','-show_entries','format=duration','-of','csv=p=0',file],{encoding:'utf8'}).trim());
        asset = {...asset, key: `${asset.key}-tight-v1`, audio, duration,
          cues: asset.cues.filter(c=>c.end>first&&c.start<last).map(c=>({...c,start:Math.max(0,c.start-first)/speed,end:Math.min(last-first,c.end-first)/speed}))};
      }
      let text = l.text;
      if (l.cutAfter) ({ asset, text } = cutRecording(asset, l.text, l.cutAfter));
      const frames = Math.ceil(asset.duration * fps);
      const from = skit.kind === 'ident' && identVoiceStarts[i] !== undefined ? identFrame(identVoiceStarts[i]!, fps) : cursor;
      cues.push({ ...l, text, from, frames, asset });
      cursor += frames + Math.round((l.pauseAfter ?? .2) * fps);
      console.log(`${skit.id} ${i + 1}/${skit.lines.length}: ${asset.duration.toFixed(2)}s ${l.speaker}`);
    }
  }
  const logoFrom = skit.kind === 'ident' ? identFrame(identSync.duration, fps) - 30 : skit.kind === 'silent' ? Math.round((skit.seconds! - 1) * fps) : cursor + Math.round((skit.tail ?? .6) * fps);
  const durationInFrames = skit.kind === 'ident' ? logoFrom + 30 : logoFrom + (skit.logoSeconds ? skit.logoSeconds * 30 : skit.fact ? 90 : 30);
  return { skit, fps, cues, logoFrom, durationInFrames, sfx: `intermissions/sfx/${skit.id}.wav`, preview: skit.kind !== 'silent' && mode === 'silent' };
}

/** Shorten a cached take so it ends on `phrase`; the full recording is kept and nothing is re-recorded. */
function cutRecording(asset: Film['cues'][number]['asset'], text: string, phrase: string) {
  const at = text.indexOf(phrase);
  if (at < 0) throw new Error(`cutAfter phrase not in line: ${phrase}`);
  const kept = text.slice(0, at + phrase.length);
  if (!asset.audio) return { asset: { ...asset, duration: asset.duration * kept.length / text.length }, text: kept };
  const alignmentFile = path.join('runtime/weather/public', path.dirname(asset.audio), 'alignment.json');
  const a = JSON.parse(fs.readFileSync(alignmentFile, 'utf8')) as { characters: string[]; character_end_times_seconds: number[] };
  const fold = (s: string) => s.toLocaleLowerCase().normalize('NFD').replace(/\p{M}/gu, '');
  const spoken = fold(a.characters.join('')), word = fold(phrase).replace(/[.,!?;:\s]+$/, '');
  const index = spoken.indexOf(word);
  if (index < 0) throw new Error(`cutAfter phrase not found in the recording: ${phrase}`);
  const end = Math.min(asset.duration, a.character_end_times_seconds[index + word.length - 1]! + .2);
  const audio = asset.audio.replace(/speech\.wav$/, `cut-${cacheSafe(phrase)}-v1.wav`);
  const file = path.join('runtime/weather/public', audio);
  if (!fs.existsSync(file)) execFileSync('ffmpeg', ['-v','error','-nostdin','-i',path.join('runtime/weather/public',asset.audio),'-af',`atrim=end=${end},afade=t=out:st=${Math.max(0, end - .1)}:d=0.1`,'-ar','48000','-ac','2',file]);
  return { asset: { ...asset, key: `${asset.key}-cut`, audio, duration: end, cues: asset.cues.filter(c => c.start < end).map(c => ({ ...c, end: Math.min(c.end, end) })) }, text: kept };
}
const cacheSafe = (s: string) => s.normalize('NFD').replace(/[^a-zA-Z0-9]+/g, '-').replace(/^-|-$/g, '').toLowerCase();

export const manifestRoot = 'runtime/intermissions/manifests';
export async function prepareSet(ids: string[], mode: 'tts' | 'cache' | 'silent') {
  validateCatalogue();
  const selected = ids.length ? catalogue.filter(s => ids.includes(s.id)) : catalogue;
  if (ids.some(id => !catalogue.some(s => s.id === id))) throw new Error('Unknown skit id');
  fs.mkdirSync(manifestRoot, { recursive: true });
  for (const skit of selected) {
    const film = await prepareFilm(skit, mode);
    const file = path.join(manifestRoot, `${skit.id}${film.preview ? '.preview' : ''}.json`);
    fs.writeFileSync(file, JSON.stringify(film, null, 2));
    console.log(`Prepared ${file}: ${(film.durationInFrames / film.fps).toFixed(2)}s`);
  }
}
