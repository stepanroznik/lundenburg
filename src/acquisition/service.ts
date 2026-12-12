import { normalizeCatalogueText, normalizeCatalogue, sourceEpisodeNumbers, catalogueMetadata } from '../catalogue.js';
import { catalogueChanges, writeCatalogue } from '../catalogue-maintenance.js';
import type { AppConfig, MediaItem } from '../types.js';
import type { LkpDatabase } from '../database.js';
import type { ProbeResult } from '../media.js';
import type { CandidateRow, FileRow } from './store.js';
import type { AcquisitionConfig, Candidate, Subscription, Usage } from './model.js';
import fs from 'node:fs';
import { AcquisitionCommandError, extractorArgs, discoverYoutube, recoverCtExtraction, recoverOrfExtraction, isOrf, usesStreamExtractor, discardOrfPlaylistFiles, applyEpisodeIdentity, shortOrfMedia, shortOrfManifest } from './adapters.js';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { classifyPending, rankPriority } from './classification.js';
import { recycledContent, purgeRecycled } from './recycled.js';
import { fetchText } from './sources.js';
import { youtubeEstimatedBytes, youtubeQualityArgs, acceptableAcquisitionHeight } from './adapters.js';
import { parse, stringify } from 'yaml';
import { scanMedia, walk, parseEpisodeFilename } from '../media.js';
import { assertMediaStorage } from '../media-storage.js';
import { normalizeLanguage, stableId } from '../util.js';
import { prepareLoudness } from '../loudness.js';
import { writeEpgAtomic } from '../epg.js';
import { AcquisitionStore, leaseRenewalMayWait } from './store.js';
import { admission, unsupportedEdition, candidateScore, logicalKeys, normalize } from './model.js';
import { austrianDiscovery, ceskaTelevize, mediathek } from './sources.js';
import { BroadcastGuard, Deferred, Quarantined, DownloadHttpError, download, execute, reserve, progressWatch, processAlive, sameSignature, signature } from './io.js';
import { acquiredSubtitleLanguages, enrichEditorial, enrichSubtitles, germanDescription, credential, publisherSubtitleSources, usableSubtitle } from './enrichment.js';
import { maintainSubtitles, subtitleBudget, subtitleCoverage, subtitleProviderError } from './subtitle-maintenance.js';
import type { SubtitleBudget } from './subtitle-network.js';
import { classifyNachtPending, deterministicNacht } from './nacht-classification.js';
import { NachtStorage } from './nacht-storage.js';
import { validateMediaPolicy } from '../channels.js';
import { nachtPolicy, type NachtClassification } from './nacht-classification.js';
import { publishSchedule, publicationFailureSummary } from './publication.js';
import { workerPhase } from './supervisor.js';
import { recoverAutomaticSources, recoverOrfDurationFailures } from './recovery.js';
import { Monitoring,liveLeaseOwner,acquisitionRetryDelayMs } from './io.js';
import { checkSponsorBlock, SponsorBlockUnavailable, youtubeSourceId } from './sponsorblock.js';
import { prepareSponsorTrim } from './sponsorblock-media.js';
import { interruptedSponsorBlockBackfill, recoverSponsorBlockBackfill } from './sponsorblock-backfill.js';
export class ContentAcquisition {



    readonly store:AcquisitionStore;
    readonly root:string;
    readonly nachtStorage: NachtStorage;
    private guard:BroadcastGuard;
    private paidRequests=0;
    private batchDeadline=Infinity;
    private budgetCache:{files:ReturnType<AcquisitionStore['files']>;candidates:CandidateRow[];usage:Map<string,Usage>;newBytes:number;nacht:ReturnType<NachtStorage['report']>;
      keys:Map<string,string>;urls:Map<string,string>;indexedKeys:Set<string>;importedKeys:Set<string>;components:Set<string>}|undefined;
    private withBudgetSnapshot<T>(read:()=>T):T {
      const previous=this.budgetCache;
      const files=this.store.files(),candidates=this.store.candidates(),media=new Map(this.db.listMedia(false).map(m=>[m.id,m]));
      const usage=new Map<string,Usage>(),counted=new Set<string>();
      for(const f of files.filter(f=>['indexed','unprobed','quarantine'].includes(f.state))){
        const u=usage.get(f.show_id)??{episodes:0,durationMs:0,bytes:0};
        u.episodes++;u.bytes+=f.size;
        const identity=`${f.show_id}:${f.catalogue_id}`;
        if(!counted.has(identity)){u.durationMs+=media.get(f.catalogue_id??'')?.durationMs??0;counted.add(identity);}usage.set(f.show_id,u);
      }
      const newBytes=this.newBytes(),nacht=this.nachtStorage.report();
      const keys=new Map<string,string>(),urls=new Map<string,string>(),indexedKeys=new Set<string>(),importedKeys=new Set<string>(),components=new Set<string>();
      for(const f of files){const stored=JSON.parse(f.keys_json) as string[];
        if(!['missing','quarantine'].includes(f.state))for(const k of stored)if(!keys.has(k))keys.set(k,f.catalogue_id??f.path);
        if(f.state==='indexed')for(const k of stored)indexedKeys.add(k);
      }
      for(const c of candidates.filter(c=>c.state==='imported')){
        if(!urls.has(c.metadata.sourceUrl))urls.set(c.metadata.sourceUrl,c.catalogueId??c.id);
        for(const k of logicalKeys(c.metadata))importedKeys.add(k);
        for(const k of c.metadata.components)components.add(k);
      }
      this.budgetCache={files,candidates,usage,newBytes,nacht,keys,urls,indexedKeys,importedKeys,components};
      try{return read();}finally{this.budgetCache=previous;}
    }
    private readonly subtitleBudget: SubtitleBudget;
    constructor(readonly app:AppConfig,readonly db:LkpDatabase,readonly config:AcquisitionConfig) {
    this.store=new AcquisitionStore(db);this.root=path.join(app.media.root,'.acquisition');
    this.subtitleBudget = subtitleBudget(config, this.store);
    this.nachtStorage = new NachtStorage(app, this.store, config.subscriptions);
    for (const s of config.subscriptions.filter(s => s.profile === 'ln' && s.source === 'youtube')) {
      const pinned = this.store.state(`nacht-channel:${s.id}`);
      if (pinned) { if (s.channelId && s.channelId !== pinned) throw new Error('LN channel pin mismatch'); s.channelId = pinned; }
    }
    this.guard=new BroadcastGuard(app,db,config,Infinity);
  }
    private dirs():void {assertMediaStorage(this.app);for(const name of ['incoming','staging','quarantine'])fs.mkdirSync(path.join(this.root,name),{recursive:true});}
    private sub(id:string):Subscription|undefined {return this.config.subscriptions.find(s=>s.id===id);}
    private identify(show:string):Subscription|undefined {
    const matches=this.config.subscriptions.filter(s=>[s.id,s.title,...s.aliases].some(a=>normalize(a)===normalize(show)));
    return matches.length===1?matches[0]:undefined;
  }
    private async probe(file:string):Promise<ProbeResult> {
    this.guard.check(file);const stat=signature(file);
    const cached=this.db.db.prepare('SELECT * FROM acquisition_probe_cache WHERE path=?').get(file) as {size:number;mtime:number;probe_json:string}|undefined;
    if(cached&&sameSignature(cached,stat))return JSON.parse(cached.probe_json);
    const probe=JSON.parse(await execute(this.app.media.ffprobe,['-v','error','-show_format','-show_streams','-show_chapters','-of','json',file],()=>this.guard.check(file),30_000)) as ProbeResult;
    if(!sameSignature(stat,signature(file)))throw new Deferred('Asset changed during probe');
    this.db.db.prepare('INSERT INTO acquisition_probe_cache VALUES(?,?,?,?) ON CONFLICT(path) DO UPDATE SET size=excluded.size,mtime=excluded.mtime,probe_json=excluded.probe_json').run(file,stat.size,stat.mtime,JSON.stringify(probe));
    return probe;
  }

  private tracked(item:MediaItem,newAsset=0):FileRow {
    const s=this.sub(item.showId), language=s?.language??item.audioLanguage??item.defaultLanguage??'unknown';
    const identity={showId:item.showId,language:language as Candidate['language'],...sourceEpisodeNumbers(item)};
    const titles=[item.episodeTitle,catalogueMetadata(item)?.originalTitle??String((item.technical.acquisition as {originalTitle?:string}|undefined)?.originalTitle??item.episodeTitle)];
    return {path:item.mediaPath,...signature(item.mediaPath),show_id:item.showId,language,
      keys_json:JSON.stringify([...new Set(titles.flatMap(title=>logicalKeys({...identity,title})))]),
      catalogue_id:item.id,state:'indexed',new_asset:newAsset,acquired_at:Date.now()};
  }
    private quarantineUnsupportedEditions():void {
    const wrong=this.store.candidates(['imported']).filter(row=>unsupportedEdition(row.metadata));
    if(!wrong.length)return;
    const catalogue=new Map(this.db.listMedia(false).map(item=>[item.id,item]));
    for(const row of wrong){
      const item=row.catalogueId?catalogue.get(row.catalogueId):undefined;if(!item)continue;
      try{this.guard.check(item.mediaPath);}catch(error){if(error instanceof Deferred)continue;throw error;}
      const reason='Source explicitly labels a Sorbian edition; excluded from German library';
      const metadata=item.mediaPath.slice(0,-path.extname(item.mediaPath).length)+'.yaml';
      const previous=fs.existsSync(metadata)?parse(fs.readFileSync(metadata,'utf8')):{};
      const temporary=`${metadata}.language-review.tmp`;fs.writeFileSync(temporary,stringify({...previous,enabled:false}));fs.renameSync(temporary,metadata);
      this.db.upsertMedia([{...item,enabled:false,ingestState:'review',qcWarnings:[...(item.qcWarnings??[]),reason]}]);
      const file=this.store.files().find(f=>f.catalogue_id===item.id);if(file)this.store.file({...file,state:'quarantine'});
      this.store.transition(row.id,'quarantine',reason);
      this.store.manual(`language:${row.id}`,item.showId,reason,row.id);this.store.set('schedule-dirty','1');
    }
  }
    async index(limit=25):Promise<{files:number;pending:number}> {
    this.dirs();this.guard.check();
    const files=walk(this.app.media.root,new Set(this.app.media.supportedExtensions));
    const catalogue=new Map(this.db.listMedia(false).map(i=>[i.mediaPath,i]));
    const known=new Map(this.store.files().map(i=>[i.path,i]));let pending=0,probed=0;
    for(const file of files) {
      const stat=signature(file),old=known.get(file),item=catalogue.get(file);
      if(old&&sameSignature(stat,old)&&old.state!=='unprobed')continue;
      if(item && !old) {
        // Existing catalogue metadata is authoritative. Do not probe the complete HDD again.
        const tracked=this.tracked(item);this.store.file(tracked);known.set(file,tracked);continue;
      }
      if(old?.state==='quarantine'&&sameSignature(stat,old))continue;
      if(probed>=limit){pending++;this.store.file({path:file,...stat,show_id:old?.show_id??item?.showId??'unknown',language:old?.language??'unknown',keys_json:old?.keys_json??'[]',catalogue_id:item?.id??null,state:'unprobed',new_asset:old?.new_asset??0});continue;}
      try{
        this.guard.check(file);probed++;
        const [fresh]=await scanMedia(this.app,undefined,{files:[file],probe:f=>this.probe(f),skipLocalAnalysis:true});if(!fresh)continue;
        // Preserve persisted manual/editorial overrides while refreshing changed technical data.
        const merged=item?{...fresh,id:item.id,enabled:item.enabled,description:item.description,externalIds:item.externalIds??fresh.externalIds??{},
          editorialMarkers:[...(fresh.editorialMarkers??[]).filter(m=>m.source!=='manual'),...(item.editorialMarkers??[]).filter(m=>m.source==='manual')],creditsPolicy:item.creditsPolicy??fresh.creditsPolicy??'shorten',breakpoints:item.breakpoints??fresh.breakpoints??[]}:fresh;
        const s=this.sub(merged.showId);if(s?.language==='neutral'){merged.audioLanguage='zxx';merged.defaultLanguage='zxx';}
        const currentStat=signature(file);if(!sameSignature(stat,currentStat))throw new Deferred('Asset changed while indexing');
        this.db.upsertMedia([merged]);this.store.file(this.tracked(merged,old?.new_asset??0));
        if(!item)this.store.set('schedule-dirty','1');
      }catch(error){
        if(error instanceof Deferred){pending++;this.store.file({path:file,...stat,show_id:item?.showId??old?.show_id??'unknown',language:old?.language??'unknown',keys_json:old?.keys_json??'[]',catalogue_id:item?.id??null,state:'unprobed',new_asset:old?.new_asset??0});}
        else{if(item){this.db.upsertMedia([{...item,enabled:false,ingestState:'failed',qcWarnings:[...(item.qcWarnings??[]),'Changed media failed acquisition indexing']}]);this.store.set('schedule-dirty','1');}this.store.event(file,'existing-review','Existing file could not be indexed; retained in place');this.store.file({path:file,...stat,show_id:item?.showId??'unknown',language:'unknown',keys_json:'[]',catalogue_id:item?.id??null,state:'quarantine',new_asset:0});}
      }
    }
    // Correct neutral scheduling metadata without reading or changing the media asset.
    const neutral=this.db.listMedia(false).filter(i=>this.sub(i.showId)?.language==='neutral'&&i.audioLanguage!=='zxx');
    if(neutral.length)this.db.upsertMedia(neutral.map(i=>({...i,audioLanguage:'zxx',defaultLanguage:'zxx'})));
    // Missing files no longer count against acquisition budgets.
    for(const old of known.values())if(!files.includes(old.path))this.db.db.prepare("UPDATE acquisition_files SET state='missing' WHERE path=?").run(old.path);
    this.store.set('inventory-complete',pending===0?'1':'0');
    this.store.set('last-index',String(Date.now()));return {files:files.length,pending};
  }
    usage(showId:string):Usage {
    if(this.budgetCache)return this.budgetCache.usage.get(showId)??{episodes:0,durationMs:0,bytes:0};
    const files=this.store.files().filter(f=>f.show_id===showId&&['indexed','unprobed','quarantine'].includes(f.state));
    const ids=new Set(files.map(f=>f.catalogue_id).filter(Boolean));
    const media=this.db.listMedia(false).filter(i=>ids.has(i.id));
    return {episodes:files.length,durationMs:media.reduce((a,i)=>a+i.durationMs,0),bytes:files.reduce((a,i)=>a+i.size,0)};
  }
    private newBytes():number{return this.budgetCache?.newBytes??(this.store.files().filter(f=>f.new_asset&&f.state!=='missing').reduce((a,f)=>a+f.size,0)+this.directoryBytes(path.join(this.root,'staging'))+this.directoryBytes(path.join(this.root,'quarantine')));}
    private duplicate(c:Candidate):string|undefined {
    const keys=logicalKeys(c);
    if(this.budgetCache)return keys.map(k=>this.budgetCache!.keys.get(k)).find(Boolean)??this.budgetCache.urls.get(c.sourceUrl);
    for(const file of this.store.files().filter(f=>f.state!=='missing'&&f.state!=='quarantine')) {
      if(JSON.parse(file.keys_json).some((k:string)=>keys.includes(k)))return file.catalogue_id??file.path;
    }
    const identical=this.store.candidates(['imported']).find(row=>row.metadata.sourceUrl===c.sourceUrl);
    if(identical)return identical.catalogueId??identical.id;
    return undefined;
  }
    async discover() : Promise<{discovered:number;errors:number}> {
        let discovered = 0, errors = 0;
        const candidateState=this.db.db.prepare('SELECT state FROM acquisition_candidates WHERE id=?');
        for (const s of [...this.config.subscriptions].sort((a, b) => b.priority - a.priority)) {
            this.guard.check();
            if (s.enabled === false) continue;
            const previousScan = Number(this.store.state(`subscription-scan:${s.id}`) ?? 0);
            if (Date.now() - previousScan < (s.scanSeconds??this.config.idlePollSeconds)*1000) continue;
            if (Date.now() >= this.batchDeadline) break;
            if (s.source === 'existing')
                continue;
            if (s.source === 'manual' && this.usage(s.id).episodes >= s.targetEpisodes)
                continue;
            if (s.source === 'manual') {
                this.store.manual(`show:${s.id}`, s.id, 'No suitable automatic source configured; use the incoming directory');
                continue;
            }
            try {
                const downloader = process.env.LKP_YT_DLP ?? path.join(this.app.projectRoot, 'runtime/tools/yt-dlp/bin/yt-dlp');
                const found = await (s.source === 'youtube'
                    ? discoverYoutube(s, this.config.discoveryLimit, downloader, execute, () => this.guard.check())
                    : s.source === 'mediathek' ? mediathek(s, this.config.discoveryLimit) : ceskaTelevize(s, this.config.discoveryLimit));
                if (s.profile === 'ln' && s.channelId) this.store.set(`nacht-channel:${s.id}`, s.channelId);
                let latestChosen = false;
                let remembered=0;
                for (const c of found) {
                    // Yield before branches that skip historical or rejected
                    // uploads, so every discovery result contributes to progress.
                    if(++remembered%25===0){workerPhase('discovering');await new Promise<void>(resolve=>setImmediate(resolve));}
                    const id = this.store.remember(c);
                    if (s.retention === 'latest-only') {
                      const matches = deterministicNacht(c, s)?.eligible === true;
                      if (!matches || latestChosen) {
                        const existing = candidateState.get(id) as {state:string}|undefined;
                        if (existing?.state !== 'imported') this.store.transition(id, matches ? 'superseded' : 'rejected', matches ? 'Historical bulletin; latest-only subscription' : 'Title does not match Břeclavská televize');
                        continue;
                      }
                      latestChosen = true;
                    }
                    discovered++;
                    if (!c.available && !s.editorialClassification && !this.duplicate(c)) {
                        const row=candidateState.get(id) as {state:string}|undefined;
                        if(row&&['discovered','deferred','monitoring'].includes(row.state)) {
                          this.store.transition(id,'monitoring','Source currently unavailable; monitoring for availability');
                          this.store.resolveManual(id);
                        }
                    }
                }
                this.db.db.prepare("UPDATE acquisition_manual SET state='resolved' WHERE id=? AND reason='No currently discoverable approved episodes; monitoring remains active'").run(`show:${s.id}`);
                this.store.set(`discovery:${s.id}`, JSON.stringify({ at: Date.now(), candidates: found.length }));
                this.store.set(`subscription-scan:${s.id}`, String(Date.now()));
            }
            catch {
                errors++;
                // A failing provider must not be queried again for every batch.
                this.store.set(`subscription-scan:${s.id}`,String(Date.now()));
                this.store.set(`discovery:${s.id}`, JSON.stringify({ at: Date.now(), error: 'Source discovery unavailable; will retry' }));
            }
        }
        try {
            for (const item of await austrianDiscovery(60))
                if (!this.identify(item.topic))
                    this.store.manual(`austria:${stableId(item.sourceUrl, item.topic)}`, 'austrian-discovery', JSON.stringify(item));
        }
        catch {
            errors++;
        }
        this.store.set('last-discovery', String(Date.now()));
        for (const row of this.store.candidates(['bounded'])) {
            const s = this.sub(row.metadata.showId);
            if (s?.replacementPolicy === 'report' && candidateScore(row.metadata, s) >= 12)
                this.store.manual(`replacement:${row.id}`, s.id, 'Bounded collection: evaluate candidate as a replacement; no existing media will be deleted', row.id);
        }
        return { discovered, errors };
    }
    private budget(c:Candidate,s:Subscription):string|undefined {
    if(s.source==='existing')return 'Existing-only show; acquisition disabled';
    if(this.store.state('inventory-complete')!=='1')return 'Existing-library inventory is incomplete';
    const duplicate=this.duplicate(c);if(duplicate)return `duplicate:${duplicate}`;
    if(!logicalKeys(c).length)return 'Episode identity is ambiguous';
    if(this.budgetCache){
      if(c.components.some(k=>this.budgetCache!.indexedKeys.has(k)))return 'Known component already stored individually';
      if(c.components.some(k=>this.budgetCache!.importedKeys.has(k))||logicalKeys(c).some(k=>this.budgetCache!.components.has(k)))return 'Known compilation/episode overlap';
    }else {
    for(const file of this.store.files().filter(f=>f.state==='indexed'))if(JSON.parse(file.keys_json).some((k:string)=>c.components.includes(k)))return 'Known component already stored individually';
    // Deterministic explicit component relationships, never speculative visual chopping.
    for(const row of this.store.candidates(['imported'])) {
      const left=logicalKeys(c),right=logicalKeys(row.metadata);
      if(c.components.some(k=>right.includes(k))||row.metadata.components.some(k=>left.includes(k)))return 'Known compilation/episode overlap';
    }
    }
    const denied = admission(c,s,this.usage(s.id),this.newBytes(),this.config);
    if (denied) return denied;
    if (s.profile === 'ln') {
      const report = this.budgetCache?.nacht??this.nachtStorage.report();
      const staged = path.join(this.root, 'staging', stableId(c.source, c.sourceId));
      const already = fs.existsSync(staged) ? this.directoryBytes(staged) : 0;
      const required = Math.max(0, c.size * 3 - already);
      if (report.bytes + required > report.maxBytes) return 'LN storage budget reached';
      if (report.freeBytes - required < report.reserveBytes) return 'LN reserved filesystem space budget reached';
    }
    return undefined;
  }
    private async downloadCandidate(c:Candidate,dir:string,s:Subscription):Promise<string> {
    this.store.set('active-download',JSON.stringify({id:stableId(c.source,c.sourceId),pid:process.pid}));
    try{return await this.downloadCandidateInner(c,dir,s);}finally{this.store.set('active-download','');}
  }
    async downloadCandidateInner(c:Candidate, dir:string, s:Subscription) : Promise<string> {
        // A previous run may have completed downloading before being interrupted.
        // Trust its completed filename; .part files never enter this path.
        if (isOrf(c)) discardOrfPlaylistFiles(dir);
        const completed = fs.readdirSync(dir).filter(n => /^(?:source|episode)\.(mp4|mkv|webm|mov)$/.test(n));
        let incompleteOrf:string|undefined;
        if (completed.length === 1) {
            const file=path.join(dir,completed[0]!);
            if(isOrf(c) && shortOrfMedia(c.durationMs/1000,Number((await this.probe(file)).format.duration)))incompleteOrf=file;
            else return file;
        }
        const ceiling = Math.min(s.maxBytes - this.usage(s.id).bytes, this.config.maxNewBytes - this.newBytes());
        if (usesStreamExtractor(c)) {
            const local = path.join(this.app.projectRoot, 'runtime/tools/yt-dlp/bin/yt-dlp');
            const downloader = process.env.LKP_YT_DLP ?? (fs.existsSync(local) ? local : 'yt-dlp');
            let metadata: Record<string,unknown>;
            let mediaUrl = c.sourceUrl;
            try {
                metadata = JSON.parse(await execute(downloader, [...extractorArgs(c.source, this.app.projectRoot), '--ignore-config', '--no-playlist', '--no-geo-bypass', '--no-warnings', ...(c.source === 'youtube' ? youtubeQualityArgs : []), '--dump-single-json', c.sourceUrl], () => this.guard.check(), 40_000));
            }
            catch (error) {
                if (error instanceof Deferred) throw error;
                if (error instanceof AcquisitionCommandError && error.permanent) throw new Monitoring('Source access currently restricted; monitoring for availability');
                throw new Deferred(error instanceof AcquisitionCommandError ? error.message : 'Downloader metadata extraction failed; retry scheduled');
            }
            // An expired ORF page may omit media that its discovered HLS URL still serves.
            if (isOrf(c) && !metadata.has_drm && !(metadata.formats as Array<Record<string,unknown>>|undefined)?.length && !(metadata.entries as Array<Record<string,unknown>>|undefined)?.length && c.downloadUrl) {
                mediaUrl = c.downloadUrl;
                try {
                    metadata = JSON.parse(await execute(downloader, ['--ignore-config', '--no-playlist', '--no-geo-bypass', '--no-warnings', '--dump-single-json', mediaUrl], () => this.guard.check(), 40_000));
                } catch (error) {
                    if (error instanceof Deferred) throw error;
                    if (error instanceof AcquisitionCommandError && error.permanent) throw new Monitoring('Source access currently restricted; monitoring for availability');
                    throw new Deferred(error instanceof AcquisitionCommandError ? error.message : 'ORF playlist extraction failed; retry scheduled');
                }
                metadata.duration ??= c.durationMs / 1000;
            }
            const entries = (metadata.entries as Array<Record<string,unknown>>|undefined);
            if (entries?.length === 1)
                metadata = entries[0]!;
            else if (entries?.length)
                throw new Quarantined('Source page has ambiguous multiple media editions');
            const formats = (metadata.formats as Array<Record<string,unknown>>|undefined);
            if (!formats?.length || metadata.has_drm === true || formats.every(f => f.has_drm === true))
                throw new Monitoring('No supported non-DRM media currently available; monitoring for availability');
            if(isOrf(c) && shortOrfManifest(c.durationMs/1000,formats))
                throw new Monitoring('ORF currently supplies only a short placeholder; monitoring availability');
            if (c.source === 'youtube' && (metadata.channel_id !== s.channelId || metadata.id !== c.sourceId || (!s.editorialClassification && metadata.language && !(new RegExp(`^${s.language}(?:-|$)`, 'i')).test(String(metadata.language)))))
                throw new Quarantined('Video does not match the approved English YouTube channel');
            if (c.source === 'youtube' && !acceptableAcquisitionHeight(metadata.height))
                throw new Deferred('No source at or above the 480p acquisition minimum; retry scheduled');
            applyEpisodeIdentity(c, s, metadata);
            this.store.remember(c);
            const captions = publisherSubtitleSources(metadata, c.language === 'neutral' ? 'cs' : c.language);
            if (captions.length) c.subtitleSources = captions;
            if (typeof metadata.description === 'string' && metadata.description.length > 10)
                c.description = metadata.description;
            const duration = Number(metadata.duration) * 1000;
            if (!Number.isFinite(duration) || duration <= 0)
                throw new Quarantined('Source duration is unknown');
            c.durationMs = duration;
            c.size = s.editorialClassification || s.profile === 'ln' ? youtubeEstimatedBytes(metadata, duration) : Math.ceil(duration / 1000 * 1_500_000);
            this.store.remember(c);
            const denied = this.budget(c, s);
            if (denied)
                throw new Deferred(denied);
            if(incompleteOrf) {
                // Preserve the old managed staging file for inspection without
                // letting it be mistaken for the newly downloaded episode.
                fs.renameSync(incompleteOrf,path.join(dir,`incomplete-${randomUUID()}.retained`));
            }
            reserve(this.root, c.size * 2, this.config.reserveBytes);
            const progress = progressWatch(() => fs.readdirSync(dir).filter(n => /\.(?:part|mp4|mkv|webm|mov|ytdl|ts)$/.test(n)).reduce((sum, n) => sum + signature(path.join(dir, n)).size, 0), this.config.downloadStallSeconds);
            const watch = () => { progress(); this.guard.check(); if (s.profile === 'ln') this.nachtStorage.assertAdmission(this.config.downloadBytesPerSecond * 2); reserve(this.root, Math.max(0, c.size), this.config.reserveBytes); const bytes = fs.readdirSync(dir).filter(n => fs.statSync(path.join(dir, n)).isFile()).reduce((a, n) => a + signature(path.join(dir, n)).size, 0); if (bytes > ceiling)
                throw new Quarantined('Downloader staging exceeds byte budget'); };
            try {
                await execute(downloader, [...extractorArgs(c.source, this.app.projectRoot), '--ignore-config', '--no-playlist', '--no-geo-bypass', '--no-warnings', '--no-progress', '--socket-timeout', String(this.config.connectTimeoutSeconds), '--continue', '--retries', '2', '--fragment-retries', '2', '--concurrent-fragments', '1', '--limit-rate', String(this.config.downloadBytesPerSecond), ...(c.source === 'youtube' ? youtubeQualityArgs : ['-f', 'bv*[height>=480]+ba/b[height>=480]', '--format-sort-force', '-S', 'height,vcodec:h264']), '--merge-output-format', 'mkv', '-o', path.join(dir, 'source.%(ext)s'), mediaUrl], watch, 0);
            }
            catch (error) {
                if (error instanceof Deferred)
                    throw error;
                if (error instanceof AcquisitionCommandError && error.permanent) throw new Monitoring('Source access currently restricted; monitoring for availability');
                throw new Deferred(error instanceof AcquisitionCommandError ? error.message : 'Downloader transfer failed; retry scheduled');
            }
            const files = fs.readdirSync(dir).filter(n => /^source\.(mp4|mkv|webm|mov)$/.test(n));
            if (files.length !== 1)
                throw new Quarantined('Downloader did not produce one complete media file');
            return path.join(dir, files[0]!);
        }
        if (!c.downloadUrl)
            throw new Quarantined('No supported automatic download URL');
        // HEAD discovers actual HD size before the reservation and policy check.
        try {
            const head = await fetch(c.downloadUrl, { method: 'HEAD', signal: AbortSignal.timeout(15_000) });
            const actual = Number(head.headers.get('content-length'));
            if (head.ok && actual > 0)
                c.size = actual;
        }
        catch { }
        const reason = this.budget(c, s);
        if (reason)
            throw new Deferred(reason);
        reserve(this.root, c.size * 2, this.config.reserveBytes);
        const file = path.join(dir, 'source.mp4.part');
        const maxBytes = Math.min(ceiling, c.size * 1.1);
        try {
            await download(c.downloadUrl, file, maxBytes, this.config, () => this.guard.check());
        }
        catch (error) {
            if (!(error instanceof DownloadHttpError) || !this.canUseVpn(c, error.status))
                throw error;
            const job = path.join(dir, 'vpn-job.json');
            fs.writeFileSync(job, JSON.stringify({ url: c.downloadUrl, partial: file, maxBytes, worker: path.join(this.app.projectRoot, 'dist/src/acquisition/vpn-worker.js'), tokenFile: this.config.vpnFallback!.tokenFile, policy: { reserveBytes: this.config.reserveBytes, downloadBytesPerSecond: this.config.downloadBytesPerSecond, connectTimeoutSeconds: this.config.connectTimeoutSeconds, downloadStallSeconds: this.config.downloadStallSeconds } }), { mode: 0o600 });
            this.store.event(stableId(c.source, c.sourceId), 'vpn-fallback', 'German source returned HTTP 403; using isolated free German VPN');
            try {
                await execute('python3', [this.config.vpnFallback!.helper, job], () => { this.guard.check(); reserve(this.root, 1024 * 1024, this.config.reserveBytes); }, 0);
            }
            finally {
                fs.rmSync(job, { force: true });
            }
        }
        const complete = path.join(dir, 'source.mp4');
        fs.renameSync(file, complete);
        return complete;
    }
    canUseVpn(c:Candidate,status:number):boolean {
    if (this.sub(c.showId)?.profile === 'ln') return false;
    const vpn=this.config.vpnFallback;
    if(status!==403||c.source!=='mediathek'||c.language!=='de'||/\bORF\b/i.test(c.broadcaster)||!vpn?.enabled)return false;
    try{return fs.statSync(vpn.helper).isFile()&&fs.statSync(vpn.tokenFile).isFile()&&(fs.statSync(vpn.tokenFile).mode&0o077)===0;}catch{return false;}
  }
    private async prepare(file:string,s:Subscription,dir:string):Promise<{file:string;probe:ProbeResult}> {
    // Probe headers for catalogue duration, tracks and codec preparation only.
    // Trust source metadata: no full decode, runtime comparison or file hash.
    let probe=await this.probe(file);
    const video=probe.streams.find(s=>s.codec_type==='video'&&!s.disposition?.attached_pic);
    if (!acceptableAcquisitionHeight(video?.height)) throw new Quarantined('Video resolution is below the 480p acquisition minimum or unknown');
    const needsAudio=!probe.streams.some(s=>s.codec_type==='audio');
    if (s.profile === 'ln' && (needsAudio || !(Number(probe.format.duration) > 0))) throw new Quarantined('LN programme lacks valid audio or duration');
    let prepared=file;
    if(video?.codec_name!=='h264'||needsAudio) {
      // Both playout outputs need audio; neutral silent sources receive silence.
      // Preserve compatible video bytes, dimensions and frame rate.
      const estimate=Math.max(signature(file).size*2,Number(probe.format.duration)*1_500_000);
      if(estimate>Math.min(s.maxBytes-this.usage(s.id).bytes,this.config.maxNewBytes-this.newBytes()))throw new Deferred('Insufficient budget for quality-preserving conversion');
      reserve(this.root,estimate,this.config.reserveBytes);prepared=path.join(dir,'prepared.mkv');
      const audioInput=needsAudio?['-f','lavfi','-i','anullsrc=r=48000:cl=stereo']:[];
      const videoCodec=video?.codec_name==='h264'?['-c:v','copy']:['-c:v','libx264','-preset','slow','-crf','18','-threads','1'];
      const audioCodec=needsAudio?['-c:a','aac','-b:a','192k','-t',String(probe.format.duration)]:['-c:a','copy'];
      const progress=progressWatch(()=>fs.existsSync(prepared)?signature(prepared).size:0,this.config.downloadStallSeconds);
      await execute('ffmpeg',['-nostdin','-v','error','-y','-threads','1','-i',file,...audioInput,'-map','0:v:0','-map',needsAudio?'1:a:0':'0:a?','-map','0:s?','-map_metadata','0','-map_chapters','0',...videoCodec,...audioCodec,'-c:s','copy',prepared],()=>{progress();this.guard.check(file);if(s.profile==='ln')this.nachtStorage.assertAdmission(2*1024*1024);reserve(this.root,1024*1024,this.config.reserveBytes);if(fs.existsSync(prepared)&&signature(prepared).size>estimate)throw new Deferred('Conversion exceeds reserved output budget');},0);
      probe=await this.probe(prepared);
    }
    return {file:prepared,probe};
  }
    async ingest(row:CandidateRow, source:string|undefined) : Promise<void> {
        const c = row.metadata, s = this.sub(c.showId);
        if (!s)
            throw new Quarantined('Unknown/unapproved programme');
        this.guard.check();
        const reason = this.budget(c, s);
        if (reason)
            throw new Deferred(reason);
        const dir = path.join(this.root, 'staging', row.id);
        fs.mkdirSync(dir, { recursive: true });
        const sourceSignature = source ? signature(source) : undefined;
        // Recover a prepared directory that reached rename before the database transaction.
        const finalDir = path.join(this.app.media.root, s.id, 'acquired', row.id);
        if (fs.existsSync(path.join(finalDir, 'ingest.json'))) {
            this.commit(finalDir, row.id);
            if (c.source === 'youtube') fs.rmSync(dir, { recursive: true, force: true });
            return;
        }
        const video = source ?? await this.downloadCandidate(c, dir, s);
        this.store.transition(row.id, 'processing');
        const prepared = await this.prepare(video, s, dir), ext = path.extname(prepared.file);
        if (s.profile === 'ln' && Math.abs(Number(prepared.probe.format.duration) * 1000 - c.durationMs) > Math.max(2000, c.durationMs * .02)) throw new Quarantined('LN programme duration differs from the completed source metadata');
        const sourceDurationMs = Math.round(Number(prepared.probe.format.duration) * 1000);
        const sponsorBlock = c.source === 'youtube' ? await (async () => {
            if (youtubeSourceId(c.sourceUrl) !== c.sourceId || Math.abs(sourceDurationMs - c.durationMs) > 2000)
                throw new Quarantined('YouTube edition identity or duration failed SponsorBlock validation');
            try { return await checkSponsorBlock(c.sourceId, sourceDurationMs); }
            catch (error) {
                if (error instanceof SponsorBlockUnavailable) throw new Deferred('SponsorBlock check unavailable; retry scheduled');
                throw new Quarantined('SponsorBlock ranges require edition review');
            }
        })() : undefined;
        const output = path.join(dir, `episode${ext}`);
        if (prepared.file !== output) {
            if (source && prepared.file === source) {
                reserve(this.root, signature(source).size, this.config.reserveBytes);
                // Copy in throttled chunks: the incoming file stays intact until commit succeeds.
                const handle = await fs.promises.open(output, 'w');
                let copied = 0, start = Date.now();
                try {
                    for await (const chunk of fs.createReadStream(source, { highWaterMark: 256 * 1024 })) {
                        this.guard.check(source);
                        reserve(this.root, chunk.length, this.config.reserveBytes);
                        await handle.write(chunk);
                        copied += chunk.length;
                        let wait = copied / this.config.copyBytesPerSecond * 1000 - (Date.now() - start);
                        while (wait > 0) {
                            await new Promise(r => setTimeout(r, Math.min(wait, 1000)));
                            this.guard.check(source);
                            wait = copied / this.config.copyBytesPerSecond * 1000 - (Date.now() - start);
                        }
                    }
                    await handle.sync();
                }
                finally {
                    await handle.close();
                }
            }
            else
                fs.renameSync(prepared.file, output);
        }
        if (source && sourceSignature && !sameSignature(sourceSignature, signature(source)))
            throw new Deferred('Incoming file changed during processing');
        const canonicalId = stableId('content', row.id), language = s.language === 'neutral' ? 'zxx' : s.language;
        const description = s.profile === 'ln' && c.nachtClassification ? { text: c.nachtClassification.descriptionDe, provenance: { method: 'ln-classification', version: 'nacht-v1' } }
          : await germanDescription(c, s, this.config, this.paidRequests++ < this.config.metadataRequestsPerRun, { database: this.db.db, projectRoot: this.app.projectRoot });
        const listing = normalizeCatalogueText({ showTitle: s.title, episodeTitle: c.classification?.title ?? c.title, description: description.text }, s.aliases);
        const metadata = { id: canonicalId, title: listing.episodeTitle, description: listing.description, catalogue: { version: 1, originalTitle: c.originalTitle ?? c.title }, acquisition: { profile: s.profile ?? 'lkp', channelId: c.channelId, nachtClassification: c.nachtClassification, source: c.source, sourceId: c.sourceId, sourceUrl: c.sourceUrl, broadcaster: c.broadcaster, originalTitle: c.originalTitle ?? c.title, publishedAt: c.publishedAt, classification: c.classification, classificationVersion: c.classificationVersion, classificationModel: c.classificationModel }, ...(c.season !== undefined ? { season: c.season } : {}), ...(c.episode !== undefined ? { episode: c.episode } : {}) };
        const manualMeta = source ? this.readManualMetadata(source) : {};
        fs.writeFileSync(path.join(dir, 'show.yaml'), stringify({ id: s.id, title: s.title, description: s.description, language, weight: this.db.listMedia(false).find(i => i.showId === s.id)?.weight ?? 1, enabled: true }));
        fs.writeFileSync(path.join(dir, 'episode.yaml'), stringify({ ...manualMeta, ...metadata }));
        // Copy matching incoming sidecars before source-provided/provider subtitle handling.
        if (source) {
            const stem = source.slice(0, -path.extname(source).length);
            for (const lang of acquiredSubtitleLanguages)
                for (const format of ['srt', 'ass']) {
                    const sidecar = `${stem}.${lang}.${format}`;
                    if (fs.existsSync(sidecar) && signature(sidecar).size < 2 * 1024 * 1024)
                        fs.copyFileSync(sidecar, path.join(dir, `episode.${lang}.${format}`));
                }
        }
        const [scanned] = await scanMedia(this.app, undefined, { files: [output], probe: async () => prepared.probe, skipLocalAnalysis: true });
        if (!scanned)
            throw new Quarantined('Prepared media did not produce a catalogue item');
        let item = normalizeCatalogue([scanned], this.db.listMedia(false))[0]!;
        if (s.profile === 'ln' && c.broadcastPolicy) item.broadcast = c.broadcastPolicy;
        item.audioLanguage = language;
        item.defaultLanguage = language;
        item.subtitles = await enrichSubtitles(item, { ...c, ...sourceEpisodeNumbers(item) }, this.config, () => this.guard.check(),
          this.subtitleBudget, { onProviderError: (provider, error) => subtitleProviderError(this.store, provider, error) });
        await enrichEditorial(item, this.config);
        let publicationDir = dir;
        if (sponsorBlock?.cuts.length) {
            publicationDir = path.join(dir, 'sponsorblock-prepared');
            fs.rmSync(publicationDir, { recursive: true, force: true });
            fs.mkdirSync(publicationDir);
            item = await prepareSponsorTrim({ item: { ...item, subtitles: item.subtitles.filter(track => track.syncStatus !== 'failed') },
                probe: prepared.probe, result: sponsorBlock, directory: publicationDir,
                ffprobe: this.app.media.ffprobe, guard: () => this.guard.check(), reserveBytes: this.config.reserveBytes,
                stallSeconds: this.config.downloadStallSeconds });
            fs.copyFileSync(path.join(dir, 'show.yaml'), path.join(publicationDir, 'show.yaml'));
        }
        this.refreshQc(item);
        const acceptedKeys = (JSON.parse(this.store.files().find(f=>f.path===source)?.keys_json??'[]') as string[]);
        if (acceptedKeys.length)
            throw new Quarantined('Incoming asset is already indexed as existing media');
        if(isOrf(c) && shortOrfMedia(c.durationMs/1000,item.durationMs/1000))
            throw new Monitoring('ORF returned a short placeholder; monitoring availability');
        const finalCandidate = { ...c, durationMs: item.durationMs, size: signature(item.mediaPath).size };
        const finalReason = this.budget(finalCandidate, s);
        if (finalReason==='duration/format outside curated range') {
            this.store.remember(sponsorBlock ? c : finalCandidate);
            throw new Monitoring('Prepared duration outside curated range; monitoring source changes');
        }
        if (finalReason)
            throw new Deferred(finalReason);
        item.technical = { ...item.technical, acquisition: { profile: s.profile ?? 'lkp', channelId: c.channelId, nachtClassification: c.nachtClassification, source: c.source, sourceId: c.sourceId, broadcaster: c.broadcaster, sourceUrl: c.sourceUrl, acquiredAt: Date.now(), rightsStatus: 'unknown', technicalAvailability: 'validated-accessible', publishedAt: c.publishedAt, expiresAt: c.expiresAt, originalTitle: c.originalTitle ?? c.title, classification: c.classification, classificationVersion: c.classificationVersion, classificationModel: c.classificationModel, description: description.provenance, ...(source ? { originalFilename: path.basename(source) } : {}), ...(sponsorBlock ? { sponsorBlock } : {}) } };
        const publicationPath = item.mediaPath;
        const mapPath = (p:string) => p.startsWith(`${publicationDir}${path.sep}`) ? path.join(finalDir, path.relative(publicationDir, p)) : p;
        const loudness = await prepareLoudness(publicationPath, this.app, {
            playoutPath: mapPath(publicationPath), reserveBytes: this.config.reserveBytes, guard: () => this.guard.check(),
        });
        item.technical.loudness = loudness;
        item.mediaPath = mapPath(item.mediaPath);
        item.subtitles = item.subtitles.map(t => t.path ? { ...t, path: mapPath(t.path) } : t);
        // Persist enriched markers in the immutable sidecar so a later ordinary scan retains them.
        fs.writeFileSync(path.join(publicationDir, 'episode.yaml'), stringify({ ...manualMeta, ...metadata, acquisition: item.technical.acquisition, season: item.season, episode: item.episode, catalogue: item.technical.catalogue, externalIds: item.externalIds, markers: item.editorialMarkers, breakpoints: item.breakpoints, creditsPolicy: item.creditsPolicy, ...(item.broadcast ? { broadcast: item.broadcast } : {}) }));
        // Keep only the canonical movie, subtitles, provenance and sidecars.
        for (const name of fs.readdirSync(publicationDir))
            if (/^source\.|^prepared\./.test(name))
                fs.unlinkSync(path.join(publicationDir, name));
        const videoFd = fs.openSync(publicationPath, 'r');
        try {
            fs.fsyncSync(videoFd);
        }
        finally {
            fs.closeSync(videoFd);
        }
        const manifestFile = path.join(publicationDir, 'ingest.json');
        fs.writeFileSync(manifestFile, JSON.stringify({ item, candidate: finalCandidate, mediaSignature: signature(publicationPath), incoming: source, incomingSignature: sourceSignature }), { mode: 0o640 });
        const manifestFd = fs.openSync(manifestFile, 'r');
        try {
            fs.fsyncSync(manifestFd);
        }
        finally {
            fs.closeSync(manifestFd);
        }
        this.guard.check();
        fs.mkdirSync(path.dirname(finalDir), { recursive: true });
        fs.renameSync(publicationDir, finalDir);
        for (const directory of [finalDir, path.dirname(finalDir)]) {
            const fd = fs.openSync(directory, 'r');
            try {
                fs.fsyncSync(fd);
            }
            finally {
                fs.closeSync(fd);
            }
        }
        this.commit(finalDir, row.id);
        if (publicationDir !== dir) fs.rmSync(dir, { recursive: true, force: true });
    }
    commit(dir:string, id:string) : void {
        const manifest = (JSON.parse(fs.readFileSync(path.join(dir,'ingest.json'),'utf8')) as {item:MediaItem;candidate:Candidate;mediaSignature?:{size:number;mtime:number};incoming?:string;incomingSignature?:{size:number;mtime:number}});
        if (this.sub(manifest.candidate.showId)?.forbidRecycledContent && recycledContent(manifest.candidate))
            throw new Quarantined('Recycled content forbidden');
        if (path.dirname(manifest.item.mediaPath) !== dir || manifest.item.id !== stableId('content', id))
            throw new Quarantined('Invalid canonical recovery identity');
        if (!fs.existsSync(manifest.item.mediaPath))
            throw new Quarantined('Recovery manifest refers to missing media');
        if (manifest.mediaSignature && !sameSignature(manifest.mediaSignature, signature(manifest.item.mediaPath)))
            throw new Quarantined('Prepared asset changed before catalogue commit');
        this.db.db.transaction(() => {
            this.db.upsertMedia([manifest.item]);
            this.nachtStorage.registerLatest(manifest.item, manifest.candidate);
            const tracked = this.tracked(manifest.item, 1);
            tracked.keys_json = JSON.stringify([...new Set([...JSON.parse(tracked.keys_json), ...logicalKeys(manifest.candidate)])]);
            this.store.file(tracked);
            this.store.remember(manifest.candidate);
            this.store.transition(id, 'imported', '', 0, manifest.item.id);
            this.store.set('schedule-dirty', '1');
            const keys = logicalKeys(manifest.candidate);
            for (const row of this.store.candidates(['manual']))
                if (logicalKeys(row.metadata).some(key => keys.includes(key))) {
                    this.store.transition(row.id, 'imported', 'Matched manual incoming asset', 0, manifest.item.id);
                    this.db.db.prepare("UPDATE acquisition_manual SET state='resolved',catalogue_id=? WHERE candidate_id=?").run(manifest.item.id, row.id);
                }
            this.db.db.prepare("UPDATE acquisition_manual SET state='resolved',catalogue_id=? WHERE id=?").run(manifest.item.id, `show:${manifest.item.showId}`);
        }).immediate();
        // No existing library media is deleted. Remove the incoming copy only after its identity is rechecked.
        if (manifest.incoming && manifest.incomingSignature && fs.existsSync(manifest.incoming) && sameSignature(manifest.incomingSignature, signature(manifest.incoming)))
            fs.unlinkSync(manifest.incoming);
    }
    private readManualMetadata(file:string):Record<string,unknown> {
    const metadata=file.slice(0,-path.extname(file).length)+'.yaml';if(!fs.existsSync(metadata))return {};
    if(signature(metadata).size>65536)throw new Quarantined('Manual metadata is too large');
    const value=parse(fs.readFileSync(metadata,'utf8'));if(!value||typeof value!=='object'||Array.isArray(value))throw new Quarantined('Invalid incoming metadata');return value;
  }
    private async manualCandidate(file:string):Promise<Candidate> {
    const meta=this.readManualMetadata(file),probe=await this.probe(file),stem=path.basename(file,path.extname(file));
    const naming=/^(.+?)__(de|cs|en|neutral)__(.+)$/i.exec(stem);
    const conventional=/^(.+?)\s+-\s+(S\d+E\d+.*?)(?:\s+\[(de|en|cs|neutral)\])?$/i.exec(stem);
    const show=String(meta.showId??meta.show??naming?.[1]??conventional?.[1]??(path.dirname(file)!==path.join(this.root,'incoming')?path.basename(path.dirname(file)):''));
    const s=this.identify(show);if(!s)throw new Quarantined('Unknown or ambiguous programme identity');
    const parsed=parseEpisodeFilename(`${naming?.[3]??conventional?.[2]??stem}${path.extname(file)}`);
    const audio=probe.streams.find(p=>p.codec_type==='audio');
    const declared=String(meta.language??naming?.[2]??conventional?.[3]??'');
    if(s.id==='timmy-time'&&declared!=='neutral')throw new Quarantined('Timmy Time edition must be explicitly identified as effectively language-neutral');
    const language=s.language==='neutral'?'neutral':String(declared||normalizeLanguage(audio?.tags?.language)||'');
    if(language!==s.language)throw new Quarantined('Missing or conflicting audio language; include __de__, __cs__, __en__ or __neutral__ in the filename');
    const season=meta.season??parsed.season,episode=meta.episode??parsed.episode;
    const c:Candidate={source:'manual',sourceId:stableId(file,signature(file).size,signature(file).mtime),sourceUrl:`incoming:${path.relative(this.root,file)}`,showId:s.id,
      title:String(meta.title??probe.format.tags?.title??parsed.title),language:s.language,
      ...(typeof season==='number'?{season}:{}),...(typeof episode==='number'?{episode}:{}),description:String(meta.sourceDescription??meta.description??''),descriptionLanguage:String(meta.descriptionLanguage??s.language),
      durationMs:Math.round(Number(probe.format.duration)*1000),size:signature(file).size,broadcaster:'manual',components:[],compilation:/compilation|XXL|best.of|sammlung/i.test(stem),format:'episode',available:true};
    if(!c.title.trim())throw new Quarantined('Episode identity is missing');
    if (s.profile === 'ln' && (s.source === 'manual' || meta.broadcast)) {
      const result: NachtClassification = { eligible: true, standalone: true, category: (s.category ?? 'movie') as NachtClassification['category'],
        timeOfNight: 'any', intensity: 'moderate', topics: [], evergreen: true, series: null, episode: null, recommendedAge: 16, confidence: 1,
        reason: 'Manually acquired programme with explicit LN show identity.', descriptionDe: String(meta.description ?? s.description) };
      c.nachtClassification = result; c.broadcastPolicy = meta.broadcast ? validateMediaPolicy(meta.broadcast) : nachtPolicy(c, s, result);
      if (c.broadcastPolicy.profiles.includes('lkp')) throw new Quarantined('LN incoming assets cannot grant children’s eligibility');
    }
    const keys=logicalKeys(c),matches=this.store.candidates(['manual','discovered']).filter(r=>r.metadata.source!=='manual'&&logicalKeys(r.metadata).some(k=>keys.includes(k)));
    if(matches.length===1&&!c.description){c.description=matches[0]!.metadata.description;c.descriptionLanguage=matches[0]!.metadata.descriptionLanguage;}
    return c;
  }
    async incoming():Promise<number> {
    this.dirs();let imported=0;
    for(const file of walk(path.join(this.root,'incoming'),new Set(this.app.media.supportedExtensions))) {
      if(imported>=this.config.jobsPerRun||Date.now()>=this.batchDeadline)break;
      const stat=signature(file),key=`incoming:${file}`,prior=this.store.state(key);
      if(!prior){this.store.set(key,JSON.stringify({...stat,at:Date.now()}));continue;}
      const old=JSON.parse(prior) as {size:number;mtime:number;at:number};
      if(!sameSignature(old,stat)){this.store.set(key,JSON.stringify({...stat,at:Date.now()}));continue;}
      if(Date.now()-old.at<this.config.stableSeconds*1000||Date.now()-stat.mtime<this.config.stableSeconds*1000)continue;
      let id:string|undefined;
      try {
        const c=await this.manualCandidate(file);id=this.store.remember(c);
        const duplicate=this.duplicate(c);if(duplicate)throw new Quarantined(`Logical duplicate: ${duplicate}`);
        const row=this.store.candidates().find(r=>r.id===id)!;
        await this.ingest(row,file);imported++;
      }catch(error){
        if(error instanceof Deferred){if(id)this.store.transition(id,'deferred',error.message,Date.now()+30*60_000);continue;}
        const reason=error instanceof Quarantined?error.message:'Incoming file could not be probed or catalogued';
        const quarantine=path.join(this.root,'quarantine',id??stableId(file,stat.size));fs.mkdirSync(quarantine,{recursive:true});
        this.guard.check(file);fs.renameSync(file,path.join(quarantine,path.basename(file)));fs.writeFileSync(path.join(quarantine,'reason.json'),JSON.stringify({reason,originalPath:file,at:Date.now()}));
        if(id)this.store.transition(id,'quarantine',reason);this.store.event(file,'quarantine',reason);
      }
    }
    return imported;
  }
    async regenerate() : Promise<void> {
        if (this.config.publishToSchedule === false) return;
        const lastPublication=Number(this.store.state('last-schedule-publication')??0);
        if (this.store.state('schedule-dirty') !== '1'&&(!lastPublication||Date.now()-lastPublication<86400000))
            return;
        if(Number(this.store.state('next-schedule-publication')??0)>Date.now())return;
        workerPhase('publishing');
        try {
            await publishSchedule(this.app,this.config.scheduleGuardSeconds,()=>this.guard.check(),{policy:this.config});
            this.store.set('schedule-dirty', '0');
            this.store.set('last-schedule-publication',String(Date.now()));
            this.store.set('next-schedule-publication',String(Date.now()+30*60_000));
            this.store.event('schedule', 'regenerated', 'Protected current/preloaded events and published weather');
        } catch (error) {
            this.store.set('next-schedule-publication',String(Date.now()+60*60_000));
            this.store.event('schedule','publication-deferred',publicationFailureSummary(error));
        }
    }
    private refreshQc(item:MediaItem):void {
    item.qcWarnings=(item.qcWarnings??[]).filter(warning=>{
      const language=/^Missing (de|cs|en|sk) subtitles$/.exec(warning)?.[1];
      if(language&&item.subtitles.some(t=>t.language===language&&usableSubtitle(t)))return false;
      if(warning.startsWith('No reliable credits marker')&&item.editorialMarkers?.some(m=>m.kind==='credits'&&m.confidence>=.7))return false;
      if(warning.startsWith('No IMDb/TMDb/TVDB identifier')&&Object.keys(item.externalIds??{}).length)return false;
      return true;
    });
    item.ingestState=item.qcWarnings.length?'review':'ready';
  }
    private async recover():Promise<void> {
    // Recovery manifests belong only to candidates left in `processing`.
    // Walking the entire media library on every batch made startup scale with
    // the full archive and could starve discovery on the Pi. Resolve each
    // owned staging/final directory directly from the persisted candidate.
    for(const row of this.store.candidates(['processing'])) {
      if(Date.now()>=this.batchDeadline)break;
      const subscription=this.sub(row.metadata.showId);
      if(!subscription||!/^[a-f0-9]{24}$/.test(row.id))continue;
      const stagingDir=path.join(this.root,'staging',row.id),finalDir=path.join(this.app.media.root,subscription.id,'acquired',row.id);
      for(const candidateDir of [stagingDir,finalDir]){
        const manifest=path.join(candidateDir,'ingest.json');
        if(!fs.existsSync(manifest))continue;
        let dir=candidateDir;
        try{
          this.guard.check();
          if(candidateDir===stagingDir){
            if(fs.existsSync(finalDir))throw new Quarantined('Both staging and final recovery directories exist');
            fs.mkdirSync(path.dirname(finalDir),{recursive:true});fs.renameSync(stagingDir,finalDir);dir=finalDir;
          }
          this.commit(dir,row.id);
        }
        catch(error){
          if(error instanceof Deferred){this.store.transition(row.id,'deferred','Recovery waits for a protected asset',Date.now()+30*60_000);break;}
          const reason=error instanceof Quarantined?error.message:'Recovery manifest is invalid';
          this.store.transition(row.id,'quarantine',reason);
          const existing=this.db.listMedia(false).find(i=>i.mediaPath===path.join(dir,'episode.mp4')||i.mediaPath===path.join(dir,'episode.mkv'));
          if(existing){this.db.upsertMedia([{...existing,enabled:false,ingestState:'failed',qcWarnings:[...(existing.qcWarnings??[]),reason]}]);this.store.set('schedule-dirty','1');}
          else{const target=path.join(this.root,'quarantine',`${row.id}-recovery`);fs.mkdirSync(path.dirname(target),{recursive:true});if(!fs.existsSync(target)){fs.renameSync(dir,target);fs.writeFileSync(path.join(target,'reason.json'),JSON.stringify({reason,at:Date.now()}));}}
        }
        break;
      }
    }
  }
    async enrichExisting() : Promise<number> {
        let enriched = 0;
        const imported = new Map(this.store.candidates(['imported']).map(row => [row.catalogueId, row.metadata]));
        for (const item of this.db.listMedia(false)) {
            if (enriched >= this.config.jobsPerRun || Date.now() >= this.batchDeadline)
                break;
            const s = this.sub(item.showId);
            if (!s)
                continue;
            const provenance = (item.technical.acquisition as {description?:{retry?:boolean}}|undefined)?.description;
            const retryKey = `enrichment:${item.id}`;
            if (Number(this.store.state(retryKey) ?? 0) > Date.now())
                continue;
            if (!provenance?.retry && item.description.length > 20 && item.showDescription.length > 20)
                continue;
            try {
                this.guard.check(item.mediaPath);
                const previousDescription = item.description, previousShowDescription = item.showDescription;
                const c: Candidate = imported.get(item.id) ?? { source: 'manual', sourceId: item.id, sourceUrl: `catalogue:${item.id}`, showId: item.showId, title: item.episodeTitle, language: s.language, description: item.description, descriptionLanguage: 'de', durationMs: item.durationMs, size: signature(item.mediaPath).size, broadcaster: 'catalogue', components: [], compilation: false, format: 'episode', available: true };
                if (provenance?.retry || item.description.length <= 20) {
                    const german = await germanDescription(c, s, this.config, this.paidRequests++ < this.config.metadataRequestsPerRun, { database: this.db.db, projectRoot: this.app.projectRoot });
                    item.description = german.text;
                    item.technical = { ...item.technical, acquisition: { ...((item.technical.acquisition as object) ?? {}), description: german.provenance } };
                }
                if (!item.showDescription)
                    item.showDescription = s.description;
                if (item.description !== previousDescription || item.showDescription !== previousShowDescription) {
                    if (item.description !== previousDescription) {
                        const metadata = item.mediaPath.slice(0, -path.extname(item.mediaPath).length) + '.yaml';
                        const previous = fs.existsSync(metadata) ? parse(fs.readFileSync(metadata, 'utf8')) : {};
                        const temporary = `${metadata}.tmp`;
                        fs.writeFileSync(temporary, stringify({ ...previous, description: item.description }));
                        fs.renameSync(temporary, metadata);
                    }
                    this.refreshQc(item);
                    this.db.upsertMedia([item]);
                    this.store.set('schedule-dirty', '1');
                }
                enriched++;
            }
            catch (error) {
                if (!(error instanceof Deferred))
                    this.store.event(item.id, 'enrichment-retry', 'Optional enrichment unavailable');
            }
            this.store.set(retryKey, String(Date.now() + 7 * 86400000));
        }
        return enriched;
    }
    nextAutomaticRunAt(result:Record<string,unknown>,now=Date.now()):number {
    return this.withBudgetSnapshot(()=>this.computeNextAutomaticRunAt(result,now));
  }
    private computeNextAutomaticRunAt(result:Record<string,unknown>,now:number):number {
    const idle=now+this.config.idlePollSeconds*1000;
    // Runtime protection failures pause globally; source failures retain their
    // individual backoff and must not hold up other eligible candidates.
    if(result.deferred&&result.deferred!=='Run time budget reached')return Math.min(idle,now+60_000);
    let next=Math.max(now,Number(this.store.state('last-discovery')??0)+this.config.idlePollSeconds*1000);
    if(this.store.state('schedule-dirty')==='1') {
      const publication=Number(this.store.state('next-schedule-publication')??0);
      next=Math.min(next,Math.max(now,publication));
    }
    // Continue bounded classification batches immediately when the previous
    // batch made progress and the daily/request pause still permits work.
    const classifier=this.app.station?.classifier;
    const day=new Date(now).toISOString().slice(0,10);
    const nightAvailable=classifier && classifier.maxRequestsPerRun>0 &&
      Number(this.store.state(`nacht-classifier:${day}`)??0)<classifier.maxRequestsPerDay;
    const educationAvailable=this.config.metadataRequestsPerRun>0 && Number(this.store.state('classification-next-at')??0)<=now;
    if(this.budgetCache!.candidates.some(row=>{
      const s=this.sub(row.metadata.showId),c=row.metadata;
      if(!s||s.enabled===false||!c.available||row.retryAt>now||!['discovered','deferred','processing','bounded','monitoring'].includes(row.state))return false;
      return Boolean(Number(result.nachtClassified)>0&&(nightAvailable||s.deterministicSeries)&&s.profile==='ln'&&!c.nachtClassification ||
        Number(result.classified)>0&&educationAvailable&&s.editorialClassification&&!c.classification);
    }))return now;
    for(const row of this.budgetCache!.candidates.filter(r=>['discovered','deferred','processing','bounded','monitoring'].includes(r.state))) {
      const s=this.sub(row.metadata.showId);
      if(!s||s.enabled===false||s.source==='manual'||s.source==='existing'||this.budget(row.metadata,s))continue;
      if(row.retryAt<=now)return now;
      next=Math.min(next,row.retryAt);
    }
    return Math.min(idle,next);
  }
    subtitleReport(summaryOnly = false): unknown {
        return subtitleCoverage(this.app, this.db, this.config, summaryOnly);
    }

    async run(options:{indexOnly?:boolean;discoverOnly?:boolean;indexLimit?:number;scheduled?:boolean;
        subtitleBackfill?: { limit: number; localOnly?: boolean; id?: string }}={}) : Promise<Record<string,unknown>> {
        const interruptedSponsorBlock = interruptedSponsorBlockBackfill(this.app);
        if (options.scheduled && !interruptedSponsorBlock && Number(this.store.state('next-automatic-run') ?? 0) > Date.now())
            return { idleUntil: Number(this.store.state('next-automatic-run')) };
        this.dirs();
        const owner = `${process.pid}:${randomUUID()}`;
        const leaseMs=(this.config.maxRunSeconds + 300) * 1000;
        let leaseExpires=Date.now()+leaseMs;
        if (!this.store.acquire(owner, leaseMs))
            return { deferred: 'Another content-acquisition worker owns the lease' };
        let leaseError: Error|undefined;
        const renew = setInterval(() => { try {
            const renewedUntil=Date.now()+leaseMs;
            this.store.renew(owner, leaseMs);
            leaseExpires=renewedUntil;
        }
        catch (e) {
            if (leaseRenewalMayWait(e,leaseExpires)) return;
            leaseError = e instanceof Error ? e : new Error(String(e));
            this.guard = new BroadcastGuard(this.app, this.db, this.config, 0);
        } }, 20_000);
        const checkLease = () => { if (leaseError)
            throw leaseError; };
        const guardSubtitles = (file?: string) => {
            checkLease();
            if (Date.now() >= this.batchDeadline) throw new Deferred('Run time budget reached');
            this.guard.check(file);
        };
        const result: Record<string,unknown> = {};
        try {
            if (interruptedSponsorBlock) recoverSponsorBlockBackfill(this.db, this.app, file => this.guard.check(file));
            if (options.subtitleBackfill) {
                this.batchDeadline = Date.now() + this.config.maxRunSeconds * 1000;
                return await maintainSubtitles(this.app, this.db, this.store, this.config, guardSubtitles, this.batchDeadline, options.subtitleBackfill);
            }
            // Finish catalogue migration after any worker from the previous immutable
            // release has completed its batch. This runs under the normal lease.
            if (!this.store.state('catalogue-v1-normalized')) {
                if (catalogueChanges(this.db).changes.length) {
                    const backup = `${this.app.storage.database}.before-catalogue-worker-${Date.now()}.sqlite`;
                    await this.db.db.backup(backup);
                    fs.chmodSync(backup, 0o600);
                    writeCatalogue(this.db, backup);
                    writeEpgAtomic(this.db.listSchedule(Date.now() - 86_400_000, Date.now() + this.app.schedule.epgDays * 86_400_000), this.app);
                }
                this.store.set('catalogue-v1-normalized', '1');
            }
            this.batchDeadline = Date.now() + this.config.maxRunSeconds * 1000;
            this.store.set('last-run-start', String(Date.now()));
            // Reopen collections whose targets were raised; run once under the worker lease.
            if (!this.store.state('collection-limit-normalization-20261010')) {
                const raised = new Set(["sendung-mit-dem-elefanten","bobo-siebenschlaefer","kikaninchen","unser-sandmaennchen","peppa-wutz","sesamstrasse","bing","servus-kasperl","abc-baer","tolle-tiere","sarah-and-duck","puffin-rock","kipper","bob-a-bobek","maxipes-fik","rakosnicek","pat-a-mat","pingu","timmy-time"]);
                for (const row of this.store.candidates(['bounded'])) {
                    if (raised.has(row.metadata.showId) && ['collection target reached', 'show duration budget reached'].includes(row.reason))
                        this.store.transition(row.id, 'discovered', 'Collection limit increased; reassess candidate');
                }
                this.store.set('last-discovery', '0');
                this.store.set('collection-limit-normalization-20261010', '1');
            }
            recoverCtExtraction(this.store);
            recoverOrfExtraction(this.store);
            recoverAutomaticSources(this.store,this.config.subscriptions);
            recoverOrfDurationFailures(this.store);
            // First batch after adding the channels discovers them even when an
            // old immutable worker recently refreshed its other subscriptions.
            if (!this.store.state('educational-subscriptions-v1')) {
                this.store.set('last-discovery', '0');
                this.store.set('educational-subscriptions-v1', '1');
            }
            // Retry old German source failures once when the new authenticated fallback
            // becomes available. Existing manual records resolve through normal import.
            const recoveryKey = 'vpn-fallback-recovery-v1';
            if (!this.store.state(recoveryKey)) {
                const recoverable = this.store.candidates(['manual']).filter(row => row.reason === 'Repeated processing failures; manual preparation required' && this.canUseVpn(row.metadata, 403));
                if (recoverable.length) {
                    for (const row of recoverable) {
                        this.db.db.prepare('UPDATE acquisition_candidates SET attempts=0 WHERE id=?').run(row.id);
                        this.store.transition(row.id, 'discovered', 'Retry with newly configured isolated VPN fallback');
                    }
                    this.store.set(recoveryKey, '1');
                }
            }
            if (!options.discoverOnly) {
                workerPhase('recovering');
                await purgeRecycled(this);
                this.quarantineUnsupportedEditions();
                if(options.indexOnly||this.store.state('inventory-complete')!=='1'||Date.now()-Number(this.store.state('last-index')??0)>=this.config.idlePollSeconds*1000){
                    await this.recover();
                    workerPhase('indexing');
                    result.index = await this.index(options.indexLimit ?? 25);
                }else result.index={cached:true};
                checkLease();
            }
            if (options.indexOnly) {
                await this.regenerate();
                return result;
            }
            workerPhase('discovering');
            if (!options.scheduled || Date.now() - Number(this.store.state('last-discovery') ?? 0) >= this.config.idlePollSeconds * 1000)
                result.discovery = await this.discover();
            else
                result.discovery = { cached: true };
            checkLease();
            workerPhase('classifying');
            result.classified = await classifyPending(this, { execute, request: fetchText, credential, extractorArgs });
            result.nachtClassified = await classifyNachtPending({ app: this.app, store: this.store, subscriptions: this.config.subscriptions, check: () => this.guard.check(), deadline: this.batchDeadline });
            checkLease();
            if (options.discoverOnly)
                return result;
            result.nachtExpired = this.nachtStorage.expire();
            workerPhase('incoming');
            result.incoming = await this.incoming();
            checkLease();
            let imported = 0;
            const rows = this.store.candidates(['discovered', 'deferred', 'processing', 'bounded','monitoring']).filter(r => r.retryAt <= Date.now()&&(r.state!=='monitoring'||r.metadata.available));
            const decisions=this.withBudgetSnapshot(()=>new Map(rows.map(row=>{const s=this.sub(row.metadata.showId);return [row.id,s?this.budget(row.metadata,s):'Source disabled'];})));
            rows.sort((a, b) => { const sa = this.sub(a.metadata.showId), sb = this.sub(b.metadata.showId); return rankPriority(b.metadata.classification?.rank) - rankPriority(a.metadata.classification?.rank) || (sb?.priority ?? 0) - (sa?.priority ?? 0) + (sb ? candidateScore(b.metadata, sb) / 100 : 0) - (sa ? candidateScore(a.metadata, sa) / 100 : 0) || a.id.localeCompare(b.id); });
            let attempts = 0;
            workerPhase('acquiring');
            for (const row of rows) {
                if (Date.now() >= this.batchDeadline) {
                    result.batchLimitReached = true;
                    break;
                }
                this.guard.check();
                checkLease();
                if (attempts >= Math.max(0, this.config.jobsPerRun - Number(result.incoming ?? 0)))
                    break;
                const s = this.sub(row.metadata.showId);
                if (!s || s.enabled === false)
                    continue;
                if (s.profile === 'ln' && !row.metadata.broadcastPolicy) continue;
                if (s.editorialClassification && !row.metadata.classification) continue;
                const firstReason = decisions.get(row.id);
                if (s.profile === 'ln' && (firstReason === 'LN storage budget reached' || firstReason === 'LN reserved filesystem space budget reached')) {
                  const staged = this.directoryBytes(path.join(this.root, 'staging', row.id));
                  try { await this.nachtStorage.makeRoom(Math.max(0, row.metadata.size * 3 - staged), () => this.regenerate()); }
                  catch (error) { if (error instanceof Deferred) { this.store.transition(row.id, 'bounded', error.message, Date.now()+30*60_000); continue; } throw error; }
                }
                const reason = firstReason&&!firstReason.startsWith('LN ')?firstReason:this.budget(row.metadata, s);
                if (reason) {
                    if (reason.startsWith('duplicate:')) {
                        const catalogueId = reason.slice('duplicate:'.length);
                        this.store.transition(row.id, 'duplicate', reason, 0, catalogueId);
                        this.db.db.prepare("UPDATE acquisition_manual SET state='resolved',catalogue_id=? WHERE candidate_id=?").run(catalogueId, row.id);
                    }
                    else if (/unavailable|source expired|source size is unknown/i.test(reason)) {
                        this.store.transition(row.id, 'monitoring', reason,Date.now()+86400000);
                        this.store.resolveManual(row.id);
                    }
                    else if (reason.includes('target reached') || reason.includes('budget reached'))
                        this.store.transition(row.id, 'bounded', reason);
                    else if (reason.includes('inventory'))
                        this.store.transition(row.id, 'deferred', reason, Date.now() + 30 * 60_000);
                    else
                        this.store.transition(row.id, 'rejected', reason);
                    continue;
                }
                attempts++;
                this.db.db.prepare('UPDATE acquisition_candidates SET attempts=attempts+1 WHERE id=?').run(row.id);
                try {
                    await this.ingest(row, undefined);
                    imported++;
                }
                catch (error) {
                    if(error instanceof Monitoring){
                        this.store.transition(row.id,'monitoring',error.message,Date.now()+86400000);
                        this.store.resolveManual(row.id);
                    }else if (error instanceof Quarantined) {
                        const state = error.message.startsWith('Duplicate') ? 'duplicate' : usesStreamExtractor(row.metadata) ? 'manual' : 'quarantine';
                        this.store.transition(row.id, state, error.message);
                        if (state === 'manual')
                            this.store.manual(`candidate:${row.id}`, s.id, error.message, row.id);
                    }
                    else {
                        const reason = error instanceof Deferred ? error.message : 'Acquisition processing failed; retry scheduled';
                        this.store.transition(row.id, 'deferred', reason, Date.now() + acquisitionRetryDelayMs(error,row.attempts));
                    }
                }
            }
            result.imported = imported;
            workerPhase('enriching');
            result.enriched = await this.enrichExisting();
            if (Date.now() < this.batchDeadline) {
                workerPhase('preparing-subtitles');
                result.subtitles = await maintainSubtitles(this.app, this.db, this.store, this.config, guardSubtitles,
                  this.batchDeadline, { limit: this.config.jobsPerRun });
            }
            await this.regenerate();
            workerPhase('finishing');
            result.nachtRetired = this.nachtStorage.cleanup();
            this.store.set('last-run-end', String(Date.now()));
            return result;
        }
        catch (error) {
            if (error instanceof Deferred) {
                result.deferred = error.message;
                this.store.event('worker', 'deferred', error.message);
                return result;
            }
            throw error;
        }
        finally {
            clearInterval(renew);
            try {
                if (options.scheduled) {
                    // Set a conservative fallback first, including unexpected failures.
                    this.store.set('next-automatic-run', String(Date.now() + this.config.idlePollSeconds * 1000));
                    if (result.imported !== undefined || result.deferred)
                        this.store.set('next-automatic-run', String(this.nextAutomaticRunAt(result)));
                }
            }
            finally {
                this.store.release(owner);
            }
        }
    }
    report(command:string):unknown {
    if(command==='subscriptions')return this.config.subscriptions.map(s=>({...s,usage:this.usage(s.id),discovery:this.store.state(`discovery:${s.id}`)}));
    if(command==='pending-manual')return this.db.db.prepare("SELECT * FROM acquisition_manual WHERE state='pending' ORDER BY show_id,first_seen").all();
    if(command==='history')return this.db.db.prepare(`SELECT h.*,json_extract(c.metadata_json,'$.title') AS title,json_extract(c.metadata_json,'$.showId') AS show FROM acquisition_history h LEFT JOIN acquisition_candidates c ON c.id=h.item ORDER BY h.id DESC LIMIT 100`).all();
    if(command==='quarantine')return {candidates:this.store.candidates(['quarantine','manual']),existing:this.store.files().filter(f=>f.state==='quarantine'),directory:path.join(this.root,'quarantine'),files:this.quarantineReports()};
    if(command==='storage')return {...(this.app.station?{nacht:this.nachtStorage.report()}:{}),reserveBytes:this.config.reserveBytes,maxNewBytes:this.config.maxNewBytes,newBytes:this.newBytes(),shows:[...new Set([...this.config.subscriptions.map(s=>s.id),...this.store.files().map(f=>f.show_id)])].map(show=>({show,title:this.sub(show)?.title??show,...this.usage(show)})),staging:this.directoryBytes(path.join(this.root,'staging')),quarantine:this.directoryBytes(path.join(this.root,'quarantine'))};
    const currentDownloads=this.currentDownloads(),lease=this.db.db.prepare('SELECT owner,expires FROM acquisition_lock').get() as {owner:string;expires:number}|undefined;
    const alive=liveLeaseOwner(lease),stalled=alive&&lease!.expires<Date.now();
    return {activity:stalled?'stalled':currentDownloads.length?'downloading':alive?'processing-or-discovering':'waiting',currentDownloads,lease,nextAutomaticRunAt:this.store.state('next-automatic-run'),nextSchedulePublicationAt:this.store.state('next-schedule-publication'),spokenLanguageTargets:this.app.schedule.spokenLanguageTargets,inventoryComplete:this.store.state('inventory-complete')==='1',lastRunStart:this.store.state('last-run-start'),lastRunEnd:this.store.state('last-run-end'),scheduleDirty:this.store.state('schedule-dirty')==='1',files:this.store.files().length,
      candidateStates:this.db.db.prepare('SELECT state,count(*) count FROM acquisition_candidates GROUP BY state').all(),incoming:path.join(this.root,'incoming'),manualPending:(this.db.db.prepare("SELECT count(*) count FROM acquisition_manual WHERE state='pending'").get() as {count:number}).count,
      vpnFallback:{enabled:Boolean(this.config.vpnFallback?.enabled),configured:Boolean(this.config.vpnFallback&&fs.existsSync(this.config.vpnFallback!.helper)&&fs.existsSync(this.config.vpnFallback!.tokenFile))},subtitleProviders:this.config.subtitleProviders.map(provider=>({name:provider.name,configured:Boolean(credential(this.config,provider.keyEnv))})),subtitleLimits:{searchesPerDay:this.config.subtitleRequestsPerDay,downloadsPerDay:this.config.subtitleDownloadsPerDay}};
  }
    private currentDownloads():unknown[] {
    const now=Date.now(),lease=this.db.db.prepare('SELECT owner,expires FROM acquisition_lock').get() as {owner:string;expires:number}|undefined;
    const pid=Number(lease?.owner.split(':')[0]);
    if(!lease||lease.expires<=now||!Number.isSafeInteger(pid)||pid<=0||!processAlive(pid,now))return [];
    let active:{id:string;pid:number};try{active=JSON.parse(this.store.state('active-download')??'');}catch{return [];}
    if(active.pid!==pid)return [];
    const staging=path.join(this.root,'staging');if(!fs.existsSync(staging))return [];
    const candidate=this.db.db.prepare("SELECT metadata_json FROM acquisition_candidates WHERE id=? AND state NOT IN ('imported','duplicate','quarantine','manual','rejected','bounded')");
    return fs.readdirSync(staging,{withFileTypes:true}).flatMap(entry=>{
      if(!entry.isDirectory()||entry.name!==active.id)return [];
      const row=candidate.get(entry.name) as {metadata_json:string}|undefined;if(!row)return [];
      const c=JSON.parse(row.metadata_json) as Candidate,dir=path.join(staging,entry.name);
      let bytes=0,mtime=0;
      // Header/file stats only. Never probe or read media to report progress.
      try{for(const file of fs.readdirSync(dir)){if(file.endsWith('.resume.json')||!/^source\..*\.part(?:$|[-.])/.test(file))continue;const stat=signature(path.join(dir,file));bytes+=stat.size;mtime=Math.max(mtime,stat.mtime);}}catch{return [];}
      if(bytes<=0||now-mtime>this.config.downloadStallSeconds*1000)return [];
      return [{show:c.showId,programme:this.sub(c.showId)?.title??c.showId,title:c.title,downloadedBytes:bytes,estimatedTotalBytes:c.size,estimatedPercent:c.size>0?Math.min(100,Math.round(bytes/c.size*100)):null,lastProgressSecondsAgo:Math.max(0,Math.round((now-mtime)/1000))}];
    });
  }
    private quarantineReports():unknown[] {
    const dir=path.join(this.root,'quarantine');if(!fs.existsSync(dir))return [];
    return fs.readdirSync(dir).flatMap(name=>{const reason=path.join(dir,name,'reason.json');try{return [{directory:path.join(dir,name),...JSON.parse(fs.readFileSync(reason,'utf8'))}];}catch{return [];}});
  }
    private directoryBytes(dir:string):number {
    if(!fs.existsSync(dir))return 0;let bytes=0;for(const entry of fs.readdirSync(dir,{withFileTypes:true})){const file=path.join(dir,entry.name);if(entry.isDirectory())bytes+=this.directoryBytes(file);else if(entry.isFile())bytes+=signature(file).size;}return bytes;
  }
}
