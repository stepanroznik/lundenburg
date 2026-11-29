import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { catalogue } from './catalogue.js';
import { readFilms, outputRoot } from './render.js';
import { isCurrentRender, filmRevision } from './revision.js';
import type { PublishedLibrary, RotationClip } from './rotation.js';
import { loadConfig } from '../config.js';
import { assertMediaStorage } from '../media-storage.js';

export interface MediaProbe {
  format: { duration?: string };
  streams: Array<{ codec_type: string; codec_name?: string; width?: number; height?: number; r_frame_rate?: string; channels?: number; sample_rate?: string }>;
}
export type Prober = (mediaPath: string) => MediaProbe;
const ffprobe: Prober = mediaPath => JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-show_streams', '-show_format', '-of', 'json', mediaPath], { encoding: 'utf8' }));

/** Duration of a published master, after checking the full-HD rotation profile. */
export function masterDurationMs(mediaPath: string, probe: Prober = ffprobe): number {
  const result = probe(mediaPath);
  const video = result.streams.find(s => s.codec_type === 'video'), audio = result.streams.find(s => s.codec_type === 'audio');
  const duration = Number(result.format.duration);
  if (!video || video.width !== 1920 || video.height !== 1080 || video.r_frame_rate !== '30/1' || video.codec_name !== 'h264' ||
    !audio || audio.codec_name !== 'aac' || audio.channels !== 2 || Number(audio.sample_rate) !== 48000 || !Number.isFinite(duration) || duration <= 0)
    throw new Error(`Invalid final media profile: ${mediaPath}`);
  return Math.round(duration * 1000);
}

/**
 * Published durations drive schedule planning, and playout cuts a film at its
 * planned end. Clips carried over from an earlier publication are therefore
 * re-measured from their current masters instead of trusting stored metadata
 * (a re-render without republication once left four films with stale lengths).
 */
export function remeasureClips(clips: RotationClip[], probe: Prober = ffprobe): RotationClip[] {
  return clips.map(clip => ({ ...clip, durationMs: masterDurationMs(clip.mediaPath, probe) }));
}

function writePublication(clips: RotationClip[], hash: ReturnType<typeof createHash>): string {
  clips.sort((a,b)=>a.id.localeCompare(b.id));
  hash.update(JSON.stringify(clips));
  const output=path.join(outputRoot,'published.json');
  const manifest:PublishedLibrary={version:1,revision:hash.digest('hex'),clips};
  fs.writeFileSync(`${output}.tmp`,JSON.stringify(manifest,null,2));fs.renameSync(`${output}.tmp`,output);
  return output;
}

function readPublication(): PublishedLibrary {
  const previous=JSON.parse(fs.readFileSync(path.join(outputRoot,'published.json'),'utf8')) as PublishedLibrary;
  if(previous.version!==1 || !Array.isArray(previous.clips))throw new Error('Invalid existing publication');
  return previous;
}

/** Re-measure every published master in place; renders and texts are unchanged. */
export function refreshPublication(): { changed: Array<{ id: string; fromMs: number; toMs: number }>; output: string } {
  assertMediaStorage(loadConfig());
  const previous=readPublication();
  const clips=remeasureClips(previous.clips);
  const changed=clips.flatMap((clip,i)=>clip.durationMs===previous.clips[i]!.durationMs?[]:[{id:clip.id,fromMs:previous.clips[i]!.durationMs,toMs:clip.durationMs}]);
  const output=writePublication(clips,createHash('sha256').update(previous.revision).update('remeasured'));
  return { changed, output };
}

export function publishLibrary(ids: string[] = []) {
  assertMediaStorage(loadConfig());
  const films=readFilms(ids);
  if(!ids.length && films.length!==catalogue.length)throw new Error('The full set must be prepared before publication');
  const clips:RotationClip[]=[];
  const hash=createHash('sha256');
  for(const film of films){
    if(film.preview||!isCurrentRender(film,outputRoot))throw new Error(`Final render missing or outdated: ${film.skit.id}. Run intermissions:render first.`);
    const mediaPath=path.join(outputRoot,'videos',`${film.skit.id}.mp4`);
    const durationMs=masterDurationMs(mediaPath);
    if(Math.abs(durationMs-film.durationInFrames/30*1000)>150)throw new Error(`Invalid final media profile: ${film.skit.id}`);
    clips.push({id:film.skit.id,title:film.skit.title,kind:film.skit.kind,...(film.skit.season?{season:film.skit.season}:{}),mediaPath,durationMs,languages:film.skit.kind==='silent'?['zxx']:[...new Set(film.skit.lines.map(l=>l.language))],...(film.skit.availability?{availability:film.skit.availability}:{}),synopsis:film.skit.synopsis});
    hash.update(filmRevision(film));
  }
  if(ids.length && fs.existsSync(path.join(outputRoot,'published.json')))
    clips.push(...remeasureClips(readPublication().clips.filter(c=>!ids.includes(c.id))));
  const output=writePublication(clips,hash);
  console.log(`Published ${clips.length} validated clips: ${output}`);
}
