import { Command } from 'commander';
import { loadConfig } from './config.js';
import { LkpDatabase } from './database.js';
import { preparedSubtitleTracks, preparedSplicedSubtitleTracks, earlierCaptionText, prepareSubtitle, prepareSplicedSubtitle, sourceSubtitleCuts, textSubtitleTracks } from './subtitles.js';
import { withAuditedSponsorTimelines } from './sponsor-timeline.js';
import { prepareTeletextSubtitle } from './teletext-subtitles.js';
import { captionSources } from './scheduled-captions.js';
import type { SponsorCut } from './acquisition/sponsorblock.js';
import type { ScheduleEntry } from './types.js';

function days(value: string): number {
  const parsed = Number(value);
  if (!(parsed > 0 && parsed <= 365)) throw new Error('Days must be between 0 and 365');
  return parsed;
}
const program = new Command().name('lkp-subtitles');
program.command('prepare').option('--id <media-id>', 'prepare one catalogue asset').option('--weather-only', 'prepare published weather tracks first').option('--days <days>', 'only what is scheduled in the next days', days)
  .option('--earlier-renderer <file>', 'reuse caption text extracted with this earlier renderer').action(async (options: { id?: string; weatherOnly?: boolean; days?: number; earlierRenderer?: string }) => {
  const config = loadConfig(), db = new LkpDatabase(config.storage.database);
  let prepared = 0, failed = 0;
  try {
    const upcoming = db.listSchedule(Date.now() - 86400000, Date.now() + (options.days ?? 7) * 86400000);
    const rank = new Map<string, number>(), plannedCuts = new Map<string, Map<string, readonly SponsorCut[]>>();
    for (const entry of upcoming) for (const source of captionSources(entry)) {
      if (!rank.has(source.mediaId)) rank.set(source.mediaId, entry.startsAtMs);
      if (source.cuts) plannedCuts.set(source.mediaId, (plannedCuts.get(source.mediaId) ?? new Map()).set(JSON.stringify(source.cuts), source.cuts));
    }
    const items = options.weatherOnly ? [] : withAuditedSponsorTimelines(db.listMedia(), config).filter(item => !options.id || item.id === options.id)
      .filter(item => options.days === undefined || options.id || rank.has(item.id));
    if (options.id && !items.length) throw new Error(`Unknown media item: ${options.id}`);
    items.sort((a, b) => (rank.get(a.id) ?? Infinity) - (rank.get(b.id) ?? Infinity));
    const work = [
      ...(!options.id ? upcoming.filter(e => e.showId === 'lkp-weather').map(entry => ({ entry, media: undefined, duration: entry.durationMs })) : []),
      ...items.map(media => ({ media, duration: media.durationMs, entry: {
        id: media.id, mediaId: media.id, sequence: 0, showId: media.showId, showTitle: media.showTitle,
        episodeTitle: media.episodeTitle, description: media.description, startsAtMs: 0, endsAtMs: media.durationMs,
        durationMs: media.durationMs, mediaPath: media.mediaPath, subtitleLanguages: media.subtitles.map(t => t.language),
      } satisfies ScheduleEntry })),
    ];
    for (const { entry, media, duration } of work) for (const track of textSubtitleTracks(entry, media)) {
      try { await prepareTeletextSubtitle(entry, track, config, duration); }
      catch (error) {
        failed++;
        console.error(JSON.stringify({ mediaId: entry.mediaId, language: track.language, status: 'failed', format: 'teletext', error: error instanceof Error ? error.message : String(error) }));
      }
      try {
        const text = options.earlierRenderer ? earlierCaptionText(entry, track, config, options.earlierRenderer) : undefined;
        const output = await prepareSubtitle(entry, track, config, duration, undefined, undefined, text);
        const edits = new Map(plannedCuts.get(entry.mediaId)), current = sourceSubtitleCuts(media);
        if (current) edits.set(JSON.stringify(current), current);
        for (const cuts of edits.values()) await prepareSplicedSubtitle(entry, track, config, duration, cuts, undefined, text);
        console.log(JSON.stringify({ mediaId: entry.mediaId, language: track.language, output, status: 'ready' }));
        prepared++;
      } catch (error) {
        failed++;
        console.error(JSON.stringify({ mediaId: entry.mediaId, language: track.language, status: 'failed', error: error instanceof Error ? error.message : String(error) }));
      }
    }
    console.log(JSON.stringify({ prepared, failed, status: failed ? 'partial' : 'complete' }));
    if (failed) process.exitCode = 1;
  } finally { db.close(); }
});
program.command('check').description('list scheduled captions that this renderer has not prepared yet').option('--days <days>', 'days ahead', days, 3).action((options: { days: number }) => {
  const config = loadConfig(), db = new LkpDatabase(config.storage.database);
  try {
    const media = new Map(withAuditedSponsorTimelines(db.listMedia(), config).map(item => [item.id, item]));
    const seen = new Set<string>(), missing: object[] = [];
    let tracks = 0;
    for (const entry of db.listSchedule(Date.now() - 86400000, Date.now() + options.days * 86400000)) {
      if (entry.endsAtMs < Date.now()) continue;
      for (const source of captionSources(entry)) {
        const key = JSON.stringify([source.mediaPath, source.cuts]);
        if (seen.has(key)) continue;
        seen.add(key);
        // Same choice as playout: the catalogue's tracks if it has this very file.
        const known = media.get(source.mediaId);
        const item = known && (known.mediaPath === source.mediaPath ? known : { ...known, mediaPath: source.mediaPath, subtitles: source.subtitles ?? known.subtitles });
        const piece = { ...entry, mediaPath: source.mediaPath };
        const ready = new Set((source.cuts ? preparedSplicedSubtitleTracks(piece, item, config, source.cuts) : preparedSubtitleTracks(piece, item, config)).map(track => track.language));
        for (const { language } of textSubtitleTracks(piece, item)) {
          tracks++;
          if (!ready.has(language)) missing.push({ mediaId: source.mediaId, show: entry.showTitle, episode: item?.episodeTitle, language,
            startsAt: new Date(entry.startsAtMs).toISOString(), cut: Boolean(source.cuts) });
        }
      }
    }
    for (const item of missing) console.log(JSON.stringify(item));
    console.log(JSON.stringify({ days: options.days, files: seen.size, tracks, missing: missing.length }));
    if (missing.length) process.exitCode = 1;
  } finally { db.close(); }
});
program.parseAsync().catch(error => { console.error(error instanceof Error ? error.message : String(error)); process.exitCode = 1; });
