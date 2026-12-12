import fs from 'node:fs';
import path from 'node:path';
import type { MediaItem, SubtitleTrack } from '../types.js';
import type { ProbeResult } from '../media.js';
import { editorialEnd } from '../editorial.js';
import { acceptableAcquisitionHeight } from './adapters.js';
import { execute, PlayoutBusy, progressWatch, Quarantined, reserve, signature } from './io.js';
import { removedDuration, retainedRanges, retimeAss, retimeEditorial, retimePoint, retimeSrt, type SponsorBlockResult } from './sponsorblock.js';

export function sponsorBlockResult(item: MediaItem): SponsorBlockResult | undefined {
  const acquisition = item.technical.acquisition as { sponsorBlock?: SponsorBlockResult } | undefined;
  const result = acquisition?.sponsorBlock;
  return result?.version === 1 && Array.isArray(result.cuts) ? result : undefined;
}

export function recordSponsorBlock(item: MediaItem, result: SponsorBlockResult): MediaItem {
  return { ...item, technical: { ...item.technical, acquisition: { ...item.technical.acquisition as object | undefined, sponsorBlock: result } } };
}

function metadataText(text: string): string {
  return text.replace(/[\r\n]/g, ' ').replace(/[\\=#;]/g, '\\$&');
}

function chapterMetadata(probe: ProbeResult, result: SponsorBlockResult): string {
  const chapters = (probe.chapters ?? []).flatMap(chapter => {
    const start = Math.round(Number(chapter.start_time) * 1000), end = Math.round(Number(chapter.end_time) * 1000);
    if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || end <= start) return [];
    const startMs = retimePoint(start, result.cuts), endMs = retimePoint(Math.min(end, result.sourceDurationMs), result.cuts);
    if (endMs <= startMs) return [];
    return [`[CHAPTER]\nTIMEBASE=1/1000\nSTART=${startMs}\nEND=${endMs}\ntitle=${metadataText(chapter.tags?.title ?? '')}\n`];
  });
  return [';FFMETADATA1', ...chapters].join('\n');
}

function filterGraph(duration: number, result: SponsorBlockResult, audioCount: number): string {
  const ranges = retainedRanges(duration, result.cuts);
  const filters: string[] = [];
  const videoLabel = (index: number) => ranges.length === 1 ? '[0:v:0]' : `[v-in-${index}]`;
  const audioLabel = (stream: number, index: number) => ranges.length === 1 ? `[0:a:${stream}]` : `[a-in-${stream}-${index}]`;
  if (ranges.length > 1) {
    filters.push(`[0:v:0]split=${ranges.length}${ranges.map((_, i) => videoLabel(i)).join('')}`);
    for (let a = 0; a < audioCount; a++)
      filters.push(`[0:a:${a}]asplit=${ranges.length}${ranges.map((_, i) => audioLabel(a, i)).join('')}`);
  }
  const combined: string[] = [];
  const audioOutputs = Array.from({ length: audioCount }, (_, a) => `[audio${a}]`);
  for (const [i, range] of ranges.entries()) {
    const bounds = `start=${range.startMs / 1000}:end=${range.endMs / 1000}`;
    const video = ranges.length === 1 ? '[video]' : `[v-${i}]`;
    filters.push(`${videoLabel(i)}trim=${bounds},setpts=PTS-STARTPTS${video}`);
    combined.push(video);
    for (let a = 0; a < audioCount; a++) {
      const audio = ranges.length === 1 ? audioOutputs[a]! : `[a-${a}-${i}]`;
      filters.push(`${audioLabel(a, i)}atrim=${bounds},asetpts=PTS-STARTPTS${audio}`);
      combined.push(audio);
    }
  }
  if (ranges.length > 1)
    filters.push(`${combined.join('')}concat=n=${ranges.length}:v=1:a=${audioCount}[video]${audioOutputs.join('')}`);
  return filters.join(';');
}

interface TrimOptions {
  item: MediaItem;
  probe: ProbeResult;
  result: SponsorBlockResult;
  directory: string;
  ffprobe: string;
  reserveBytes: number;
  stallSeconds: number;
  guard: () => void;
}

/** All media and metadata changes remain in the private staging directory. */
export async function prepareSponsorTrim(options: TrimOptions): Promise<MediaItem> {
  const { item, probe, result, directory, ffprobe, guard, reserveBytes, stallSeconds } = options;
  if (!result.cuts.length || result.sourceDurationMs !== item.durationMs)
    throw new Error('SponsorBlock plan must describe the complete source timeline');
  const video = probe.streams.filter(stream => stream.codec_type === 'video' && !stream.disposition?.attached_pic);
  const audio = probe.streams.filter(stream => stream.codec_type === 'audio');
  const subtitles = probe.streams.filter(stream => stream.codec_type === 'subtitle');
  if (video.length !== 1 || !acceptableAcquisitionHeight(video[0]?.height) || !audio.length)
    throw new Quarantined('SponsorBlock requires one playable video and audio');
  if (probe.streams.some(stream => !['video', 'audio', 'subtitle'].includes(stream.codec_type ?? '') || stream.disposition?.attached_pic))
    throw new Quarantined('SponsorBlock needs review before cutting auxiliary streams');
  if (subtitles.some(stream => !['ass', 'ssa', 'subrip', 'mov_text', 'webvtt'].includes(stream.codec_name ?? '')))
    throw new Quarantined('SponsorBlock cannot safely remap this embedded subtitle format');
  const original = item.mediaPath, originalSignature = signature(original);
  const output = path.join(directory, path.basename(original));
  if (path.resolve(output) === path.resolve(original)) throw new Error('SponsorBlock staging must differ from the source');
  const container = path.extname(output);
  if (!['.mkv', '.mp4', '.mov'].includes(container)) throw new Quarantined('Unsupported SponsorBlock output container');
  // H.264 CRF can exceed the original bitrate; monitor the declared reserve throughout.
  const ceiling = Math.max(originalSignature.size * 3, item.durationMs * 1500);
  reserve(directory, ceiling, reserveBytes);
  const subtitleTracks: SubtitleTrack[] = [];
  for (const track of item.subtitles.filter(track => track.path !== undefined)) {
    const file = track.path!;
    const size = fs.statSync(file).size;
    if (size > 2 * 1024 * 1024) throw new Quarantined('SponsorBlock subtitle sidecar exceeds the size limit');
    const text = new TextDecoder('utf-8', { fatal: true }).decode(fs.readFileSync(file));
    const format = path.extname(file).toLowerCase();
    if (format !== '.srt' && format !== '.ass') throw new Quarantined('Unsupported SponsorBlock sidecar format');
    const adjusted = format === '.ass' ? retimeAss(text, result.cuts) : retimeSrt(text, result.cuts);
    if (!adjusted.trim() || (format === '.ass' && !/^Dialogue:/im.test(adjusted))) continue;
    const target = path.join(directory, path.basename(file));
    fs.writeFileSync(target, adjusted, { mode: 0o640, flag: 'wx' });
    subtitleTracks.push({ ...track, path: target });
  }
  const embedded: Array<{ sourceIndex: number; file: string }> = [];
  for (const stream of subtitles) {
    const format = stream.codec_name === 'ass' || stream.codec_name === 'ssa' ? 'ass' : 'srt';
    const raw = path.join(directory, `embedded-${stream.index}-raw.${format}`);
    const file = path.join(directory, `embedded-${stream.index}.${format}`);
    await execute('ffmpeg', ['-nostdin', '-v', 'error', '-i', original, '-map', `0:${stream.index}`, '-c:s', format, raw], guard, 120_000);
    if (fs.statSync(raw).size > 2 * 1024 * 1024) throw new Quarantined('SponsorBlock embedded subtitle exceeds the size limit');
    const text = fs.readFileSync(raw, 'utf8');
    const adjusted = format === 'ass' ? retimeAss(text, result.cuts) : retimeSrt(text, result.cuts);
    fs.unlinkSync(raw);
    if (!adjusted.trim() || (format === 'ass' && !/^Dialogue:/im.test(adjusted))) continue;
    fs.writeFileSync(file, adjusted);
    embedded.push({ sourceIndex: stream.index, file });
  }
  const chapters = path.join(directory, 'chapters.ffmetadata');
  fs.writeFileSync(chapters, chapterMetadata(probe, result));
  const mapAudio = audio.flatMap((_, index) => ['-map', `[audio${index}]`, `-map_metadata:s:a:${index}`, `0:s:a:${index}`]);
  const mapSubtitles = embedded.flatMap(({ sourceIndex }, index) => ['-map', `${index + 2}:s:0`, `-map_metadata:s:s:${index}`, `0:s:${sourceIndex}`]);
  const bytes = () => fs.existsSync(output) ? signature(output).size : 0;
  let pausedAt: number | undefined;
  let pausedMs = 0;
  const progress = progressWatch(bytes, stallSeconds, () => Date.now() - pausedMs);
  await execute('ffmpeg', [
    '-nostdin', '-v', 'error', '-xerror', '-threads', '1', '-filter_complex_threads', '1',
    '-i', original, '-f', 'ffmetadata', '-i', chapters, ...embedded.flatMap(({ file }) => ['-i', file]),
    '-filter_complex', filterGraph(item.durationMs, result, audio.length), '-map', '[video]', ...mapAudio, ...mapSubtitles,
    '-map_metadata', '0', '-map_chapters', '1', '-c:v', 'libx264', '-preset', 'fast', '-crf', '18', '-threads:v', '1', '-fps_mode', 'vfr',
    '-c:a', 'aac', '-b:a', '192k', '-c:s', container === '.mkv' ? 'copy' : 'mov_text', output,
  ], () => {
    try { guard(); }
    catch (error) {
      if (error instanceof PlayoutBusy) pausedAt ??= Date.now();
      throw error;
    }
    if (pausedAt !== undefined) {
      pausedMs += Date.now() - pausedAt;
      pausedAt = undefined;
    }
    progress();
    const written = bytes();
    if (written > ceiling) throw new Quarantined('SponsorBlock output exceeds its storage reservation');
    reserve(directory, 1024 * 1024, reserveBytes);
  }, 0, false, 60_000);
  fs.unlinkSync(chapters);
  for (const { file } of embedded) fs.unlinkSync(file);
  const actual: ProbeResult = JSON.parse(await execute(ffprobe, ['-v', 'error', '-show_streams', '-show_format', '-show_chapters', '-of', 'json', output], guard, 30_000));
  const picture = actual.streams.find(stream => stream.codec_type === 'video');
  const captions = actual.streams.filter(stream => stream.codec_type === 'subtitle');
  const durationMs = Math.round(Number(actual.format.duration) * 1000);
  const expectedMs = item.durationMs - removedDuration(result.cuts);
  // Allow frame rounding and audio/muxer priming while rejecting uncut or truncated output.
  if (!Number.isFinite(durationMs) || durationMs >= item.durationMs || Math.abs(durationMs - expectedMs) > Math.max(175, result.cuts.length * 60) ||
      picture?.codec_name !== 'h264' || picture.width !== video[0]?.width || picture.height !== video[0]?.height ||
      actual.streams.filter(stream => stream.codec_type === 'audio').length !== audio.length || captions.length !== embedded.length)
    throw new Quarantined('SponsorBlock output failed duration or stream validation');
  const embeddedIndices = new Map(embedded.map(({ sourceIndex }, index) => [sourceIndex, captions[index]!]));
  for (const track of item.subtitles.filter(track => track.path === undefined)) {
    const stream = track.streamIndex === undefined ? undefined : embeddedIndices.get(track.streamIndex);
    if (stream) subtitleTracks.push({ ...track, streamIndex: stream.index, ...(stream.codec_name ? { codec: stream.codec_name } : {}) });
  }
  const { markers, breakpoints } = retimeEditorial(item.editorialMarkers ?? [], item.breakpoints ?? [], result.cuts, item.durationMs);
  guard();
  const after = signature(original);
  if (after.size !== originalSignature.size || after.mtime !== originalSignature.mtime)
    throw new Quarantined('Source changed while SponsorBlock was cutting it');
  const outputFd = fs.openSync(output, 'r');
  try { fs.fsyncSync(outputFd); } finally { fs.closeSync(outputFd); }
  return recordSponsorBlock({
    ...item, mediaPath: output, durationMs, subtitles: subtitleTracks,
    technical: { ...item.technical, format: { ...actual.format, filename: output }, streams: actual.streams, chapters: actual.chapters },
    editorialMarkers: markers, breakpoints, effectiveEditorialDurationMs: editorialEnd(markers, durationMs),
  }, result);
}
