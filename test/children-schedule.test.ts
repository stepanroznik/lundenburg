import { readRotationLibrary } from '../src/intermissions/rotation.js';
import { episodeMotion, programmeMotion } from '../src/playout.js';
import { presentedBreaks } from '../src/advertising/rotation.js';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { DateTime } from 'luxon';
import { parse } from 'yaml';
import { config, item } from './helpers.js';
import { ageEligible, childrenPolicy, loadChildrenConfig } from '../src/children-policy.js';
import { buildChildrenSchedule, programmeParts } from '../src/children-schedule.js';
import { auditSchedule } from '../src/schedule-audit.js';
import { buildScheduleEntries, schedulePlanning, setChildrenAge, validateTimeline,rebuildFutureSchedule } from '../src/schedule.js';
import { childrenSettings } from '../src/children-settings.js';
import { channelEntryAllowed, loadStationConfig, profileWindow } from '../src/channels.js';
import { LkpDatabase } from '../src/database.js';
import type { ScheduleEntry } from '../src/types.js';
import { generateEpgXml } from '../src/epg.js';
import { locatePlayoutPosition } from '../src/editorial.js';
import { childrenState } from '../src/children-state.js';

const ms=(s:string)=>DateTime.fromISO(s,{zone:'Europe/Prague'}).toMillis();
function fixture(age=3) {
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'lkp-ages-')),app=config(root);
  app.children=loadChildrenConfig(path.resolve('.'))!;app.children.targetAgeYears=age;
  Object.assign(app.children,{minimumFlexibleEpisodeSeconds:0,minimumEpisodeRepeatHours:0,maximumEpisodePlaysPerDay:0,maximumAdPlaysPerDay:0,adBreakEveryMinutes:0,balanceShows:false,identBetweenEpisodes:false});
  app.station=loadStationConfig(path.resolve('.'))!;app.station.enabled=true;app.station.avoidHandoverLogoPadding=false;
  const video=path.join(root,'continuity.mp4');fs.writeFileSync(video,'fixture');
  app.station.assetManifest=path.join(root,'assets.json');
  const assets=['morning','evening','ident','outro','continuity','day-continuity'].map(id=>({id,path:video,durationMs:5000,fullScreen:true,destination:'lkp'}));
  fs.writeFileSync(app.station.assetManifest,JSON.stringify({version:1,status:'ready',fps:30,assets}));
  const shows=['bluey','bobo-siebenschlaefer','kikaninchen','teletubbies','miss-josi','ms-rachel','sendung-mit-dem-elefanten','byl-jednou-jeden-zivot','unser-sandmaennchen','tom-und-jerry','der-kleine-maulwurf'];
  const media=shows.flatMap(id=>Array.from({length:12},(_,i)=>{
    const m=item(id,i+1,(id==='bluey'?7:id==='ms-rachel'?23:id==='miss-josi'?12:id==='byl-jednou-jeden-zivot'?25:id==='sendung-mit-dem-elefanten'?25:5)*60_000);
    m.mediaPath=path.join(root,`${m.id}.mp4`);fs.writeFileSync(m.mediaPath,'fixture');return m;
  }));
  for(let i=13;i<=30;i++) {
    const m=item('der-kleine-maulwurf',i,43_000);m.mediaPath=path.join(root,`${m.id}.mp4`);fs.writeFileSync(m.mediaPath,'fixture');media.push(m);
  }
  for(const [episode,durationMs] of [[31,30_000],[32,5_000]] as const) {
    const m=item('der-kleine-maulwurf',episode,durationMs);m.mediaPath=path.join(root,`${m.id}.mp4`);fs.writeFileSync(m.mediaPath,'fixture');media.push(m);
  }
  app.intermissions={enabled:true,manifest:path.join(root,'intermissions.json'),boundaryRate:.8,weights:{ident:70,silent:20,voiced:10}};
  fs.writeFileSync(app.intermissions.manifest,JSON.stringify({version:1,revision:'test',clips:[{id:'ident',title:'LKP ident',kind:'ident',mediaPath:video,durationMs:5000,languages:['zxx'],synopsis:'Station ident'},{id:'short',title:'Short film',kind:'silent',mediaPath:video,durationMs:11_000,languages:['zxx'],synopsis:'A short film'}]}));
  const db=new LkpDatabase(app.storage.database);db.upsertMedia(media);
  return {root,app,media,db,close:()=>{db.close();fs.rmSync(root,{recursive:true,force:true});}};
}

test('all configured acquisition shows and shared library shows have explicit editorial age policies',()=>{
  const c=loadChildrenConfig(path.resolve('.'))!;
  for(const file of ['config/content-acquisition.yaml','config/acquisition-sources.yaml']) {
    const data=parse(fs.readFileSync(file,'utf8'));
    for(const show of data.subscriptions) assert.ok(c.policies[show.id],show.id);
  }
  for(const id of ['the-man-from-earth','breclav-tv','unsere-heimat','unusualvideos','wreck-it-ralph']) assert.ok(c.policies[id]);
});
test('children policy refresh reserves its write transaction before reading the catalogue',()=>{
  const f=fixture();const other=new LkpDatabase(f.app.storage.database);
  try {
    other.db.pragma('busy_timeout = 0');
    const list=f.db.listMedia.bind(f.db);let attempted=false;
    f.db.listMedia=(...args:Parameters<typeof list>)=>{
      const rows=list(...args);attempted=true;
      assert.throws(()=>other.db.prepare('UPDATE media_items SET enabled=enabled WHERE id=?').run(rows[0]!.id),{code:'SQLITE_BUSY'});
      return rows;
    };
    childrenSettings(f.db,f.app);
    assert.ok(attempted);
    assert.ok((f.db.db.prepare('SELECT COUNT(*) n FROM children_show_policies').get() as {n:number}).n>0);
  } finally {other.close();f.close();}
});
test('age tolerance applies exactly once, ceilings exclude toddler shows after five, unknown fails closed',()=>{
  const c=loadChildrenConfig(path.resolve('.'))!;
  assert.ok(ageEligible(item('tom-und-jerry',1),c));
  assert.ok(!ageEligible(item('byl-jednou-jeden-zivot',1),c));
  c.targetAgeYears=6;
  assert.ok(ageEligible(item('byl-jednou-jeden-zivot',1),c));
  assert.ok(!ageEligible(item('ms-rachel',1),c));assert.ok(!ageEligible(item('miss-josi',1),c));
  assert.ok(!ageEligible(item('unknown',1),c));
  const override=item('bluey',1);override.technical.childrenPolicy={...c.policies.bluey!,recommendedAgeMin:8,recommendedAgeMax:10};
  assert.ok(!ageEligible(override,c));c.targetAgeYears=7;assert.ok(ageEligible(override,c));
  const classified=item('new-show',1);classified.technical.acquisition={classification:{ageSuitability:'preschool'}};
  assert.equal(childrenPolicy(classified,c)?.recommendedAgeMin,3);
});
const slotEntry=(rows:ScheduleEntry[],time:string,date='2026-10-26')=>rows.find(e=>e.playoutPlan?.assembly?.slot===time && DateTime.fromMillis(e.startsAtMs,{zone:'Europe/Prague'}).toISODate()===date)!;

test('soft anchors, whole short episodes, day-ahead source identity and deterministic gap-free EPG',()=>{
  const f=fixture();try {
    f.app.children!.slots.push({time:'13:00',minutes:30,showId:'bluey',rerunOf:'09:30'});
    const start=ms('2026-10-26T06:00'),end=ms('2026-10-28T06:00');
    const rows=buildScheduleEntries(f.media,'test',start,end,0,[],schedulePlanning(f.db,f.app));
    assert.deepEqual(validateTimeline(rows),[]);
    for(const slot of f.app.children!.slots.filter(s=>!s.rerunOf)) {
      if(slot.weekdays && !slot.weekdays.includes(1))continue;
      const e=slotEntry(rows,slot.time);assert.ok(e,slot.time);assert.ok(Math.abs(e.startsAtMs-ms(`2026-10-26T${slot.time}`))<=5000,slot.time);
    }
    const bluey=slotEntry(rows,'09:30');
    assert.equal(bluey.showId,'bluey');assert.equal(bluey.playoutPlan!.assembly!.sources.length,4);
    assert.equal(new Set(bluey.playoutPlan!.assembly!.sources.map(s=>s.mediaId)).size,4);
    const repeat=slotEntry(rows,'13:00','2026-10-27');
    assert.equal(repeat.playoutPlan!.assembly!.rerunOf,bluey.id);
    assert.deepEqual(repeat.playoutPlan!.segments,bluey.playoutPlan!.segments);
    assert.deepEqual(rows,buildScheduleEntries(f.media,'test',start,end,0,[],schedulePlanning(f.db,f.app)));
    f.db.insertSchedule(rows);
    const saved=f.db.currentAt(bluey.startsAtMs)!;
    assert.deepEqual(saved.playoutPlan,bluey.playoutPlan);
    assert.equal(locatePlayoutPosition(saved.playoutPlan!,8*60_000)?.segmentIndex,1);
    assert.match(generateEpgXml(f.db.listSchedule(start,end),f.app),/bluey/i);
  }finally{f.close();}
});
test('age six chooses older flagship, excludes both toddler teachers and tolerates missing assets',()=>{
  const f=fixture(6);try{
    fs.unlinkSync(f.media.find(m=>m.showId==='bluey')!.mediaPath);
    const rows=buildChildrenSchedule(f.media,'age6',ms('2026-10-26T06:00'),ms('2026-10-26T20:00'),0,[],f.app);
    assert.deepEqual(validateTimeline(rows),[]);
    assert.equal(slotEntry(rows,'17:00').showId,'byl-jednou-jeden-zivot');
    assert.ok(rows.every(e=>!['miss-josi','ms-rachel'].includes(e.showId)));
    assert.ok(rows.flatMap(e=>e.playoutPlan?.assembly?.sources ?? []).every(s=>s.mediaId!==f.media.find(m=>m.showId==='bluey')!.id));
  }finally{f.close();}
});
test('chapter-only segmentation preserves all content and persistent multipart sequence',()=>{
  const f=fixture();try {
    const long={...f.media.find(m=>m.showId==='ms-rachel')!,durationMs:90*60_000,editorialMarkers:[30,60].map(n=>({kind:'chapter' as const,startMs:n*60_000,source:'embedded' as const,confidence:.8}))};
    assert.equal(programmeParts(long,30*60_000).length,3);
    assert.equal(programmeParts({...long,editorialMarkers:[]},30*60_000).length,0);
    const rows=buildChildrenSchedule([long],'parts',ms('2026-10-26T08:30'),ms('2026-10-26T09:30'),0,[],f.app);
    const next=buildChildrenSchedule([long],'parts',ms('2026-10-27T08:30'),ms('2026-10-27T09:00'),rows.length,rows,f.app);
    assert.equal(rows[0]!.playoutPlan!.assembly!.sources[0]!.fromMs,0);
    assert.equal(next[0]!.playoutPlan!.assembly!.sources[0]!.fromMs,60*60_000);
  }finally{f.close();}
});
test('unedited SponsorBlock media keeps logical schedule time and physical source offsets',()=>{
  const f=fixture();try {
    f.app.children!.slots=[];
    const m={...f.media.find(m=>m.showId==='bluey')!,durationMs:120_000,
      technical:{acquisition:{sponsorBlock:{version:1,timelineMode:'source',sourceDurationMs:120_000,cuts:[{startMs:0,endMs:10_000},{startMs:40_000,endMs:50_000},{startMs:110_000,endMs:120_000}]}}}};
    const start=ms('2026-10-26T08:31');
    const rows=buildChildrenSchedule([m],'cuts',start,start+90_000,0,[],f.app);
    assert.equal(rows.length,1);assert.equal(rows[0]!.durationMs,90_000);
    assert.deepEqual(rows[0]!.playoutPlan!.segments.map(s=>s.type==='content'?[s.fromMs,s.toMs]:s.type),[[10_000,40_000],[50_000,110_000]]);
    assert.ok(rows[0]!.playoutPlan!.segments.every(s=>s.type==='content' && s.spliceSource));
    assert.deepEqual(programmeParts(m,90_000).map(p=>[p.fromMs,p.toMs]),[[0,90_000]]);
    const legacy={...m,durationMs:90_000,technical:{acquisition:{sponsorBlock:{version:1,sourceDurationMs:120_000,cuts:[{startMs:40_000,endMs:70_000}]}}}};
    const old=buildChildrenSchedule([legacy],'legacy',start,start+90_000,0,[],f.app);
    assert.equal(old[0]!.durationMs,90_000);
    assert.equal(old[0]!.playoutPlan!.segments.reduce((n,s)=>n+s.durationMs,0),90_000);
    assert.deepEqual(old[0]!.playoutPlan!.segments.map(s=>s.type==='content'?[s.fromMs,s.toMs]:s.type),[[0,90_000]]);
  }finally{f.close();}
});
test('a shared operation cache refreshes source ranges after catalogue replacement',()=>{
  const f=fixture();try {
    f.app.children!.slots=[];
    const base=f.media.find(m=>m.showId==='bluey')!;
    const make=(endMs:number)=>({...base,durationMs:120_000,technical:{acquisition:{sponsorBlock:{version:1,timelineMode:'source',sourceDurationMs:120_000,cuts:[{startMs:30_000,endMs}]}}}});
    const state=childrenState(),fillers={state,ads:[],clips:[],bumpers:[]};
    const start=ms('2026-10-26T08:31');
    const media=make(60_000);
    buildChildrenSchedule([media],'cache',start,start+90_000,0,[],f.app,fillers);
    media.technical.acquisition.sponsorBlock.cuts[0]!.endMs=90_000;
    const next=start+86_400_000;
    const rows=buildChildrenSchedule([media],'cache',next,next+60_000,0,[],f.app,fillers);
    assert.equal(rows[0]!.durationMs,60_000);
    assert.deepEqual(rows[0]!.playoutPlan!.segments.map(s=>s.type==='content'?[s.fromMs,s.toMs]:s.type),[[0,30_000],[90_000,120_000]]);
  }finally{f.close();}
});

test('rerun rejects a frozen plan when the same media id gains a source cut',()=>{
  const f=fixture();try {
    const media={...f.media.find(m=>m.showId==='bluey')!,durationMs:60_000};
    f.app.children!.slots=[{time:'09:30',minutes:1,showId:'bluey'}];
    const start=ms('2026-10-26T09:30');
    const first=buildChildrenSchedule([media],'rerun',start,start+60_000,0,[],f.app,{ads:[],bumpers:[],clips:[]});
    f.app.children!.slots=[{time:'09:30',minutes:1,showId:'bluey',rerunOf:'09:30'}];
    const changed={...media,technical:{acquisition:{sponsorBlock:{version:1,timelineMode:'source',sourceDurationMs:60_000,cuts:[{startMs:30_000,endMs:50_000}]}}}};
    const clip={id:'fill',title:'Fill',kind:'silent' as const,mediaPath:media.mediaPath,durationMs:20_000,languages:['zxx'],synopsis:'Fill'};
    const next=start+86_400_000;
    const rows=buildChildrenSchedule([changed],'rerun',next,next+60_000,0,first,f.app,{ads:[],bumpers:[],clips:[clip]});
    assert.equal(rows[0]!.playoutPlan!.assembly!.rerunOf,undefined);
    assert.deepEqual(rows[0]!.playoutPlan!.segments.map(s=>s.type==='content'?[s.fromMs,s.toMs]:s.type),[[0,30_000],[50_000,60_000]]);
    assert.deepEqual(validateTimeline(rows),[]);
  }finally{f.close();}
});
test('rerun does not replay a seasonal ad after its availability ends',()=>{
  const f=fixture();try {
    f.app.children!.slots=[{time:'09:30',minutes:3,showId:'bluey'}];f.app.children!.adBreakEveryMinutes=1;
    f.app.advertising={enabled:true,root:f.root,programmeInterval:2,minEditorialMinutes:16,targetSeconds:{min:0,max:60},searchWindowMinutes:2,minimumBreakpointScore:50,bumperManifest:path.join(f.root,'bumpers.json')};
    f.app.station!.profiles.lkp.advertising=true;
    const m={...f.media.find(m=>m.showId==='bluey')!,durationMs:120_000,
      technical:{acquisition:{sponsorBlock:{version:1,timelineMode:'source',sourceDurationMs:120_000,cuts:[{startMs:70_000,endMs:80_000}]}}}};
    const ad={id:'christmas',title:'Christmas',sourceUrl:'https://example.test',language:'de',durationMs:20_000,mediaPath:m.mediaPath,enabled:true,tags:['christmas'],ageSuitability:'all-ages',sourceMetadata:{}};
    const clip={id:'fill',title:'Fill',kind:'silent' as const,mediaPath:m.mediaPath,durationMs:30_000,languages:['zxx'],synopsis:'Fill'};
    const ident={...clip,id:'ident',kind:'ident' as const,durationMs:5000};
    const fillers={ads:[ad],clips:[ident,clip],bumpers:[{character:'sisi' as const,mediaPath:m.mediaPath,durationMs:5000}]};
    const start=ms('2026-12-25T09:30');
    const first=buildChildrenSchedule([m],'seasonal',start,start+140_000,0,[],f.app,fillers);
    assert.ok(first[0]!.playoutPlan!.segments.some(s=>s.type==='ad'));
    f.app.children!.slots=[{time:'09:30',minutes:3,showId:'bluey',rerunOf:'09:30'}];
    const next=ms('2026-12-26T09:30');
    const rows=buildChildrenSchedule([m],'seasonal',next,next+140_000,0,first,f.app,fillers);
    assert.equal(rows[0]!.playoutPlan!.assembly!.rerunOf,undefined);
    assert.ok(rows.every(e=>e.playoutPlan!.segments.every(s=>s.type!=='ad')));
    assert.deepEqual(validateTimeline(rows),[]);
  }finally{f.close();}
});

test('an eligible SponsorBlock join offers an ad without extending the slot',()=>{
  const f=fixture();try {
    f.app.children!.slots=[];f.app.children!.adBreakEveryMinutes=1;
    f.app.advertising={enabled:true,root:f.root,programmeInterval:2,minEditorialMinutes:16,targetSeconds:{min:0,max:60},searchWindowMinutes:2,minimumBreakpointScore:50,bumperManifest:path.join(f.root,'bumpers.json')};
    f.app.station!.profiles.lkp.advertising=true;
    const m={...f.media.find(m=>m.showId==='bluey')!,durationMs:120_000,
      technical:{acquisition:{sponsorBlock:{version:1,timelineMode:'source',sourceDurationMs:120_000,cuts:[{startMs:70_000,endMs:80_000}]}}}};
    const ad={id:'a',title:'Ad',sourceUrl:'https://example.test',language:'de',durationMs:20_000,mediaPath:m.mediaPath,enabled:true,tags:[],ageSuitability:'all-ages',sourceMetadata:{}};
    const fillers={ads:[ad],clips:JSON.parse(fs.readFileSync(f.app.intermissions!.manifest,'utf8')).clips,bumpers:[{character:'sisi' as const,mediaPath:m.mediaPath,durationMs:5000}]};
    const start=ms('2026-10-26T08:31');
    const rows=buildChildrenSchedule([m],'cut-ad',start,start+140_000,0,[],f.app,fillers);
    assert.equal(rows.length,1);assert.equal(rows[0]!.durationMs,140_000);
    assert.deepEqual(rows[0]!.playoutPlan!.segments.map(s=>s.type),['content','ad-ident','ad','intermission','content']);
    assert.deepEqual(rows[0]!.playoutPlan!.segments.flatMap(s=>s.type==='content'?[[s.fromMs,s.toMs]]:[]),[[0,70_000],[80_000,120_000]]);
    assert.deepEqual(validateTimeline(rows),[]);
  }finally{f.close();}
});
test('a SponsorBlock ad that crosses midnight counts against its start day',()=>{
  const f=fixture();try {
    f.app.children!.slots=[{time:'23:59',minutes:3,showId:'bluey'}];f.app.children!.adBreakEveryMinutes=1;f.app.children!.maximumAdPlaysPerDay=1;
    f.app.advertising={enabled:true,root:f.root,programmeInterval:2,minEditorialMinutes:16,targetSeconds:{min:0,max:60},searchWindowMinutes:2,minimumBreakpointScore:50,bumperManifest:path.join(f.root,'bumpers.json')};
    f.app.station!.profiles.lkp.advertising=true;
    const original=f.media.find(m=>m.showId==='bluey')!;
    const m={...original,durationMs:120_000,technical:{childrenPolicy:{...childrenPolicy(original,f.app.children!)!,excludedDayparts:[]},acquisition:{sponsorBlock:{version:1,timelineMode:'source',sourceDurationMs:120_000,cuts:[{startMs:50_000,endMs:60_000}]}}}};
    const ad={id:'a',title:'Ad',sourceUrl:'https://example.test',language:'de',durationMs:20_000,mediaPath:m.mediaPath,enabled:true,tags:[],ageSuitability:'all-ages',sourceMetadata:{}};
    const state=childrenState(),fillers={state,ads:[ad],clips:JSON.parse(fs.readFileSync(f.app.intermissions!.manifest,'utf8')).clips,bumpers:[{character:'sisi' as const,mediaPath:m.mediaPath,durationMs:5000}]};
    const start=ms('2026-10-26T23:59');
    const rows=buildChildrenSchedule([m],'midnight',start,start+140_000,0,[],f.app,fillers);
    assert.deepEqual(rows[0]!.playoutPlan!.segments.map(s=>s.type),['content','ad-ident','ad','intermission','content']);
    assert.equal(state.dailyAdUses.get('2026-10-26:a'),1);
    assert.equal(state.dailyAdUses.get('2026-10-27:a'),undefined);
    assert.equal(state.lastAdEnd,ms('2026-10-27T00:00:15'));
  }finally{f.close();}
});
test('a cut opportunity does not strand an unfillable hard-boundary tail',()=>{
  const f=fixture();try {
    f.app.children!.slots=[];f.app.children!.adBreakEveryMinutes=1;
    f.app.advertising={enabled:true,root:f.root,programmeInterval:2,minEditorialMinutes:16,targetSeconds:{min:0,max:60},searchWindowMinutes:2,minimumBreakpointScore:50,bumperManifest:path.join(f.root,'bumpers.json')};
    f.app.station!.profiles.lkp.advertising=true;
    const m={...f.media.find(m=>m.showId==='bluey')!,durationMs:120_000,
      technical:{acquisition:{sponsorBlock:{version:1,timelineMode:'source',sourceDurationMs:120_000,cuts:[{startMs:70_000,endMs:80_000}]}}}};
    const ad={id:'a',title:'Ad',sourceUrl:'https://example.test',language:'de',durationMs:20_000,mediaPath:m.mediaPath,enabled:true,tags:[],ageSuitability:'all-ages',sourceMetadata:{}};
    const clip={id:'fill',title:'Fill',kind:'silent' as const,mediaPath:m.mediaPath,durationMs:37_000,languages:['zxx'],synopsis:'Fill'};
    const fillers={ads:[ad],clips:[{...clip,id:'ident',kind:'ident' as const,durationMs:5000},clip],bumpers:[{character:'sisi' as const,mediaPath:m.mediaPath,durationMs:5000}]};
    const start=ms('2026-10-26T08:31');
    const rows=buildChildrenSchedule([m],'hard-cut',start,start+147_000,0,[],f.app,fillers);
    assert.deepEqual(rows[0]!.playoutPlan!.segments.map(s=>s.type),['content','content']);
    assert.equal(rows.at(-1)!.endsAtMs,start+147_000);
    assert.deepEqual(validateTimeline(rows),[]);
  }finally{f.close();}
});
test('an empty age-eligible library refuses generation instead of scheduling holding screens',()=>{
  const f=fixture();try{
    assert.throws(()=>buildChildrenSchedule([],'empty',ms('2026-10-26T06:00'),ms('2026-10-26T20:00'),0,[],f.app),/No playable age-eligible/);
  }finally{f.close();}
});

test('a show with few episodes gets no more airtime than they fill once a week',()=>{
  const f=fixture();try{
    f.app.children!.slots=[];f.app.children!.balanceShows=true;
    const long=Array.from({length:60},(_,i)=>{const m=item('tom-und-jerry',i+100,7*60_000);m.mediaPath=f.media[0]!.mediaPath;return m;});
    const media=[...f.media.filter(m=>m.showId==='bobo-siebenschlaefer'||m.showId==='der-kleine-maulwurf'),...long];
    const plays=(limit?:number)=>{
      if(limit)f.app.children!.weeklyPlaysPerEpisode=limit;else delete f.app.children!.weeklyPlaysPerEpisode;
      return buildChildrenSchedule(media,'small',ms('2026-10-26T08:00'),ms('2026-10-26T18:00'),0,[],f.app)
        .flatMap(e=>e.playoutPlan?.assembly?.sources??[]).filter(s=>s.mediaId.startsWith('bobo')).length;
    };
    assert.ok(plays(1)<plays(),`${plays(1)} < ${plays()}`);
  }finally{f.close();}
});
test('regular updates continue a show where it left off instead of starting it again',()=>{
  const f=fixture();try{
    const from=ms('2026-10-26T09:30'),until=ms('2026-10-26T10:00'),bluey=f.media.filter(m=>m.showId==='bluey');
    // Episodes 1 to 6 aired three weeks ago, before the part of the timetable that a planner sees.
    const history=bluey.slice(0,6).map((m,i)=>({mediaId:m.id,count:1,lastAtMs:from-(21*24-i)*3600_000}));
    const fillers={clips:readRotationLibrary(f.app),ads:[],bumpers:[]};
    const episodes=(rows:ScheduleEntry[])=>rows.flatMap(e=>e.playoutPlan?.assembly?.sources??[]).map(s=>f.media.find(m=>m.id===s.mediaId)!).filter(m=>m.showId==='bluey').map(m=>m.episode);
    assert.equal(episodes(buildChildrenSchedule(f.media,'fresh',from,until,0,[],f.app,fillers))[0],1);
    assert.equal(episodes(buildChildrenSchedule(f.media,'fresh',from,until,0,[],f.app,{...fillers,history}))[0],7);
  }finally{f.close();}
});
test('bounded acquisition publication preserves distant events, EPG identities and the full horizon',()=>{
  const f=fixture();try{
    const start=ms('2026-10-26T06:00'),end=ms('2026-10-30T06:00');
    const rows=buildScheduleEntries(f.media,'test',start,end,0,[],schedulePlanning(f.db,f.app));
    f.db.insertSchedule(rows);
    const unchangedAfter=ms('2026-10-28T06:00');
    const omitSequence=({sequence,...row}:ScheduleEntry)=>row;
    const original=f.db.listSchedule(unchangedAfter,end).map(omitSequence);
    const result=rebuildFutureSchedule(f.db,f.app,ms('2026-10-26T10:00'),{
      untilMs:ms('2026-10-27T21:00'),
    });
    assert.equal(result.lastMs,end);assert.ok(result.removed>0);
    assert.deepEqual(f.db.listSchedule(unchangedAfter,end).map(omitSequence),original);
    assert.deepEqual(validateTimeline(f.db.listSchedule(start,end)),[]);
  }finally{f.close();}
});
test('an update plans around booked trailers and keeps their break and programme',()=>{
  const f=fixture();try{
    const start=ms('2026-10-26T06:00'),end=ms('2026-10-30T06:00'),from=ms('2026-10-26T10:00');
    // Films of many lengths, so that the planner can end a part exactly where a kept one begins.
    const library=JSON.parse(fs.readFileSync(f.app.intermissions!.manifest,'utf8'));
    for(let i=1;i<=60;i++)library.clips.push({...library.clips[1],id:`film-${i}`,durationMs:i*1000});
    fs.writeFileSync(f.app.intermissions!.manifest,JSON.stringify(library));
    f.app.children!.identBetweenEpisodes=true;
    f.db.insertSchedule(buildScheduleEntries(f.media,'before',start,end,0,[],schedulePlanning(f.db,f.app)));
    const old=f.db.listSchedule(start,end);
    const booked=[['2026-10-26','T10:30'],['2026-10-27','T15:30']].map(([day,after])=>{
      for(const slot of old.filter(e=>e.showId==='lkp-intermissions'&&e.startsAtMs>=ms(day!+after)&&e.startsAtMs<ms(day+'T19:00'))){
        const target=old.find(e=>!e.showId.startsWith('lkp-')&&e.startsAtMs>=slot.endsAtMs+5*60_000)!;
        if(target.startsAtMs<Math.min(ms(day+'T19:30'),slot.endsAtMs+3*3600_000))return {slot,target};
      }
      throw new Error('The fixture has no place for a trailer on '+day);
    });
    const keep=booked.map(({slot,target})=>({fromMs:slot.startsAtMs,toMs:target.startsAtMs+1}));
    f.app.schedule.seed='after';
    const fresh={...item('bluey',99,7*60_000),mediaPath:path.join(f.root,'fresh.mp4')};fs.writeFileSync(fresh.mediaPath,'fixture');f.db.upsertMedia([fresh]);f.media.push(fresh);
    const result=rebuildFutureSchedule(f.db,f.app,from,{untilMs:ms('2026-10-27T21:00'),keep});
    const rows=f.db.listSchedule(start,end),same=({sequence,...e}:ScheduleEntry)=>e;
    assert.deepEqual(validateTimeline(rows),[]);
    for(const e of booked.flatMap(b=>[b.slot,b.target]))assert.deepEqual(same(f.db.currentAt(e.startsAtMs)!),same(e));
    assert.ok(rows.some(e=>e.playoutPlan?.segments.some(s=>s.type==='content'&&s.mediaId===fresh.id)),'a new download gets airtime');
    // The rest of both days is new, not just the nights.
    const ids=new Set(old.map(e=>e.id));
    for(const day of ['2026-10-26','2026-10-27'])assert.ok(rows.some(e=>e.presentation?.profile==='lkp'&&!ids.has(e.id)&&e.startsAtMs>=ms(day+'T10:30')&&e.startsAtMs<ms(day+'T20:00')),day);
    assert.ok(result.removed>0);
    // The fixture has no night programmes, so its nights are one long station card.
    assert.deepEqual(auditSchedule(rows,f.db.listMedia(),f.app).errors.filter(e=>!e.startsWith('Static logo')),[]);
    // A booked programme that can no longer air does not hold its place.
    const gone=f.media.find(m=>m.id===booked[1]!.target.mediaId)!;
    fs.rmSync(gone.mediaPath);
    f.db.upsertMedia(f.media.map(m=>m.id===gone.id?{...m,enabled:false}:m));
    f.app.schedule.seed='third';
    rebuildFutureSchedule(f.db,f.app,from,{untilMs:ms('2026-10-27T21:00'),keep});
    assert.ok(f.db.listSchedule(from,ms('2026-10-27T21:00')).every(e=>!e.playoutPlan?.segments.some(s=>s.type==='content'&&s.mediaId===gone.id)));
    assert.deepEqual(validateTimeline(f.db.listSchedule(start,end)),[]);
  }finally{f.close();}
});
test('children programming ends exactly where kept programmes begin, also just after a slot',()=>{
  const f=fixture();try{
    let planned=0;
    f.app.children!.adBreakEveryMinutes=30;f.app.station!.profiles.lkp.advertising=true;
    f.app.advertising={enabled:true,root:f.root,programmeInterval:2,minEditorialMinutes:16,targetSeconds:{min:0,max:60},searchWindowMinutes:2,minimumBreakpointScore:50,bumperManifest:path.join(f.root,'bumpers.json')};
    const ads=Array.from({length:40},(_,i)=>({id:`a${i}`,title:'Ad',sourceUrl:'https://example.test',language:'de',durationMs:9_000+i*1_237,mediaPath:f.media[0]!.mediaPath,enabled:true,tags:[],ageSuitability:'all-ages',sourceMetadata:{}}));
    const fillers={ads,clips:readRotationLibrary(f.app),bumpers:[{character:'sisi' as const,mediaPath:f.media[0]!.mediaPath,durationMs:5000}]};
    // A slot starts at 18:30: every end near it has to be met to the millisecond.
    for(const offset of [-4000,-245,0,1,245,1000,2500,4000,4999]) {
      const end=ms('2026-10-26T18:30')+offset;
      for(const seed of ['a','b','c']) {
        let rows:ScheduleEntry[];
        try{rows=buildChildrenSchedule(f.media,seed,ms('2026-10-26T16:54:30'),end,0,[],f.app,fillers);}
        catch(error){assert.match(String(error),/cannot close|can fill children/);continue;}
        planned++;assert.equal(rows.at(-1)!.endsAtMs,end,`${seed} ${offset}`);assert.deepEqual(validateTimeline(rows),[]);
      }
    }
    assert.ok(planned>0);
  }finally{f.close();}
});
test('atomic age regeneration preserves current, history, Nacht identities and rolls back failure',()=>{
  const f=fixture();try{
    const start=ms('2026-10-26T06:00'),end=ms('2026-10-28T06:00');
    const rows=buildScheduleEntries(f.media,'test',start,end,0,[],schedulePlanning(f.db,f.app));f.db.insertSchedule(rows);
    const night=f.db.listSchedule(start,end).filter(e=>e.presentation?.profile==='ln');
    const before=f.db.currentAt(ms('2026-10-26T08:35'))!;
    const result=setChildrenAge(f.db,f.app,6,1,ms('2026-10-26T08:35'));
    assert.deepEqual(f.db.currentAt(before.startsAtMs),before);
    assert.ok(result.startMs>=before.endsAtMs);
    assert.deepEqual(f.db.listSchedule(start,end).filter(e=>e.presentation?.profile==='ln').map(({sequence,...e})=>e),night.map(({sequence,...e})=>e));
    const reopened=config(f.root);reopened.children=loadChildrenConfig(path.resolve('.'))!;childrenSettings(f.db,reopened);
    assert.equal(reopened.children!.targetAgeYears,6);
    const snapshot=f.db.listSchedule(start,end);assert.deepEqual(validateTimeline(snapshot),[]);
    fs.writeFileSync(f.app.intermissions!.manifest,'{}');
    assert.throws(()=>setChildrenAge(f.db,f.app,3,1,ms('2026-10-27T07:00')));
    assert.deepEqual(f.db.listSchedule(start,end),snapshot);
    assert.equal(f.db.db.prepare('SELECT target_age FROM children_settings').pluck().get(),6);
  }finally{f.close();}
});
test('weekday/weekend barriers and both DST transitions stay gap-free',()=>{
  const f=fixture();try{
    for(const date of ['2026-03-28','2026-10-24','2026-10-26']) {
      const start=ms(`${date}T06:00`),end=DateTime.fromMillis(start,{zone:'Europe/Prague'}).plus({days:1}).toMillis();
      const rows=buildScheduleEntries(f.media,'dst',start,end,0,[],schedulePlanning(f.db,f.app));
      assert.deepEqual(validateTimeline(rows),[]);
      assert.ok(rows.every(e=>e.endsAtMs<=profileWindow(e.startsAtMs,f.app.station!).endsAtMs));
      const evening=rows.find(e=>e.presentation?.profile==='ln');
      assert.equal(DateTime.fromMillis(evening!.startsAtMs,{zone:'Europe/Prague'}).hour,date==='2026-10-26'?20:21);
    }
  }finally{f.close();}
});
test('runtime age guard rejects stale assemblies and checks every source',()=>{
  const f=fixture();try{
    const rows=buildChildrenSchedule(f.media,'guard',ms('2026-10-26T08:00'),ms('2026-10-26T08:30'),0,[],f.app);
    const e=rows[0]!,m=f.media.find(m=>m.id===e.mediaId)!;
    const catalogue=new Map(f.media.map(m=>[m.id,m]));
    assert.ok(channelEntryAllowed(e,m,f.app.station!,e.startsAtMs,f.app.children,catalogue));
    f.app.children!.targetAgeYears=6;
    assert.ok(!channelEntryAllowed(e,m,f.app.station!,e.startsAtMs,f.app.children,catalogue));
    f.app.children!.effectiveAtMs=e.endsAtMs;
    assert.ok(channelEntryAllowed(e,m,f.app.station!,e.startsAtMs,f.app.children,catalogue));
  }finally{f.close();}
});

test('weather replaces normal content in its reserved window, preserving fixed clocks and every subsequent EPG identity',async()=>{
  const {publishWeather}=await import('../src/weather/publish.js');
  const f=fixture();try{
    const from=ms('2099-10-26T06:00'),until=ms('2099-10-28T06:00');
    f.db.insertSchedule(buildScheduleEntries(f.media,'weather',from,until,0,[],schedulePlanning(f.db,f.app)));
    const old=f.db.listSchedule(from,until),window=old.find(e=>e.presentation?.block==='weather')!;
    const following=old.filter(e=>e.startsAtMs>=window.startsAtMs);
    const windowEnd=following.slice(0,following.findIndex(e=>e.presentation?.block!=='weather')).at(-1)!.endsAtMs;
    const subtitles=path.join(f.root,'weather.srt');fs.writeFileSync(subtitles,'');
    const entry=publishWeather({id:'weather-test',title:'Test weather',edition:'morning',generatedAt:new Date(from).toISOString(),validFrom:new Date(from).toISOString(),validUntil:new Date(ms('2099-10-26T12:00')).toISOString(),durationMs:90_000,mediaPath:f.media[0]!.mediaPath,subtitlePath:subtitles,preview:false},f.db,f.app,from);
    assert.equal(entry.startsAtMs,window.startsAtMs);
    assert.deepEqual([entry.showTitle,entry.episodeTitle],['Die Wetterfreunde','Am Morgen']);
    assert.deepEqual(validateTimeline(f.db.listSchedule(from,until)),[]);
    assert.deepEqual(f.db.listSchedule(windowEnd,until).map(({sequence,...e})=>e),old.filter(e=>e.startsAtMs>=windowEnd).map(({sequence,...e})=>e));
    assert.throws(()=>publishWeather({id:'too-long',title:'Too long',edition:'morning',generatedAt:new Date(from).toISOString(),validFrom:new Date(from).toISOString(),validUntil:new Date(ms('2099-10-26T12:00')).toISOString(),durationMs:6*60_000,mediaPath:f.media[0]!.mediaPath,subtitlePath:subtitles,preview:false},f.db,f.app,from));
    // A later update keeps the edition, including the label that marks its window.
    const {sequence:_sequence,...edition}=f.db.currentAt(entry.startsAtMs)!;f.app.schedule.seed='later';
    rebuildFutureSchedule(f.db,f.app,from);
    const {sequence:_later,...kept}=f.db.currentAt(entry.startsAtMs)!;assert.deepEqual(kept,edition);
  }finally{f.close();}
});
test('a due ad break follows the weather as it follows any show',()=>{
  const f=fixture();try{
    f.app.children!.slots=[];f.app.children!.adBreakEveryMinutes=30;
    f.app.advertising={enabled:true,root:f.root,programmeInterval:2,minEditorialMinutes:16,targetSeconds:{min:0,max:60},searchWindowMinutes:2,minimumBreakpointScore:50,bumperManifest:path.join(f.root,'bumpers.json')};
    f.app.station!.profiles.lkp.advertising=true;
    const m=f.media.find(m=>m.showId==='bluey')!,start=ms('2099-10-26T15:02');
    const ad={id:'ad',title:'Ad',sourceUrl:'https://example.test',language:'de',durationMs:20_000,mediaPath:m.mediaPath,enabled:true,tags:[],ageSuitability:'all-ages',sourceMetadata:{}};
    const weather:ScheduleEntry={id:'w',sequence:0,mediaId:'weather-1',showId:'lkp-weather',showTitle:'Die Wetterfreunde',episodeTitle:'Am Nachmittag',description:'',startsAtMs:start-120_000,endsAtMs:start,durationMs:120_000,mediaPath:m.mediaPath,subtitleLanguages:[],listingVisibility:'public',presentation:{profile:'lkp',kind:'programme',block:'weather'}};
    const plan=(noBreakAfterWeather:boolean)=>buildChildrenSchedule(f.media,'after-weather',start,start+30*60_000,1,[weather],f.app,{ads:[ad],clips:readRotationLibrary(f.app),bumpers:[{character:'sisi' as const,mediaPath:m.mediaPath,durationMs:5000}],noBreakAfterWeather});
    assert.equal(plan(false)[0]!.showId,'lkp-advertising');
    assert.notEqual(plan(true)[0]!.showId,'lkp-advertising');
  }finally{f.close();}
});
test('a break after the weather never meets an ident that was already planned there',async()=>{
  const {publishWeather}=await import('../src/weather/publish.js');
  const f=fixture();try{
    const from=ms('2099-10-26T06:00'),until=ms('2099-10-28T06:00');
    const planned=buildScheduleEntries(f.media,'weather',from,until,0,[],schedulePlanning(f.db,f.app));
    const first=planned.findIndex(e=>e.presentation?.block==='weather'),after=planned.findIndex((e,i)=>i>first && e.presentation?.block!=='weather');
    const at=planned[after]!.startsAtMs,clip=readRotationLibrary(f.app)[0]!;
    const ident:ScheduleEntry={id:'planned-ident',sequence:after,mediaId:'intermission-ident',showId:'lkp-intermissions',showTitle:'LKP',episodeTitle:clip.title,description:'',
      startsAtMs:at,endsAtMs:at+5000,durationMs:5000,mediaPath:clip.mediaPath,audioLanguage:'zxx',subtitleLanguages:[],listingVisibility:'hidden',presentation:{profile:'lkp',kind:'programme'}};
    const before=[...planned.slice(0,after),ident];
    f.db.insertSchedule([...before,...buildScheduleEntries(f.media,'weather',at+5000,until,after+1,before,schedulePlanning(f.db,f.app))]);
    const subtitles=path.join(f.root,'weather.srt');fs.writeFileSync(subtitles,'');
    // Leaves exactly the eleven seconds of the short film before the planned ident.
    const entry=publishWeather({id:'weather-test',title:'Test weather',edition:'morning',generatedAt:new Date(from).toISOString(),validFrom:new Date(from).toISOString(),validUntil:new Date(ms('2099-10-26T12:00')).toISOString(),
      durationMs:at-planned[first]!.startsAtMs-11_000,mediaPath:f.media[0]!.mediaPath,subtitlePath:subtitles,preview:false},f.db,f.app,from);
    const rows=f.db.listSchedule(entry.startsAtMs,until);
    assert.deepEqual(validateTimeline(rows),[]);
    assert.ok(rows.some(e=>e.startsAtMs===at+5000));
    assert.ok(!rows.slice(0,6).some((e,i,all)=>e.showId==='lkp-intermissions' && all[i+1]?.showId==='lkp-intermissions'),JSON.stringify(rows.slice(0,6).map(e=>[e.mediaId,e.durationMs])));
  }finally{f.close();}
});
test('completed assemblies account for every source once and retain source history after a restart',()=>{
  const f=fixture();try{
    const rows=buildChildrenSchedule(f.media,'history',ms('2026-10-26T09:30'),ms('2026-10-26T10:00'),0,[],f.app);
    f.db.insertSchedule(rows);const e=rows[0]!;
    f.db.startPlayback({id:'assembly-play',scheduleEntryId:e.id,plannedStartMs:e.startsAtMs,plannedEndMs:e.endsAtMs,actualStartMs:e.startsAtMs,initialSeekMs:0,coldStartResume:false,status:'started'});
    f.db.finishPlayback('assembly-play','completed');f.db.finishPlayback('assembly-play','completed');
    const history=f.db.db.prepare('SELECT * FROM media_rotation_history').all() as {played_count:number}[];
    assert.equal(history.length,e.playoutPlan!.assembly!.sources.length);assert.ok(history.every(r=>r.played_count===1));
  }finally{f.close();}
});
test('weekend films stay intact and repeat the exact Saturday block on Sunday',()=>{
  const f=fixture(6);try{
    const film={...f.media[0]!,id:'film',showId:'wreck-it-ralph',durationMs:101*60_000,technical:{catalogue:{version:1,kind:'movie'}}};
    const saturday=buildChildrenSchedule([...f.media,film],'film',ms('2026-10-24T19:00'),ms('2026-10-24T21:00'),0,[],f.app);
    assert.equal(saturday[0]!.mediaId,'film');assert.equal(saturday[0]!.durationMs,film.durationMs);
    const sunday=buildChildrenSchedule([...f.media,film],'film',ms('2026-10-25T19:00'),ms('2026-10-25T21:00'),saturday.length,saturday,f.app);
    assert.deepEqual(sunday[0]!.playoutPlan!.segments,saturday[0]!.playoutPlan!.segments);
    assert.equal(sunday[0]!.playoutPlan!.assembly!.rerunOf,saturday[0]!.id);
  }finally{f.close();}
});

test('short programmes may finish a few seconds late and leave no scheduled pauses',()=>{
  const f=fixture();try{
    f.app.children!.slots.push({time:'10:00',minutes:30,showId:'bluey'});
    const bluey=f.media.filter(m=>m.showId==='bluey').map(m=>({...m,durationMs:7*60_000+1000}));
    const short=f.media.filter(m=>m.showId==='der-kleine-maulwurf').map(m=>({...m,durationMs:m.durationMs===5_000?5_000:30_000}));
    const rows=buildChildrenSchedule([...bluey,...short],'soft',ms('2026-10-26T09:30'),ms('2026-10-26T10:30'),0,[],f.app);
    assert.deepEqual(validateTimeline(rows),[]);
    assert.ok(rows.every(e=>e.presentation?.kind!=='gap' && !e.presentation?.loop && e.episodeTitle!=='Eine kleine Pause'));
    const next=slotEntry(rows,'10:00');
    assert.ok(Math.abs(next.startsAtMs-ms('2026-10-26T10:00'))<=5000);
    assert.ok(next.startsAtMs>ms('2026-10-26T10:00'),'whole shorts can finish after the nominal anchor');
    for(const e of rows) for(const source of e.playoutPlan?.assembly?.sources ?? []) {
      const original=[...bluey,...short].find(m=>m.id===source.mediaId)!;
      assert.equal(source.toMs-source.fromMs,original.durationMs);
    }
    assert.equal(rows.at(-1)!.endsAtMs,ms('2026-10-26T10:30'));
  }finally{f.close();}
});
test('approved ad fillers include WERBUNG and never admit unknown-age ads',()=>{
  const f=fixture();try{
    f.app.advertising={enabled:true,root:f.root,programmeInterval:2,minEditorialMinutes:16,targetSeconds:{min:30,max:60},searchWindowMinutes:2,minimumBreakpointScore:50,bumperManifest:path.join(f.root,'bumpers.json')};
    const media=f.media.filter(m=>m.showId==='bluey');
    const ad={id:'approved',title:'Approved family ad',sourceUrl:'https://example.test/ad',language:'de',durationMs:25_000,mediaPath:media[0]!.mediaPath,enabled:true,tags:[],ageSuitability:'all-ages',sourceMetadata:{}};
    const fillers={ads:[ad],clips:JSON.parse(fs.readFileSync(f.app.intermissions!.manifest,'utf8')).clips,bumpers:[{character:'sisi' as const,mediaPath:media[0]!.mediaPath,durationMs:5000}]};
    const rows=buildChildrenSchedule(media,'ads',ms('2026-10-26T09:30'),ms('2026-10-26T09:37:35'),0,[],f.app,fillers);
    const pod=rows.find(e=>e.showId==='lkp-advertising')!;assert.ok(pod);
    assert.equal(pod.playoutPlan!.segments[0]!.type,'ad-ident');
    assert.ok(channelEntryAllowed(pod,undefined,f.app.station!,pod.startsAtMs,f.app.children));
    fillers.ads=[{...ad,ageSuitability:'unknown'}];
    assert.throws(()=>buildChildrenSchedule(media,'ads',ms('2026-10-26T09:30'),ms('2026-10-26T09:37:35'),0,[],f.app,fillers),/No playable/);
  }finally{f.close();}
});

test('Christmas ad fillers are admitted only on December 1–25 and retain the calendar restriction',()=>{
  const f=fixture();try{
    f.app.advertising={enabled:true,root:f.root,programmeInterval:2,minEditorialMinutes:16,targetSeconds:{min:30,max:60},searchWindowMinutes:2,minimumBreakpointScore:50,bumperManifest:path.join(f.root,'bumpers.json')};
    const media=f.media.filter(m=>m.showId==='bluey');
    const ad={id:'christmas',title:'Christmas family ad',sourceUrl:'https://example.test/ad',language:'de',durationMs:25_000,mediaPath:media[0]!.mediaPath,enabled:true,tags:['christmas'],ageSuitability:'all-ages',sourceMetadata:{}};
    const fillers={ads:[ad],clips:JSON.parse(fs.readFileSync(f.app.intermissions!.manifest,'utf8')).clips,bumpers:[{character:'sisi' as const,mediaPath:media[0]!.mediaPath,durationMs:5000}]};
    for(const [date,expected] of [['2026-11-30',false],['2026-12-01',true],['2026-12-25',true],['2026-12-26',false]] as const) {
      if(!expected) {assert.throws(()=>buildChildrenSchedule(media,'ads',ms(`${date}T09:30`),ms(`${date}T09:37:35`),0,[],f.app,fillers),/No playable/);continue;}
      const rows=buildChildrenSchedule(media,'ads',ms(`${date}T09:30`),ms(`${date}T09:37:35`),0,[],f.app,fillers);
      const spots=rows.flatMap(e=>e.playoutPlan?.segments ?? []).filter(s=>s.type==='ad');
      assert.equal(spots.length>0,expected,date);
      for(const spot of spots) assert.deepEqual(spot.tags,['christmas']);
    }
  }finally{f.close();}
});

test('a pre-upgrade acquisition compiler cannot overwrite the active age-aware schedule',()=>{
  const f=fixture();try{
    const from=ms('2026-10-26T06:00'),end=ms('2026-10-28T06:00');
    f.db.insertSchedule(buildScheduleEntries(f.media,'fence',from,end,0,[],schedulePlanning(f.db,f.app)));
    setChildrenAge(f.db,f.app,3,1,ms('2026-10-26T07:00'));
    const old=f.db.listSchedule(from,end);
    const next=old.find(e=>e.startsAtMs>=ms('2026-10-27T07:00') && e.playoutPlan?.assembly?.sources.length)!;
    const {playoutPlan:_plan,...legacy}=next;
    assert.throws(()=>f.db.db.transaction(()=>{
      f.db.db.prepare('DELETE FROM schedule_entries WHERE sequence>=?').run(next.sequence);
      f.db.insertSchedule([legacy]);
    }).immediate(),/requires source assemblies/);
    assert.deepEqual(f.db.listSchedule(from,end),old);
  }finally{f.close();}
});


test('curated unlabelled ads form pods and intermissions never touch across compiler calls',()=>{
  const f=fixture();try {
    f.app.advertising={enabled:true,root:f.root,programmeInterval:2,minEditorialMinutes:16,targetSeconds:{min:30,max:60},searchWindowMinutes:2,minimumBreakpointScore:50,bumperManifest:path.join(f.root,'bumpers.json')};
    const media=f.media.filter(m=>m.showId==='bluey');
    const ads=[15_000,20_000,25_000].map((durationMs,i)=>({id:`ad-${i}`,title:`Curated ad ${i}`,sourceUrl:'https://example.test/ad',language:'de',durationMs,mediaPath:media[0]!.mediaPath,enabled:true,tags:[],sourceMetadata:{}}));
    const fillers={ads,clips:JSON.parse(fs.readFileSync(f.app.intermissions!.manifest,'utf8')).clips,bumpers:[{character:'sisi' as const,mediaPath:media[0]!.mediaPath,durationMs:5000}]};
    const from=ms('2026-10-26T09:30'),end=ms('2026-10-26T09:38:05');
    const rows=buildChildrenSchedule(media,'pods',from,end,0,[],f.app,fillers);
    assert.ok(rows.some(e=>e.playoutPlan!.segments.filter(s=>s.type==='ad').length>1));
    assert.deepEqual(validateTimeline(rows),[]);
    assert.ok(rows.every((e,i)=>e.showId!=='lkp-intermissions'||rows[i-1]?.showId!=='lkp-intermissions'));
    const tail=buildChildrenSchedule(media,'pods',end,end+7*60_000,rows.length,rows,f.app,fillers);
    assert.equal(tail[0]?.showId,'bluey');
    assert.ok(tail.every((e,i)=>e.showId!=='lkp-intermissions'||(tail[i-1]??rows.at(-1))?.showId!=='lkp-intermissions'));
    f.db.insertSchedule(rows);childrenSettings(f.db,f.app);
    const previous=rows.find(e=>e.showId==='lkp-intermissions');
    if(previous)assert.throws(()=>f.db.insertSchedule([{...previous,id:'bad-neighbour',sequence:9999,startsAtMs:previous.endsAtMs,endsAtMs:previous.endsAtMs+previous.durationMs}]),/Consecutive LKP intermissions/);
  }finally{f.close();}
});

test('weather generation selects reserved windows, skipping ordinary programmes and Nacht',async()=>{
  const {weatherBoundary}=await import('../src/weather/boundary.js');
  const f=fixture();try {
    const from=ms('2099-10-26T06:00'),until=ms('2099-10-27T06:00');
    f.db.insertSchedule(buildScheduleEntries(f.media,'due-weather',from,until,0,[],schedulePlanning(f.db,f.app)));
    for(const time of ['06:05','15:00','18:30']) {
      const at=ms(`2099-10-26T${time}`);
      const found=weatherBoundary(f.db,f.app,at-5000,at+5*60_000,90_000)!;
      assert.ok(found,time);assert.equal(found.presentation?.block,'weather');assert.ok(Math.abs(found.startsAtMs-at)<=5000,time);
    }
    assert.equal(weatherBoundary(f.db,f.app,ms('2099-10-26T21:00'),until,90_000),undefined);
    assert.equal(weatherBoundary(f.db,f.app,ms('2099-10-26T15:00')-5000,ms('2099-10-26T15:05'),6*60_000),undefined);
  }finally{f.close();}
});


test('a tight hard handover keeps whole programmes and leaves room for real ads',()=>{
  const f=fixture();try {
    f.app.children!.slots=[];
    f.app.advertising={enabled:true,root:f.root,programmeInterval:2,minEditorialMinutes:16,targetSeconds:{min:30,max:60},searchWindowMinutes:2,minimumBreakpointScore:50,bumperManifest:path.join(f.root,'bumpers.json')};
    const media=f.media.filter(m=>m.showId==='bluey');
    const ads=[15_000,20_000,25_000,115_205].map((durationMs,i)=>({id:`hard-ad-${i}`,title:`Curated ad ${i}`,sourceUrl:'https://example.test/ad',language:'de',durationMs,mediaPath:media[0]!.mediaPath,enabled:true,tags:[],sourceMetadata:{}}));
    const fillers={ads,clips:JSON.parse(fs.readFileSync(f.app.intermissions!.manifest,'utf8')).clips,bumpers:[{character:'sisi' as const,mediaPath:media[0]!.mediaPath,durationMs:5000}]};
    for(const duration of [7*60_000+5_000,14*60_000+11_000,7*60_000+22_000,7*60_000+11_000,30*60_000+5_205]) {
      const start=ms('2026-10-26T07:30'),end=start+duration;
      const rows=buildChildrenSchedule(media,'tight-hard-tail',start,end,0,[],f.app,fillers);
      assert.equal(rows.at(-1)!.endsAtMs,end);assert.deepEqual(validateTimeline(rows),[]);
      assert.ok(rows.every((e,i)=>e.showId!=='lkp-intermissions'||rows[i-1]?.showId!=='lkp-intermissions'));
      assert.ok(rows.flatMap(e=>e.playoutPlan!.segments).filter(s=>s.type==='content').every(s=>s.durationMs===7*60_000));
    }
  }finally{f.close();}
});


test('hard filler closes with consecutive spots and a single default ident',()=>{
  const f=fixture();try {
    f.app.advertising={enabled:true,root:f.root,programmeInterval:2,minEditorialMinutes:16,targetSeconds:{min:30,max:60},searchWindowMinutes:2,minimumBreakpointScore:50,bumperManifest:path.join(f.root,'bumpers.json')};
    const media=f.media.filter(m=>m.showId==='bluey');
    const ads=[25_000,30_000,36_000].map((durationMs,i)=>({id:`hard-close-${i}`,title:'Curated ad',sourceUrl:'https://example.test/ad',language:'de',durationMs,mediaPath:media[0]!.mediaPath,enabled:true,tags:[],sourceMetadata:{}}));
    const fillers={ads,clips:JSON.parse(fs.readFileSync(f.app.intermissions!.manifest,'utf8')).clips,bumpers:(['haluschka','sisi','schalinka','knurpsi'] as const).map(character=>{
      const mediaPath=path.join(f.root,character+'.mp4');fs.writeFileSync(mediaPath,'');return {character,mediaPath,durationMs:5000};
    })};
    const start=ms('2026-10-26T07:30'),end=start+7*60_000+101_000;
    const rows=buildChildrenSchedule(media,'three-spot-close',start,end,0,[],f.app,fillers);
    assert.deepEqual(validateTimeline(rows),[]);assert.equal(rows.at(-1)!.endsAtMs,end);
    assert.equal(rows.filter(e=>e.showId==='lkp-advertising').length,1);
    assert.equal(rows.filter(e=>e.showId==='lkp-intermissions').length,0);
    assert.equal(rows[0]!.showId,'bluey');
    const pods = rows.filter(e=>e.showId==='lkp-advertising');
    assert.deepEqual(pods[0]!.playoutPlan!.segments.map(s=>s.type),['ad-ident','ad','ad','ad','intermission']);
    const legacy = pods.map(e=>{
      const row = structuredClone(e), first = row.playoutPlan!.segments[0]!;
      if (first.type !== 'ad-ident') throw Error('Missing bumper');
      first.character='haluschka';first.mediaPath=row.mediaPath=fillers.bumpers[0]!.mediaPath;
      return row;
    });
    const restore = (entry:ScheduleEntry) => presentedBreaks(entry, f.app.channel.timezone,
      () => [...fillers.bumpers].reverse(), (_from,to) => legacy.filter(row=>row.startsAtMs<to));
    assert.deepEqual(legacy.map(restore),pods);
    assert.deepEqual(restore(structuredClone(legacy[0]!)),pods[0],'cold restart can resolve the break independently');
    assert.equal(new Set(legacy.map(e=>e.mediaPath)).size,1,'committed rows remain untouched');
    assert.deepEqual(presentedBreaks(legacy[0]!, f.app.channel.timezone,
      () => [{character:'sisi',mediaPath:'wrong-length.mp4',durationMs:4000}], () => []),legacy[0]);
  }finally{f.close();}
});


test('a slot whose own show leaves an unfillable rest is refitted with whole episodes',()=>{
  const f=fixture();try {
    Object.assign(f.app.children!,{minimumFlexibleEpisodeSeconds:180,minimumEpisodeRepeatHours:24,maximumEpisodePlaysPerDay:2,maximumAdPlaysPerDay:3,adBreakEveryMinutes:30,balanceShows:true});
    f.app.children!.slots=[{time:'08:30',minutes:30,showId:'ms-rachel'}];
    f.app.advertising={enabled:true,root:f.root,programmeInterval:2,minEditorialMinutes:16,targetSeconds:{min:30,max:90},searchWindowMinutes:2,minimumBreakpointScore:50,bumperManifest:path.join(f.root,'bumpers.json')};
    const mediaPath=f.media[0]!.mediaPath;
    const episodes=(id:string,count:number,durationMs:number)=>Array.from({length:count},(_,i)=>({...item(id,i+1,durationMs),mediaPath}));
    const ads=Array.from({length:23},(_,i)=>({id:`refit-${i}`,title:'Curated ad',sourceUrl:'https://example.test/ad',language:'de',durationMs:10_000+i*5000,mediaPath,enabled:true,tags:[],sourceMetadata:{}}));
    const fillers={ads,clips:JSON.parse(fs.readFileSync(f.app.intermissions!.manifest,'utf8')).clips,bumpers:[{character:'sisi' as const,mediaPath,durationMs:5000}]};
    const start=ms('2027-01-15T08:30'),boundary=ms('2027-01-15T09:00'),end=ms('2027-01-15T10:00');
    // Several episodes: too much is left for one ad break and too little for any other programme.
    // One episode: only another episode of the same show can fit.
    for(const [own,kept] of [[episodes('ms-rachel',6,255_000),5],[[...episodes('ms-rachel',1,1_530_000),{...item('ms-rachel',2,1_700_000),mediaPath}],1]] as const) {
      const media=[...own,...episodes('der-kleine-maulwurf',12,360_000),...episodes('bluey',12,420_000)];
      const rows=buildChildrenSchedule(media,'refit',start,end,0,[],f.app,fillers);
      assert.deepEqual(validateTimeline(rows),[]);assert.deepEqual(auditSchedule(rows,media,f.app).errors,[]);
      assert.equal(rows[0]!.showId,'ms-rachel');assert.equal(rows[0]!.playoutPlan!.assembly!.sources.length,kept);
      assert.ok(rows.some(e=>Math.abs(e.startsAtMs-boundary)<=5000));assert.equal(rows.at(-1)!.endsAtMs,end);
      const duration=new Map(media.map(m=>[m.id,m.durationMs]));
      for(const e of rows)for(const s of e.playoutPlan!.segments)if(s.type==='content')assert.equal(s.durationMs,duration.get(s.mediaId!));
    }
  }finally{f.close();}
});

test('operation state reports day progress and does not repeat short songs as flexible fillers',()=>{
  const f=fixture();try {
    Object.assign(f.app.children!,{minimumFlexibleEpisodeSeconds:180,minimumEpisodeRepeatHours:24,maximumEpisodePlaysPerDay:2,balanceShows:true});
    f.app.advertising={enabled:true,root:f.root,programmeInterval:2,minEditorialMinutes:16,targetSeconds:{min:30,max:90},searchWindowMinutes:2,minimumBreakpointScore:50,bumperManifest:path.join(f.root,'bumpers.json')};
    const manifest=f.app.intermissions!.manifest;
    const library=JSON.parse(fs.readFileSync(manifest,'utf8'));
    library.clips.push({...library.clips[1],id:'long-film',durationMs:120_000});
    fs.writeFileSync(manifest,JSON.stringify(library));
    const bumper={character:'sisi',mediaPath:f.media[0]!.mediaPath,durationMs:5000};
    fs.writeFileSync(f.app.advertising.bumperManifest,JSON.stringify({version:1,bumpers:[bumper]}));
    for(const [i,durationMs] of Array.from({length:23},(_,i)=>10_000+i*5000).entries())f.db.upsertAd({id:`quality-${i}`,title:'Curated ad',sourceUrl:`https://example.test/ad-${i}`,language:'de',durationMs,mediaPath:f.media[i]!.mediaPath,enabled:true,tags:[],sourceMetadata:{}});
    const from=ms('2026-10-26T06:00'),to=ms('2026-10-28T06:00');
    const progress:{date:string;events:number}[]=[];
    const planning={...schedulePlanning(f.db,f.app),onProgress:(p:{date:string;events:number})=>progress.push(p)};
    const catalogue=[...f.media,...f.media.filter(m=>m.durationMs>=180_000 && m.durationMs<=300_000)
      .map(m=>({...m,id:m.id+'-extra'}))];
    const rows=buildScheduleEntries(catalogue,'progress',from,to,0,[],planning);
    assert.deepEqual(validateTimeline(rows),[]);assert.ok(progress.length>=2);assert.ok(progress.at(-1)!.events>0);
    const media=new Map(catalogue.map(m=>[m.id,m]));
    for(const e of rows.filter(e=>e.playoutPlan?.assembly?.slot==='flexible'))for(const source of e.playoutPlan!.assembly!.sources)assert.ok(media.get(source.mediaId)!.durationMs>=180_000 || media.get(source.mediaId)!.showId==='der-kleine-maulwurf');
  }finally{f.close();}
});

test('runtime recovery plays whole content and never extends a static logo past five seconds',async()=>{
  const {playableRecovery,recoveryState}=await import('../src/runtime-recovery.js');
  const f=fixture();try {
    const from=ms('2026-10-26T09:30');
    const entry=buildChildrenSchedule(f.media,'recovery',from,from+30*60_000,0,[],f.app)[0]!;
    const state=recoveryState();
    const good=playableRecovery(entry,from,from+20*60_000,f.media,f.app,state,[],[],[]);
    assert.equal(good.presentation?.kind,'programme');assert.notEqual(good.mediaId,entry.mediaId);assert.ok(good.durationMs>5000);
    const logo=playableRecovery(entry,from,from+100_000,[],f.app,state,[],[],[]);
    assert.equal(logo.durationMs,5000);assert.equal(logo.playoutPlan,undefined);
    assert.throws(()=>playableRecovery(entry,logo.endsAtMs,logo.endsAtMs+100_000,[],f.app,state,[],[],[]),/extended static logo/);
  }finally{f.close();}
});

test('runtime recovery honours audited SponsorBlock cuts and the edited duration',async()=>{
  const {playableRecovery,recoveryState}=await import('../src/runtime-recovery.js');
  const f=fixture();try {
    const from=ms('2026-10-26T09:30');
    const planned=buildChildrenSchedule(f.media,'recovery-cut',from,from+30*60_000,0,[],f.app)[0]!;
    const {playoutPlan: _plan,...entry}=planned;
    const base=f.media.find(m=>m.showId==='bluey' && m.id!==entry.mediaId)!;
    const media={...base,subtitles:[],technical:{...base.technical,acquisition:{source:'youtube',sourceId:'abcdefghijk',sourceUrl:'https://www.youtube.com/watch?v=abcdefghijk'}}};
    const stat=fs.statSync(media.mediaPath), cuts=[{startMs:60_000,endMs:120_000}];
    fs.mkdirSync(path.join(f.app.storage.runtimeDirectory,'sponsorblock'),{recursive:true});
    fs.writeFileSync(path.join(f.app.storage.runtimeDirectory,'sponsorblock','report.json'),JSON.stringify({version:1,findings:{[media.id]:{state:'deferred',sourceId:'abcdefghijk',signature:{size:stat.size,mtime:stat.mtimeMs},result:{sourceId:'abcdefghijk',sourceDurationMs:media.durationMs,cuts}}}}));
    const result=playableRecovery(entry,from,from+390_000,[media],f.app,recoveryState(),[],[],[]);
    assert.equal(result.durationMs,360_000);assert.equal(result.playoutPlan!.sourceDurationMs,420_000);
    assert.deepEqual(result.playoutPlan!.segments.map(s=>s.type==='content'?[s.fromMs,s.toMs,s.spliceSource,s.spliceCuts]:[]),[[0,60_000,true,cuts],[120_000,420_000,true,cuts]]);
    const soft=playableRecovery(entry,from,from+120_000,[media],f.app,recoveryState(),[],[],[]);
    assert.equal(soft.durationMs,360_000);assert.equal(soft.playoutPlan!.segments.length,2);
    const legacy={...media,technical:{acquisition:{source:'youtube',sourceId:'abcdefghijk',sourceUrl:'https://www.youtube.com/watch?v=abcdefghijk',sponsorBlock:{version:1,sourceId:'abcdefghijk',sourceDurationMs:480_000,cuts}}}};
    const old=playableRecovery(entry,from,from+500_000,[legacy],f.app,recoveryState(),[],[],[]);
    assert.equal(old.durationMs,420_000);assert.equal(old.playoutPlan!.segments.length,1);
  }finally{f.close();}
});

test('Christmas films use flexible programme boundaries, keep clock anchors and resume without replay',()=>{
  const f=fixture();try {
    const library=JSON.parse(fs.readFileSync(f.app.intermissions!.manifest,'utf8'));
    const holidayIds=['16-christmas-presents','17-christmas-fireplace','18-christmas-letters','19-christmas-map'];
    for(const [i,id] of holidayIds.entries())library.clips.push({id,title:id,kind:i<2?'silent':'voiced',availability:'christmas',mediaPath:f.media[0]!.mediaPath,durationMs:[22_000,20_000,90_000,170_000][i],languages:i<2?['zxx']:['de','cs','sk'],synopsis:'Christmas intermission'});
    fs.writeFileSync(f.app.intermissions!.manifest,JSON.stringify(library));
    const start=ms('2026-12-01T06:00'),end=ms('2026-12-02T06:00');
    const rows=buildScheduleEntries(f.media,'christmas',start,end,0,[],schedulePlanning(f.db,f.app));
    assert.deepEqual(validateTimeline(rows),[]);
    for(const id of holidayIds)assert.ok(rows.some(e=>e.mediaId===`intermission-${id}`),id);
    for(const slot of f.app.children!.slots.filter(s=>!s.rerunOf)) {
      if(slot.weekdays&&!slot.weekdays.includes(2))continue;
      assert.ok(Math.abs(slotEntry(rows,slot.time,'2026-12-01').startsAtMs-ms(`2026-12-01T${slot.time}`))<=5000,slot.time);
    }
    f.db.insertSchedule(rows);
    const holiday=rows.find(e=>e.mediaId==='intermission-19-christmas-map')!;
    const current=f.db.currentAt(holiday.startsAtMs+17_000)!;
    assert.equal(locatePlayoutPosition(current.playoutPlan!,17_000)?.offsetMs,17_000);
    const outside=buildScheduleEntries(f.media,'christmas',ms('2026-12-26T06:00'),ms('2026-12-27T06:00'),0,[],schedulePlanning(f.db,f.app));
    assert.ok(outside.every(e=>!holidayIds.some(id=>e.mediaId===`intermission-${id}`)));
  }finally{f.close();}
});

test('touching episodes alternate the full ident with the corner logo animation',()=>{
  const f=fixture();try {
    f.app.children!.identBetweenEpisodes=true;
    const rows=buildChildrenSchedule(f.media,'joins',ms('2026-10-26T09:30'),ms('2026-10-26T12:30'),0,[],f.app);
    assert.deepEqual(validateTimeline(rows),[]);
    let idents=0,motions=0;
    for(const e of rows){
      const parts=e.playoutPlan!.segments;
      assert.equal(parts.reduce((sum,x)=>sum+x.durationMs,0),e.durationMs);
      const joins=parts.flatMap((x,i)=>i && x.type==='content' ? [parts[i-1]!.type==='intermission'?'ident':episodeMotion(parts,i)==='always'?'logo':'nothing'] : []);
      assert.ok(joins.every((x,i)=>x!=='nothing' && x!==joins[i-1]),joins.join());
      idents+=joins.filter(x=>x==='ident').length;motions+=joins.filter(x=>x==='logo').length;
    }
    assert.ok(idents>1 && motions>1);
    // Two programmes never touch without one of the two, and an ident needs no second flourish.
    rows.forEach((e,i)=>{
      const before=rows[i-1];if(!before?.playoutPlan?.assembly?.sources.length || !e.playoutPlan!.assembly!.sources.length)return;
      assert.equal(programmeMotion(before,e),'always');
    });
    const ident={...rows[0]!,showId:'lkp-intermissions',mediaId:'intermission-01-channel-ident'};
    assert.equal(programmeMotion(ident,rows[1]!),false);
    assert.ok(rows.every((e,i)=>e.showId!=='lkp-intermissions'||rows[i-1]?.showId!=='lkp-intermissions'));
  }finally{f.close();}
});
