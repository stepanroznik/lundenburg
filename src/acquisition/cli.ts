import type { Command } from 'commander';

import { loadConfig } from '../config.js';
import { LkpDatabase } from '../database.js';
import { loadAcquisitionConfig } from './model.js';
import { ContentAcquisition } from './service.js';
import fs from 'node:fs';
import { parse } from 'yaml';
import { NachtClassifier, validateNachtClassification } from './nacht-classification.js';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {superviseBatch} from './supervisor.js';
import { applySponsorBlock, auditSponsorBlock, sponsorBlockSummary } from './sponsorblock-backfill.js';
export function registerContent(program:Command):void {
  const content=program.command('content').description('unattended bounded content discovery and canonical ingestion');
  content.option('--policy <file>','acquisition policy YAML');
  const context=()=>{const app=loadConfig(program.opts<{config?:string}>().config);const db=new LkpDatabase(app.storage.database);try{return {db,service:new ContentAcquisition(app,db,loadAcquisitionConfig(app,content.opts<{policy?:string}>().policy))};}catch(e){db.close();throw e;}};
  for(const command of ['status','subscriptions','pending-manual','history','storage','quarantine'])content.command(command).action(()=>{const {db,service}=context();try{console.log(JSON.stringify(service.report(command),null,2));}finally{db.close();}});
  content.command('subtitle-report').description('list library subtitle coverage and the backfill status')
    .option('--summary', 'omit per-programme rows').action((options: { summary?: boolean }) => {
      const { db, service } = context();
      try { console.log(JSON.stringify(service.subtitleReport(options.summary), null, 2)); }
      finally { db.close(); }
    });
  content.command('subtitle-backfill').description('validate and prepare existing subtitle tracks, and look up missing captions')
    .option('--limit <count>', 'maximum assets to process in this batch', Number, 25)
    .option('--id <media-id>', 'recheck one catalogue asset now')
    .option('--local-only', 'validate and prepare local tracks without contacting providers')
    .action(async (options: { limit: number; id?: string; localOnly?: boolean }) => {
      if (!Number.isSafeInteger(options.limit) || options.limit < 1 || options.limit > 5000)
        throw new Error('Subtitle backfill limit must be from 1 through 5000');
      const { db, service } = context();
      try { console.log(JSON.stringify(await service.run({ subtitleBackfill: options }), null, 2)); }
      finally { db.close(); }
    });
  content.command('run').description('index, discover, ingest, enrich, and safely regenerate future scheduling').option('--scheduled','continue queued batches; poll idle sources periodically').action(async(options:{scheduled?:boolean})=>{
    if(options.scheduled&&process.env.LKP_ACQUISITION_WORKER!=='1'){
      const app=loadConfig(program.opts<{config?:string}>().config);
      process.exitCode=await superviseBatch(fileURLToPath(new URL('./main.js',import.meta.url)),process.argv.slice(2),path.join(app.storage.runtimeDirectory,'acquisition/worker-status.json'));return;
    }
    const {db,service}=context();try{console.log(JSON.stringify(await service.run({scheduled:Boolean(options.scheduled)}),null,2));}finally{db.close();}
  });
  content.command('discover').description('discover candidates without downloading').action(async()=>{const {db,service}=context();try{console.log(JSON.stringify(await service.run({discoverOnly:true}),null,2));}finally{db.close();}});
  content.command('index').option('--limit <count>','maximum uncatalogued probes',Number,25).action(async(options:{limit:number})=>{
    if(!Number.isSafeInteger(options.limit)||options.limit<0)throw new Error('Index limit must be a nonnegative integer');
    const {db,service}=context();try{console.log(JSON.stringify(await service.run({indexOnly:true,indexLimit:options.limit}),null,2));}finally{db.close();}
  });
  content.command('override-ln <candidateId> <file>').description('save a reviewed structured LN decision and requeue the candidate').action((id: string, file: string) => {
    const { db, service } = context();
    try {
      const row = service.store.candidates().find(r => r.id === id); if (!row) throw new Error('Unknown acquisition candidate');
      if (service.config.subscriptions.find(s => s.id === row.metadata.showId)?.profile !== 'ln') throw new Error('Candidate is not an LN subscription');
      new NachtClassifier(db.db).override(row.metadata, validateNachtClassification(parse(fs.readFileSync(file, 'utf8'))));
      service.store.transition(id, 'discovered', 'Manual LN classification override', 0);
      console.log('Reviewed LN decision saved.');
    } finally { db.close(); }
  });
  content.command('sponsorblock').description('audit YouTube assets or install verified SponsorBlock edits')
    .option('--audit', 'check unchecked YouTube programmes against SponsorBlock')
    .option('--apply', 'back up and install verified cuts with guarded schedule replanning')
    .option('--limit <count>', 'maximum API lookups or shortened assets this run', Number)
    .option('--id <media-id>', 'apply one audited asset by catalogue ID')
    .option('--wait-for-lease', 'wait up to five minutes for the current acquisition batch')
    .action(async (options: { audit?: boolean; apply?: boolean; limit?: number; id?: string; waitForLease?: boolean }) => {
      if (options.audit && options.apply) throw new Error('Choose a SponsorBlock audit or installation');
      if (options.id && !options.apply) throw new Error('A SponsorBlock media ID requires --apply');
      const limit = options.limit ?? (options.apply ? 12 : 200);
      if (!Number.isSafeInteger(limit) || limit < 1) throw new Error('SponsorBlock limit must be a positive integer');
      const { db, service } = context();
      let interrupted = false;
      const interrupt = () => { interrupted = true; };
      process.once('SIGINT', interrupt);
      process.once('SIGTERM', interrupt);
      try {
        if (options.audit) await auditSponsorBlock(service.app, db, limit, () => interrupted);
        if (options.apply) await applySponsorBlock(service.app, db, service.config, limit, () => interrupted, options.id, options.waitForLease ? 300_000 : 0);
        console.log(JSON.stringify(sponsorBlockSummary(service.app, db), null, 2));
      } finally {
        process.removeListener('SIGINT', interrupt);
        process.removeListener('SIGTERM', interrupt);
        db.close();
      }
    });
  content.command('retry-ln <candidateId>').description('deliberately retry a pending, rejected or evicted LN item with refreshed metadata').action((id: string) => {
    const { db, service } = context();
    try {
      const row = service.store.candidates().find(r => r.id === id); if (!row) throw new Error('Unknown acquisition candidate');
      if (row.state === 'imported' || service.config.subscriptions.find(s => s.id === row.metadata.showId)?.profile !== 'ln') throw new Error('Only unacquired LN candidates can be retried');
      delete row.metadata.nachtClassification; delete row.metadata.broadcastPolicy;
      db.db.prepare('DELETE FROM acquisition_state WHERE key=?').run(`nacht-metadata:${row.metadata.sourceId}`);
      db.db.prepare('UPDATE acquisition_candidates SET metadata_json=?,attempts=0 WHERE id=?').run(JSON.stringify(row.metadata), id);
      service.store.transition(id, 'discovered', 'Explicit LN retry requested', 0); console.log('LN candidate requeued with metadata refresh.');
    } finally { db.close(); }
  });
}
