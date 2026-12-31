#!/usr/bin/env node
import path from 'node:path';
import fs from 'node:fs';
import { registerContent } from './acquisition/cli.js';
import { registerChannels } from './channels-cli.js';
import { Command, Option } from 'commander';
import { loadConfig } from './config.js';
import { LkpDatabase } from './database.js';
import { reconcileIntermissions } from './intermissions/rotation.js';
import { runDoctor } from './doctor.js';
import { writeEpgAtomic } from './epg.js';
import { watchEpg } from './epg-refresh.js';
import { exportWorkbook } from './export.js';
import { exportWeeklyGuide, guideWeek } from './weekly-guide.js';
import { scanMedia } from './media.js';
import { defaultConformSettings, playoutGuard, runConform, type ConformClass } from './media-conform.js';
import { catalogueChanges, writeCatalogue } from './catalogue-maintenance.js';
import { runBroadcast } from './playout.js';
import { readPlayoutStatus, timingLabel } from './playout-status.js';
import { bookTrailers } from './intermissions/trailers/booking.js';
import { setChildrenAge, ensureSchedule, rebuildFutureSchedule, reconcilePlayoutPlans, validateTimeline } from './schedule.js';
import { childrenSettings } from './children-settings.js';
import { ageEligible, childrenPolicy } from './children-policy.js';
import { durationClock, formatLocal, parseDateTime } from './util.js';
import { AdBumperService, AdIngestService, initialAdUrls } from './ads.js';
import { maintainLoudness } from './loudness-maintenance.js';
import { weatherRendering } from './weather/rendering.js';

const program = new Command();
program.name('lkp').description('Lundenburg Kids Premium channel control').version('1.0.0');
program.option('-c, --config <file>', 'configuration YAML');
registerContent(program);
registerChannels(program);

function context(readonly = false): { config: ReturnType<typeof loadConfig>; db: LkpDatabase } {
  const config = loadConfig(program.opts<{ config?: string }>().config);
  return { config, db: new LkpDatabase(config.storage.database, { readonly }) };
}

const media = program.command('media').description('media catalogue operations');
const positiveInt = (value: string): number => {
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed <= 0) throw new Error('Expected a positive integer');
  return parsed;
};
media.command('loudness').description('prepare and verify broadcast audio offline')
  .option('--report', 'read measurements and list assets still pending')
  .option('--ads-only', 'restrict to the advertisement inventory')
  .option('--generated-only', 'restrict to generated continuity and weather')
  .option('--limit <n>', 'stop after preparing this many new assets', positiveInt)
  .option('--minutes <n>', 'maximum duration of the off-air job', positiveInt)
  .action(async options => {
    const { config, db } = context(true);
    try { await maintainLoudness(config, db, options, report => console.log(JSON.stringify(report))); }
    finally { db.close(); }
  });
media.command('normalize').description('preview consistent titles and episode numbering without probing media')
  .option('--write', 'back up the database and update catalogue metadata')
  .action(async (options: { write?: boolean }) => {
    const { config, db } = context();
    try {
      const { items, changes } = catalogueChanges(db);
      let result: ReturnType<typeof writeCatalogue> | undefined;
      let backup: string | undefined;
      if (options.write) {
        backup = `${config.storage.database}.before-catalogue-${Date.now()}.sqlite`;
        await db.db.backup(backup);
        fs.chmodSync(backup, 0o600);
        result = writeCatalogue(db, backup);
        writeEpgAtomic(db.listSchedule(Date.now() - 86_400_000, Date.now() + config.schedule.epgDays * 86_400_000), config);
      }
      console.log(JSON.stringify({ mode: options.write ? 'written' : 'preview', media: items.length, changed: changes.length, backup, result,
        samples: changes.slice(0, 12).map(item => ({ show: item.showTitle, title: item.episodeTitle, season: item.season, episode: item.episode, catalogue: item.technical.catalogue })) }, null, 2));
    } finally { db.close(); }
  });
media.command('scan').description('scan and probe the source media library')
  .option('--dry-run', 'probe without updating the database')
  .action(async (options: { dryRun?: boolean }) => {
    const { config, db } = context();
    try {
      const items = await scanMedia(config, (message) => console.error(message));
      if (!options.dryRun) db.replaceMedia(items);
      console.log(`Scanned ${items.length} media item(s) in ${new Set(items.map((i) => i.showId)).size} show(s)${options.dryRun ? ' (dry run)' : ''}.`);
      for (const item of items) console.log(`${item.id}\t${durationClock(item.durationMs)}\t${item.showTitle} — ${item.episodeTitle}\t${item.subtitles.map((s) => s.language).join(',') || '-'}`);
    } finally { db.close(); }
  });

media.command('show <id>').description('show catalog, ingest, editorial, subtitle, and QC metadata')
  .action((id: string) => {
    const { db } = context();
    try {
      const item = db.listMedia(false).find((candidate) => candidate.id === id);
      if (!item) throw new Error(`Unknown media item: ${id}`);
      console.log(JSON.stringify(item, null, 2));
    } finally { db.close(); }
  });

media.command('report').description('summarize catalog ingest and editorial QC')
  .action(() => {
    const { db } = context();
    try {
      const items = db.listMedia(false);
      const coverage = Object.fromEntries(['cs', 'de', 'en'].map((language) => [language, items.filter((item) => item.subtitles.some((track) => track.language === language)).length]));
      const report = {
        media: items.length, shows: new Set(items.map((item) => item.showId)).size,
        creditsDetected: items.filter((item) => item.editorialMarkers?.some((marker) => marker.kind === 'credits' && marker.confidence >= .7)).length,
        breakpoints: items.reduce((sum, item) => sum + (item.breakpoints?.filter((point) => point.enabled).length ?? 0), 0),
        subtitleCoverage: coverage, unresolved: items.filter((item) => item.ingestState !== 'ready').length,
        ads: db.listAds(false).map((ad) => ({ id: ad.id, title: ad.title, durationMs: ad.durationMs, enabled: ad.enabled })),
      };
      console.log(JSON.stringify(report, null, 2));
    } finally { db.close(); }
  });

media.command('conform').description('re-encode media to the native 1080p30 raster off-air, verify it, and swap it in at the same path')
  .option('--dry-run', 'list the files that would be conformed, in order')
  .option('--limit <n>', 'stop after this many files', (v) => Number.parseInt(v, 10))
  .option('--hours <n>', 'stop starting new files after this many hours', Number.parseFloat)
  .option('--only <ids...>', 'restrict to media IDs, show IDs or show titles')
  .option('--retry-failed', 'retry selected files that reached the failure limit (requires --only)')
  .option('--delete-originals', 'delete each original once its replacement is verified and installed (default: keep it under .generated/lkp-conform/originals)')
  .option('--include <classes...>', 'source classes to conform: film (23.976/24/25 fps, default), decimate (50/60 fps), upscale (below 1080p), convert (other frame rates)')
  .option('--cpus <list>', 'CPU list for the encoder', defaultConformSettings.cpuList)
  .action(async (options: { dryRun?: boolean; limit?: number; hours?: number; only?: string[]; retryFailed?: boolean; deleteOriginals?: boolean; include?: ConformClass[]; cpus: string }) => {
    const { config, db } = context();
    let stopped = false;
    for (const signal of ['SIGTERM', 'SIGINT'] as const) process.on(signal, () => { stopped = true; });
    const log = (message: string, fields: Record<string, unknown> = {}) =>
      process.stdout.write(`${JSON.stringify({ time: new Date().toISOString(), level: 'info', message, ...fields })}\n`);
    try {
      const settings = { ...defaultConformSettings, cpuList: options.cpus, keepOriginals: !options.deleteOriginals, ...(options.include ? { include: options.include } : {}) };
      const result = await runConform({ config, db, settings, guard: playoutGuard(config, db), busy: weatherRendering, log, stopped: () => stopped,
        limit: options.limit, untilMs: options.hours ? Date.now() + options.hours * 3_600_000 : undefined, dryRun: options.dryRun, only: options.only, retryFailed: options.retryFailed });
      log('Conform run finished', result);
    } finally { db.close(); }
  });

const ads = program.command('ads').description('advertisement inventory operations');
ads.command('list').description('list all advertisements, including disabled spots')
  .action(() => {
    const { db } = context();
    try {
      const inventory = db.listAds(false);
      for (const ad of inventory) console.log(`${ad.id}\t${durationClock(ad.durationMs)}\t${ad.enabled ? 'enabled' : 'disabled'}\t${ad.language}\t${ad.title}`);
      console.log(`${inventory.length} advertisement(s).`);
    } finally { db.close(); }
  });
ads.command('add <url>').description('download, normalize, QC, and add one YouTube advertisement')
  .option('-l, --language <language>', 'language', 'de')
  .option('--advertiser <name>', 'advertiser or product')
  .option('--tag <tag...>', 'inventory tags')
  .action(async (url: string, options: { language?: string; advertiser?: string; tag?: string[] }) => {
    const { config, db } = context();
    try {
      const ad = await new AdIngestService(config, db).ingest(url, { ...(options.language ? { language: options.language } : {}), ...(options.advertiser ? { advertiser: options.advertiser } : {}), ...(options.tag ? { tags: options.tag } : {}) });
      console.log(`${ad.id}\t${durationClock(ad.durationMs)}\t${ad.title}\t${ad.mediaPath}`);
    } finally { db.close(); }
  });
ads.command('bumpers').description('prepare the four permanent voiced WERBUNG bumpers')
  .addOption(new Option('--audio <mode>', 'cache-only by default; tts permits only missing one-word voice assets').choices(['cache', 'tts']).default('cache'))
  .option('--stills', 'render action frames for visual review without publishing masters')
  .action(async (options: { audio: 'cache' | 'tts'; stills?: boolean }) => {
    const { config, db } = context();
    try { console.log(`${options.stills ? 'Bumper review frames' : 'Published animated WERBUNG bumpers'}: ${await new AdBumperService(config).prepare(options.audio, Boolean(options.stills))}`); }
    finally { db.close(); }
  });
ads.command('bootstrap').description('ingest the six initial approved TV spots').action(async () => {
  const { config, db } = context();
  try {
    const service = new AdIngestService(config, db);
    for (const url of initialAdUrls) { const ad = await service.ingest(url, { language: 'de' }); console.log(`${ad.id}\t${durationClock(ad.durationMs)}\t${ad.title}`); }
  } finally { db.close(); }
});

const schedule = program.command('schedule').description('persistent programme schedule operations');
schedule.command('age').description('atomically change the target age and regenerate future children programmes')
  .argument('<years>', 'target age', Number)
  .option('--tolerance <years>', 'editorial age tolerance', Number)
  .action(async (years: number, options: { tolerance?: number }) => {
    const {config,db}=context();
    try {
      await db.db.backup(`${config.storage.database}.before-age-${Date.now()}.sqlite`);
      const result=setChildrenAge(db,config,years,options.tolerance);
      writeEpgAtomic(db.listSchedule(Date.now()-86_400_000,Date.now()+config.schedule.epgDays*86_400_000),config);
      console.log(JSON.stringify(result));
    } finally {db.close();}
  });
schedule.command('ratings').description('show persisted editorial age ranges and current eligibility for the entire catalogue')
  .action(()=>{
    const {config,db}=context();
    try {
      childrenSettings(db,config);
      const shows=new Map(db.listMedia(false).map(m=>[m.showId,{showId:m.showId,title:m.showTitle,policy:config.children?childrenPolicy(m,config.children):null,eligible:ageEligible(m,config.children)}]));
      console.log(JSON.stringify([...shows.values()],null,2));
    } finally {db.close();}
  });
schedule.command('generate').description('create or safely extend the persistent schedule')
  .option('--from <dateTime>', 'initial local date/time (only applies to an empty schedule)')
  .option('--days <days>', 'horizon in days', Number)
  .option('--force', 'delete and deterministically rebuild all schedule entries')
  .action((options: { from?: string; days?: number; force?: boolean }) => {
    const { config, db } = context();
    try {
      const result = ensureSchedule(db, config, {
        ...(options.from ? { fromMs: parseDateTime(options.from, config.channel.timezone) } : {}),
        ...(options.days ? { horizonDays: options.days } : {}), ...(options.force ? { force: true } : {}),
      });
      bookTrailers(db, config);
      console.log(`Added ${result.added} entries. Schedule: ${formatLocal(result.firstMs, config.channel.timezone)} → ${formatLocal(result.lastMs, config.channel.timezone)}.`);
    } finally { db.close(); }
  });

schedule.command('rebuild-features').description('back up and rebuild future programmes with weekend feature-film slots')
  .action(async () => {
    const { config, db } = context();
    try {
      const backup = `${config.storage.database}.before-weekend-features-${Date.now()}.sqlite`;
      await db.db.backup(backup);
      const result = rebuildFutureSchedule(db, config);
      bookTrailers(db, config);
      writeEpgAtomic(db.listSchedule(Date.now() - 86_400_000,
        Date.now() + config.schedule.epgDays * 86_400_000), config);
      console.log(`Rebuilt ${result.removed} future entries as ${result.added} entries from ${formatLocal(result.startMs, config.channel.timezone)}. Backup: ${backup}`);
    } finally { db.close(); }
  });

schedule.command('intermissions').description('insert the published skit rotation at safe future programme boundaries')
  .action(async () => {
    const {config,db}=context();
    try {
      if(!config.intermissions?.enabled)throw new Error('Intermissions are not enabled in the channel configuration');
      const backup=`${config.storage.database}.before-intermissions-${Date.now()}.sqlite`;
      await db.db.backup(backup);
      const added=reconcileIntermissions(db,config);
      bookTrailers(db,config);
      writeEpgAtomic(db.listSchedule(Date.now()-86400000,Date.now()+config.schedule.epgDays*86400000),config);
      console.log(`Inserted ${added} intermissions. Schedule backup: ${backup}`);
    } finally {db.close();}
  });


schedule.command('replan').description('backup and migrate safe future programmes to immutable editorial/ad playout plans')
  .option('--refresh-bumpers', 'replace future ad idents with the current published animated masters')
  .action(async (options: { refreshBumpers?: boolean }) => {
    const { config, db } = context();
    try {
      const backup = `${config.storage.database}.before-playout-plans-${Date.now()}.sqlite`;
      await db.db.backup(backup);
      const planned = reconcilePlayoutPlans(db, config, Date.now() + 60_000, Boolean(options.refreshBumpers));
      console.log(`Planned ${planned} future programme(s). Schedule backup: ${backup}`);
    } finally { db.close(); }
  });

schedule.command('show').description('show schedule entries')
  .option('--from <dateTime>', 'local start date/time')
  .option('--to <dateTime>', 'local end date/time')
  .option('--at <dateTime>', 'show the entry containing this local date/time')
  .action((options: { from?: string; to?: string; at?: string }) => {
    const { config, db } = context();
    try {
      if (options.at) {
        const at = parseDateTime(options.at, config.channel.timezone);
        const entry = db.currentAt(at);
        if (!entry) throw new Error(`No scheduled programme at ${options.at}`);
        console.log(JSON.stringify({ ...entry, startsAt: formatLocal(entry.startsAtMs, config.channel.timezone), endsAt: formatLocal(entry.endsAtMs, config.channel.timezone), seekMs: at - entry.startsAtMs }, null, 2));
        return;
      }
      const from = options.from ? parseDateTime(options.from, config.channel.timezone) : Date.now();
      const to = options.to ? parseDateTime(options.to, config.channel.timezone, true) : from + 86_400_000;
      const entries = db.listSchedule(from, to);
      for (const entry of entries) console.log(`${formatLocal(entry.startsAtMs, config.channel.timezone)}–${formatLocal(entry.endsAtMs, config.channel.timezone, 'HH:mm:ss')}  ${entry.showTitle} — ${entry.episodeTitle}`);
      const errors = validateTimeline(entries);
      if (errors.length) throw new Error(`Schedule validation failed:\n${errors.join('\n')}`);
      console.log(`${entries.length} entries; no gaps or overlaps within the displayed range.`);
    } finally { db.close(); }
  });

schedule.command('export').description('export planned and actual playout to XLSX')
  .option('--from <date>', 'local start date')
  .option('--to <date>', 'local end date')
  .option('-o, --output <file>', 'workbook path', './runtime/lkp-schedule.xlsx')
  .action(async (options: { from?: string; to?: string; output: string }) => {
    const { config, db } = context();
    try {
      const bounds = db.scheduleBounds();
      if (!bounds) throw new Error('Schedule is empty');
      const from = options.from ? parseDateTime(options.from, config.channel.timezone) : bounds.firstMs;
      const to = options.to ? parseDateTime(options.to, config.channel.timezone, true) : bounds.lastMs;
      const output = path.resolve(options.output);
      await exportWorkbook(output, db.listSchedule(from, to), db.listPlayback(from, to), config);
      console.log(`Wrote ${output}`);
    } finally { db.close(); }
  });

schedule.command('print').description('export a seven-day magazine-style TV guide to an A3 PDF (read-only)')
  .option('--week <date>', 'week containing this local ISO date; defaults to this week')
  .option('--artwork <directory>', 'optional show-id.jpg/png feature pictures instead of video stills')
  .option('--browser <file>', 'Chromium executable (or set LKP_GUIDE_BROWSER)')
  .option('-o, --output <file>', 'PDF path; also writes an HTML preview and PNG', './runtime/lkp-weekly.pdf')
  .action(async (options: { week?: string; artwork?: string; browser?: string; output: string }) => {
    const { config, db } = context(true);
    try {
      const week = guideWeek(options.week, config);
      const entries = db.listSchedule(week.start.toMillis(), week.end.toMillis());
      const result = await exportWeeklyGuide(options.output, entries, config, { ...options, media: db.listMedia(false) });
      console.log(`Wrote ${result.pdf}\nPreview: ${result.preview}\nWeek: ${week.start.toISODate()}–${week.end.minus({ days: 1 }).toISODate()}`);
      for (const warning of result.warnings) console.warn(warning);
    } finally { db.close(); }
  });

const epg = program.command('epg').description('DVB EPG operations');
epg.command('generate').description('write the rolling TSDuck EIT event database')
  .option('--at <dateTime>', 'local reference time')
  .action((options: { at?: string }) => {
    const { config, db } = context();
    try {
      const at = options.at ? parseDateTime(options.at, config.channel.timezone) : Date.now();
      const entries = db.listSchedule(at - 86_400_000, at + config.schedule.epgDays * 86_400_000);
      writeEpgAtomic(entries, config);
      console.log(`Wrote ${entries.length} EPG events to ${config.epg.output}`);
    } finally { db.close(); }
  });

epg.command('watch').description('maintain the guide while an older broadcast process runs')
  .option('--until-pid <pid>', 'exit when this broadcast process ends', Number)
  .option('--offset-ms <milliseconds>', 'match an explicitly shifted broadcast clock', Number, 0)
  .action(async (options: { untilPid?: number; offsetMs: number }) => {
    if (!Number.isSafeInteger(options.offsetMs) || (options.untilPid !== undefined && (!Number.isSafeInteger(options.untilPid) || options.untilPid <= 0))) throw new Error('Invalid EPG watch clock or PID');
    const { config, db } = context();
    const stopWatch = watchEpg(db, config, options.offsetMs);
    try {
      console.log('EPG refresh active; broadcast continues.');
      await new Promise<void>(resolve => {
        const finish = () => { clearInterval(check); process.off('SIGTERM', finish); process.off('SIGINT', finish); resolve(); };
        const check = setInterval(() => {
          if (options.untilPid === undefined) return;
          try { process.kill(options.untilPid, 0); } catch { finish(); }
        }, 1000);
        process.once('SIGTERM', finish); process.once('SIGINT', finish);
      });
    } finally { stopWatch(); db.close(); }
  });

program.command('doctor').description('check runtime, media, schedule, and broadcast dependencies')
  .option('--rf', 'treat RF-only dependencies as required')
  .action((options: { rf?: boolean }) => {
    const { config, db } = context();
    try {
      const checks = runDoctor(db, config, Boolean(options.rf));
      for (const check of checks) console.log(`${check.ok ? 'PASS' : check.required ? 'FAIL' : 'WARN'}  ${check.name}: ${check.detail}`);
      if (checks.some((check) => check.required && !check.ok)) process.exitCode = 1;
    } finally { db.close(); }
  });

const broadcast = program.command('broadcast').description('scheduled playout and continuity');
broadcast.command('status').description('show live schedule timing and next-piece readiness')
  .option('--watch', 'refresh every second until Ctrl-C')
  .option('--json', 'return structured status')
  .action((options: { watch?: boolean; json?: boolean }) => {
    const config = loadConfig(program.opts<{ config?: string }>().config);
    const show = (): void => {
      const status = readPlayoutStatus(path.join(config.storage.runtimeDirectory, 'playout-status.json'));
      if (options.json) console.log(JSON.stringify(status));
      else if (!status || status.stale) console.log('Live playout status unavailable');
      else if (status.state === 'stopped') console.log('Broadcast stopped');
      else console.log(`${new Date(status.updatedAtMs).toLocaleTimeString()} · ${timingLabel(status)} · ${status.current?.title ?? 'Preparing playout'} · Next ${status.next?.ready ? 'ready' : 'preparing'}`);
    };
    show();
    if (options.watch) {
      const timer = setInterval(show, 1000);
      const stop = (): void => { clearInterval(timer); };
      process.once('SIGINT', stop); process.once('SIGTERM', stop);
    }
  });
broadcast.command('start').description('start scheduled playout using broadcast.mode from configuration')
  .addOption(new Option('--rf', 'send DVB-T to the HackRF; regulated spectrum').conflicts('dryRun'))
  .addOption(new Option('--mode <mode>', 'override configured output mode').choices(['dvb', 'internet', 'both']))
  .option('--dry-run', 'write a transport stream without transmitting RF')
  .option('--once', 'play only the current scheduled item')
  .option('--output <file>', 'dry-run MPEG-TS output')
  .option('--max-seconds <seconds>', 'stop after a bounded preview', Number)
  .option('--past-hours <hours>', 'play the schedule from this many hours ago', Number)
  .option('--past-minutes <minutes>', 'play the schedule from this many minutes ago', Number)
  .option('--future-hours <hours>', 'play the schedule from this many hours ahead', Number)
  .option('--future-minutes <minutes>', 'play the schedule from this many minutes ahead', Number)
  .option('--gain <dB>', 'override HackRF TX gain for this run (0-30 dB)', Number)
  .option('--i-understand-rf', 'required acknowledgement for --rf')
  .option('-v, --verbose', 'show child-process diagnostics')
  .action(async (options: { rf?: boolean; mode?: 'dvb'|'internet'|'both'; dryRun?: boolean; once?: boolean; output?: string; maxSeconds?: number; pastHours?: number; pastMinutes?: number; futureHours?: number; futureMinutes?: number; gain?: number; iUnderstandRf?: boolean; verbose?: boolean }) => {
    const { config, db } = context();
    try {
      for (const [flag, value] of [['--past-hours', options.pastHours], ['--past-minutes', options.pastMinutes], ['--future-hours', options.futureHours], ['--future-minutes', options.futureMinutes]] as const) {
        if (value !== undefined && (!Number.isFinite(value) || value < 0)) throw new Error(`${flag} must be a non-negative number`);
      }
      if ((options.pastHours !== undefined || options.pastMinutes !== undefined) && (options.futureHours !== undefined || options.futureMinutes !== undefined)) throw new Error('Use either past or future clock options, not both');
      const pastOffsetMs = Math.round((((options.pastHours ?? 0) * 60 + (options.pastMinutes ?? 0)) - ((options.futureHours ?? 0) * 60 + (options.futureMinutes ?? 0))) * 60_000);
      if (!Number.isSafeInteger(pastOffsetMs)) throw new Error('The requested clock offset is too large');
      if (options.gain !== undefined) {
        if (!Number.isFinite(options.gain) || options.gain < 0 || options.gain > 30) {
          throw new Error('--gain must be a number between 0 and 30 dB');
        }
        config.broadcast.gainDb = options.gain;
      }
      await runBroadcast(db, config, {
        dryRun: Boolean(options.dryRun),
        ...((options.rf || options.mode) ? { mode: options.mode ?? 'dvb' } : {}),
        once: Boolean(options.once), ...(options.output ? { output: options.output } : {}),
        ...(options.maxSeconds ? { maxSeconds: options.maxSeconds } : {}),
        ...(pastOffsetMs ? { pastOffsetMs } : {}),
        rfAcknowledged: Boolean(options.iUnderstandRf || process.env.LKP_RF_ACKNOWLEDGED === 'YES'), verbose: Boolean(options.verbose),
      });
    } finally { db.close(); }
  });

program.showHelpAfterError();
program.parseAsync().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
