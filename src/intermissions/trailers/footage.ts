import fs from 'node:fs';
import path from 'node:path';
import { Deferred, execute } from '../../acquisition/io.js';
import { isCatalogueMovie, sourceEpisodeNumbers } from '../../catalogue.js';
import { logoTreatment, sourceMark } from '../../logo-cover.js';
import type { AppConfig, MediaItem, ScheduleEntry } from '../../types.js';
import { trailerLanguage, type TrailerSpec } from './plan.js';

const sampleRate = 2;
const samplePixels = 160 * 90;

export function trailerClipStarts(media: MediaItem, durationMs: number): number[] {
  const first = Math.max(6_000, Math.round(media.durationMs * 0.12));
  const last = Math.min(Math.round(media.durationMs * 0.32 - durationMs), media.durationMs - durationMs - 20_000);
  if (last < first) return [];
  const excluded = (media.editorialMarkers ?? []).filter(marker => marker.confidence >= 0.6 &&
    (['intro', 'recap', 'credits', 'post-credits'].includes(marker.kind) || /\b(credits|opening|trailer|recap|title)\b/i.test(marker.title ?? '')));
  const starts = [first, Math.round((first + last) / 2), last];
  return [...new Set(starts)].filter((start, index) => (index === 0 || start - starts[index - 1]! >= 750) &&
    excluded.every(marker => start + durationMs <= marker.startMs - 750 ||
      start >= (marker.endMs ?? (marker.kind === 'intro' || marker.kind === 'recap' ? marker.startMs + 90_000 : media.durationMs)) + 750));
}

/** Scale to the broadcast raster and blur away the source broadcaster's logo, as playout does. */
export function trailerPicture(media: MediaItem, config: Pick<AppConfig, 'video' | 'logo'>): string {
  const { width, height } = config.video;
  const fit = `scale=${width}:${height}:force_original_aspect_ratio=decrease,pad=${width}:${height}:(ow-iw)/2:(oh-ih)/2,setsar=1,format=yuv420p`;
  const mark = sourceMark({ mediaId: media.id, showId: media.showId } as ScheduleEntry, media);
  if (!mark) return fit;
  const logo = { width: config.logo.width, height: Math.round(config.logo.width / 2) };
  return `${fit},${logoTreatment(mark, config.video, logo, media).filters}`;
}

export function hasProgrammeText(tsv: string): boolean {
  const words = tsv.trim().split('\n').slice(1).map(line => line.split('\t'))
    .filter(cells => cells[0] === '5' && /[\p{L}\p{N}]{2,}/u.test(cells[11] ?? ''));
  return words.some(cells => Number(cells[10]) >= 60 && /[\p{L}\p{N}]{3,}/u.test(cells[11] ?? '')) ||
    words.filter(cells => Number(cells[10]) >= 45).length >= 2;
}

export function suitableFrames(samples: Buffer): boolean {
  const frames = Math.floor(samples.byteLength / samplePixels);
  if (frames < 4 || frames * samplePixels !== samples.byteLength) return false;
  const motion: number[] = [];
  for (let frame = 0; frame < frames; frame++) {
    let sum = 0, dark = 0, light = 0, difference = 0;
    for (let sample = 0; sample < samplePixels; sample += 4) {
      const current = samples[frame * samplePixels + sample]!;
      sum += current;
      if (current < 20) dark++;
      if (current > 235) light++;
      if (frame) difference += Math.abs(current - samples[(frame - 1) * samplePixels + sample]!);
    }
    const count = samplePixels / 4;
    if (sum / count < 26 || sum / count > 233 || dark / count > 0.84 || light / count > 0.88) return false;
    if (frame) motion.push(difference / count);
  }
  // Reject static slates and rapidly cutting montages. Quiet animation is
  // allowed to hold frames between visible movements.
  const moving = motion.some(change => change > 1.1) || motion.filter(change => change > 0.35).length >= 3;
  return moving && motion.filter(change => change > 34).length <= 1;
}

export interface Footage {
  mediaId: string;
  sourceStartMs: number;
  sourceDurationMs: number;
}

export async function chooseTrailerFootage(spec: TrailerSpec, catalogue: readonly MediaItem[], durationMs: number, publicDirectory: string,
  config: Pick<AppConfig, 'video' | 'logo'>, guard: (file?: string) => void): Promise<Footage> {
  const installed = (await execute('tesseract', ['--list-langs'], guard, 5_000)).split(/\r?\n/);
  const language = { de: 'deu', cs: 'ces', sk: 'slk', en: 'eng' }[spec.language];
  if (!installed.includes(language) && !installed.includes('eng')) throw new Error('Tesseract needs the relevant language or English OCR data');
  const sources = catalogue.filter(media => media.showId === spec.showId && media.enabled && !isCatalogueMovie(media) &&
    (spec.announcement?.season === undefined || sourceEpisodeNumbers(media).season === spec.announcement.season) &&
    trailerLanguage(media.audioLanguage ?? media.defaultLanguage) === spec.language && fs.existsSync(media.mediaPath)).sort((a, b) => {
    const left = sourceEpisodeNumbers(a), right = sourceEpisodeNumbers(b);
    return (left.season ?? 999) - (right.season ?? 999) || (left.episode ?? a.episode ?? 9999) - (right.episode ?? b.episode ?? 9999) ||
      a.id.localeCompare(b.id);
  });
  const sourceArgs = ['-hide_banner', '-nostdin', '-v', 'error', '-y', '-filter_threads', '1', '-threads', '1'];
  const samples = fs.mkdtempSync(path.join(path.dirname(publicDirectory), 'shot-check-'));
  let deferred: Deferred | undefined;
  try {
    for (const media of sources.slice(0, 5)) {
      const protect = () => guard(media.mediaPath);
      try {
        for (const start of trailerClipStarts(media, durationMs)) {
          protect();
          const before = fs.statSync(media.mediaPath);
          const video = ['-ss', (start / 1000).toFixed(3), '-i', media.mediaPath, '-t', (durationMs / 1000).toFixed(3),
            '-map', '0:V:0', '-an', '-sn', '-dn'];
          const raw = path.join(samples, 'scenes.gray');
          await execute('ffmpeg', [...sourceArgs, ...video, '-vf', `fps=${sampleRate},scale=160:90,format=gray`, '-threads', '1', '-f', 'rawvideo', raw], protect, 45_000);
          if (!suitableFrames(fs.readFileSync(raw))) continue;
          const stills = fs.mkdtempSync(path.join(samples, 'ocr-'));
          try {
            await execute('ffmpeg', [...sourceArgs, ...video, '-vf', `${trailerPicture(media, config)},fps=${sampleRate},scale=960:-2`, '-threads', '1', path.join(stills, '%03d.png')], protect, 45_000);
            let text = false;
            for (const still of fs.readdirSync(stills)) {
              const tsv = await execute('tesseract', [path.join(stills, still), 'stdout', '-l', installed.includes(language) ? language : 'eng', '--psm', '11', 'tsv'], protect, 15_000);
              if (hasProgrammeText(tsv)) { text = true; break; }
            }
            if (text) continue;
          } finally { fs.rmSync(stills, { force: true, recursive: true }); }
          await execute('ffmpeg', [...sourceArgs, ...video, '-vf',
            `${trailerPicture(media, config)},scale=1280:720,setsar=1,fps=30,format=yuv420p`,
            '-c:v', 'libx264', '-threads', '2', '-preset', 'fast', '-crf', '17', '-movflags', '+faststart',
            path.join(publicDirectory, 'footage.mp4')], protect, 60_000);
          const after = fs.statSync(media.mediaPath);
          if (before.size !== after.size || before.mtimeMs !== after.mtimeMs || before.ino !== after.ino) {
            throw new Deferred('The source changed during trailer preparation');
          }
          return { mediaId: media.id, sourceStartMs: start, sourceDurationMs: durationMs };
        }
      } catch (error) {
        if (!(error instanceof Deferred)) throw error;
        deferred = error;
      }
    }
  } finally { fs.rmSync(samples, { recursive: true, force: true }); }
  if (deferred) throw deferred;
  throw new Error('No early, moving candidate footage without detected text. No trailer was staged.');
}
