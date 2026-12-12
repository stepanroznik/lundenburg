import type { MediaItem, SubtitleTrack } from '../types.js';
import type { Candidate, Subscription } from './model.js';
import { fetchSubtitleText, type SubtitleBudget } from './subtitle-network.js';
export type { SubtitleBudget } from './subtitle-network.js';
export interface SubdlMatch { language:string; id:string; url:string; releaseName:string; fps?:number }
import path from 'node:path';
import { isCatalogueMovie } from '../catalogue.js';
import { normalize } from './model.js';
import { normalizeLanguage } from '../util.js';
const language=(value:unknown):string|undefined=>({english:'en',german:'de',czech:'cs',slovak:'sk'}[String(value).toLowerCase()]??normalizeLanguage(String(value)));
export function matchSubdl(data:Record<string,any>,item:MediaItem,c:Candidate,s:Subscription|undefined):SubdlMatch[] {
  const match=data.match;
  const movie = isCatalogueMovie(item);
  if(data.status!==true||!match||match.engine!=='local'||match.confidence!=='high'||match.degraded||match.full_season||match.type!==(movie?'movie':'tv'))return [];
  if(!movie&&(c.season===undefined||c.episode===undefined||Number(match.season)!==c.season||Number(match.episode)!==c.episode))return [];
  const result=Array.isArray(data.results)?data.results[0]:undefined;
  const ids=item.externalIds??{};
  const hasId=Boolean(ids.imdb||ids.tmdb);
  const idMatch=Boolean((ids.imdb&&String(result?.imdb_id)===ids.imdb)||(ids.tmdb&&String(result?.tmdb_id)===ids.tmdb));
  if(hasId&&!idMatch)return [];
  const names=[item.showTitle,s?.title,...(s?.aliases??[])].filter((n):n is string=>Boolean(n)).map(normalize);
  if(!hasId&&(movie||!names.includes(normalize(String(match.title??'')))))return [];
  const tracks:SubdlMatch[]=[];
  for(const row of Array.isArray(data.subtitles)?data.subtitles:[]){
    const lang=language(row.language??row.lang);
    if(!lang||!['de','cs','en','sk'].includes(lang)||item.subtitles.some(t=>t.language===lang && t.syncStatus!=='failed')||Number(row.match_score)<.8||!Number.isFinite(Number(row.match_score)))continue;
    if(row.season!==undefined&&Number(row.season)!==c.season)continue;
    if(row.episode!==undefined&&Number(row.episode)!==c.episode)continue;
    const id=String(row.n_id??row.nId??'');
    const release=String(row.release_name??'');
    if(!release||row.full_season||Number(row.file_count)>1||Array.isArray(row.unpack_files)&&row.unpack_files.length>1)continue;
    const releaseDuration = Number(row.duration_ms);
    if (releaseDuration > 0 && Math.abs(releaseDuration - item.durationMs) > 1500) continue;
    let url:string;
    if(/^[a-zA-Z0-9_-]+$/.test(id))url=`https://api.subdl.com/api/v2/subtitles/${encodeURIComponent(id)}/download?format=file`;
    else{
      try{const raw=new URL(String(row.url??''),'https://dl.subdl.com');
        // Accept raw per-file links only. Never guess a file inside a ZIP pack.
        if(raw.protocol!=='https:'||raw.hostname!=='dl.subdl.com'||!/^\/subtitle\/[a-zA-Z0-9_-]+\/[a-zA-Z0-9_-]+$/.test(raw.pathname)||raw.search)continue;
        url=raw.toString();
      }catch{continue;}
    }
    const fps=Number(row.fps);
    const stream=(item.technical.streams as Array<{codec_type?:string;avg_frame_rate?:string}>|undefined)?.find(v=>v.codec_type==='video');
    const fraction=stream?.avg_frame_rate?.split('/').map(Number),mediaFps=fraction?.[0]&&fraction?.[1]?fraction[0]/fraction[1]:undefined;
    if(fps>0&&mediaFps&&Math.abs(fps-mediaFps)>.05)continue;
    tracks.push({language:lang,id:id||url,url,releaseName:release,...(fps>0?{fps}:{})});
  }
  return tracks;
}
export async function searchSubdl(item:MediaItem,c:Candidate,s:Subscription|undefined,key:string,guard:()=>void,budget:SubtitleBudget):Promise<SubdlMatch[]>{
  const missing = ['de','cs','en','sk'].filter(lang=>!item.subtitles.some(t=>t.language===lang && t.syncStatus!=='failed'));
  const movie = isCatalogueMovie(item);
  if((movie ? !item.externalIds?.imdb && !item.externalIds?.tmdb : c.season===undefined || c.episode===undefined) ||
      c.language==='neutral'||!missing.length)return [];
  const provenance=item.technical.acquisition as {originalFilename?:string}|undefined;
  const incoming=c.sourceUrl.startsWith('incoming:')?path.basename(c.sourceUrl.slice('incoming:'.length)):undefined;
  const stored=provenance?.originalFilename??incoming??path.basename(item.mediaPath);
  const filename=movie || /\bS\d+E\d+\b|\b\d+x\d+\b/i.test(stored)
    ? stored : `${item.showTitle}.S${String(c.season).padStart(2,'0')}E${String(c.episode).padStart(2,'0')} - ${c.title}.mp4`;
  const url=new URL('https://api.subdl.com/api/v2/files/search');
  url.search=new URLSearchParams({filename,engine:'local',episode_scope:'exact',type:movie?'movie':'tv',languages:missing.join(','),subs_per_page:'10'}).toString();
  guard();
  if(!budget('search','subdl'))return [];
  const result=JSON.parse(await fetchSubtitleText(url.toString(),guard,{headers:{Authorization:`Bearer ${key}`,'User-Agent':'LKP v1.0'}}));
  return matchSubdl(result,item,c,s);
}
export async function downloadSubdl(match:SubdlMatch,key:string,guard:()=>void):Promise<string>{
  const url=new URL(match.url),headers=url.hostname==='api.subdl.com'?{Authorization:`Bearer ${key}`,'User-Agent':'LKP v1.0'}:{};
  let result=await fetchSubtitleText(url.toString(),guard,{headers});
  if(result.trim().startsWith('{')){
    const data=JSON.parse(result),raw=data.url??data.link??data.download_url;
    const link=new URL(String(raw));
    if(link.protocol!=='https:'||link.hostname!=='dl.subdl.com'||link.pathname.endsWith('.zip'))throw new Error('No exact subtitle file available');
    result=await fetchSubtitleText(link.toString(),guard);
  }
  return result;
}
export function subdlTrack(match:SubdlMatch,output:string):SubtitleTrack {
  return {language:match.language,kind:'downloaded',path:output,codec:'srt',provider:'subdl',providerId:match.id,releaseName:match.releaseName,...(match.fps?{sourceFps:match.fps}:{}),syncStatus:'unknown'};
}
