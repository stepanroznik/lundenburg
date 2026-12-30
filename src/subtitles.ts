import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';
import type { AppConfig, MediaItem, ScheduleEntry, SubtitleTrack } from './types.js';
import { assertMediaStorage } from './media-storage.js';
import { acquireWeatherLock } from './weather/lock.js';
import { removedDuration, retimeAss, type SponsorCut } from './acquisition/sponsorblock.js';
import { retainedTimeline } from './sponsor-timeline.js';
import { captionFont, captionStyle, normalizeAss, repairSrt } from './subtitle-style.js';

const revision = 'dvb-libass-v2';
export const dvbLanguage = (language: string): string => ({ cs: 'ces', de: 'deu', en: 'eng', sk: 'slk' })[language] ?? language;
const languages = new Set(['cs', 'de', 'en', 'sk']);
const textCodecs = new Set(['subrip', 'srt', 'ass', 'ssa', 'mov_text', 'webvtt']);
/** Returns source-timeline cuts only after validating their edition and bounds. */
export function sourceSubtitleCuts(media: MediaItem | undefined): readonly SponsorCut[] | undefined {
  const result = (media?.technical.acquisition as { sponsorBlock?: { version?: number; timelineMode?: string; sourceDurationMs?: number; cuts?: SponsorCut[] } } | undefined)?.sponsorBlock;
  if (!media || result?.version !== 1 || result.timelineMode !== 'source' || result.sourceDurationMs !== media.durationMs || !Array.isArray(result.cuts) || !result.cuts.length || result.cuts.length > 64) return undefined;
  try { retainedTimeline(media.durationMs, result.cuts); return result.cuts; } catch { return undefined; }
}
interface Prepared { revision: string; path: string; language: string; width: number; height: number }
const rendererHashes = new Map<string, { modified: number; hash: string }>();
function rendererPath(config: AppConfig): string { return path.join(config.storage.runtimeDirectory, 'tools/dvb-subtitles/render'); }
const sourceRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const fontDirectory = path.join(sourceRoot.endsWith(`${path.sep}dist`) ? path.dirname(sourceRoot) : sourceRoot, captionFont.directory);
const rendererHash = (config: AppConfig): string => fileHash(rendererPath(config));
function fileHash(file: string): string {
  const modified = fs.statSync(file).mtimeMs;
  const cached = rendererHashes.get(file);
  if (cached?.modified === modified) return cached.hash;
  const hash = createHash('sha256').update(fs.readFileSync(file)).digest('hex');
  rendererHashes.set(file, { modified, hash });
  return hash;
}

export function textSubtitleTracks(entry: Pick<ScheduleEntry, 'mediaPath'>, media?: MediaItem, includeNativeLanguages = false): SubtitleTrack[] {
  const tracks: SubtitleTrack[] = media?.subtitles ?? ['cs', 'de', 'en', 'sk'].flatMap(language => {
    const file = entry.mediaPath.replace(/\.[^.]+$/, `.${language}.srt`);
    return fs.existsSync(file) ? [{ language, kind: 'sidecar' as const, path: file, codec: 'srt' }] : [];
  });
  const selected = new Map<string, SubtitleTrack>();
  const native = new Set(tracks.filter(t => t.kind === 'dvb-bitmap').map(t => t.language));
  for (const track of [...tracks].sort((a, b) => Number(b.kind === 'sidecar') - Number(a.kind === 'sidecar'))) {
    if (!languages.has(track.language) || (!includeNativeLanguages && native.has(track.language)) || selected.has(track.language) || track.syncStatus === 'failed') continue;
    if (track.kind === 'dvb-bitmap' || !textCodecs.has(track.codec ?? '') || (!track.path && track.streamIndex === undefined)) continue;
    selected.set(track.language, track);
  }
  return [...selected.values()];
}

export const repairedText = (track: SubtitleTrack): string | undefined =>
  track.path && path.extname(track.path).toLowerCase() === '.srt' ? repairSrt(fs.readFileSync(track.path, 'utf8')) : undefined;

type FileStat = { size: number; mtimeMs: number };
export function subtitleCacheDirectory(entry: Pick<ScheduleEntry, 'mediaPath'>, track: SubtitleTrack, config: AppConfig, mediaStat?: FileStat, cuts?: readonly SponsorCut[],
    made: { revision: string; renderer: string; font?: string; style?: string } = { revision, renderer: rendererHash(config), font: fileHash(path.join(fontDirectory, captionFont.file)), style: captionStyle }): string {
  const input = track.path ?? entry.mediaPath;
  const stat = !track.path && mediaStat ? mediaStat : fs.statSync(input);
  // Only repaired files get a new identity: all others stay valid.
  const repaired = made.revision === revision && repairedText(track) !== undefined;
  const hash = createHash('sha256').update(JSON.stringify({ revision: made.revision, input, size: stat.size, modified: stat.mtimeMs,
    content: track.path ? createHash('sha256').update(fs.readFileSync(track.path)).digest('hex') : undefined,
    index: track.streamIndex, language: track.language, width: config.video.width, height: config.video.height,
    renderer: made.renderer, font: made.font, style: made.style,
    ...(repaired ? { repairedText: 1 } : {}),
    ...(cuts ? { sourceCuts: cuts, cutRevision: 1 } : {}),
  })).digest('hex');
  return path.join(config.media.generatedRoot, 'lkp-subtitles', hash);
}

/**
 * The text an earlier renderer already took out of this file, if it is still
 * here. Reading it again means reading a whole film from the media drive.
 */
export function earlierCaptionText(entry: Pick<ScheduleEntry, 'mediaPath'>, track: SubtitleTrack, config: AppConfig, earlierRenderer: string): string | undefined {
  const renderer = createHash('sha256').update(fs.readFileSync(earlierRenderer)).digest('hex');
  const directory = subtitleCacheDirectory(entry, track, config, undefined, undefined, { revision: 'dvb-libass-v1', renderer });
  const text = path.join(directory, 'source.ass');
  return fs.existsSync(path.join(directory, 'ready.json')) && fs.existsSync(text) ? text : undefined;
}

export function preparedSubtitleTracks(entry: ScheduleEntry, media: MediaItem | undefined, config: AppConfig): SubtitleTrack[] {
  return preparedTracks(entry, media, config);
}

/** Only text tracks can be rendered into an edited-timeline cache. Native DVB bitmaps remain source-timed. */
export function preparedSplicedSubtitleTracks(entry: ScheduleEntry, media: MediaItem | undefined, config: AppConfig, cuts: readonly SponsorCut[]): SubtitleTrack[] {
  return preparedTracks(entry, media, config, cuts);
}

function preparedTracks(entry: ScheduleEntry, media: MediaItem | undefined, config: AppConfig, cuts?: readonly SponsorCut[]): SubtitleTrack[] {
  return textSubtitleTracks(entry, media).flatMap(track => {
    try {
      const file = path.join(subtitleCacheDirectory(entry, track, config, undefined, cuts), 'ready.json');
      if (!fs.existsSync(file)) return [];
      const prepared = JSON.parse(fs.readFileSync(file, 'utf8')) as Prepared;
      if (prepared.revision !== revision || !fs.existsSync(prepared.path)) return [];
      return [{ ...track, kind: 'dvb-bitmap' as const, codec: 'dvb_subtitle', path: prepared.path, streamIndex: 0 }];
    } catch { return []; }
  });
}

/**
 * Embedded caption caches are keyed by the media file's size/mtime. A conformed
 * replacement copies its subtitle streams bit-for-bit on the same timeline, so
 * the rendered DVB bitmaps stay valid: link them under the replacement's key
 * before the swap, leaving no window in which playout loses captions.
 * Returns the number of carried tracks; uncached tracks are left alone.
 */
export function carryEmbeddedSubtitleCaches(media: MediaItem, from: FileStat, to: FileStat, config: AppConfig): number {
  let carried = 0;
  for (const track of textSubtitleTracks({ mediaPath: media.mediaPath } as ScheduleEntry, media)) {
    if (track.path) continue;
    const source = subtitleCacheDirectory(media, track, config, from), target = subtitleCacheDirectory(media, track, config, to);
    const ready = path.join(source, 'ready.json');
    if (!fs.existsSync(ready)) continue;
    const prepared = JSON.parse(fs.readFileSync(ready, 'utf8')) as Prepared;
    if (prepared.revision !== revision || !fs.existsSync(prepared.path)) continue;
    fs.mkdirSync(target, { recursive: true });
    const output = path.join(target, 'subtitles.mkv');
    if (!fs.existsSync(output)) fs.linkSync(prepared.path, output);
    fs.writeFileSync(path.join(target, 'ready.json.partial'), JSON.stringify({ ...prepared, path: output }, null, 2));
    fs.renameSync(path.join(target, 'ready.json.partial'), path.join(target, 'ready.json'));
    carried++;
  }
  return carried;
}

async function run(command: string, args: string[]): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { stdio: ['ignore', 'pipe', 'pipe'] });
    let output = '', error = '';
    child.stdout.on('data', chunk => { output += String(chunk); });
    child.stderr.on('data', chunk => { error = (error + String(chunk)).slice(-8192); });
    child.once('error', reject);
    child.once('close', code => code === 0 ? resolve(output) : reject(new Error(`${command}: ${error.trim() || `exit ${code}`}`)));
  });
}

export async function prepareSubtitle(entry: Pick<ScheduleEntry, 'mediaPath'>, track: SubtitleTrack, config: AppConfig,
    sourceDurationMs: number, runCommand = run, cuts?: readonly SponsorCut[], captionText?: string): Promise<string> {
  assertMediaStorage(config);
  if (cuts) {
    let end = 0;
    for (const cut of cuts) {
      if (!Number.isSafeInteger(cut.startMs) || !Number.isSafeInteger(cut.endMs) || cut.startMs < end || cut.endMs <= cut.startMs || cut.endMs > sourceDurationMs)
        throw new Error('Invalid subtitle source cuts');
      end = cut.endMs;
    }
    if (removedDuration(cuts) >= sourceDurationMs) throw new Error('Subtitle cuts remove the entire source');
  }
  const directory = subtitleCacheDirectory(entry, track, config, undefined, cuts);
  const ready = path.join(directory, 'ready.json');
  if (fs.existsSync(ready)) {
    const prepared = JSON.parse(fs.readFileSync(ready, 'utf8')) as Prepared;
    if (prepared.revision === revision && fs.existsSync(prepared.path)) return prepared.path;
  }
  const renderer = rendererPath(config);
  if (!fs.existsSync(renderer)) throw new Error('Build the DVB subtitle renderer with bash scripts/build-subtitle-renderer.sh');
  fs.mkdirSync(directory, { recursive: true });
  const unlock = acquireWeatherLock(path.join(directory, '.lock'));
  try {
    const normalized = path.join(directory, 'source.ass');
    const partial = path.join(directory, 'subtitles.partial.mkv');
    const output = path.join(directory, 'subtitles.mkv');
    // Text extracted earlier has already lost what the repair brings back.
    const repaired = repairedText(track), input = repaired === undefined ? track.path ?? entry.mediaPath : path.join(directory, 'repaired.srt');
    if (repaired !== undefined) fs.writeFileSync(input, repaired);
    if (captionText && repaired === undefined) fs.copyFileSync(captionText, normalized);
    else await runCommand('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-nostdin', '-y', '-i', input,
      '-map', `0:${track.path ? 's:0' : track.streamIndex}`, '-c:s', 'ass', '-f', 'ass', normalized]);
    let captions = fs.readFileSync(normalized, 'utf8');
    if (cuts?.length) captions = retimeAss(captions, cuts);
    const styled = path.join(directory, 'styled.ass');
    fs.writeFileSync(styled, normalizeAss(captions));
    await runCommand(renderer, [styled, partial, String(config.video.width), String(config.video.height), String(Math.round(sourceDurationMs - (cuts ? removedDuration(cuts) : 0))), dvbLanguage(track.language), fontDirectory]);
    // Decode the actual bitmap payload before exposing this cache to playout.
    const verified = JSON.parse(await runCommand(renderer, ['--verify', partial])) as { nonempty: number; maxDepth: number; sharedRows?: number; maxBytes?: number };
    if (!verified.nonempty) throw new Error('DVB renderer produced no visible captions');
    if (verified.maxDepth !== 4) throw new Error('DVB renderer did not produce TV-compatible 4-bit regions');
    if (verified.sharedRows) throw new Error('DVB renderer put regions side by side, which TVs may drop');
    if ((verified.maxBytes ?? 0) > 60_000) throw new Error('DVB renderer made a display set too large for one PES packet');
    const probe = JSON.parse(await runCommand(config.media.ffprobe, ['-v', 'error', '-show_streams', '-of', 'json', partial])) as { streams: Array<{ codec_name: string; tags?: { language?: string } }> };
    if (probe.streams.length !== 1 || probe.streams[0]!.codec_name !== 'dvb_subtitle' || probe.streams[0]!.tags?.language !== dvbLanguage(track.language)) throw new Error('DVB cache failed codec/language validation');
    fs.renameSync(partial, output);
    const metadata: Prepared = { revision, path: output, language: track.language, width: config.video.width, height: config.video.height };
    fs.writeFileSync(`${ready}.partial`, JSON.stringify(metadata, null, 2));
    fs.renameSync(`${ready}.partial`, ready);
    return output;
  } finally { unlock(); }
}

/** Build off-air; never block the live encoder waiting for this work. */
export async function prepareSplicedSubtitle(entry: Pick<ScheduleEntry, 'mediaPath'>, track: SubtitleTrack, config: AppConfig,
    sourceDurationMs: number, cuts: readonly SponsorCut[], runCommand = run, captionText?: string): Promise<string> {
  if (track.kind === 'dvb-bitmap') throw new Error('Native DVB bitmap subtitles cannot be source-cut rendered');
  return prepareSubtitle(entry, track, config, sourceDurationMs, runCommand, cuts, captionText);
}
