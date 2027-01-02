import fs from 'node:fs';
import path from 'node:path';
import { LkpDatabase } from '../database.js';
import type { AppConfig, ScheduleEntry } from '../types.js';
import { stableId } from '../util.js';
import type { ProgrammeMetadata } from './model.js';
import { buildChildrenSchedule } from '../children-schedule.js';
import { weatherEpisodeTitle, weatherShow } from '../listing.js';
import { weatherBoundary } from './boundary.js';
import { childrenSettings } from '../children-settings.js';
import { preserveEpgIdentities, buildScheduleEntries, schedulePlanning, spliceReadyCatalogue, validateTimeline } from '../schedule.js';

// Insertion is explicit and transactional. Existing programmes are kept whole;
// only future boundaries move. Ordinary append-only schedule generation is unchanged.
export function publishWeather(meta: ProgrammeMetadata, db: LkpDatabase, config: AppConfig, atMs: number): ScheduleEntry {
  if (meta.preview) throw new Error('Mock/silent/partial previews cannot be published');
  if (!fs.existsSync(meta.mediaPath) || !fs.existsSync(meta.subtitlePath)) throw new Error('Finished weather media/subtitles are missing');
  const from = Date.parse(meta.validFrom), until = Date.parse(meta.validUntil);
  if (!Number.isFinite(from) || !Number.isFinite(until) || !Number.isFinite(meta.durationMs) || meta.durationMs <= 0) throw new Error('Invalid generated programme metadata');
  const existing = db.db.prepare('SELECT id FROM schedule_entries WHERE media_id=?').get(meta.id);
  if (existing) throw new Error(`Edition already scheduled: ${meta.id}`);
  const earliest = Math.max(atMs, from, Date.now() + 60_000);
  if(config.children?.enabled) childrenSettings(db,config);
  const boundary = weatherBoundary(db,config,earliest,until,meta.durationMs);
  if (!boundary || boundary.startsAtMs <= Date.now() + 30_000 || boundary.startsAtMs + meta.durationMs > until) throw new Error('No safe future programme boundary within the forecast validity window');
  const entry: ScheduleEntry = { id: stableId(meta.id, boundary.startsAtMs), sequence: boundary.sequence, mediaId: meta.id, ...weatherShow, episodeTitle: weatherEpisodeTitle(meta.edition), startsAtMs: boundary.startsAtMs, endsAtMs: boundary.startsAtMs + meta.durationMs, durationMs: meta.durationMs, mediaPath: path.resolve(meta.mediaPath) };
  if (config.children?.enabled && config.station?.enabled) {
    // Replace the reserved window only. Preserve every following clock and Nacht event.
    const bounds=db.scheduleBounds()!;
    const future=db.listSchedule(boundary.startsAtMs,bounds.lastMs+1);
    const stop=future.findIndex(e=>e.presentation?.block!=='weather');
    let window=stop<0?future:future.slice(0,stop);
    let windowEnd=window.at(-1)!.endsAtMs;
    let retained=future.slice(window.length);
    const weather={...entry,presentation:{profile:'lkp' as const,kind:'programme' as const,block:'weather'}};
    const prefix=db.listSchedule(bounds.firstMs,boundary.startsAtMs);
    const catalogue=spliceReadyCatalogue(db.listMedia(),config);
    const plan=(endMs:number)=>{
      const build=(noBreakAfterWeather:boolean)=>buildChildrenSchedule(catalogue,config.schedule.seed,entry.endsAtMs,endMs,entry.sequence+1,[...prefix,weather],config,{...schedulePlanning(db,config),noBreakAfterWeather});
      try{return build(false);}catch{return build(true);} // A missing break is better than no weather.
    };
    let remainder=plan(windowEnd);
    // The new rows may close with an ident where the kept ones open with one.
    // Plan over the kept ident then, so that the two do not air back to back.
    const ident=retained[0], closing=remainder.at(-1)?.playoutPlan?.segments.at(-1);
    if(ident?.showId==='lkp-intermissions' && ident.listingVisibility==='hidden' && closing?.type==='intermission' && retained.length>1) {
      try {
        remainder=plan(ident.endsAtMs);
        window=future.slice(0,window.length+1);windowEnd=ident.endsAtMs;retained=retained.slice(1);
      } catch { /* nothing fits that end exactly: a second ident is better than no weather */ }
    }
    const rows:ScheduleEntry[]=[weather,...remainder];
    preserveEpgIdentities(rows,retained,prefix);
    const errors=validateTimeline([...rows,...retained.slice(0,1)]);
    if(errors.length) throw new Error('Weather window replacement would invalidate the clock');
    if(retained[0])db.makeScheduleRoom(boundary.sequence,rows.length,retained[0].id);
    const before=JSON.stringify(window);
    db.db.transaction(()=>{
      if(JSON.stringify(db.listSchedule(boundary.startsAtMs,windowEnd))!==before) throw new Error('Schedule changed during weather publication');
      db.replaceSchedule(boundary.sequence,rows,retained[0]?.id);
    }).immediate();
    fs.writeFileSync(path.join(path.dirname(meta.mediaPath),'scheduled.json'),JSON.stringify({entry:weather,database:config.storage.database},null,2));
    return weather;
  }
  if (config.station?.enabled) {
    entry.presentation = { profile: 'lkp', kind: 'programme' };
    const bounds = db.scheduleBounds()!;
    const prefix = db.listSchedule(bounds.firstMs, boundary.startsAtMs);
    const future = db.listSchedule(boundary.startsAtMs, bounds.lastMs + 1);
    const planning = { ...schedulePlanning(db, config), reserved: future.filter(e => e.showId === 'lkp-weather') };
    const tail = buildScheduleEntries(spliceReadyCatalogue(db.listMedia(), config), config.schedule.seed, entry.endsAtMs, bounds.lastMs, entry.sequence + 1, [...prefix, entry], planning);
    const errors = validateTimeline([entry, ...tail]);
    if (errors.length) throw new Error('Weather insertion would invalidate profile boundaries');
    db.db.transaction(() => {
      if (db.nextAfter(boundary.startsAtMs)?.id !== boundary.id) throw new Error('Schedule changed during weather publication');
      db.db.prepare('DELETE FROM schedule_entries WHERE sequence>=?').run(boundary.sequence);
      db.insertSchedule([entry, ...tail]);
    }).immediate();
    fs.writeFileSync(path.join(path.dirname(meta.mediaPath), 'scheduled.json'), JSON.stringify({ entry, database: config.storage.database }, null, 2));
    return entry;
  }
  db.db.transaction(() => {
    // Check again under the write transaction to avoid publishing against a moved boundary.
    const current = db.nextAfter(earliest);
    if (!current || current.id !== boundary.id || current.startsAtMs !== boundary.startsAtMs) throw new Error('Schedule changed during publication; regenerate against its new boundary');
    const future = db.db.prepare('SELECT id, media_id, media_path FROM schedule_entries WHERE sequence>=? ORDER BY sequence DESC').all(boundary.sequence) as Array<{ id: string; media_id: string; media_path: string }>;
    for (const row of future) {
      if (row.media_id.startsWith('weather-')) {
        const file = path.join(path.dirname(row.media_path), 'programme.json');
        if (!fs.existsSync(file)) throw new Error('Cannot shift weather without its validity metadata');
        const other = JSON.parse(fs.readFileSync(file, 'utf8')) as ProgrammeMetadata;
        const scheduled = db.db.prepare('SELECT ends_at_ms FROM schedule_entries WHERE id=?').get(row.id) as { ends_at_ms: number };
        if (scheduled.ends_at_ms + meta.durationMs > Date.parse(other.validUntil)) throw new Error('Insertion would push another weather edition beyond its validity');
      }
      db.db.prepare('UPDATE schedule_entries SET sequence=sequence+1, starts_at_ms=starts_at_ms+?, ends_at_ms=ends_at_ms+? WHERE id=?').run(meta.durationMs, meta.durationMs, row.id);
    }
    db.insertSchedule([entry]);
  }).immediate();
  // Generated programmes remain outside the weighted, endlessly repeating catalogue.
  fs.writeFileSync(path.join(path.dirname(meta.mediaPath), 'scheduled.json'), JSON.stringify({ entry, database: config.storage.database }, null, 2));
  return entry;
}
