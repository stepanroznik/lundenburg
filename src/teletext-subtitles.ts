import fs from 'node:fs';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import type { AppConfig, MediaItem, ScheduleEntry, SubtitleTrack } from './types.js';
import { assertMediaStorage } from './media-storage.js';
import { repairedText, textSubtitleTracks } from './subtitles.js';
import { execute } from './acquisition/io.js';

export interface TeletextCue { fromMs: number; toMs: number; text: string }
export interface TeletextSubtitles { language: string; cues: TeletextCue[] }

/** One page per language, and one that shows the first of these languages that the programme has. */
export const subtitlePageLanguages = ['cs', 'de', 'en', 'sk'];
export const subtitlePages: Record<string, number> = { cs: 881, de: 882, en: 883, sk: 884 };
export const automaticSubtitlePage = 888;

function cacheFile(entry: Pick<ScheduleEntry, 'mediaPath'>, track: SubtitleTrack, config: AppConfig): string {
  const input = track.path ?? entry.mediaPath, stat = fs.statSync(input);
  const key = createHash('sha256').update(JSON.stringify([1, input, stat.size, stat.mtimeMs, track.streamIndex, track.language, ...(repairedText(track) === undefined ? [] : ['repaired'])])).digest('hex');
  return path.join(config.media.generatedRoot, 'lkp-teletext', key.slice(0, 2), `${key}.json`);
}

const timing = /^(\d{2,}):(\d\d):(\d\d)[,.](\d{3})\s+-->\s+(\d{2,}):(\d\d):(\d\d)[,.](\d{3})(?:\s|$)/;
export function teletextCues(srt: string, durationMs: number): TeletextCue[] {
  const toMs = (time: string[]) => (((Number(time[0]) * 60 + Number(time[1])) * 60 + Number(time[2])) * 1000 + Number(time[3]));
  return srt.trim().split(/\r?\n\s*\r?\n/).flatMap(block => {
    const lines = block.split(/\r?\n/);
    const index = lines.findIndex(line => timing.test(line));
    const match = index < 0 ? null : timing.exec(lines[index]!);
    if (!match) return [];
    const fromMs = toMs(match.slice(1, 5)), toMsValue = Math.min(durationMs, toMs(match.slice(5, 9)));
    const text = lines.slice(index + 1).join(' ').replace(/<[^>]*>|\{\\[^}]*\}/g, '')
      .replace(/&(?:amp|lt|gt|nbsp);/g, entity => ({ '&amp;': '&', '&lt;': '<', '&gt;': '>', '&nbsp;': ' ' })[entity]!)
      .replace(/[\x00-\x1f\x7f]+|\s+/g, ' ').trim().slice(0, 220);
    return fromMs < toMsValue && text ? [{ fromMs, toMs: toMsValue, text }] : [];
  }).slice(0, 60_000).sort((a, b) => a.fromMs - b.fromMs || a.toMs - b.toMs);
}

export async function prepareTeletextSubtitle(entry: Pick<ScheduleEntry, 'mediaPath'>, track: SubtitleTrack, config: AppConfig,
  durationMs: number, guard?: () => void): Promise<string> {
  assertMediaStorage(config);
  const cache = cacheFile(entry, track, config);
  if (fs.existsSync(cache)) return cache;
  // FFmpeg would lose the lines that the repair keeps, so read those directly.
  const srt = repairedText(track) ?? await execute('ffmpeg', ['-nostdin', '-v', 'error', '-threads', '1', '-i', track.path ?? entry.mediaPath,
    '-map', track.path ? '0:s:0' : `0:${track.streamIndex}`, '-c:s', 'srt', '-f', 'srt', 'pipe:1'], guard, 120_000);
  const cues = teletextCues(srt, durationMs);
  if (!cues.length) throw new Error('No timed text for teletext');
  if (cacheFile(entry, track, config) !== cache) throw new Error('Caption source changed during teletext preparation');
  fs.mkdirSync(path.dirname(cache), { recursive: true });
  const temp = `${cache}.${randomUUID()}.partial`;
  try {
    fs.writeFileSync(temp, JSON.stringify({ language: track.language, cues } satisfies TeletextSubtitles));
    fs.renameSync(temp, cache);
  } finally { fs.rmSync(temp, { force: true }); }
  return cache;
}

/** The captions of every language that is ready, in the order of the pages. */
export function readTeletextSubtitles(entry: ScheduleEntry, media: MediaItem | undefined, config: AppConfig): TeletextSubtitles[] {
  const tracks = textSubtitleTracks(entry, media, true);
  return subtitlePageLanguages.flatMap(language => {
    const track = tracks.find(track => track.language === language);
    if (!track) return [];
    try {
      const file = cacheFile(entry, track, config);
      if (fs.statSync(file).size > 8 * 1024 ** 2) return [];
      const data = JSON.parse(fs.readFileSync(file, 'utf8')) as TeletextSubtitles;
      return data.language === language && data.cues.length > 0 ? [data] : [];
    } catch { return []; /* Treat unavailable captions as an empty page. */ }
  });
}
