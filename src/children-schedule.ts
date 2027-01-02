import { bumperFor } from './advertising/rotation.js';
import { defaultIntermission, rotationClipAt } from './intermissions/rotation.js';
import fs from 'node:fs';
import { DateTime } from 'luxon';
import type { RotationRecord } from './channel-schedule.js';
import type { AppConfig, MediaItem, ScheduleEntry, PlayoutSegment } from './types.js';
import { ageEligible, childrenPolicy, daypart } from './children-policy.js';
import { eligibleFor } from './channels.js';
import { readRotationLibrary, type RotationClip } from './intermissions/rotation.js';
import type { AdBumper } from './editorial.js';
import type { AdAsset } from './types.js';
import { programmeEligible, programmeOrder } from './acquisition/programming.js';
import { isCatalogueMovie } from './catalogue.js';
import { stableId } from './util.js';
import { childrenState, type ChildrenState } from './children-state.js';
import { adAvailableAt } from './advertising/availability.js';
import { retainedTimeline, sourceWindow, type TimelineCut } from './sponsor-timeline.js';

export interface ChildrenFillers { clips: RotationClip[]; ads: AdAsset[]; bumpers: AdBumper[]; state?: ChildrenState; history?: RotationRecord[];
  /** Plan as if no show came before, where a break straight after the weather leaves time that nothing fills. */
  noBreakAfterWeather?: boolean }
interface Source { media: MediaItem; fromMs: number; toMs: number; part?: number; parts?: number }
const partsRevisions=new WeakMap<object,Map<string,string>>();
// Scheduling uses a compressed logical clock; playout segments retain the file's physical clock.
function timeline(media: MediaItem) {
  const sponsor = (media.technical.acquisition as { sponsorBlock?: { timelineMode?: string; sourceDurationMs?: number; cuts?: TimelineCut[] } } | undefined)?.sponsorBlock;
  const raw = sponsor?.timelineMode === 'source';
  if (raw && (sponsor.sourceDurationMs !== media.durationMs || !Array.isArray(sponsor.cuts))) throw new Error(`Invalid SponsorBlock source timeline: ${media.id}`);
  const ranges = raw ? retainedTimeline(media.durationMs, sponsor!.cuts!) : [{ fromMs: 0, toMs: media.durationMs }];
  const durationMs = ranges.reduce((sum, range) => sum + range.toMs - range.fromMs, 0);
  const logical = (physical: number) => ranges.reduce((sum, range) => sum + Math.max(0, Math.min(physical, range.toMs) - range.fromMs), 0);
  const joins = raw ? ranges.slice(0, -1).map(range => logical(range.toMs)) : [];
  // v1 records without an explicit mode refer to already-trimmed files; their
  // recorded source cuts are provenance, and only locate potential ad breaks.
  if (!raw && sponsor?.timelineMode === undefined && Array.isArray(sponsor?.cuts) && Number.isSafeInteger(sponsor.sourceDurationMs)) {
    let removed = 0, lastEnd = 0, valid = sponsor.sourceDurationMs! > 0;
    const candidates:number[]=[];
    for (const cut of sponsor.cuts) {
      if (!Number.isSafeInteger(cut.startMs) || !Number.isSafeInteger(cut.endMs) || cut.startMs < lastEnd || cut.endMs <= cut.startMs || cut.endMs > sponsor.sourceDurationMs!) { valid=false;break; }
      const at = cut.startMs - removed;
      if (at > 0 && at < durationMs) candidates.push(at);
      removed += cut.endMs - cut.startMs;
      lastEnd=cut.endMs;
    }
    if(valid && Math.abs(sponsor.sourceDurationMs! - removed - durationMs)<=2000)joins.push(...candidates);
  }
  return { ranges, durationMs, logical, raw, cuts: raw ? sponsor!.cuts!.map(cut=>({...cut})) : undefined, joins: [...new Set(joins)].sort((a,b)=>a-b) };
}
/** Split only at explicit editorial boundaries, never by duration alone. */
export function programmeParts(media: MediaItem, maximumMs: number): Source[] {
  const clock = timeline(media);
  if (clock.durationMs <= maximumMs) return [{ media, fromMs: 0, toMs: clock.durationMs }];
  const boundaries = [...new Set([0, ...(media.editorialMarkers ?? []).filter(m => m.kind === 'chapter' && m.confidence >= .7).map(m => m.startMs),
    ...(media.breakpoints ?? []).filter(b => b.enabled && b.source === 'manual' && b.confidence >= .9).map(b => b.atMs), media.durationMs].map(clock.logical))]
    .filter(n => Number.isSafeInteger(n) && n >= 0 && n <= clock.durationMs).sort((a,b)=>a-b);
  const result: Source[] = [];
  let cursor = 0;
  while (cursor < clock.durationMs) {
    const next = boundaries.filter(n => n > cursor && n-cursor <= maximumMs).at(-1);
    if (next === undefined) return []; // Keep unsegmentable programmes intact for a longer window.
    result.push({ media, fromMs: cursor, toMs: next }); cursor = next;
  }
  return result.map((p,i) => ({ ...p, part: i+1, parts: result.length }));
}

/** Compiles daytime windows inside the existing station timeline and persists ordinary playout plans. */
export function buildChildrenSchedule(catalogue: MediaItem[], seed: string, startMs: number, endMs: number,
  initialSequence: number, previous: ScheduleEntry[], config: AppConfig, fillers?: ChildrenFillers): ScheduleEntry[] {
  const c = config.children!;
  if (!config.station?.enabled) throw new Error('Children clock requires station profile barriers');
  const zone = config.channel.timezone;
  const state=fillers?.state ?? childrenState();
  if(!partsRevisions.has(state))partsRevisions.set(state,new Map());
  const revisions=partsRevisions.get(state)!;
  const exists=(file:string)=>{if(!state.paths.has(file))state.paths.set(file,fs.existsSync(file));return state.paths.get(file)!;};
  const nextBumper = (date: string, offset = 0) => bumperFor(
    (fillers?.bumpers ?? []).filter(b => exists(b.mediaPath)), date, (state.dailyBumpers.get(date) ?? 0) + offset);
  const clocks=new Map<string,ReturnType<typeof timeline>>();
  const checkedParts=new Set<string>();
  const clock=(m:MediaItem)=>{if(!clocks.has(m.id))clocks.set(m.id,timeline(m));return clocks.get(m.id)!;};
  const policy=(m:MediaItem)=>{if(!state.policies.has(m.id)){const p=childrenPolicy(m,c);if(p)state.policies.set(m.id,p);}return state.policies.get(m.id)!;};
  const weekAt=(at:number)=>{const day=Math.floor(at/86400000);if(!state.weeks.has(day))state.weeks.set(day,DateTime.fromMillis(at,{zone}).startOf('week').toMillis());return state.weeks.get(day)!;};
  const localDate=(at:number)=>DateTime.fromMillis(at,{zone}).toISODate()!;
  const library = catalogue.filter(m => eligibleFor(m,'lkp',config.station,startMs) && ageEligible(m,c) && exists(m.mediaPath) && Number.isSafeInteger(m.durationMs) && m.durationMs > 0);
  if(!library.length) throw new Error('No playable age-eligible children programmes; preserve the existing schedule');
  const libraryMinutes=new Map<string,number>();
  for(const m of library)libraryMinutes.set(m.showId,(libraryMinutes.get(m.showId)??0)+clock(m).durationMs/60_000);
  const weeklyTarget=(m:MediaItem)=>Math.min(policy(m).targetWeeklyAirtimeMinutes,c.weeklyPlaysPerEpisode?libraryMinutes.get(m.showId)!*c.weeklyPlaysPerEpisode:Infinity);
  const showWeights=new Map(library.map(m=>[m.showId,weeklyTarget(m)]));
  const targetWeight=[...showWeights.values()].reduce((a,b)=>a+b,0);
  const clips=fillers?.clips ?? readRotationLibrary(config);
  const adOutro=defaultIntermission(clips.filter(clip=>exists(clip.mediaPath)));
  const adOutroSegment=adOutro && {type:'intermission' as const,mediaPath:adOutro.mediaPath,durationMs:adOutro.durationMs,intermissionId:adOutro.id};
  const toleranceMs=(c.boundaryToleranceSeconds ?? 5)*1000;
  const joinIdent=c.identBetweenEpisodes ? clips.find(clip=>clip.kind==='ident' && !clip.season && !clip.availability && clip.durationMs<=10_000 && exists(clip.mediaPath)) : undefined;
  // Every other join gets the film; playout unwraps the corner logo at the rest.
  const joinPhase=(at:number)=>parseInt(stableId(seed,'join',at).slice(0,2),16)%2;
  const consumed=new Set<string>();
  const result: ScheduleEntry[] = [];
  let cursor = startMs, sequence = initialSequence;
  const catalogueById=new Map(catalogue.map(m=>[m.id,m]));
  const {fillerLastUse,useCounts,lastUses,showAirtime,languageAirtime,dailyUses,adUses,dailyAdUses}=state;
  let previousShow=previous.at(-1)?.showId;
  const account=(e:ScheduleEntry)=>{
    if(e.presentation?.profile==='ln' || state.events.has(e.id)) return;
    state.events.set(e.id,e);
    const date=localDate(e.startsAtMs);
    if(e.playoutPlan?.assembly && !e.playoutPlan.assembly.rerunOf && e.playoutPlan.assembly.sources.length) {
      const key=e.playoutPlan.assembly.premiereDate+':'+e.playoutPlan.assembly.slot;
      if(!state.originals.has(key))state.originals.set(key,e);
    }
    let segmentEnd=e.startsAtMs;
    for(const segment of e.playoutPlan?.segments ?? []){
      const segmentStart=segmentEnd;segmentEnd+=segment.durationMs;
      if(segment.type==='ad-ident')state.dailyBumpers.set(date,(state.dailyBumpers.get(date)??0)+1);
      if(segment.type==='ad'){
        adUses.set(segment.adId,(adUses.get(segment.adId)??0)+1);
        const key=localDate(segmentStart)+':'+segment.adId;dailyAdUses.set(key,(dailyAdUses.get(key)??0)+1);state.lastAdEnd=segmentEnd;
      }
    }
    fillerLastUse.set(e.mediaId,e.endsAtMs);
    const sources=e.playoutPlan?.assembly?.sources ?? [{mediaId:e.mediaId,fromMs:0,toMs:e.durationMs}];
    for(const source of sources) {
      const key=`${source.mediaId}:${source.fromMs}`;
      useCounts.set(key,(useCounts.get(key) ?? 0)+1);lastUses.set(source.mediaId,e.endsAtMs);
      const dailyKey=date+':'+source.mediaId;if(source.fromMs===0)dailyUses.set(dailyKey,(dailyUses.get(dailyKey)??0)+1);
    }
    const week=weekAt(e.startsAtMs);
    if(sources.length)state.totalAirtime.set(week,(state.totalAirtime.get(week)??0)+e.durationMs);
    const showKey=`${week}:${e.showId}`;
    showAirtime.set(showKey,(showAirtime.get(showKey) ?? 0)+e.durationMs);
    for(const source of sources) {
      const media=catalogueById.get(source.mediaId);
      const language=media?.audioLanguage ?? media?.defaultLanguage ?? e.audioLanguage;
      if(language && ['de','en','cs'].includes(language)) {
        const key=`${week}:${language}`;
        languageAirtime.set(key,(languageAirtime.get(key) ?? 0)+source.toMs-source.fromMs);
      }
    }
  };
  previous.forEach(account);
  const uses=(m:MediaItem,fromMs=0)=>useCounts.get(`${m.id}:${fromMs}`) ?? 0;
  // The timetable handed in covers two weeks. The playback history knows older
  // airings; without it every update would start large shows from the top again.
  const aired=new Map((fillers?.history ?? []).map(record=>[record.mediaId,record.lastAtMs]));
  const lastUse=(m:MediaItem)=>lastUses.get(m.id) ?? aired.get(m.id) ?? 0;
  const push = (e: ScheduleEntry) => { result.push(e);account(e);previousShow=e.showId;cursor=e.endsAtMs;sequence++; };
  const interstitial = (until:number,slot:string,date:string,hard=false,preferSeasonal=false,beforeAd=false):boolean => {
    if(previousShow==='lkp-intermissions' || previousShow==='lkp-advertising') return false;
    const remaining=until-cursor;
    const eligible=clips.filter(clip=>rotationClipAt(clip,cursor) && exists(clip.mediaPath));
    // Prefer useful short programmes above; these finite published films fill the residual.
    const last=result.at(-1)?.mediaId ?? previous.at(-1)?.mediaId;
    const midnight=DateTime.fromMillis(cursor,{zone:'Europe/Prague'}).startOf('day').toMillis();
    const recentHoliday=clips.some(clip=>clip.availability && (fillerLastUse.get(`intermission-${clip.id}`)??0)>cursor-2*3600_000);
    if(preferSeasonal && recentHoliday)return false;
    const choices=eligible.filter(clip=>beforeAd ? clip.durationMs<remaining && canCloseWithAd(cursor+clip.durationMs,until,slot,date,hard) : preferSeasonal
      ? Boolean(clip.availability) && clip.durationMs<=remaining && (fillerLastUse.get(`intermission-${clip.id}`)??0)<midnight
      : Math.abs(clip.durationMs-remaining)<=toleranceMs && (!hard || clip.durationMs===remaining));
    choices.sort((a,b)=>((fillerLastUse.get(`intermission-${a.id}`) ?? 0)>cursor-30*60_000?1:0)-((fillerLastUse.get(`intermission-${b.id}`) ?? 0)>cursor-30*60_000?1:0) ||
      (`intermission-${a.id}`===last?1:0)-(`intermission-${b.id}`===last?1:0) ||
      Math.abs(remaining-a.durationMs)-Math.abs(remaining-b.durationMs) || a.id.localeCompare(b.id));
    let clip=choices[0], durationMs=clip?.durationMs;
    if (!clip && hard && !preferSeasonal && !beforeAd) {
      // Only the tail of a station ident may be bounded at an immutable station/weather handover.
      // Programmes and ads always run intact; never introduce a loop or a holding screen.
      clip=eligible.filter(c=>c.kind==='ident' && c.durationMs<=10_000 && c.durationMs>=remaining).sort((a,b)=>a.durationMs-b.durationMs || a.id.localeCompare(b.id))[0];
      if(clip) durationMs=remaining;
    }
    if(!clip || !durationMs) return false;
    const id=stableId(seed,'filler',clip.id,cursor);
    push({id,sequence,mediaId:`intermission-${clip.id}`,showId:'lkp-intermissions',showTitle:'Lundenburg Kids Premium',episodeTitle:clip.title,description:clip.synopsis,
      startsAtMs:cursor,endsAtMs:cursor+durationMs,durationMs,mediaPath:clip.mediaPath,audioLanguage:clip.languages.length===1?clip.languages[0]!:'mul',subtitleLanguages:[],listingVisibility:clip.availability?'public':'hidden',presentation:{profile:'lkp',kind:'programme',...(clip.availability?{block:'christmas',genre:0x50}:{})},
      playoutPlan:{version:1,programmeEventId:id,sourceDurationMs:clip.durationMs,durationMs,segments:[{type:'intermission',mediaPath:clip.mediaPath,durationMs,intermissionId:clip.id,...(clip.availability?{availability:clip.availability}:{})}],warnings:[],assembly:{slot,premiereDate:date,sources:[]}}});
    return true;
  };
  const advertisement=(until:number,slot:string,date:string,hard=false,requireClosure=false,variety=false,probe=false):boolean=>{
    if(!config.advertising?.enabled || !config.station?.profiles.lkp.advertising || previousShow==='lkp-advertising') return false;
    const bumper=nextBumper(localDate(cursor));
    if(!bumper || !adOutroSegment) return false;
    // Enabled entries are the curated station ad library. Older ingests have no
    // age label; do not discard that library for missing optional metadata.
    let available=(fillers?.ads ?? []).filter(ad=>ad.enabled && (!ad.ageSuitability || /^(?:all(?:-ages)?|children|family|toddler|preschool|0\+?)$/i.test(ad.ageSuitability)) && adAvailableAt(ad,cursor+bumper.durationMs) && exists(ad.mediaPath) && Number.isSafeInteger(ad.durationMs) && ad.durationMs>0);
    if(c.maximumAdPlaysPerDay)available=available.filter(ad=>(dailyAdUses.get(date+':'+ad.id)??0)<c.maximumAdPlaysPerDay!);
    const remaining=until-cursor;
    const closingGap=remaining<=180_000;
    if(variety && !closingGap){
      const ranked=[...available].sort((a,b)=>(adUses.get(a.id)??0)-(adUses.get(b.id)??0)||a.id.localeCompare(b.id));
      const short=[...available].sort((a,b)=>a.durationMs-b.durationMs).slice(0,2);
      available=[...new Map([...ranked.slice(0,12),...short].map(ad=>[ad.id,ad])).values()];
    }
    const limit=Math.min(remaining+(hard?0:toleranceMs),180_000);
    const target=closingGap?limit:Math.min(limit,config.advertising.targetSeconds.max*1000);
    type Pod={ads:AdAsset[];durationMs:number;outroMs:number;finish:boolean;recent:number;uses:number;key:string};
    const compare=(a:Pod,b:Pod)=>Number(b.finish)-Number(a.finish) ||
      (variety?a.uses-b.uses || a.recent-b.recent:0) || a.recent-b.recent ||
      b.outroMs-a.outroMs || Math.abs(remaining-a.durationMs)-Math.abs(remaining-b.durationMs) || a.key.localeCompare(b.key);
    let pod:Pod|undefined;
    const add=(ads:AdAsset[],spotsEnd:number)=>{
      let outroMs=adOutroSegment.durationMs;
      // At a hard handover, bound the closing ident at the profile boundary.
      if(hard)outroMs=Math.min(outroMs,remaining-spotsEnd);
      if(outroMs<=0)return;
      const durationMs=spotsEnd+outroMs;
      if(durationMs>limit)return;
      const finish=hard ? durationMs===remaining : Math.abs(remaining-durationMs)<=toleranceMs;
      if((requireClosure || closingGap) && !finish)return;
      const candidate={ads,durationMs,outroMs,finish,key:ads.map(ad=>ad.id).join('|'),
        uses:Math.max(...ads.map(ad=>adUses.get(ad.id)??0)),
        recent:ads.reduce((sum,ad)=>sum+((fillerLastUse.get(`ad-${ad.id}`) ?? 0)>cursor-10*60_000?1:0),0)};
      if(!pod || compare(candidate,pod)<0)pod=candidate;
    };
    // A single bumper introduces the whole pod. A closing gap can use
    // longer combinations, up to the station's three-minute break limit.
    for(let i=0;i<available.length;i++) {
      const a=available[i]!;
      const first=bumper.durationMs+a.durationMs;add([a],first);
      if(first>=target)continue;
      for(let j=i+1;j<available.length;j++) {
        const b=available[j]!;
        if(!adAvailableAt(b,cursor+first))continue;
        const second=first+b.durationMs;
        if(second>target)continue;
        add([a,b],second);
        for(let k=j+1;k<available.length;k++) {
          const d=available[k]!,third=second+d.durationMs;
          if(third>target||!adAvailableAt(d,cursor+second))continue;
          add([a,b,d],third);
        }
      }
    }
    if(!pod)return false;
    if(probe)return true;
    const {durationMs}=pod,id=stableId(seed,'ad-filler',...pod.ads.map(ad=>ad.id),cursor);
    for(const ad of pod.ads)fillerLastUse.set(`ad-${ad.id}`,cursor+durationMs);
    push({id,sequence,mediaId:`ad-${pod.ads[0]!.id}`,showId:'lkp-advertising',showTitle:'Werbung',episodeTitle:pod.ads.map(ad=>ad.title).join(' / '),description:pod.ads.map(ad=>ad.title).join(' / '),
      startsAtMs:cursor,endsAtMs:cursor+durationMs,durationMs,mediaPath:bumper.mediaPath,audioLanguage:pod.ads[0]!.language,subtitleLanguages:[],listingVisibility:'hidden',presentation:{profile:'lkp',kind:'programme'},
      playoutPlan:{version:1,programmeEventId:id,sourceDurationMs:durationMs,durationMs,segments:[{type:'ad-ident',mediaPath:bumper.mediaPath,durationMs:bumper.durationMs,character:bumper.character},...pod.ads.map(ad=>({type:'ad' as const,mediaPath:ad.mediaPath,durationMs:ad.durationMs,adId:ad.id,tags:[...ad.tags]})),{...adOutroSegment,durationMs:pod.outroMs}],warnings:[],assembly:{slot,premiereDate:date,sources:[]}}});return true;
  };
  const canCloseWithAd=(after:number,until:number,slot:string,date:string,hard:boolean)=>{
    if(until-after>180_000)return false;
    const saved=cursor,savedShow=previousShow;cursor=after;previousShow=undefined;
    try{return advertisement(until,slot,date,hard,true,false,true);}finally{cursor=saved;previousShow=savedShow;}
  };
  const closeWithInterstitialAndAds=(until:number,slot:string,date:string,hard:boolean)=>
    interstitial(until,slot,date,hard,false,true) && advertisement(until,slot,date,hard,true);
  const make = (showId: string | undefined, until: number, slot: string, premiereDate: string,tailMode=false,maximumSources=Infinity): boolean => {
    const budget = until-cursor;
    const local = DateTime.fromMillis(cursor,{zone}), part = daypart(local.hour+local.minute/60);
    const dayKey=local.toISODate()!;
    const candidates = library.filter(m => {
      if(showId && m.showId!==showId)return false;
      if(!checkedParts.has(m.id)){
        const cached=state.parts.get(m.id);
        const revision=JSON.stringify([m.durationMs,m.editorialMarkers,m.breakpoints,
          (m.technical.acquisition as {sponsorBlock?:unknown}|undefined)?.sponsorBlock,policy(m).preferredSlotDurationMinutes]);
        // The operation cache can outlive a catalogue snapshot. Never plan with
        // the old object's durations or cut metadata after an ingest update.
        if(!cached || cached[0]?.media!==m || revisions.get(m.id)!==revision)state.parts.set(m.id,programmeParts(m,policy(m).preferredSlotDurationMinutes*60_000));
        revisions.set(m.id,revision);
        checkedParts.add(m.id);
      }
      const parts=state.parts.get(m.id)!;
      const minimum=parts.length?Math.min(...parts.map(p=>p.toMs-p.fromMs)):clock(m).durationMs;
      const continuing=parts.length>1 && uses(m,parts[0]!.fromMs)>uses(m,parts.at(-1)!.fromMs);
      const key=dayKey+':'+m.id;if(!state.seasonal.has(key))state.seasonal.set(key,programmeEligible(m,cursor,zone));
      return minimum<=budget && (!c.minimumFlexibleEpisodeSeconds || showId || tailMode || !['ms-rachel','miss-josi'].includes(m.showId) || minimum>=c.minimumFlexibleEpisodeSeconds*1000) &&
        (!c.maximumEpisodePlaysPerDay || continuing || (dailyUses.get(dayKey+':'+m.id)??0)<c.maximumEpisodePlaysPerDay) &&
        (!c.minimumEpisodeRepeatHours || continuing || lastUse(m)<=cursor-c.minimumEpisodeRepeatHours*3600_000) && eligibleFor(m,'lkp',config.station,cursor) && (!showId || m.showId===showId) && state.seasonal.get(key) && !policy(m).excludedDayparts?.includes(part);});
    const week=weekAt(cursor);
    const spoken=new Map(['de','en','cs'].map(l=>[l,languageAirtime.get(`${week}:${l}`) ?? 0]));
    const total=[...spoken.values()].reduce((a,b)=>a+b,0);
    const weeklyTotal=state.totalAirtime.get(week)??0;
    const scored=new Map<string,Map<object,number>>();
    const score = (m: MediaItem) => {
      const key=m.showId+':'+(m.audioLanguage??m.defaultLanguage??'');const p=policy(m);
      const cached=scored.get(key)?.get(p);if(cached!==undefined)return cached;
      const airtime=(showAirtime.get(`${week}:${m.showId}`) ?? 0)/60_000;
      const language=m.audioLanguage ?? m.defaultLanguage ?? '', targets=config.schedule.spokenLanguageTargets;
      const languageDebt=targets && Object.hasOwn(targets,language) ? ((total+30*60_000)*targets[language as keyof typeof targets]-(spoken.get(language) ?? 0))/600_000 : 0;
      const value=(p.schedulingPriority==='flagship' ? .5 : p.schedulingPriority==='regular' ? .25 : 0) + (p.preferredDayparts[part] ?? 0)*2 + (part==='bedtime' ? p.energyLevel==='calm'?8:p.energyLevel==='high'?-12:0 : 0) +
        (c.balanceShows ? ((weeklyTotal+budget)*weeklyTarget(m)/Math.max(1,targetWeight)-airtime*60_000)/1_800_000 : Math.max(-3,1-airtime/Math.max(1,weeklyTarget(m)))*3) + languageDebt - (previousShow===m.showId ? 4:0);
      const group=scored.get(key)??new Map<object,number>();group.set(p,value);scored.set(key,group);return value;
    };
    const scores=new Map(candidates.map(m=>[m.id,score(m)]));
    const partsById=new Map(candidates.map(m=>[m.id,state.parts.get(m.id)!]));
    const pending=(m:MediaItem)=>{
      const parts=partsById.get(m.id)!;
      return parts.length>1 && uses(m,parts[0]!.fromMs)>uses(m,parts.at(-1)!.fromMs) ? 1:0;
    };
    const short=(m:MediaItem)=>c.minimumFlexibleEpisodeSeconds && ['ms-rachel','miss-josi'].includes(m.showId) && clock(m).durationMs<c.minimumFlexibleEpisodeSeconds*1000?1:0;
    const compare=(a:MediaItem,b:MediaItem)=>pending(b)-pending(a) || scores.get(b.id)!-scores.get(a.id)! || short(a)-short(b) || lastUse(a)-lastUse(b) || uses(a)-uses(b) || programmeOrder(a,b) || a.id.localeCompare(b.id);
    const byShow=new Map<string,MediaItem[]>();
    for(const m of candidates){const group=byShow.get(m.showId)??[];group.push(m);byShow.set(m.showId,group);}
    const best=new Map([...byShow].map(([id,group])=>[id,group.reduce((a,b)=>compare(a,b)<=0?a:b)]));
    const groups=[...byShow.values()].sort((a,b)=>compare(best.get(a[0]!.showId)!,best.get(b[0]!.showId)!));
    const sources: Source[]=[];
    let remaining=budget;
    const phase=joinPhase(cursor);
    const identBefore=(index:number)=>joinIdent && index>0 && (index+phase)%2===1 ? joinIdent : undefined;
    const joinMs=(index:number)=>identBefore(index)?.durationMs ?? 0;
    for(const group of groups) {
    group.sort(compare);
    for (const m of group) {
      // Assemble consecutive short episodes of one show; fillers form separate listing events.
      if (sources.length && m.showId!==sources[0]!.media.showId) continue;
      const prepared=partsById.get(m.id)!;
      const parts=prepared.length ? prepared : clock(m).durationMs<=budget ? [{media:m,fromMs:0,toMs:clock(m).durationMs}] : [];
      const minimum=Math.min(...parts.map(p=>uses(m,p.fromMs)));
      const source=parts.find(p=>uses(m,p.fromMs)===minimum);
      if (!source || source.toMs-source.fromMs + joinMs(sources.length) > remaining) continue;
      // Avoid replaying the same source during a block or within the preceding hour when alternatives exist.
      if (lastUse(m)>cursor-60*60_000 && candidates.some(o=>o.id!==m.id && lastUse(o)<=cursor-60*60_000 && clock(o).durationMs<=remaining)) continue;
      remaining-=source.toMs-source.fromMs+joinMs(sources.length);sources.push(source);
      if (remaining<30_000 || sources.length>=maximumSources) break;
    }
    if(sources.length && tailMode) {
      const closes=()=>{
        const after=cursor+budget-remaining,rest=until-after;
        if(rest===0 || until!==endMs&&rest<=toleranceMs || clips.some(clip=>exists(clip.mediaPath)&&rotationClipAt(clip,after)&&(Math.abs(clip.durationMs-rest)<=(until===endMs?0:toleranceMs)||clip.kind==='ident'&&rest>0&&rest<=Math.min(5000,clip.durationMs))))return true;
        return canCloseWithAd(after,until,slot,premiereDate,until===endMs);
      };
      let fits=closes();
      while(!fits && sources.length>1){const removed=sources.pop()!;remaining+=removed.toMs-removed.fromMs+joinMs(sources.length);fits=closes();}
      if(!fits)for(const m of group){const source=(partsById.get(m.id)?.length?partsById.get(m.id)!:[{media:m,fromMs:0,toMs:clock(m).durationMs}]).find(p=>p.toMs-p.fromMs<=budget);if(!source)continue;sources.splice(0,sources.length,source);remaining=budget-(source.toMs-source.fromMs);if(closes()){fits=true;break;}}
      if(!fits){sources.length=0;remaining=budget;continue;}
    }
    if(sources.length)break;
    }
    if(until===endMs && remaining>0) {
      // Keep enough room for a real closing ad pod instead of stranding a few
      // seconds that would require a second intermission at a hard handover.
      const identLimit=Math.max(0,...clips.filter(clip=>clip.kind==='ident' && clip.durationMs<=10_000 && exists(clip.mediaPath)).map(clip=>clip.durationMs));
      const bumper=nextBumper(localDate(cursor));
      const adMinimum=bumper && adOutroSegment && config.advertising?.enabled && config.station!.profiles.lkp.advertising
        ? Math.min(Infinity,...(fillers?.ads ?? []).filter(ad=>ad.enabled && (!ad.ageSuitability || /^(?:all(?:-ages)?|children|family|toddler|preschool|0\+?)$/i.test(ad.ageSuitability)) && adAvailableAt(ad,until-adOutroSegment.durationMs-ad.durationMs) && exists(ad.mediaPath)).map(ad=>ad.durationMs+bumper.durationMs+adOutroSegment.durationMs)) : Infinity;
      if(Number.isFinite(adMinimum) && remaining>identLimit && remaining<adMinimum && sources.length &&
        !clips.some(clip=>clip.durationMs===remaining && rotationClipAt(clip,until-remaining) && exists(clip.mediaPath)) &&
        !canCloseWithAd(until-remaining,until,slot,premiereDate,true)) {
        const deferred=sources.pop()!;remaining+=deferred.toMs-deferred.fromMs+joinMs(sources.length);
      }
    }
    if (!sources.length) return false;
    const first=sources[0]!.media;
    const id=stableId(seed,'assembly',cursor,...sources.map(s=>`${s.media.id}:${s.fromMs}`));
    const segments: PlayoutSegment[]=[];
    let plannedBumpers=0, elapsed=0, lastPodEnd=state.lastAdEnd, spare=remaining;
    const plannedAdUses=new Map<string,number>();
    for (const [index,source] of sources.entries()) {
      const ident=identBefore(index);
      if(ident) {
        segments.push({type:'intermission',mediaPath:ident.mediaPath,durationMs:ident.durationMs,intermissionId:ident.id});
        elapsed+=ident.durationMs;
      }
      const sourceClock=clock(source.media);
      const joins=sourceClock.joins.filter(at=>at>source.fromMs && at<source.toMs);
      const bounds=[source.fromMs,...joins,source.toMs];
      for (let i=0;i<bounds.length-1;i++) {
        const from=bounds[i]!, to=bounds[i+1]!;
        for(const range of sourceWindow(sourceClock.ranges,from,to)) {
          const length=range.toMs-range.fromMs;
          const previous=segments.at(-1);
          if(previous?.type==='content' && previous.mediaId===source.media.id && previous.toMs===range.fromMs) {
            previous.toMs=range.toMs;previous.durationMs+=length;
          } else segments.push({type:'content',mediaId:source.media.id,mediaPath:source.media.mediaPath,subtitles:source.media.subtitles,fromMs:range.fromMs,toMs:range.toMs,durationMs:length,...(sourceClock.raw?{spliceSource:true as const,spliceCuts:sourceClock.cuts!.map(cut=>({...cut}))}:{})});
          elapsed+=length;
        }
        // A cut is an opportunity, not a mandatory ad: respect station cadence,
        // inventory, programme window and the existing per-day limits.
        if(i===bounds.length-2 || !c.adBreakEveryMinutes || !config.advertising?.enabled || !config.station!.profiles.lkp.advertising || cursor+elapsed-lastPodEnd<c.adBreakEveryMinutes*60_000) continue;
        const maxAdMs=config.advertising.targetSeconds.max*1000;
        const bumper=nextBumper(localDate(cursor), plannedBumpers);
        if(!bumper || !adOutroSegment) continue;
        const at=cursor+elapsed+bumper.durationMs;
        const closesHardTail=(pod:number)=>{
          if(until!==endMs)return true;
          const rest=spare-pod;
          if(rest===0)return true;
          const after=cursor+(budget-remaining)+(remaining-spare)+pod;
          return clips.some(clip=>exists(clip.mediaPath) && rotationClipAt(clip,after) &&
            (clip.durationMs===rest || clip.kind==='ident' && clip.durationMs<=10_000 && rest>0 && rest<=clip.durationMs));
        };
        const available=(fillers?.ads ?? []).filter(a=>a.enabled && exists(a.mediaPath) && Number.isSafeInteger(a.durationMs) && a.durationMs>0 &&
          (!a.ageSuitability || /^(?:all(?:-ages)?|children|family|toddler|preschool|0\+?)$/i.test(a.ageSuitability)))
          .sort((a,b)=>(adUses.get(a.id)??0)-(adUses.get(b.id)??0) || a.durationMs-b.durationMs || a.id.localeCompare(b.id));
        const eligibleAt=(ad:AdAsset,startsAt:number)=>{
          const key=localDate(startsAt)+':'+ad.id;
          return adAvailableAt(ad,startsAt) && (!c.maximumAdPlaysPerDay || (dailyAdUses.get(key)??0)+(plannedAdUses.get(key)??0)<c.maximumAdPlaysPerDay);
        };
        const fits=(duration:number)=>duration<=maxAdMs && duration+adOutroSegment.durationMs<=Math.min(spare,180_000) && closesHardTail(duration+adOutroSegment.durationMs);
        const first=available.find(ad=>eligibleAt(ad,at) && fits(bumper.durationMs+ad.durationMs));
        if(!first) continue;
        const secondAt=at+first.durationMs;
        const second=available.find(ad=>ad.id!==first.id && eligibleAt(ad,secondAt) && fits(bumper.durationMs+first.durationMs+ad.durationMs));
        plannedBumpers++;
        let adAt=at;
        segments.push({type:'ad-ident',mediaPath:bumper.mediaPath,durationMs:bumper.durationMs,character:bumper.character});
        for(const ad of second?[first,second]:[first]) {
          segments.push({type:'ad',mediaPath:ad.mediaPath,durationMs:ad.durationMs,adId:ad.id,tags:[...ad.tags]});
          const key=localDate(adAt)+':'+ad.id;
          plannedAdUses.set(key,(plannedAdUses.get(key)??0)+1);
          adAt+=ad.durationMs;
        }
        segments.push(adOutroSegment);
        const pod=adAt-(cursor+elapsed)+adOutroSegment.durationMs;
        elapsed+=pod;spare-=pod;lastPodEnd=adAt;
      }
    }
    const durationMs=elapsed;
    const languages=[...new Set(sources.map(s=>s.media.audioLanguage ?? s.media.defaultLanguage ?? 'zxx'))];
    const titles=sources.map(s=>`${s.part && s.parts ? `${s.part>1?'Fortsetzung · ':''}Teil ${s.part}/${s.parts}: `:''}${s.media.episodeTitle}${s.part && s.parts && s.part<s.parts?' · Fortsetzung folgt':''}`);
    push({id,sequence,mediaId:first.id,showId:first.showId,showTitle:first.showTitle,episodeTitle:titles.join(' / '),description:sources.map(s=>s.media.description).join(' '),
      startsAtMs:cursor,endsAtMs:cursor+durationMs,durationMs,mediaPath:first.mediaPath,audioLanguage:languages.length===1?languages[0]!:'mul',
      subtitleLanguages:[...new Set(sources.flatMap(s=>s.media.subtitles.filter(t=>t.syncStatus!=='failed').map(t=>t.language)))],listingVisibility:'public',presentation:{profile:'lkp',kind:'programme'},
      playoutPlan:{version:1,programmeEventId:id,sourceDurationMs:durationMs,durationMs,segments,warnings:[],assembly:{slot,premiereDate,sources:sources.map(s=>({mediaId:s.media.id,fromMs:s.fromMs,toMs:s.toMs,...(s.part?{part:s.part,parts:s.parts!}:{})}))}}});
    return true;
  };
  const rollbackTo = (length:number): boolean => {
    const withdrawn=result.splice(length), removed=withdrawn[0];if(!removed)return false;
    cursor=removed.startsAtMs;sequence=removed.sequence;
    for(const entry of withdrawn)state.events.delete(entry.id);const retained=[...state.events.values()];state.events.clear();
    fillerLastUse.clear();useCounts.clear();lastUses.clear();showAirtime.clear();state.totalAirtime.clear();languageAirtime.clear();dailyUses.clear();adUses.clear();dailyAdUses.clear();state.dailyBumpers.clear();state.originals.clear();state.lastAdEnd=0;
    retained.forEach(account);
    previousShow=result.at(-1)?.showId ?? previous.at(-1)?.showId;
    return true;
  };
  // The weather has no library sources, but breaks follow it as they follow any show.
  const isShow=(e:ScheduleEntry|undefined)=>Boolean(e?.playoutPlan?.assembly?.sources.length) || e?.showId==='lkp-weather' && !fillers?.noBreakAfterWeather;
  const fill = (until:number,slot:string,date:string,showId?:string,hard=false) => {
    const limit=Math.min(endMs,until+(hard?0:toleranceMs));
    let closing=false;
    const fillStart=result.length;
    const pinned=Boolean(showId) && make(showId,limit,slot,date);
    const pinnedEnd=result.length;
    const rollbackFloor=c.adBreakEveryMinutes?pinnedEnd:0;
    // Runs once, and only where planning would otherwise fail: withdraw this
    // boundary's fillers one by one, then trailing episodes of the slot's own
    // show, until whole items close the rest. The slot always keeps its show.
    let refitted=false;
    const refit=():boolean=>{
      if(refitted)return false;
      refitted=true;
      const closes=()=>advertisement(until,slot,date,hard,true) || make(undefined,until,slot,date,true) || closeWithInterstitialAndAds(until,slot,date,hard);
      let closed=closes();
      while(!closed && result.length>pinnedEnd){rollbackTo(result.length-1);closed=closes();}
      if(!closed && pinned && result.length===pinnedEnd) {
        for(let episodes=result[fillStart]!.playoutPlan!.assembly!.sources.length-1;!closed && episodes>0;episodes--) {
          rollbackTo(fillStart);
          closed=make(showId,limit,slot,date,false,episodes) && closes();
        }
        // Another episode or combination of the same show may fit where these did not.
        if(!closed){rollbackTo(fillStart);closed=make(showId,until,slot,date,true);}
      }
      if(closed){visited.clear();closing=true;}
      return closed;
    };
    // Backtracking can reproduce the same programme/filler tail indefinitely.
    // Reject a repeated planning state instead of monopolising acquisition.
    const visited=new Set<string>();
    while(cursor<until) {
      const position=JSON.stringify([cursor,closing,result.slice(-4).map(e=>e.id)]);
      if(visited.has(position)) {
        if(refit())continue;
        throw new Error(`Children filler cannot close the boundary near ${new Date(cursor).toISOString()}`);
      }
      visited.add(position);
      if(!hard && until-cursor<=toleranceMs) return;
      const before=cursor;
      const last=result.at(-1) ?? previous.at(-1);
      const due=Boolean(c.adBreakEveryMinutes && cursor-state.lastAdEnd>=c.adBreakEveryMinutes*60_000 && isShow(last));
      // Two programmes would touch here: no break is due and time is not short.
      if(joinIdent && joinPhase(cursor) && !closing && !due && isShow(last) && until-cursor>=10*60_000) {
        const id=stableId(seed,'join-ident',joinIdent.id,cursor), joinMs=joinIdent.durationMs;
        push({id,sequence,mediaId:`intermission-${joinIdent.id}`,showId:'lkp-intermissions',showTitle:'Lundenburg Kids Premium',episodeTitle:joinIdent.title,description:joinIdent.synopsis,
          startsAtMs:cursor,endsAtMs:cursor+joinMs,durationMs:joinMs,mediaPath:joinIdent.mediaPath,audioLanguage:joinIdent.languages.length===1?joinIdent.languages[0]!:'mul',subtitleLanguages:[],listingVisibility:'hidden',presentation:{profile:'lkp',kind:'programme'},
          playoutPlan:{version:1,programmeEventId:id,sourceDurationMs:joinMs,durationMs:joinMs,segments:[{type:'intermission',mediaPath:joinIdent.mediaPath,durationMs:joinMs,intermissionId:joinIdent.id}],warnings:[],assembly:{slot,premiereDate:date,sources:[]}}});
        continue;
      }
      const holiday=Boolean(!closing && isShow(last) && interstitial(until,slot,date,hard,true));
      const played=holiday || due && advertisement(until,slot,date,hard,false,true) || (closing
        ? (c.adBreakEveryMinutes && make(undefined,until,slot,date,true)) || interstitial(until,slot,date,hard) || advertisement(until,slot,date,hard,true)
        : make(undefined,Math.min(limit,cursor+30*60_000),slot,date) || make(undefined,limit,slot,date) || advertisement(until,slot,date,hard) || interstitial(until,slot,date,hard));
      if(!played) {
        if(!hard && until-cursor<=toleranceMs) return;
        // Rare short songs may close an otherwise impossible residual, under
        // the same daily and repeat limits as full programmes.
        if(c.adBreakEveryMinutes && make(undefined,until,slot,date,true)){closing=true;continue;}
        // Greedy programme/ad selection can strand milliseconds beyond the
        // final ident. Refit generated entries under this same hard boundary;
        // require a complete closing pod path before emitting anything else.
        if(closeWithInterstitialAndAds(until,slot,date,hard)){closing=true;continue;}
        let recovered=false;
        for(let attempts=0;attempts<4 && result.length>rollbackFloor && rollbackTo(result.length-1);attempts++) {
          if((!hard || !c.adBreakEveryMinutes || until-cursor<=120_000) && advertisement(until,slot,date,hard,true) ||
            c.adBreakEveryMinutes && make(undefined,until,slot,date,true) || closeWithInterstitialAndAds(until,slot,date,hard)) {
            closing=true;recovered=true;break;
          }
        }
        if(recovered || refit())continue;
        throw new Error(`No playable short programme, approved advertisement or published intermission can fill children programming near ${new Date(cursor).toISOString()}`);
      }
      if (before===cursor) throw new Error('Children compiler made no progress');
    }
  };
  // A slot ending within the tolerance of the exact end must meet that end, not run past it.
  const bounded=(at:number)=>at>=endMs-toleranceMs?endMs:at;
  while(cursor<endMs) {
    const local=DateTime.fromMillis(cursor,{zone}), date=local.toISODate()!, midnight=local.startOf('day');
    const slots=c.slots.filter(s=>!s.weekdays || s.weekdays.includes(local.weekday)).map(s=>({...s,start:midnight.set({hour:Number(s.time.slice(0,2)),minute:Number(s.time.slice(3))}).toMillis()})).sort((a,b)=>a.start-b.start);
    const key=(time:string)=>`${date}:${time}`;
    // A slot already in progress at a safe rebuild boundary is left to flexible programming.
    const active=slots.find(s=>!consumed.has(key(s.time)) && Math.abs(s.start-cursor)<=toleranceMs);
    const next=slots.find(s=>!consumed.has(key(s.time)) && s.start>cursor+toleranceMs);
    if (!active) { const until=bounded(next?.start ?? local.plus({days:1}).startOf('day').toMillis());fill(until,'flexible',date,undefined,until===endMs);continue; }
    consumed.add(key(active.time));
    const until=bounded(active.start+active.minutes*60_000);
    const fillSlot=(showId?:string)=>fill(until,active.time,date,showId,until===endMs);
    if(active.showId==='lkp-weather') {
      const first=result.length;fillSlot();
      for(const entry of result.slice(first)) entry.presentation={...entry.presentation!,block:'weather'};
      continue;
    }
    if(active.showId==='weekend-film' && local.weekday===7) active.rerunOf=active.time;
    if(active.rerunOf) {
      const yesterdayDate=local.minus({days:1}).toISODate();
      const original=state.originals.get(yesterdayDate+':'+active.rerunOf);
      const originals=original?[original]:[];
      const sources=originals.flatMap(e=>e.playoutPlan?.assembly?.sources ?? []);
      const sameSourceTimelines=originals.every(old=>{
        const plan=old.playoutPlan;
        if(!plan?.assembly)return false;
        return plan.assembly.sources.every(source=>{
          const current=catalogueById.get(source.mediaId);
          if(!current)return false;
          try {
            const expected=sourceWindow(clock(current).ranges,source.fromMs,source.toMs);
            const actual:Array<{fromMs:number;toMs:number}>=[];
            for(const segment of plan.segments){
              if(segment.type!=='content' && segment.type!=='credits')continue;
              if((segment.mediaId ?? (plan.assembly!.sources.length===1 ? old.mediaId : undefined))!==source.mediaId)continue;
              if(segment.mediaPath!==current.mediaPath || segment.fromMs<0 || segment.toMs>current.durationMs || segment.toMs<=segment.fromMs)return false;
              const prior=actual.at(-1);
              if(prior?.toMs===segment.fromMs)prior.toMs=segment.toMs;
              else actual.push({fromMs:segment.fromMs,toMs:segment.toMs});
            }
            return JSON.stringify(expected)===JSON.stringify(actual);
          } catch { return false; }
        });
      });
      const rerunAdsCompatible=(()=>{
        let nextStart=cursor, lastEnd=state.lastAdEnd, firstAdInPod=false;
        const planned=new Map<string,number>();
        for(const old of originals){
          const segments=old.playoutPlan?.segments ?? [];
          for(const [index,segment] of segments.entries()){
            if(segment.type==='ad-ident'){
              if(!config.advertising?.enabled || !config.station!.profiles.lkp.advertising || !exists(segment.mediaPath) ||
                c.adBreakEveryMinutes && nextStart-lastEnd<c.adBreakEveryMinutes*60_000)return false;
              firstAdInPod=true;
            }
            if(segment.type==='ad'){
              const ad=(fillers?.ads ?? []).find(a=>a.id===segment.adId && a.enabled && a.mediaPath===segment.mediaPath);
              const day=localDate(nextStart), key=day+':'+segment.adId;
              if(!ad || !exists(segment.mediaPath) || !adAvailableAt(ad,nextStart) || !adAvailableAt(segment,nextStart) ||
                c.maximumAdPlaysPerDay && (dailyAdUses.get(key)??0)+(planned.get(key)??0)>=c.maximumAdPlaysPerDay)return false;
              if(!firstAdInPod)return false;
              const next=segments[index+1];
              if(next?.type!=='ad' && (next?.type!=='intermission' || next.intermissionId!==adOutroSegment?.intermissionId ||
                next.durationMs!==adOutroSegment.durationMs || next.mediaPath!==adOutroSegment.mediaPath))return false;
              planned.set(key,(planned.get(key)??0)+1);lastEnd=nextStart+segment.durationMs;
              firstAdInPod=true;
            } else if(segment.type!=='ad-ident') firstAdInPod=false;
            nextStart+=segment.durationMs;
          }
        }
        return true;
      })();
      const compatible=sources.length && sameSourceTimelines && rerunAdsCompatible && sources.every(s=>(!c.maximumEpisodePlaysPerDay || (dailyUses.get(date+':'+s.mediaId)??0)<c.maximumEpisodePlaysPerDay) && library.some(m=>m.id===s.mediaId && programmeEligible(m,cursor,zone) && !childrenPolicy(m,c)!.excludedDayparts?.includes(daypart(local.hour+local.minute/60))));
      const duration=originals.reduce((sum,e)=>sum+e.durationMs,0);
      if(compatible && originals.length && originals.every((e,i)=>!i || originals[i-1]!.endsAtMs===e.startsAtMs) && cursor+duration<=Math.min(endMs,until+toleranceMs)) {
        for(const old of originals) {
          const id=stableId(seed,'rerun',old.id,active.start), plan=old.playoutPlan;
          const {epgEventId:_epg,...base}=old;
          push({...base,id,sequence,startsAtMs:cursor,endsAtMs:cursor+old.durationMs,...(plan?{playoutPlan:{...plan,programmeEventId:id,assembly:{...plan.assembly!,slot:active.time,rerunOf:old.id}}}:{})});
        }
        if(cursor<until-toleranceMs) fillSlot();
        continue;
      }
    }
    if(active.showId==='weekend-film') {
      const film=library.filter(m=>isCatalogueMovie(m) && clock(m).durationMs<=until-cursor).sort((a,b)=>lastUse(a)-lastUse(b) || programmeOrder(a,b))[0];
      fillSlot(film?.showId);continue;
    }
    const show=active.olderShowId && c.targetAgeYears>=6 ? active.olderShowId : active.showId;
    fillSlot(show);
  }
  return result;
}
