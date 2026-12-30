// Conform catalogue media to the channel's native raster and frame rate.
//
// Playout decodes, scales, frame-rate converts, overlays and encodes every
// programme live on two Pi cores. Sources that must be upscaled or decimated
// (720p, SD, 50/60 fps) can starve that encoder, which freezes the DVB-T
// signal. This worker re-encodes such files once, off-air, at idle priority on
// the cores playout leaves free, verifies the result, and swaps it in at the
// same path and catalogue ID. Schedules, sidecars and IDs are untouched.
import fs from 'node:fs';
import path from 'node:path';
import { spawn, type ChildProcess } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import type { AppConfig, MediaItem } from './types.js';
import type { LkpDatabase } from './database.js';
import type { ProbeResult } from './media.js';
import { ffprobe } from './media.js';
import { assertMediaStorage } from './media-storage.js';
import { readPlayoutStatus } from './playout-status.js';
import { carryEmbeddedSubtitleCaches } from './subtitles.js';

/** Bump when the encode recipe changes in a way that warrants redoing files. */
export const CONFORM_VERSION = 1;

export interface ConformSettings {
  cpuList: string; threads: number; preset: string; tune: string; crf: number; maxrate: string; bufsize: string;
  /** Pause encoding above this SoC temperature; resume below `resumeTemperatureC`. */
  maxTemperatureC: number; resumeTemperatureC: number;
  /** Source classes to conform. The default targets 23.976, 24 and 25 fps. */
  include: ConformClass[];
  /** Keep each replaced original under the conform directory instead of deleting it. */
  keepOriginals: boolean;
  /** Never let the media drive fall below this many free bytes. */
  reserveBytes: number;
}

export type ConformClass = 'film' | 'decimate' | 'upscale' | 'convert';
export const defaultConformSettings: ConformSettings = {
  include: ['film'], cpuList: '0', threads: 2, preset: 'veryfast', tune: 'fastdecode', crf: 20, maxrate: '8M', bufsize: '16M',
  maxTemperatureC: 76, resumeTemperatureC: 70, keepOriginals: true, reserveBytes: 40 * 1024 ** 3,
};

type Stream = ProbeResult['streams'][number] & { pix_fmt?: string; avg_frame_rate?: string; r_frame_rate?: string; duration?: string };
interface Signature { size: number; mtimeMs: number }
const sig = (file: string): Signature => { const s = fs.statSync(file); return { size: s.size, mtimeMs: s.mtimeMs }; };
const sameSig = (a: Signature, b: Signature) => a.size === b.size && a.mtimeMs === b.mtimeMs;
export class ConformDeferred extends Error {}
class YoutubeConformSkipped extends Error {}

function isYoutubeAcquisition(technical: MediaItem['technical']): boolean {
  const acquisition = technical.acquisition as { source?: string; sourceUrl?: string } | undefined;
  if (acquisition?.source === 'youtube') return true;
  if (!acquisition?.sourceUrl || !URL.canParse(acquisition.sourceUrl)) return false;
  const { protocol, hostname } = new URL(acquisition.sourceUrl);
  return (protocol === 'https:' || protocol === 'http:') &&
    (hostname === 'youtube.com' || hostname.endsWith('.youtube.com') || hostname === 'youtu.be');
}

function isYoutubeDownload(db: LkpDatabase, id: string, technical: MediaItem['technical']): boolean {
  if (isYoutubeAcquisition(technical)) return true;
  // Older imported items may have an acquisition record but no catalogue provenance.
  if ((technical.acquisition as { source?: string } | undefined)?.source) return false;
  if (!db.db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='acquisition_candidates'").get()) return false;
  return Boolean(db.db.prepare("SELECT 1 FROM acquisition_candidates WHERE catalogue_id=? AND source='youtube' AND state='imported' LIMIT 1").get(id));
}

function rate(value: string | undefined): number {
  const [a, b] = (value ?? '0/1').split('/').map(Number);
  return b ? a! / b : 0;
}
function mainVideo(streams: Stream[]): Stream | undefined {
  return streams.find(s => s.codec_type === 'video' && !s.disposition?.attached_pic);
}

export interface ConformNeed { reason: string; priority: number }

/**
 * Which items still cost playout extra work, and how urgently. Lower priority
 * numbers run first: high frame rates, then upscaled sources, then the rest
 * (only the classes in `include` are ever selected).
 * 1080p at 29.97/30 fps is already native for playout (scale is a no-op and
 * fps=30 duplicates one frame every ~33 s), so it is left alone.
 */
export function conformNeed(item: MediaItem, config: AppConfig, include: ConformClass[] = defaultConformSettings.include): ConformNeed | undefined {
  if (isYoutubeAcquisition(item.technical)) return undefined;
  const technical = item.technical as { streams?: Stream[]; conform?: { version?: number } } | undefined;
  if (!technical?.streams || (technical.conform?.version ?? 0) >= CONFORM_VERSION) return undefined;
  if (!/\.(mkv|mp4|mov)$/i.test(item.mediaPath)) return undefined;
  const video = mainVideo(technical.streams);
  if (!video?.width || !video.height || video.height < 720) return undefined;
  const { width, height, fps } = config.video;
  const sourceFps = rate(video.avg_frame_rate) || rate(video.r_frame_rate);
  const native = video.codec_name === 'h264' && video.width === width && video.height === height &&
    video.pix_fmt === 'yuv420p' && Math.abs(sourceFps - fps) <= 0.04;
  if (native) return undefined;
  const label = `${video.width}x${video.height}@${Math.round(sourceFps * 100) / 100}`;
  const cls: ConformClass = sourceFps > fps + 0.5 ? 'decimate' : video.width < width && video.height < height ? 'upscale' : 'convert';
  const filmRate = [24000 / 1001, 24, 25].some(fps => Math.abs(sourceFps - fps) <= 0.05);
  if (!include.includes(cls) && !(include.includes('film') && filmRate)) return undefined;
  return { reason: `${cls} ${label}`, priority: { decimate: 0, upscale: 1, convert: 2 }[cls] };
}

/** Bluey goes first. Within each group, order by need and next airing. */
export function conformCandidates(db: LkpDatabase, config: AppConfig, include: ConformClass[] = defaultConformSettings.include, nowMs = Date.now()): Array<{ item: MediaItem } & ConformNeed> {
  const nextAiring = new Map<string, number>();
  for (const entry of db.listSchedule(nowMs, nowMs + 14 * 86_400_000)) {
    for (const p of [entry.mediaPath, ...(entry.playoutPlan?.segments.map(s => s.mediaPath) ?? [])])
      if (!nextAiring.has(p)) nextAiring.set(p, entry.startsAtMs);
  }
  return db.listMedia(false)
    .flatMap(item => {
      const need = conformNeed(item, config, include);
      return need && !isYoutubeDownload(db, item.id, item.technical) ? [{ item, ...need }] : [];
    })
    .sort((a, b) => Number(b.item.showId === 'bluey') - Number(a.item.showId === 'bluey') ||
      a.priority - b.priority ||
      (nextAiring.get(a.item.mediaPath) ?? Infinity) - (nextAiring.get(b.item.mediaPath) ?? Infinity) ||
      a.item.mediaPath.localeCompare(b.item.mediaPath));
}

/** The same raster/rate chain playout applies, so playout's own filters become pass-through. */
export function conformFilter(config: AppConfig): string {
  const { width, height, fps } = config.video;
  return `scale=${width}:${height}:force_original_aspect_ratio=decrease,` +
    `pad=${width}:${height}:(ow-iw)/2:(oh-ih)/2:color=black,fps=${fps},setsar=1,format=yuv420p`;
}

export function conformArgs(input: string, output: string, probe: ProbeResult, config: AppConfig, settings: ConformSettings): string[] {
  const video = mainVideo(probe.streams as Stream[]);
  if (!video) throw new Error('No video stream');
  // Map every stream in its original order so embedded subtitle indices keep their meaning.
  // Only the programme video is re-encoded; audio, captions, cover art and attachments are copied.
  return ['-hide_banner', '-nostdin', '-v', 'error', '-y', '-threads', String(settings.threads), '-i', input,
    '-map', '0', '-map_metadata', '0', '-map_chapters', '0', '-c', 'copy',
    `-c:${video.index}`, 'libx264', `-filter:${video.index}`, conformFilter(config),
    '-preset', settings.preset, ...(settings.tune ? ['-tune', settings.tune] : []), '-crf', String(settings.crf),
    '-maxrate', settings.maxrate, '-bufsize', settings.bufsize, '-g', String(config.video.fps * 2),
    `-profile:${video.index}`, 'high', `-pix_fmt:${video.index}`, 'yuv420p', '-threads', String(settings.threads),
    '-progress', 'pipe:1', '-nostats', output];
}

/** Structural checks of a conformed file against its original. Returns problems; empty means valid. */
export function conformProblems(original: ProbeResult, conformed: ProbeResult, config: AppConfig): string[] {
  const problems: string[] = [];
  const before = original.streams as Stream[], after = conformed.streams as Stream[];
  const video = mainVideo(after), source = mainVideo(before);
  if (!video || !source) return ['missing video stream'];
  if (video.index !== source.index) problems.push('video stream moved');
  if (video.codec_name !== 'h264' || video.width !== config.video.width || video.height !== config.video.height || video.pix_fmt !== 'yuv420p')
    problems.push(`video is ${video.codec_name} ${video.width}x${video.height} ${video.pix_fmt}`);
  if (Math.abs((rate(video.avg_frame_rate) || rate(video.r_frame_rate)) - config.video.fps) > 0.01) problems.push(`frame rate ${video.avg_frame_rate}`);
  if (after.length !== before.length) problems.push(`stream count ${before.length} -> ${after.length}`);
  for (const s of before) {
    if (s.index === source.index) continue;
    const t = after.find(x => x.index === s.index);
    if (!t || t.codec_type !== s.codec_type || t.codec_name !== s.codec_name) problems.push(`stream ${s.index} ${s.codec_type}/${s.codec_name} changed`);
  }
  if (!after.some(s => s.codec_type === 'audio') && before.some(s => s.codec_type === 'audio')) problems.push('audio missing');
  const was = Number(original.format.duration), now = Number(conformed.format.duration);
  if (!Number.isFinite(now) || Math.abs(now - was) > 0.25) problems.push(`duration ${was}s -> ${now}s`);
  return problems;
}

export interface ConformContext {
  config: AppConfig; db: LkpDatabase; settings: ConformSettings;
  /** Throws ConformDeferred while the asset (or playout itself) must not be touched. */
  guard: (file?: string) => void;
  /** True while other background work goes first: no new file starts and a running encoder pauses. */
  busy?: () => boolean;
  log: (message: string, fields?: Record<string, unknown>) => void;
  /** Encoder wrapper; the default lowers CPU/I/O priority and pins the configured cores. */
  wrap?: (args: string[]) => [string, string[]];
  stopped?: () => boolean;
}

const idleWrap = (settings: ConformSettings) => (args: string[]): [string, string[]] =>
  ['chrt', ['--idle', '0', 'nice', '-n', '19', 'ionice', '-c', '3', 'taskset', '--cpu-list', settings.cpuList, 'ffmpeg', ...args]];

function temperatureC(): number | undefined {
  try { return Number(fs.readFileSync('/sys/class/thermal/thermal_zone0/temp', 'utf8')) / 1000; } catch { return undefined; }
}

/** Run ffmpeg, pausing it (SIGSTOP) while the Pi is hot, playout is unhealthy or other work goes first. */
async function runFfmpeg(ctx: ConformContext, args: string[], onProgress?: (seconds: number) => void, timeoutMs = Infinity): Promise<string> {
  const [command, argv] = (ctx.wrap ?? idleWrap(ctx.settings))(args);
  const child: ChildProcess = spawn(command, argv, { stdio: ['ignore', 'pipe', 'pipe'] });
  let stderr = '', stdout = '', paused = false, pausedMs = 0, pausedAt = 0;
  const started = Date.now();
  child.stdout!.setEncoding('utf8').on('data', (chunk: string) => {
    stdout = (stdout + chunk).slice(-4096);
    const m = /out_time_us=(\d+)/g; let last: RegExpExecArray | null, match: RegExpExecArray | null = null;
    while ((last = m.exec(chunk))) match = last;
    if (match && onProgress) onProgress(Number(match[1]) / 1e6);
  });
  child.stderr!.setEncoding('utf8').on('data', (chunk: string) => { stderr = (stderr + chunk).slice(-8192); });
  const timer = setInterval(() => {
    let hold = false;
    const temp = temperatureC();
    if (temp !== undefined && temp >= (paused ? ctx.settings.resumeTemperatureC : ctx.settings.maxTemperatureC)) hold = true;
    if (ctx.busy?.()) hold = true;
    try { ctx.guard(); } catch { hold = true; }
    if (ctx.stopped?.()) { child.kill('SIGCONT'); child.kill('SIGTERM'); return; }
    if (hold !== paused) {
      paused = hold;
      if (hold) { pausedAt = Date.now(); child.kill('SIGSTOP'); ctx.log('Conform encoder paused', { temperatureC: temp }); }
      else { pausedMs += Date.now() - pausedAt; child.kill('SIGCONT'); ctx.log('Conform encoder resumed', { temperatureC: temp }); }
    }
    if (!paused && Date.now() - started - pausedMs > timeoutMs) { child.kill('SIGCONT'); child.kill('SIGKILL'); }
  }, 5000);
  try {
    const code = await new Promise<number | null>((resolve, reject) => { child.once('error', reject); child.once('close', resolve); });
    if (code !== 0) throw new Error(`ffmpeg exited ${code}: ${stderr.trim().slice(-600) || 'no output'}`);
    return stderr;
  } finally { clearInterval(timer); }
}

async function countPackets(ctx: ConformContext, file: string): Promise<Map<number, number>> {
  const out = await new Promise<string>((resolve, reject) => {
    const child = spawn('nice', ['-n', '19', 'ionice', '-c', '3', ctx.config.media.ffprobe, '-v', 'error', '-count_packets',
      '-show_entries', 'stream=index,nb_read_packets', '-of', 'json', file], { stdio: ['ignore', 'pipe', 'pipe'] });
    let s = '', e = '';
    child.stdout.setEncoding('utf8').on('data', (c: string) => { s += c; });
    child.stderr.setEncoding('utf8').on('data', (c: string) => { e += c; });
    child.once('error', reject);
    child.once('close', code => code === 0 ? resolve(s) : reject(new Error(`ffprobe -count_packets failed: ${e.trim()}`)));
  });
  const parsed = JSON.parse(out) as { streams: Array<{ index: number; nb_read_packets?: string }> };
  return new Map(parsed.streams.map(s => [s.index, Number(s.nb_read_packets ?? 0)]));
}

/**
 * Decode the whole conformed file, compare packet counts of every copied
 * stream, and compare sampled frames against the original (SSIM). Throws on
 * any problem; the original is never touched before this passes.
 */
export async function verifyConformed(ctx: ConformContext, original: string, conformed: string, originalProbe: ProbeResult): Promise<{ ssim: number[]; frames: number }> {
  const probe = await ffprobe(ctx.config.media.ffprobe, conformed);
  const problems = conformProblems(originalProbe, probe, ctx.config);
  if (problems.length) throw new Error(`Conformed file failed validation: ${problems.join('; ')}`);
  const decode = await runFfmpeg(ctx, ['-hide_banner', '-nostdin', '-v', 'error', '-xerror', '-threads', String(ctx.settings.threads),
    '-i', conformed, '-map', '0:v:0', '-map', '0:a?', '-f', 'null', '-']);
  if (decode.trim()) throw new Error(`Decode errors: ${decode.trim().slice(-400)}`);
  const [a, b] = await Promise.all([countPackets(ctx, original), countPackets(ctx, conformed)]);
  const videoIndex = mainVideo(probe.streams as Stream[])!.index;
  for (const [index, count] of a) {
    if (index === videoIndex) continue;
    if (b.get(index) !== count) throw new Error(`Stream ${index} has ${b.get(index)} packets, original ${count}`);
  }
  const duration = Number(probe.format.duration), frames = b.get(videoIndex) ?? 0;
  // Expected frames follow the original video stream, which may end before its audio.
  const source = mainVideo(originalProbe.streams as Stream[])!;
  const sourceFps = rate(source.avg_frame_rate) || rate(source.r_frame_rate);
  const expected = (a.get(source.index) ?? 0) * ctx.config.video.fps / sourceFps;
  if (!sourceFps || Math.abs(frames - expected) > Math.max(4, expected * 0.005)) throw new Error(`Video has ${frames} frames, expected about ${Math.round(expected)}`);
  const ssim: number[] = [];
  for (const fraction of [0.1, 0.3, 0.5, 0.7, 0.9]) {
    // At 25 fps, whole seconds keep the source and 30 fps output on the same
    // frame grid when the two input seeks reset their timestamps.
    const sample = duration * fraction;
    const at = (sourceFps === 25 && ctx.config.video.fps === 30 ? Math.floor(sample) : sample).toFixed(3);
    const out = await runFfmpeg(ctx, ['-hide_banner', '-nostdin', '-v', 'info', '-ss', at, '-i', original, '-ss', at, '-i', conformed,
      '-filter_complex', `[0:v:0]${conformFilter(ctx.config)},trim=end_frame=5[a];[1:v:0]trim=end_frame=5[b];[a][b]ssim`, '-f', 'null', '-']);
    const match = /SSIM .*All:([0-9.]+)/.exec(out);
    if (!match) throw new Error('SSIM comparison produced no result');
    ssim.push(Number(match[1]));
  }
  const mean = ssim.reduce((x, y) => x + y, 0) / ssim.length;
  if (mean < 0.85 || Math.min(...ssim) < 0.6) throw new Error(`Conformed picture differs from the original (SSIM ${ssim.map(x => x.toFixed(3)).join(', ')})`);
  return { ssim, frames };
}

interface Journal {
  operation: string; itemId: string; original: string; prepared: string; backup: string;
  oldSignature: Signature; newSignature: Signature;
}
export function conformDirectory(config: AppConfig, itemId: string): string {
  return path.join(config.media.generatedRoot, 'lkp-conform', 'work', itemId.replace(/[^\w.-]/g, '_'));
}
export function keptOriginalsRoot(config: AppConfig): string { return path.join(config.media.generatedRoot, 'lkp-conform', 'originals'); }
const journalFile = (dir: string) => path.join(dir, 'swap.json');
function writeJson(file: string, value: unknown): void {
  fs.writeFileSync(`${file}.tmp`, JSON.stringify(value, null, 2));
  const fd = fs.openSync(`${file}.tmp`, 'r'); try { fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
  fs.renameSync(`${file}.tmp`, file);
}

function retireBackup(config: AppConfig, j: Journal, keep: boolean): void {
  if (!fs.existsSync(j.backup)) return;
  if (keep) {
    const target = path.join(keptOriginalsRoot(config), j.itemId.replace(/[^\w.-]/g, '_'), path.basename(j.original));
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.renameSync(j.backup, target);
  } else fs.unlinkSync(j.backup);
}

function updateIngestManifest(original: string, itemId: string, technical: unknown): void {
  const file = path.join(path.dirname(original), 'ingest.json');
  if (!fs.existsSync(file)) return;
  const manifest = JSON.parse(fs.readFileSync(file, 'utf8'));
  if (manifest.item?.id !== itemId || manifest.item?.mediaPath !== original) return;
  manifest.item.technical = technical;
  const s = sig(original); manifest.mediaSignature = { size: s.size, mtime: s.mtimeMs };
  writeJson(file, manifest);
}

/** Finish or roll back a swap interrupted by a crash. Returns true if the conformed file is installed. */
export function recoverConformSwap(ctx: Pick<ConformContext, 'config' | 'db' | 'settings'>, dir: string): boolean {
  const file = journalFile(dir);
  if (!fs.existsSync(file)) return false;
  const j = JSON.parse(fs.readFileSync(file, 'utf8')) as Journal;
  if (path.dirname(j.backup) !== dir || path.dirname(j.prepared) !== dir) throw new Error('Invalid conform journal');
  const row = ctx.db.db.prepare('SELECT media_path,technical_json FROM media_items WHERE id=?').get(j.itemId) as { media_path: string; technical_json: string } | undefined;
  const committed = row?.media_path === j.original && JSON.parse(row.technical_json).conform?.operation === j.operation;
  if (committed) {
    updateIngestManifest(j.original, j.itemId, JSON.parse(row!.technical_json));
    retireBackup(ctx.config, j, ctx.settings.keepOriginals);
  } else if (fs.existsSync(j.backup)) {
    // Not committed: the original inode is still at its path or only at the backup link.
    if (!fs.existsSync(j.original) || sameSig(sig(j.original), j.newSignature)) fs.renameSync(j.backup, j.original);
    else fs.unlinkSync(j.backup);
  }
  fs.unlinkSync(file);
  return committed;
}

/**
 * Atomically install a verified conformed file at the original path: link a
 * backup, rename over the original and update the catalogue in one SQLite
 * transaction. A crash at any point is repaired by recoverConformSwap.
 */
export function installConformed(ctx: Pick<ConformContext, 'config' | 'db' | 'settings' | 'guard'>, item: MediaItem, prepared: string, probe: ProbeResult, extra: Record<string, unknown> = {}): void {
  const dir = path.dirname(prepared), original = item.mediaPath;
  if (path.extname(prepared) !== path.extname(original)) throw new Error('Conformed file must keep the original container');
  recoverConformSwap(ctx, dir);
  const row = ctx.db.db.prepare('SELECT id,technical_json FROM media_items WHERE id=? AND media_path=?').get(item.id, original) as { id: string; technical_json: string } | undefined;
  if (!row) throw new Error('Asset is no longer in the catalogue at this path');
  const technical = JSON.parse(row.technical_json);
  if (isYoutubeDownload(ctx.db, item.id, technical)) throw new YoutubeConformSkipped('YouTube download');
  const operation = randomUUID(), backup = path.join(dir, `original${path.extname(original)}`);
  const oldSignature = sig(original), newSignature = sig(prepared);
  const nextTechnical = { ...technical, format: { ...probe.format, filename: original }, streams: probe.streams, chapters: probe.chapters ?? technical.chapters,
    conform: { version: CONFORM_VERSION, operation, installedAt: Date.now(), originalSize: oldSignature.size, originalFormat: technical.format, originalVideo: mainVideo(technical.streams ?? []), ...extra } };
  // Captions first: the cache for the new file exists before the new file does.
  try { carryEmbeddedSubtitleCaches(item, oldSignature, newSignature, ctx.config); } catch { /* playout simply has no prepared caption until re-rendered */ }
  ctx.guard(original);
  if (fs.existsSync(backup)) fs.unlinkSync(backup);
  fs.linkSync(original, backup);
  const j: Journal = { operation, itemId: item.id, original, prepared, backup, oldSignature, newSignature };
  writeJson(journalFile(dir), j);
  try {
    ctx.db.db.transaction(() => {
      ctx.guard(original);
      const current = ctx.db.db.prepare('SELECT technical_json FROM media_items WHERE id=? AND media_path=?').get(item.id, original) as { technical_json: string } | undefined;
      if (!current) throw new Error('Asset is no longer in the catalogue at this path');
      if (isYoutubeDownload(ctx.db, item.id, JSON.parse(current.technical_json))) throw new YoutubeConformSkipped('YouTube download');
      if (!sameSig(sig(original), oldSignature) || !sameSig(sig(prepared), newSignature)) throw new ConformDeferred('Asset changed before swap');
      fs.renameSync(prepared, original);
      const encoded = JSON.stringify(nextTechnical);
      ctx.db.db.prepare('UPDATE media_items SET technical_json=?,scanned_at_ms=? WHERE id=?').run(encoded, Date.now(), item.id);
      ctx.db.db.prepare('UPDATE media_assets SET technical_json=? WHERE id=?').run(encoded, item.id);
      const exists = (table: string) => ctx.db.db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(table);
      if (exists('acquisition_files')) ctx.db.db.prepare('UPDATE acquisition_files SET size=?,mtime=? WHERE path=?').run(newSignature.size, newSignature.mtimeMs, original);
      if (exists('acquisition_probe_cache')) ctx.db.db.prepare('DELETE FROM acquisition_probe_cache WHERE path=?').run(original);
    }).immediate();
  } catch (error) {
    recoverConformSwap(ctx, dir);
    throw error;
  }
  updateIngestManifest(original, item.id, nextTechnical);
  retireBackup(ctx.config, j, ctx.settings.keepOriginals);
  fs.unlinkSync(journalFile(dir));
}

/** Encode, verify and install one item. The original stays in place unless everything passes. */
export async function conformItem(ctx: ConformContext, item: MediaItem, onProgress?: (fraction: number) => void): Promise<Record<string, unknown>> {
  if (isYoutubeDownload(ctx.db, item.id, item.technical)) throw new YoutubeConformSkipped('YouTube download');
  const dir = conformDirectory(ctx.config, item.id);
  fs.mkdirSync(dir, { recursive: true });
  recoverConformSwap(ctx, dir);
  const original = item.mediaPath, prepared = path.join(dir, `conformed${path.extname(original)}`);
  const before = sig(original);
  const probe = await ffprobe(ctx.config.media.ffprobe, original);
  if (!conformNeed({ ...item, technical: { ...item.technical, streams: probe.streams } }, ctx.config, ctx.settings.include))
    throw new ConformDeferred('Probed video does not match the conform selection');
  const duration = Number(probe.format.duration);
  const free = fs.statfsSync(path.dirname(original));
  if (free.bavail * free.bsize - before.size * 3 < ctx.settings.reserveBytes) throw new ConformDeferred('Media drive free-space reserve reached');
  const started = Date.now();
  await runFfmpeg(ctx, conformArgs(original, prepared, probe, ctx.config, ctx.settings), seconds => onProgress?.(duration ? seconds / duration : 0));
  const encodeMs = Date.now() - started;
  if (ctx.stopped?.()) throw new ConformDeferred('Stopped');
  const verified = await verifyConformed(ctx, original, prepared, probe);
  if (!sameSig(sig(original), before)) throw new ConformDeferred('Original changed while conforming');
  const conformedProbe = await ffprobe(ctx.config.media.ffprobe, prepared);
  const result = { originalBytes: before.size, conformedBytes: sig(prepared).size, encodeMs, ssim: verified.ssim.map(x => Math.round(x * 1000) / 1000), frames: verified.frames };
  for (let attempt = 0; ; attempt++) {
    try { installConformed(ctx, item, prepared, conformedProbe, { encodeMs, ssim: result.ssim }); break; }
    catch (error) {
      if (!(error instanceof ConformDeferred) || attempt >= 720 || ctx.stopped?.()) throw error;
      await delay(10_000); // On air or inside the protected window: wait for it to pass.
    }
  }
  fs.rmSync(dir, { recursive: true, force: true });
  return result;
}

/** Throws ConformDeferred while playout is unhealthy or `file` is on air or about to be. */
export function playoutGuard(config: AppConfig, db: LkpDatabase, windowMs = 15 * 60_000): (file?: string) => void {
  return (file?: string) => {
    assertMediaStorage(config);
    const status = readPlayoutStatus(path.join(config.storage.runtimeDirectory, 'playout-status.json'));
    const alive = status?.state === 'running' && !status.stale;
    if (alive && (status!.leadMs < -5000 || (status!.next && !status!.next.ready))) throw new ConformDeferred('Playout is behind or preparing its next asset');
    const now = Date.now();
    // Keep SQLite writes away from programme boundaries, where playout writes its log.
    const boundary = db.db.prepare('SELECT 1 FROM schedule_entries WHERE starts_at_ms BETWEEN ? AND ? LIMIT 1').get(now - 3000, now + 5000);
    if (file && boundary) throw new ConformDeferred('Programme boundary');
    if (!file) return;
    const entries = db.listSchedule(now - windowMs, now + windowMs);
    if (alive && status!.current?.scheduleEntryId) {
      const row = db.db.prepare('SELECT starts_at_ms,ends_at_ms FROM schedule_entries WHERE id=?').get(status!.current.scheduleEntryId.split(':')[0]) as { starts_at_ms: number; ends_at_ms: number } | undefined;
      if (row) entries.push(...db.listSchedule(row.starts_at_ms, row.ends_at_ms));
    }
    if (entries.some(e => e.mediaPath === file || e.playoutPlan?.segments.some(s => s.mediaPath === file)))
      throw new ConformDeferred('Asset is on air or inside the protected playout window');
  };
}

export interface ConformState { items: Record<string, { attempts: number; lastError?: string; signature?: Signature | undefined; failedAt?: number }> }

/** Process candidates until none remain, the time budget ends, or the worker is stopped. */
export async function runConform(ctx: ConformContext & { limit?: number | undefined; untilMs?: number | undefined; dryRun?: boolean | undefined; only?: string[] | undefined; retryFailed?: boolean | undefined }): Promise<{ done: number; failed: number; remaining: number }> {
  if (ctx.retryFailed && !ctx.only?.length) throw new Error('Retrying failed conversions requires --only');
  const runtime = path.join(ctx.config.storage.runtimeDirectory, 'conform');
  fs.mkdirSync(runtime, { recursive: true });
  const stateFile = path.join(runtime, 'state.json'), statusFile = path.join(runtime, 'status.json'), history = path.join(runtime, 'history.jsonl');
  let state: ConformState = { items: {} };
  try { state = JSON.parse(fs.readFileSync(stateFile, 'utf8')); } catch { /* first run */ }
  const status: Record<string, unknown> = { pid: process.pid, startedAt: Date.now(), done: 0, failed: 0 };
  const save = () => { status.updatedAt = Date.now(); writeJson(statusFile, status); writeJson(stateFile, state); };
  // Repair interrupted swaps before choosing work.
  const workRoot = path.join(ctx.config.media.generatedRoot, 'lkp-conform', 'work');
  if (fs.existsSync(workRoot)) for (const name of fs.readdirSync(workRoot)) recoverConformSwap(ctx, path.join(workRoot, name));
  let candidates = conformCandidates(ctx.db, ctx.config, ctx.settings.include).filter(c => !ctx.only?.length || ctx.only.some(o => c.item.id === o || c.item.showId === o || c.item.showTitle === o));
  candidates = candidates.filter(c => {
    const s = state.items[c.item.id];
    if (ctx.retryFailed || !s || s.attempts < 2 || !fs.existsSync(c.item.mediaPath)) return true;
    return !s.signature || !sameSig(s.signature, sig(c.item.mediaPath)); // retry failed items only if the source changed
  });
  status.remaining = candidates.length;
  if (ctx.dryRun) {
    for (const c of candidates) console.log(`${c.priority}\t${c.reason}\t${c.item.showTitle}\t${c.item.episodeTitle}\t${c.item.id}`);
    return { done: 0, failed: 0, remaining: candidates.length };
  }
  let done = 0, failed = 0, skipped = 0;
  for (const candidate of candidates) {
    if (ctx.busy?.()) { ctx.log('Conform waits for other background work'); break; }
    if (ctx.stopped?.() || (ctx.limit !== undefined && done + failed >= ctx.limit) || (ctx.untilMs && Date.now() > ctx.untilMs)) break;
    const { item } = candidate;
    const fresh = ctx.db.listMedia(false).find(m => m.id === item.id);
    if (!fresh || fresh.mediaPath !== item.mediaPath || !fs.existsSync(item.mediaPath) || !conformNeed(fresh, ctx.config, ctx.settings.include)) {
      skipped++;
      continue;
    }
    Object.assign(status, { current: { id: item.id, show: item.showTitle, title: item.episodeTitle, reason: candidate.reason, startedAt: Date.now(), progress: 0 } });
    save();
    ctx.log('Conforming media', { id: item.id, show: item.showTitle, title: item.episodeTitle, reason: candidate.reason });
    let lastSave = 0;
    try {
      const result = await conformItem(ctx, fresh, fraction => {
        (status.current as Record<string, unknown>).progress = Math.round(fraction * 1000) / 1000;
        if (Date.now() - lastSave > 30_000) { lastSave = Date.now(); save(); }
      });
      done++; delete state.items[item.id];
      fs.appendFileSync(history, `${JSON.stringify({ at: Date.now(), id: item.id, show: item.showTitle, title: item.episodeTitle, reason: candidate.reason, ok: true, ...result })}\n`);
      ctx.log('Conformed media installed', { id: item.id, ...result });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if (error instanceof YoutubeConformSkipped) {
        skipped++;
        fs.rmSync(path.join(conformDirectory(ctx.config, item.id), `conformed${path.extname(item.mediaPath)}`), { force: true });
        ctx.log('Conform skipped', { id: item.id, reason: message });
        continue;
      }
      if (error instanceof ConformDeferred) { ctx.log('Conform deferred', { id: item.id, reason: message }); if (ctx.stopped?.()) break; continue; }
      // A stop (SIGTERM) kills the encoder mid-file; that is an interruption, not a bad file.
      if (ctx.stopped?.()) { ctx.log('Conform interrupted; original kept', { id: item.id }); break; }
      failed++;
      const s = state.items[item.id] ?? { attempts: 0 };
      state.items[item.id] = { attempts: s.attempts + 1, lastError: message.slice(0, 600), signature: fs.existsSync(item.mediaPath) ? sig(item.mediaPath) : undefined, failedAt: Date.now() };
      fs.appendFileSync(history, `${JSON.stringify({ at: Date.now(), id: item.id, show: item.showTitle, title: item.episodeTitle, ok: false, error: message.slice(0, 600) })}\n`);
      ctx.log('Conform failed; original kept', { id: item.id, error: message.slice(0, 600) });
      fs.rmSync(path.join(conformDirectory(ctx.config, item.id), `conformed${path.extname(item.mediaPath)}`), { force: true });
    } finally {
      delete status.current; status.done = done; status.failed = failed; status.remaining = Math.max(0, candidates.length - done - failed - skipped); save();
    }
  }
  return { done, failed, remaining: Math.max(0, candidates.length - done - failed - skipped) };
}
