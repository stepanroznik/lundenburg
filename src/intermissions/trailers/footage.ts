import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { Deferred, execute } from '../../acquisition/io.js';
import { isCatalogueMovie, sourceEpisodeNumbers } from '../../catalogue.js';
import { sourceMarkBottom } from '../../logo-cover.js';
import type { MediaItem } from '../../types.js';
import { normalizeLanguage } from '../../util.js';
import { trailerVoice } from './intros.js';
import type { TrailerSpec } from './plan.js';

const sampleRate = 2;
const samplePixels = 160 * 90;
const padded = 'scale=1920:1080:force_original_aspect_ratio=decrease,pad=1920:1080:(ow-iw)/2:(oh-ih)/2,setsar=1';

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

/**
 * Decide from the OCR of consecutive stills whether a shot shows text. Drawn
 * textures produce a different random word in each still, while real text stays
 * readable. Several clear words in one still count as well.
 */
export function hasProgrammeText(stills: readonly string[]): boolean {
  const seen = new Map<string, number>();
  for (const tsv of stills) {
    const words = tsv.trim().split('\n').slice(1).map(line => line.split('\t'))
      .filter(cells => cells[0] === '5' && Number(cells[10]) >= 60)
      .map(cells => (cells[11] ?? '').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '')).filter(word => word.length >= 3);
    if (words.length >= 3) return true;
    for (const word of new Set(words)) {
      const count = (seen.get(word) ?? 0) + 1;
      if (count >= 2) return true;
      seen.set(word, count);
    }
  }
  return false;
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

/**
 * Width of flat, motionless bars at both picture sides, as a fraction of the
 * picture width. Rows with the broadcaster's logo are skipped, as it can sit on a bar.
 */
export function sideBars(samples: Buffer, markBottom = 0): number {
  const width = 160, height = 90, frames = Math.floor(samples.byteLength / samplePixels);
  const flat = (x: number, edge: number) => {
    for (let y = Math.ceil(markBottom * height / 1080); y < height; y++) {
      const reference = samples[y * width + edge]!;
      for (let frame = 0; frame < frames; frame++) {
        if (Math.abs(samples[frame * samplePixels + y * width + x]! - reference) > 8) return false;
      }
    }
    return true;
  };
  let left = 0, right = 0;
  while (left < width / 2 && flat(left, 0)) left++;
  while (right < width / 2 && flat(width - 1 - right, width - 1)) right++;
  // Real bars are symmetric. A plain wall or sky at one side is not a bar.
  if (Math.min(left, right) < 6 || Math.abs(left - right) > 3 || Math.max(left, right) > width * .3) return 0;
  return (Math.max(left, right) + 3) / width;
}

/**
 * The largest 16:9 crop of the padded 1920x1080 picture without side bars and
 * without the broadcaster's logo, which always sits in a top corner.
 */
export function cleanCrop(bars: number, markBottom: number): { x: number; y: number; width: number; height: number } {
  const even = (value: number) => 2 * Math.floor(value / 2);
  const height = even(Math.min((1920 - 2 * bars * 1920) * 9 / 16, 1080 - markBottom));
  const width = even(height * 16 / 9);
  return { x: even((1920 - width) / 2), y: Math.min(1080 - height, 2 * Math.ceil(Math.max(markBottom, (1080 - height) / 2) / 2)), width, height };
}

export interface Footage {
  mediaId: string;
  sourceStartMs: number;
  sourceDurationMs: number;
}

/**
 * Reuse the reviewed clip of a show from `footage/<showId>.mp4`, so that a new
 * time needs no new shot selection. It is already cropped. A new season takes
 * fresh footage, and a missing, altered or too short clip is ignored.
 */
export function savedTrailerFootage(spec: TrailerSpec, directory: string, durationMs: number, publicDirectory: string): Footage | undefined {
  if (spec.announcement?.season !== undefined || !/^[\p{L}\p{N}_-]+$/u.test(spec.showId)) return undefined;
  const base = path.join(directory, spec.showId), copy = path.join(publicDirectory, 'footage.mp4');
  try {
    const note = JSON.parse(fs.readFileSync(`${base}.json`, 'utf8')) as Footage & { showId: string; sha256: string };
    if (note.showId !== spec.showId || !(note.sourceDurationMs >= durationMs)) return undefined;
    fs.copyFileSync(`${base}.mp4`, copy);
    if (createHash('sha256').update(fs.readFileSync(copy)).digest('hex') !== note.sha256) {
      fs.rmSync(copy);
      return undefined;
    }
    return { mediaId: note.mediaId, sourceStartMs: note.sourceStartMs, sourceDurationMs: note.sourceDurationMs };
  } catch { return undefined; }
}

export async function chooseTrailerFootage(spec: TrailerSpec, catalogue: readonly MediaItem[], durationMs: number, publicDirectory: string,
  guard: (file?: string) => void): Promise<Footage> {
  const installed = (await execute('tesseract', ['--list-langs'], guard, 5_000)).split(/\r?\n/);
  const sources = catalogue.filter(media => media.showId === spec.showId && media.enabled && !isCatalogueMovie(media) &&
    (spec.announcement?.season === undefined || sourceEpisodeNumbers(media).season === spec.announcement.season) &&
    trailerVoice(media.showId, media.audioLanguage ?? media.defaultLanguage)?.language === spec.language && fs.existsSync(media.mediaPath)).sort((a, b) => {
    const left = sourceEpisodeNumbers(a), right = sourceEpisodeNumbers(b);
    return (left.season ?? 999) - (right.season ?? 999) || (left.episode ?? a.episode ?? 9999) - (right.episode ?? b.episode ?? 9999) ||
      a.id.localeCompare(b.id);
  });
  const sourceArgs = ['-hide_banner', '-nostdin', '-v', 'error', '-y', '-filter_threads', '1', '-threads', '1'];
  const samples = fs.mkdtempSync(path.join(path.dirname(publicDirectory), 'shot-check-'));
  let deferred: Deferred | undefined;
  try {
    for (const media of sources.slice(0, 5)) {
      // On-screen text follows the show's own language, not the presenter's.
      const language = { de: 'deu', cs: 'ces', sk: 'slk' }[normalizeLanguage(media.audioLanguage ?? media.defaultLanguage) ?? ''] ?? 'eng';
      if (!installed.includes(language) && !installed.includes('eng')) throw new Error('Tesseract needs the relevant language or English OCR data');
      const protect = () => guard(media.mediaPath);
      try {
        for (const start of trailerClipStarts(media, durationMs)) {
          protect();
          const before = fs.statSync(media.mediaPath);
          const video = ['-ss', (start / 1000).toFixed(3), '-i', media.mediaPath, '-t', (durationMs / 1000).toFixed(3),
            '-map', '0:V:0', '-an', '-sn', '-dn'];
          const raw = path.join(samples, 'scenes.gray');
          await execute('ffmpeg', [...sourceArgs, ...video, '-vf', `fps=${sampleRate},${padded},scale=160:90,format=gray`, '-threads', '1', '-f', 'rawvideo', raw], protect, 45_000);
          const sampled = fs.readFileSync(raw);
          if (!suitableFrames(sampled)) continue;
          const markBottom = sourceMarkBottom(media);
          const crop = cleanCrop(sideBars(sampled, markBottom), markBottom);
          const framing = `${padded},crop=${crop.width}:${crop.height}:${crop.x}:${crop.y}`;
          const stills = fs.mkdtempSync(path.join(samples, 'ocr-'));
          try {
            await execute('ffmpeg', [...sourceArgs, ...video, '-vf', `fps=${sampleRate},${framing},scale=960:-2`, '-threads', '1', path.join(stills, '%03d.png')], protect, 45_000);
            const read: string[] = [];
            for (const still of fs.readdirSync(stills).sort()) {
              const tsv = await execute('tesseract', [path.join(stills, still), 'stdout', '-l', installed.includes(language) ? language : 'eng', '--psm', '11', 'tsv'], protect, 15_000);
              read.push(tsv);
            }
            if (hasProgrammeText(read)) continue;
          } finally { fs.rmSync(stills, { force: true, recursive: true }); }
          await execute('ffmpeg', [...sourceArgs, ...video, '-vf',
            `${framing},scale=1280:720,setsar=1,fps=30,format=yuv420p`,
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
