import fs from 'node:fs';
import path from 'node:path';
import type { AppConfig, MediaItem } from '../types.js';
import type { LkpDatabase } from '../database.js';
import { sourceEpisodeNumbers } from '../catalogue.js';
import { discoverSidecars } from '../media.js';
import { scheduledCaptions, type ScheduledCaptions } from '../missing-captions.js';
import { prepareSubtitle, prepareSplicedSubtitle, sourceSubtitleCuts, textSubtitleTracks } from '../subtitles.js';
import { withAuditedSponsorTimelines } from '../sponsor-timeline.js';
import { prepareTeletextSubtitle } from '../teletext-subtitles.js';
import { normalizeLanguage } from '../util.js';
import { AcquisitionCommandError, extractorArgs } from './adapters.js';
import { acquiredSubtitleLanguages, credential, enrichSubtitles, publisherSubtitleSources, usableSubtitle } from './enrichment.js';
import { Deferred, execute, reserve, sameSignature, signature } from './io.js';
import type { AcquisitionConfig, Candidate, Language } from './model.js';
import type { AcquisitionStore } from './store.js';
import { SubtitleHttpError, type SubtitleBudget, type SubtitleProvider } from './subtitle-network.js';

const dayMs = 86_400_000;
/** Captions for programmes this close come before everything else. */
const scheduledFirstMs = 14 * dayMs;
/** A scheduled programme whose captions could not be prepared waits this long, so it cannot use up every run. */
const scheduledRetryMs = 6 * 3_600_000;
/** Going through 14 days takes the Pi half a CPU second, and the worker runs every few seconds. */
const scheduledCheckMs = 15 * 60_000;
const scheduledCheckKey = 'subtitle-scheduled-check';
const statePrefix = 'subtitle-backfill-v1:';
const languages = new Set<string>(acquiredSubtitleLanguages);
type WorkSummary = {
  assetsVisited: number; readyDvb: number; readyTeletext: number; prepFailed: number; acquired: number;
  remainingLocal: number; remainingLookup: number; remainingScheduled: number;
};
interface ItemState {
  localCheckedAt?: number; nextLocalAt?: number; lookupCheckedAt?: number; nextLookupAt?: number;
  readyDvb?: number; readyTeletext?: number; prepFailed?: number;
  validationRevision?: number;
  nextScheduledAt?: number;
}
const validationRevision = 3;

export function subtitleBudget(policy: AcquisitionConfig, store: AcquisitionStore): SubtitleBudget {
  return (kind, provider) => {
    const now = Date.now(), today = new Date(now).toISOString().slice(0, 10);
    if (provider && Number(store.state(`subtitle-cooldown:${provider}`) ?? 0) > now) return false;
    const global = `subtitle-quota:${today}:${kind}`;
    const count = Number(store.state(global) ?? 0);
    const limit = kind === 'search' ? policy.subtitleRequestsPerDay : policy.subtitleDownloadsPerDay;
    if (count >= limit) return false;
    // OpenSubtitles only receives the application key, so its downloads are
    // anonymous. Keep headroom beneath the service's free allowance.
    const anonymous = `${global}:opensubtitles`;
    if (provider === 'opensubtitles' && kind === 'download') {
      const downloads = Number(store.state(anonymous) ?? 0);
      if (downloads >= 4) return false;
      store.set(anonymous, String(downloads + 1));
    }
    store.set(global, String(count + 1));
    return true;
  };
}

export function subtitleProviderError(store: AcquisitionStore, provider: SubtitleProvider, error: unknown): void {
  const now = Date.now();
  const rateLimited = (error instanceof SubtitleHttpError && error.status === 429) ||
    (error instanceof AcquisitionCommandError && error.httpStatus === 429);
  const authentication = provider !== 'source' && error instanceof SubtitleHttpError && [401, 402, 403].includes(error.status);
  if (!rateLimited && !authentication) return;
  const until = error instanceof SubtitleHttpError ? error.retryAt : now + dayMs;
  const key = `subtitle-cooldown:${provider}`;
  store.set(key, String(Math.max(Number(store.state(key) ?? 0), until)));
  store.event(provider, 'subtitle-provider-paused', authentication ? 'Provider rejected credentials or free access' : 'Provider rate limit reached');
}

function library(app: AppConfig, db: LkpDatabase): MediaItem[] {
  return db.listMedia(false).filter(item => {
    const relative = path.relative(app.media.root, item.mediaPath);
    return relative && !path.isAbsolute(relative) && !relative.startsWith('..') &&
      relative.split(path.sep).every(component => !component.startsWith('.'));
  });
}

function knownCandidate(item: MediaItem, fallback: Language | undefined, previous?: Candidate): Candidate {
  const numbers = sourceEpisodeNumbers(item);
  const language = normalizeLanguage(item.audioLanguage ?? item.defaultLanguage);
  const matchLanguage = language === 'de' || language === 'cs' || language === 'en' ? language :
    item.audioLanguage === 'zxx' || item.defaultLanguage === 'zxx' ? 'neutral' : fallback ?? 'neutral';
  if (previous) {
    const { season: _season, episode: _episode, ...known } = previous;
    return { ...known, ...numbers };
  }
  return { source: 'manual', sourceId: item.id, sourceUrl: `catalogue:${item.id}`, showId: item.showId,
    title: item.episodeTitle, language: matchLanguage, description: item.description, descriptionLanguage: 'de',
    durationMs: item.durationMs, size: 0, broadcaster: 'catalogue', components: [], compilation: false,
    format: 'episode', available: true, ...numbers };
}

type SourceTracks = NonNullable<Candidate['subtitleSources']>;
function sourceRefresh(app: AppConfig, item: MediaItem, c: Candidate, channel: string | undefined, guard: () => void):
    (() => Promise<SourceTracks>) | undefined {
  // Only known individual editions. Lookup never downloads video, uses DRM,
  // creates cookies or guesses titles/URLs from the catalogue.
  if ((c.source !== 'youtube' && c.source !== 'ct') || !URL.canParse(c.sourceUrl)) return undefined;
  const url = new URL(c.sourceUrl);
  const host = url.hostname.replace(/^www\./, '');
  if (url.protocol !== 'https:' ||
      (c.source === 'youtube' && (host !== 'youtube.com' || url.searchParams.get('v') !== c.sourceId || !channel)) ||
      (c.source === 'ct' && host !== 'ceskatelevize.cz')) return undefined;
  return async () => {
    const local = path.join(app.projectRoot, 'runtime/tools/yt-dlp/bin/yt-dlp');
    const downloader = process.env.LKP_YT_DLP ?? (fs.existsSync(local) ? local : 'yt-dlp');
    let raw: string;
    try {
      raw = await execute(downloader, [...extractorArgs(c.source, app.projectRoot), '--ignore-config', '--no-playlist',
        '--no-geo-bypass', '--socket-timeout', '5', '--retries', '0', '--extractor-retries', '0', '--no-warnings',
        '--dump-single-json', url.toString()], guard, 25_000);
    } catch (error) {
      guard();
      if (error instanceof Deferred) throw new Error('Publisher caption discovery expired');
      throw error;
    }
    const metadata = JSON.parse(raw) as Record<string, unknown>;
    const sponsor = (item.technical.acquisition as { sponsorBlock?: { sourceDurationMs?: number } } | undefined)?.sponsorBlock;
    const durationMs = Number(metadata.duration) * 1000;
    if (String(metadata.id) !== c.sourceId || (channel && metadata.channel_id !== channel) ||
        !Number.isFinite(durationMs) || Math.abs(durationMs - (sponsor?.sourceDurationMs ?? item.durationMs)) > 1500)
      return [];
    return publisherSubtitleSources(metadata, c.language);
  };
}

function readStates(db: LkpDatabase): Map<string, ItemState> {
  const rows = db.db.prepare("SELECT key,value FROM acquisition_state WHERE key LIKE 'subtitle-backfill-v1:%'").all() as { key: string; value: string }[];
  return new Map(rows.map(row => [row.key.slice(statePrefix.length), JSON.parse(row.value) as ItemState]));
}

function correctedQc(item: MediaItem): void {
  const warnings = (item.qcWarnings ?? []).filter(warning => !/^Missing (?:de|cs|en|sk) subtitles$/.test(warning) &&
    !/^Rejected (?:de|cs|en|sk) sidecar/.test(warning));
  for (const language of acquiredSubtitleLanguages) {
    if (item.subtitles.some(track => track.language === language && track.syncStatus === 'failed'))
      warnings.push(`Rejected ${language} sidecar: invalid subtitle timing`);
    if (!item.subtitles.some(track => track.language === language && usableSubtitle(track)) &&
        (item.qcWarnings ?? []).includes(`Missing ${language} subtitles`))
      warnings.push(`Missing ${language} subtitles`);
  }
  item.qcWarnings = [...new Set(warnings)];
  if (item.ingestState !== 'failed') item.ingestState = item.qcWarnings.length ? 'review' : 'ready';
}

export async function maintainSubtitles(app: AppConfig, db: LkpDatabase, store: AcquisitionStore, policy: AcquisitionConfig,
    guard: (file?: string) => void, deadline: number, options: { limit: number; localOnly?: boolean; id?: string }): Promise<WorkSummary> {
  const now = Date.now(), states = readStates(db);
  const items = library(app, db).filter(item => !options.id || item.id === options.id);
  const audited = new Map(withAuditedSponsorTimelines(items, app).map(item => [item.id, item]));
  if (options.id && items.length === 0) throw new Error('Unknown library asset for subtitle backfill');
  const imported = new Map(store.candidates(['imported']).flatMap(row => row.catalogueId ? [[row.catalogueId, row.metadata] as const] : []));
  const subscriptions = new Map(policy.subscriptions.map(s => [s.id, s]));
  const enabledProvider = policy.subtitleProviders.some(provider => Boolean(credential(policy, provider.keyEnv)));
  const budget = subtitleBudget(policy, store);
  // The edits a scheduled programme still lacks captions for, soonest programme first.
  const lacking = new Map<string, ScheduledCaptions[]>();
  const [checkedAt = 0, unresolved = 0] = (store.state(scheduledCheckKey) ?? '').split(':').map(Number);
  const checkDue = now - checkedAt >= scheduledCheckMs || checkedAt > now;
  if (checkDue) for (const row of scheduledCaptions(db.listSchedule(now, now + scheduledFirstMs), audited, app))
    if (row.missing.length && row.item && audited.get(row.mediaId)?.mediaPath === row.mediaPath)
      lacking.set(row.mediaId, [...(lacking.get(row.mediaId) ?? []), row]);
  const queue = items.map(item => {
    const state = states.get(item.id) ?? {};
    states.set(item.id, state);
    const subscription = subscriptions.get(item.showId);
    const c = knownCandidate(item, subscription?.language, imported.get(item.id));
    const refreshSource = sourceRefresh(app, item, c, c.source === 'youtube' ? c.channelId ?? subscription?.channelId : undefined, () => guard(item.mediaPath));
    const canLookup = Boolean(c.subtitleUrl || c.subtitleSources?.length ||
      (refreshSource && !item.subtitles.some(usableSubtitle)) || (enabledProvider && c.language !== 'neutral'));
    const needsRecheck = () => (state.validationRevision ?? 0) < validationRevision &&
      (item.subtitles.some(track => track.syncStatus === 'failed') || Boolean(sourceSubtitleCuts(audited.get(item.id))));
    const scheduled = (state.nextScheduledAt ?? 0) <= now ? lacking.get(item.id) : undefined;
    return { item, state, c, refreshSource, canLookup, needsRecheck, scheduled };
  });
  queue.sort((a, b) => {
    const acquired = (item: MediaItem) => Number((item.technical.acquisition as { acquiredAt?: number } | undefined)?.acquiredAt ?? 0);
    const soonest = (row: typeof a) => row.scheduled?.[0]?.entry.startsAtMs ?? Number.MAX_SAFE_INTEGER;
    return soonest(a) - soonest(b) || Number(acquired(b.item) > now - dayMs) - Number(acquired(a.item) > now - dayMs) ||
      Number(b.item.enabled) - Number(a.item.enabled);
  });
  const result: WorkSummary = { assetsVisited: 0, readyDvb: 0, readyTeletext: 0, prepFailed: 0, acquired: 0, remainingLocal: 0, remainingLookup: 0, remainingScheduled: 0 };
  for (const { item, state, c, refreshSource, canLookup, needsRecheck, scheduled } of queue) {
    if (result.assetsVisited >= options.limit || Date.now() >= deadline) break;
    const lookup = !options.localOnly && canLookup && (options.id || (state.nextLookupAt ?? 0) <= now);
    const local = options.id || Boolean(scheduled) || (state.nextLocalAt ?? 0) <= now || needsRecheck();
    if (!lookup && !local) continue;
    try { guard(item.mediaPath); }
    catch (error) {
      if (error instanceof Deferred && error.message === 'Asset is playing or inside the protected playout window') continue;
      throw error;
    }
    result.assetsVisited++;
    const attempted = Date.now();
    if (!fs.existsSync(item.mediaPath)) {
      state.nextLocalAt = state.nextLookupAt = attempted + dayMs;
      store.set(`${statePrefix}${item.id}`, JSON.stringify(state));
      continue;
    }
    const before = signature(item.mediaPath);
    const tracked = [...item.subtitles];
    for (const sidecar of discoverSidecars(item.mediaPath, languages, item.defaultLanguage))
      if (!tracked.some(track => track.path === sidecar.path)) tracked.push(sidecar);
    const next = { ...item, subtitles: tracked, qcWarnings: [...(item.qcWarnings ?? [])] };
    let quotaLimited = false, lookupFailed = false;
    next.subtitles = await enrichSubtitles(next, c, policy, () => guard(item.mediaPath), (kind, provider) => {
      const allowed = budget(kind, provider);
      quotaLimited ||= !allowed;
      return allowed;
    }, { localOnly: !lookup, ...(refreshSource ? { refreshSource } : {}),
      onProviderError: (provider, error) => {
        lookupFailed = true;
        subtitleProviderError(store, provider, error);
      } });
    correctedQc(next);
    guard(item.mediaPath);
    if (!sameSignature(before, signature(item.mediaPath))) continue;
    if (JSON.stringify(item.subtitles) !== JSON.stringify(next.subtitles) || JSON.stringify(item.qcWarnings) !== JSON.stringify(next.qcWarnings)) {
      if (!db.replaceSubtitleTracks(item, next)) continue;
      const oldLanguages = new Set(item.subtitles.filter(usableSubtitle).map(track => track.language));
      const newLanguages = new Set(next.subtitles.filter(usableSubtitle).map(track => track.language));
      if (item.enabled && (oldLanguages.size !== newLanguages.size || [...newLanguages].some(language => !oldLanguages.has(language))))
        store.set('schedule-dirty', '1');
      result.acquired += next.subtitles.filter(t => t.kind === 'downloaded' && !item.subtitles.some(previous => previous.path === t.path)).length;
    }

    let readyDvb = 0, readyTeletext = 0, prepFailed = 0;
    const entry = { mediaPath: item.mediaPath };
    const native = new Set(next.subtitles.filter(track => track.kind === 'dvb-bitmap').map(track => track.language));
    for (const track of textSubtitleTracks(entry, next, true)) {
      const check = () => { guard(item.mediaPath); reserve(app.media.root, 32 * 1024 * 1024, policy.reserveBytes); };
      for (const kind of ['dvb', 'teletext'] as const) {
        try {
          check();
          if (kind === 'dvb') {
            if (native.has(track.language)) continue;
            await prepareSubtitle(entry, track, app, item.durationMs, (command, args) => execute(command, args, check, 120_000));
            // The current edit, and every edit that a scheduled programme was planned with.
            const edits = new Map([sourceSubtitleCuts(audited.get(item.id)), ...(lacking.get(item.id) ?? []).map(row => row.cuts)]
              .flatMap(cuts => cuts ? [[JSON.stringify(cuts), cuts] as const] : []));
            for (const cuts of edits.values()) await prepareSplicedSubtitle(entry, track, app, item.durationMs, cuts, (command, args) => execute(command, args, check, 120_000));
            readyDvb++;
          } else {
            await prepareTeletextSubtitle(entry, track, app, item.durationMs, check);
            readyTeletext++;
          }
        } catch (error) {
          if (error instanceof Deferred) check();
          prepFailed++;
        }
      }
    }
    Object.assign(state, { localCheckedAt: attempted, nextLocalAt: attempted + (prepFailed ? dayMs : 7 * dayMs), validationRevision,
      readyDvb, readyTeletext, prepFailed });
    const wanted = lacking.get(item.id);
    if (wanted) {
      const still = scheduledCaptions(wanted.map(row => row.entry), new Map([[item.id, next]]), app).some(row => row.mediaId === item.id && row.missing.length);
      if (still) state.nextScheduledAt = attempted + scheduledRetryMs;
      else { delete state.nextScheduledAt; lacking.delete(item.id); }
    }
    if (lookup) {
      if (!quotaLimited && !lookupFailed) state.lookupCheckedAt = attempted;
      state.nextLookupAt = attempted + (quotaLimited ? 3_600_000 : lookupFailed ? dayMs : 7 * dayMs);
    }
    store.set(`${statePrefix}${item.id}`, JSON.stringify(state));
    result.readyDvb += readyDvb;
    result.readyTeletext += readyTeletext;
    result.prepFailed += prepFailed;
  }
  result.remainingScheduled = checkDue ? lacking.size : unresolved;
  // Look again in the next run only while there is something left to prepare now.
  if (checkDue && ![...lacking.keys()].some(id => (states.get(id)?.nextScheduledAt ?? 0) <= now)) store.set(scheduledCheckKey, `${now}:${lacking.size}`);
  result.remainingLocal = queue.filter(row => !row.state.localCheckedAt || row.needsRecheck()).length;
  result.remainingLookup = queue.filter(row => row.canLookup && !row.state.lookupCheckedAt).length;
  return result;
}

export function subtitleCoverage(app: AppConfig, db: LkpDatabase, policy: AcquisitionConfig, summaryOnly = false): unknown {
  const states = readStates(db);
  const media = library(app, db).map(item => {
    const state = states.get(item.id);
    const known = [...new Set(item.subtitles.filter(usableSubtitle).map(track => track.language))];
    return { id: item.id, show: item.showTitle, episode: item.episodeTitle, enabled: item.enabled, languages: known,
      missing: acquiredSubtitleLanguages.filter(language => !known.includes(language)), checkedAt: state?.localCheckedAt ?? null,
      lookupCheckedAt: state?.lookupCheckedAt ?? null, readyDvb: state?.readyDvb ?? 0, readyTeletext: state?.readyTeletext ?? 0,
      prepFailed: state?.prepFailed ?? 0 };
  });
  const withoutSubtitles = media.filter(item => !item.languages.length);
  return { total: media.length, withoutSubtitles: withoutSubtitles.length, withoutSubtitlesEnabled: withoutSubtitles.filter(item => item.enabled).length,
    checked: media.filter(item => item.checkedAt).length, lookupChecked: media.filter(item => item.lookupCheckedAt).length,
    readyDvb: media.reduce((total, item) => total + item.readyDvb, 0), readyTeletext: media.reduce((total, item) => total + item.readyTeletext, 0),
    prepFailed: media.reduce((total, item) => total + item.prepFailed, 0),
    byLanguage: Object.fromEntries(acquiredSubtitleLanguages.map(language => [language, media.filter(item => item.languages.includes(language)).length])),
    providers: policy.subtitleProviders.map(provider => ({ name: provider.name, configured: Boolean(credential(policy, provider.keyEnv)) })),
    ...(!summaryOnly ? { programmesWithoutSubtitles: withoutSubtitles, programmesWithUnpreparedTracks: media.filter(item => item.prepFailed) } : {}) };
}
