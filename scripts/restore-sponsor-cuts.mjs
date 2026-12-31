// Regenerate only the future station blocks that would air a known SponsorBlock
// segment. All other blocks keep their entries, times and trailers.
// Without --apply everything runs on a copy of the database.
// Usage: node scripts/restore-sponsor-cuts.mjs [--days N] [--apply]
import fs from 'node:fs';
import {loadConfig} from '../dist/src/config.js';
import {LkpDatabase} from '../dist/src/database.js';
import {rebuildFutureSchedule,spliceReadyCatalogue} from '../dist/src/schedule.js';
import {bookTrailers} from '../dist/src/intermissions/trailers/booking.js';
import {airsSponsorCut} from '../dist/src/schedule-audit.js';
import {withAuditedSponsorTimelines} from '../dist/src/sponsor-timeline.js';
import {backupSchedule} from '../dist/src/schedule-backup.js';
import {writeEpgAtomic} from '../dist/src/epg.js';

const apply=process.argv.includes('--apply'),daysAt=process.argv.indexOf('--days');
const days=daysAt<0?undefined:Number(process.argv[daysAt+1]);
if(days!==undefined&&!(days>0))throw new Error('--days needs a positive number');
const config=loadConfig(),began=Date.now();
const log=(phase,extra={})=>console.log(JSON.stringify({phase,elapsedSeconds:Math.round((Date.now()-began)/1000),...extra}));
let copy;
const live=new LkpDatabase(config.storage.database,{readonly:true});
try{copy=await backupSchedule(live,config,`before-sponsor-cuts-${began}.sqlite`);}finally{live.close();}
const db=new LkpDatabase(apply?config.storage.database:copy);
try{
 const known=withAuditedSponsorTimelines(db.listMedia(),config),byId=new Map(known.map(m=>[m.id,m]));
 const ready=new Set(spliceReadyCatalogue(known,config).map(m=>m.id)),heldBack=known.filter(m=>!ready.has(m.id));
 const earliest=Date.now()+5*60_000,untilMs=days===undefined?undefined:earliest+days*86400_000;
 const affects=entry=>airsSponsorCut(entry,byId);
 const uncut=()=>db.listSchedule(earliest,db.scheduleBounds().lastMs+1).filter(e=>e.startsAtMs>=earliest&&affects(e));
 const before=uncut();
 log('planning',{apply,copy,uncutProgrammes:before.length,heldBackForCaptions:heldBack.length});
 if(before.length){
  const result=rebuildFutureSchedule(db,config,earliest,{untilMs,check:()=>{},replacement:{media:new Map(),affects,install:()=>{},
   validateUnchanged:entries=>{const left=entries.find(e=>e.startsAtMs>=earliest&&e.startsAtMs<(untilMs??Infinity)&&affects(e));if(left)throw new Error(`A kept entry still airs a sponsor segment: ${left.id}`);}}});
  const after=uncut();
  log('rebuilt',{...result,startAt:new Date(result.startMs).toISOString(),uncutProgrammesLeft:after.length,firstUncutLeft:after[0]&&new Date(after[0].startsAtMs).toISOString()});
  if(apply)bookTrailers(db,config);
  if(apply)writeEpgAtomic(db.listSchedule(Date.now()-86400_000,Date.now()+config.schedule.epgDays*86400_000),config);
 }
 log('done',{apply});
}finally{db.close();if(!apply)for(const suffix of ['','-wal','-shm'])fs.rmSync(copy+suffix,{force:true});}
