import { presentedBreaks } from './advertising/rotation.js';
import { availableDuring } from './programming/availability.js';
import fs from 'node:fs';
import path from 'node:path';
import { spawn, spawnSync, type ChildProcess, type SpawnOptions } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { PassThrough, type Writable } from 'node:stream';
import { finished } from 'node:stream/promises';
import { setImmediate } from 'node:timers/promises';
import type { AppConfig, MediaItem, OutputMode, ScheduleEntry } from './types.js';
import { LkpDatabase } from './database.js';
import { writeEpgAtomic, writeEpgGradually } from './epg.js';
import { refreshChildrenAge } from './children-settings.js';
import { playableRecovery, recoveryState } from './runtime-recovery.js';
import { ensureSchedule, readBumpers } from './schedule.js';
import { logoTreatment, sourceMark } from './logo-cover.js';
import { prepareLogo, type PreparedLogo } from './logo.js';
import { channelEntryAllowed, loadStationConfig, profileConfig, profileWindow } from './channels.js';
import { adAvailableAt } from './advertising/availability.js';
import { stationAssets } from './channel-schedule.js';
import { locatePlayoutPosition } from './editorial.js';
import { DetachedOutput, TransportPacer } from './transport.js';
import { PlaybackLog } from './playback-log.js';
import { writePlayoutStatus, writePlayoutStatusSoon, type PlayoutStatus } from './playout-status.js';
import { EncoderStallError, OutputHeartbeat, OutputStallError, startSystemdWatchdog } from './playout-watchdog.js';
import { afterDelay, lateHandoverMs, leaveOut, maxLateMs, onTimeMs, pieceStartMs, recoveryIntermission } from './continuity.js';
import { readRotationLibrary, type RotationClip } from './intermissions/rotation.js';
import { liveTrailers } from './intermissions/trailers/publication.js';
import { comingUpFilter, comingUpForPiece, type ComingUpOverlay } from './coming-up.js';
import { preparedSubtitleTracks, preparedSplicedSubtitleTracks, textSubtitleTracks, dvbLanguage } from './subtitles.js';
import { retimePoint, type SponsorCut } from './acquisition/sponsorblock.js';
import { cachedLoudness } from './loudness.js';
import { SubtitleTracks, subtitleLanguages, subtitlePids } from './subtitle-track.js';
import { TeletextService } from './teletext.js';
import { refreshTeletextPages } from './teletext-pages.js';
import { readTeletextSubtitles, type TeletextSubtitles } from './teletext-subtitles.js';
import { spliceSoughtFilters, type SpliceRange } from './playout-splice.js';
import { spliceTeletextSubtitles } from './teletext-splice.js';

export interface BroadcastOptions {
  dryRun: boolean;
  once: boolean;
  output?: string;
  rfAcknowledged: boolean;
  verbose: boolean;
  maxSeconds?: number;
  pastOffsetMs?: number;
  mode?: OutputMode;
  /** No transport for this long ends the current piece (encoder) or the service (outputs). */
  outputStallMs?: number;
}

// Long enough for a cold FFmpeg seek on the USB media drive; prepared pieces
// start immediately. The systemd watchdog is a slower backstop.
const defaultOutputStallMs = 20_000;

function log(level: string, message: string, fields: Record<string, unknown> = {}): void {
  process.stdout.write(`${JSON.stringify({ time: new Date().toISOString(), level, message, ...fields })}\n`);
}

async function waitUntil(deadlineMs: number, stopped = () => false): Promise<void> {
  while (!stopped() && Date.now() < deadlineMs) {
    await new Promise((resolve) => setTimeout(resolve, Math.min(100, deadlineMs - Date.now())));
  }
}

function seconds(ms: number): string { return (Math.max(0, ms) / 1000).toFixed(3); }

/** 'always' where two episodes or programmes touch; otherwise about one in four starts. */
export type LogoMotion = boolean | 'always';

const isContent = (segment?: { type: string }) => segment?.type === 'content' || segment?.type === 'credits';
/** The corner logo marks a change of episode whenever no ident film separates the two. */
export function episodeMotion(segments: NonNullable<ScheduleEntry['playoutPlan']>['segments'], index: number): LogoMotion {
  const before = segments[index - 1], here = segments[index];
  return isContent(before) && isContent(here) && 'mediaId' in before! && 'mediaId' in here! && before.mediaId !== here.mediaId ? 'always' : false;
}
export function programmeMotion(before: ScheduleEntry | undefined, next: ScheduleEntry): LogoMotion {
  if (before?.showId === 'lkp-intermissions' && before.mediaId === 'intermission-01-channel-ident') return false;
  return before && before.endsAtMs === next.startsAtMs && before.presentation?.profile === 'lkp' && next.presentation?.profile === 'lkp' &&
    isContent(before.playoutPlan?.segments.at(-1)) && isContent(next.playoutPlan?.segments[0]) ? 'always' : true;
}

/** Czech first, for TVs that show the first track. Languages without a PID of their own can't be announced. */
export function onAirSubtitles<T extends { language: string }>(tracks: readonly T[]): T[] {
  return subtitleLanguages.flatMap(language => tracks.find(track => track.language === language) ?? []);
}

export function buildFfmpegArgs(
  entry: ScheduleEntry, media: MediaItem | undefined, seekMs: number, remainingMs: number,
  animate: LogoMotion, config: AppConfig, logo: PreparedLogo, outputOffsetMs = seekMs,
  comingUp?: ComingUpOverlay, spliceRanges?: readonly SpliceRange[], spliceCuts?: readonly SponsorCut[],
): string[] {
  const profile = entry.presentation?.profile ?? (config.station?.enabled ? profileWindow(entry.startsAtMs, config.station).profile : 'lkp');
  if (config.station?.enabled) {
    if (!config.station.profiles[profile].animateProgrammeLogo) animate = false;
    config = profileConfig(config, profile);
  }
  const intermission = entry.showId === 'lkp-intermissions' || entry.listingVisibility === 'hidden' || (entry.presentation && entry.presentation.kind !== 'programme');
  const mark = !intermission && profile === 'lkp' && sourceMark(entry, media);
  const treatment = mark ? logoTreatment(mark, config.video, logo, media) : undefined;
  const halo = treatment ? logo.repaired : undefined;
  const art = halo ?? logo;
  // Stable across restarts. Approximately one in four true starts can unfold.
  // Never run half a word into the next edit, subtitle segment or picture edge.
  const left = treatment?.left ?? config.logo.left;
  const top = treatment?.top ?? config.logo.top;
  // The logo's light ends where the picture does. A black bar stays black.
  const bugLeft = left - (halo?.dx ?? 0), clip = Math.max(0, (treatment?.edge ?? 0) - bugLeft);
  if (animate && logo.repaired) {
    animate = remainingMs >= config.logo.transitionDurationMs && left + 7.23 * logo.width <= config.video.width
      && top + 1.63 * logo.width <= config.video.height
      && (animate === 'always' || createHash('sha256').update(entry.id).digest()[0]! < 64);
  }
  const args = ['-hide_banner', '-loglevel', 'warning', '-nostdin',
    '-filter_complex_threads', String(config.video.filterThreads),
    '-threads', String(config.video.decoderThreads), ...(entry.presentation?.loop ? ['-stream_loop', '-1'] : []), '-ss', seconds(seekMs), '-i', entry.mediaPath];
  if (!intermission) args.push('-threads', '1', '-framerate', String(config.video.fps), '-i', animate && art.sequence ? art.sequence : art.path);
  const expectedText = intermission ? [] : textSubtitleTracks(entry, media);
  if (spliceRanges?.length && !spliceCuts) throw new Error('SponsorBlock source splice lacks immutable cuts');
  let prepared = intermission ? [] : spliceRanges?.length
    ? preparedSplicedSubtitleTracks(entry, media, config, spliceCuts!) : preparedSubtitleTracks(entry, media, config);
  if (spliceRanges?.length && (prepared.length !== expectedText.length || media?.subtitles.some(track => track.kind === 'dvb-bitmap' && track.syncStatus !== 'failed')))
    throw new Error('SponsorBlock source splice lacks safe prepared subtitles');
  const unprepared = expectedText.filter(track => !prepared.some(ready => ready.language === track.language)).map(track => track.language);
  if (unprepared.length) log('warn', 'Captions are not prepared; this programme goes out without them', { title: entry.showTitle, mediaPath: entry.mediaPath, languages: unprepared });
  prepared = onAirSubtitles(prepared);
  const subtitleInput = intermission ? 1 : 2;
  const subtitleSeekMs = spliceRanges?.length ? retimePoint(seekMs, spliceCuts!) : seekMs;
  prepared.forEach(track => args.push('-ss', seconds(subtitleSeekMs), '-i', track.path!));
  const videoFilter = [
    `[0:v:0]scale=${config.video.width}:${config.video.height}:force_original_aspect_ratio=decrease,` +
      `pad=${config.video.width}:${config.video.height}:(ow-iw)/2:(oh-ih)/2:color=black,` +
      `fps=${config.video.fps},setsar=1,format=yuv420p${treatment ? ',' + treatment.filters : ''}[base]`,
    `[1:v:0]format=yuva420p${clip ? `,crop=iw-${clip}:ih:${clip}:0` : ''}[bug]`,
    `[base][bug]overlay=x=${bugLeft + clip}:` +
      `y=${top - (halo?.dy ?? 0)}:` +
      'eval=init:eof_action=repeat:repeatlast=1:format=yuv420[v]',
  ].join(';');
  let filter = intermission ? `[0:v:0]scale=${config.video.width}:${config.video.height}:force_original_aspect_ratio=decrease,pad=${config.video.width}:${config.video.height}:(ow-iw)/2:(oh-ih)/2:color=black,fps=${config.video.fps},setsar=1,format=yuv420p[v]` : videoFilter;
  let nextInput = subtitleInput + prepared.length;
  let audioMap = '0:a:0?';
  const loudness = cachedLoudness(entry.mediaPath, config);
  if (loudness?.audio) {
    args.push('-threads', '1', ...(entry.presentation?.loop ? ['-stream_loop', '-1'] : []), '-ss', seconds(seekMs), '-i', loudness.audio);
    audioMap = `${nextInput++}:a:0`;
  } else if (loudness?.record.kind === 'no-audio') {
    args.push('-f', 'lavfi', '-i', 'anullsrc=r=48000:cl=stereo');
    audioMap = `${nextInput++}:a:0`;
  }
  if (spliceRanges?.length) {
    // DVB and teletext subtitle packet clocks are still source-relative. Do not
    // silently air incorrectly timed captions across a virtual edit.
    if (spliceRanges[0]!.fromMs !== seekMs) throw new Error('Splice first range must match source seek');
    const videoInputs = [0], audioInputs = [Number(audioMap.split(':')[0])];
    for (const range of spliceRanges.slice(1)) {
      videoInputs.push(nextInput++);
      args.push('-threads', String(config.video.decoderThreads), '-ss', seconds(range.fromMs), '-i', entry.mediaPath);
      if (loudness?.audio) {
        audioInputs.push(nextInput++);
        args.push('-threads', '1', '-ss', seconds(range.fromMs), '-i', loudness.audio);
      } else if (loudness?.record.kind === 'no-audio') {
        audioInputs.push(nextInput++);
        args.push('-f', 'lavfi', '-i', 'anullsrc=r=48000:cl=stereo');
      } else audioInputs.push(videoInputs.at(-1)!);
    }
    const splice = spliceSoughtFilters(spliceRanges, videoInputs, audioInputs);
    // The picture comes last: the coming-up strip continues from its [v].
    filter = [...splice, '[spliceAudio]apad=packet_size=512[spliceAudioPadded]', filter.replace('[0:v:0]', '[spliceVideo]')].join(';');
    audioMap = '[spliceAudioPadded]';
  }
  if (comingUp && !intermission) {
    const strip = comingUpFilter(comingUp, config, nextInput, 'programme');
    args.push(...strip.inputs);
    if (!filter.endsWith('[v]')) throw new Error('The coming-up strip needs the finished picture');
    filter = [filter.replace(/\[v\]$/, '[programme]'), ...strip.filters].join(';');
  }
  args.push('-filter_complex', filter, '-map', '[v]', '-map', audioMap);
  const bitmapTracks = media?.subtitles.filter((subtitle, index, all) => subtitle.kind === 'dvb-bitmap' && subtitle.streamIndex !== undefined &&
    all.findIndex(other => other.kind === 'dvb-bitmap' && other.language === subtitle.language) === index) ?? [];
  // A file's own bitmaps come in rare packets that hold up the encoder, so they never go out beside prepared captions.
  bitmapTracks.splice(0, Infinity, ...(prepared.length ? [] : onAirSubtitles(bitmapTracks)));
  bitmapTracks.forEach((track) => args.push('-map', `0:${track.streamIndex}`));
  prepared.forEach((_track, index) => args.push('-map', `${subtitleInput + index}:s:0`));
  args.push(
    '-shortest', '-c:v', config.video.codec, '-preset', config.video.preset, '-pix_fmt', 'yuv420p',
    '-threads', String(config.video.encoderThreads),
    // A two-second VBV buffer permits short video bursts that can outrun
    // the fixed-rate MPEG-TS muxer even with 0.7 s of mux delay. A one-second
    // buffer kept DTS ahead of PCR in the programme segment that reproduced
    // the remaining RF glitches.
    '-b:v', config.video.bitrate, '-maxrate', config.video.bitrate, '-bufsize', config.video.bitrate, '-g', String(config.video.fps * 2),
    ...(spliceRanges?.length ? [] : ['-af', 'apad=packet_size=512']), '-c:a', 'mp2', '-b:a', config.video.audioBitrate, '-ar', '48000', '-ac', '2',
    // Programme encoders restart at boundaries. A wall-clock offset keeps the
    // elementary-stream timestamps monotonic for the long-lived HLS remuxer.
    // Keep the value below MPEG-TS's 33-bit clock wrap. The HLS relay corrects
    // the once-daily discontinuity while preserving continuity between shows.
    '-output_ts_offset', (((entry.startsAtMs + outputOffsetMs) / 1000) % 86_400).toFixed(3),
  );
  if (Number.isFinite(remainingMs)) args.push('-t', seconds(remainingMs));
  if (config.video.codec === 'libx264') args.push('-tune', 'zerolatency');
  const subtitles = [...bitmapTracks, ...prepared];
  // By default FFmpeg copies the captions before the seek point too. The stream then
  // starts up to five seconds early with nothing in it, and the piece ends that late.
  if (subtitles.length) args.push('-c:s', 'copy', '-copypriorss:s', '0');
  subtitles.forEach((track, index) => args.push(`-metadata:s:s:${index}`, `language=${dvbLanguage(track.language)}`, `-disposition:s:${index}`, '0'));
  args.push(
    '-metadata', `service_name=${config.channel.name}`, '-metadata', `service_provider=${config.channel.provider}`,
    '-mpegts_service_id', String(config.channel.serviceId), '-mpegts_transport_stream_id', String(config.channel.transportStreamId),
    '-mpegts_original_network_id', String(config.channel.originalNetworkId), '-mpegts_service_type', 'digital_tv',
    '-mpegts_flags', '+system_b+nit+resend_headers', '-muxrate', String(config.video.muxRate),
    // Zero mux delay can put decoded timestamps behind the PCR at this mux
    // rate. FFmpeg then emits an invalid TS, which TV receivers may play in
    // short slow/fast bursts. Keep the proven timing of the clean RF sample.
    '-muxdelay', '0.7', '-muxpreload', '0.7',
    '-streamid', '0:0x100', '-streamid', '1:0x101',
  );
  subtitles.forEach((track, index) => args.push('-streamid', `${index + 2}:${subtitlePids[track.language]}`));
  args.push('-f', 'mpegts', 'pipe:1');
  return args;
}

function spawnLogged(command: string, args: string[], options: SpawnOptions, verbose: boolean): ChildProcess {
  const child = spawn(command, args, options);
  child.on('error', (error) => log('error', `${command} failed to start`, { error: error.message }));
  if (verbose && child.stderr) child.stderr.pipe(process.stderr);
  return child;
}

async function waitFor(child: ChildProcess): Promise<number | null> {
  return await new Promise((resolve, reject) => {
    child.once('error', reject);
    child.once('close', (code) => resolve(code));
  });
}

function stopChild(child: ChildProcess | undefined): void {
  if (child && child.exitCode === null) child.kill('SIGTERM');
}

interface EncoderTarget {
  entry: ScheduleEntry;
  media: MediaItem | undefined;
  sourceMediaId?: string | undefined;
  seekMs: number;
  outputOffsetMs: number;
  animate: LogoMotion;
  limitMs?: number;
  intermission?: boolean;
  fixedIntermission?: boolean;
  plannedStartsAtMs?: number;
  plannedOffsetMs?: number;
  programme?: ScheduleEntry;
  programmeOffsetMs?: number;
  spliceRanges?: SpliceRange[];
  spliceCuts?: SponsorCut[];
}

/**
 * A late programme still starts at its beginning, with the encoder that is
 * already waiting. Only a restart or a very long delay joins it at the clock.
 */
export function startSeekMs(lateMs: number, first: boolean): number {
  return lateMs > 0 && (first || lateMs >= maxLateMs) ? lateMs : 0;
}

/** A prepared encoder is reusable only for the exact same source interval. */
export function preparedRangeMatches(
  prepared: { seekMs: number; limitMs?: number; spliceRanges?: SpliceRange[]; spliceCuts?: SponsorCut[] }, target: { seekMs: number; limitMs?: number; spliceRanges?: SpliceRange[]; spliceCuts?: SponsorCut[] },
): boolean {
  return prepared.seekMs === target.seekMs && prepared.limitMs === target.limitMs && JSON.stringify(prepared.spliceRanges) === JSON.stringify(target.spliceRanges) && JSON.stringify(prepared.spliceCuts) === JSON.stringify(target.spliceCuts);
}

interface PreparedEncoder {
  target: EncoderTarget;
  /** What was asked for; a recovery clip may play instead. */
  requested: EncoderTarget;
  child: ChildProcess;
  done: Promise<number | null>;
  stderr: string;
  transport: PassThrough;
  teletextSubtitles: TeletextSubtitles[];
}

// Only one upcoming source is held. Its unread stdout and OS pipe provide
// bounded backpressure; no whole programmes are cached or rendered to disk.
interface ContinuityState {
  leadMs: number;
  /** When the transport of the last piece is due to end; unknown after a failure. */
  transportEndsAtMs?: number | undefined;
  current?: { scheduleEntryId: string; title: string; actualStartMs: number;
    plannedStartMs: number; plannedOffsetMs: number; plannedDurationMs: number } | undefined;
}

class EncoderQueue {
  private prepared: PreparedEncoder | undefined;
  private active: PreparedEncoder | undefined;
  stopped = false;
  readonly continuity = new Map<number, number>();
  readonly heartbeat = new OutputHeartbeat();
  private nachtLogo: PreparedLogo | undefined;

  constructor(private readonly config: AppConfig, private readonly logo: PreparedLogo,
    private readonly verbose: boolean, readonly clips: RotationClip[], private readonly db: LkpDatabase,
    readonly outputStallMs = defaultOutputStallMs, readonly teletext?: TeletextService, readonly subtitleTracks?: SubtitleTracks) {
    this.nachtLogo = config.station?.enabled ? prepareLogo(profileConfig(config, 'ln'), true) : undefined;
  }

  private launch(target: EncoderTarget): PreparedEncoder {
    const targetConfig = this.config.station && target.entry.presentation ? { ...this.config, station: { ...this.config.station, enabled: true } } : this.config;
    if (targetConfig.station?.enabled && !this.nachtLogo) this.nachtLogo = prepareLogo(profileConfig(targetConfig, 'ln'), true);
    if (target.entry.listingVisibility !== 'hidden') {
      const current = this.db.getMedia(target.sourceMediaId ?? target.entry.mediaId);
      if (target.spliceRanges && target.media?.mediaPath === target.entry.mediaPath) { /* retain immutable planned subtitle snapshot */ }
      else if (current?.mediaPath === target.entry.mediaPath) target.media = current;
      else if (target.media?.mediaPath !== target.entry.mediaPath) target.media = undefined;
    }
    const startsAtMs = target.entry.startsAtMs + target.outputOffsetMs;
    const durationMs = target.limitMs ?? (target.intermission || target.entry.presentation ? target.entry.durationMs - target.seekMs : Number.POSITIVE_INFINITY);
    const programme = target.programme ?? target.entry;
    const programmeOffsetMs = target.programmeOffsetMs ?? target.seekMs;
    const comingUp = comingUpForPiece(programme, programmeOffsetMs,
      target.limitMs ?? target.entry.durationMs - (target.plannedOffsetMs ?? target.seekMs),
      () => this.db.nextPublicEntries(programme.endsAtMs), this.config);
    const ffmpegArgs = buildFfmpegArgs(target.entry, target.media, target.seekMs, durationMs,
      target.animate, targetConfig, target.entry.presentation?.profile === 'ln' ? this.nachtLogo ?? this.logo : this.logo, target.outputOffsetMs, comingUp, target.spliceRanges, target.spliceCuts);
    const { command, args } = encoderCommand(this.config, ffmpegArgs);
    const child = spawnLogged(command, args, { stdio: ['ignore', 'pipe', 'pipe'] }, this.verbose);
    const transport = new PassThrough({ highWaterMark: 188 * 64 });
    let teletextSubtitles = this.teletext && target.entry.listingVisibility !== 'hidden'
      ? readTeletextSubtitles(target.entry, target.media, targetConfig) : [];
    if (target.spliceRanges) teletextSubtitles = teletextSubtitles.map(captions => spliceTeletextSubtitles(captions, target.spliceRanges!));
    const source: PreparedEncoder = { target, requested: target, child, done: waitFor(child), stderr: '', transport, teletextSubtitles };
    // Preparation errors are reported when the scheduled item is acquired.
    void source.done.catch(() => {});
    child.stderr!.on('data', (chunk: Buffer) => { source.stderr = (source.stderr + chunk.toString()).slice(-8192); });
    transport.pause();
    child.stdout!.pipe(transport);
    const launchedAtMs = Date.now();
    transport.once('readable', () => {
      transport.pause();
      if (transport.readableLength) log('info', 'Programme encoder has transport ready', {
        scheduleEntryId: target.entry.id, startupMs: Date.now() - launchedAtMs,
        preparedAheadMs: Math.max(0, startsAtMs - Date.now()),
      });
    });
    return source;
  }

  prepare(target: EncoderTarget | undefined, leadMs: number): void {
    if (this.stopped || !target) return;
    const requested = target;
    if (target.intermission && !target.fixedIntermission && !['christmas', 'trailer'].includes(target.programme?.presentation?.block ?? '') && (!this.config.station?.enabled || target.entry.presentation?.profile === 'lkp')) {
      const clip = recoveryIntermission(this.clips, target.entry.durationMs, leadMs, target.entry.startsAtMs);
      if (clip) {
        log('info', 'Recovery intermission prepared', {
          scheduleEntryId: target.entry.id, clipId: clip.id, leadMs,
          plannedDurationMs: target.entry.durationMs, replacementDurationMs: clip.durationMs,
        });
        target = { ...target, limitMs: clip.durationMs, entry: { ...target.entry, mediaPath: clip.mediaPath,
          episodeTitle: clip.title, durationMs: clip.durationMs, endsAtMs: target.entry.startsAtMs + clip.durationMs } };
      }
    }
    this.discard(this.prepared);
    this.prepared = this.launch(target);
    this.prepared.requested = requested;
  }

  nextStatus(): PlayoutStatus['next'] {
    const source = this.prepared;
    return source ? { scheduleEntryId: source.target.entry.id,
      title: `${source.target.entry.showTitle}: ${source.target.entry.episodeTitle}`,
      ready: source.transport.readableLength > 0 } : null;
  }

  acquire(target: EncoderTarget): PreparedEncoder {
    const candidate = this.prepared;
    this.prepared = undefined;
    // Match what was asked for, not the obsolete planned output start. A
    // prepared recovery intermission intentionally plays another clip.
    const same = candidate && candidate.requested.entry.id === target.entry.id &&
      candidate.requested.entry.mediaPath === target.entry.mediaPath && preparedRangeMatches(candidate.requested, target);
    if (!same) this.discard(candidate);
    this.active = same ? candidate : this.launch(target);
    return this.active;
  }

  release(source: PreparedEncoder): void {
    this.discard(source);
    if (this.active === source) this.active = undefined;
  }

  private discard(source: PreparedEncoder | undefined): void {
    if (!source) return;
    stopChild(source.child);
    source.child.stdout?.unpipe(source.transport);
    source.child.stdout?.destroy();
    source.transport.destroy();
    const force = setTimeout(() => { if (source.child.exitCode === null && source.child.signalCode === null) source.child.kill('SIGKILL'); }, 1000);
    force.unref();
    void source.done.finally(() => clearTimeout(force)).catch(() => {});
  }

  stop(): void {
    this.stopped = true;
    this.discard(this.active); this.discard(this.prepared);
    this.prepared = undefined;
  }
}

const minimumLastRangeMs = 1000;

export function spliceSpan(segments: NonNullable<ScheduleEntry['playoutPlan']>['segments'], index: number, offsetMs = 0): { end: number; durationMs: number; ranges?: SpliceRange[] } {
  const first = segments[index]!;
  if ((first.type !== 'content' && first.type !== 'credits') || !first.spliceSource)
    return { end: index + 1, durationMs: first.durationMs - offsetMs };
  const ranges = [{ fromMs: first.fromMs + offsetMs, toMs: first.toMs }];
  let end = index + 1;
  while (end < segments.length) {
    const next = segments[end]!;
    if ((next.type !== 'content' && next.type !== 'credits') || !next.spliceSource || next.mediaPath !== first.mediaPath || next.mediaId !== first.mediaId || JSON.stringify(next.spliceCuts) !== JSON.stringify(first.spliceCuts) || next.fromMs < ranges.at(-1)!.toMs) break;
    ranges.push({ fromMs: next.fromMs, toMs: next.toMs }); end++;
  }
  // A cut near the end can leave a scrap of a few milliseconds, often with sound
  // but no picture. FFmpeg then waits for that picture and never ends.
  const joined = ranges.length > 1;
  while (ranges.length > 1 && ranges.at(-1)!.toMs - ranges.at(-1)!.fromMs < minimumLastRangeMs) ranges.pop();
  const durationMs = ranges.reduce((sum, range) => sum + range.toMs - range.fromMs, 0);
  return { end, durationMs, ...(joined ? { ranges } : {}) };
}

function firstEncoderTarget(entry: ScheduleEntry, media: MediaItem | undefined, animate: LogoMotion, bounded: boolean): EncoderTarget {
  const plan = entry.playoutPlan;
  if (!plan) return { entry, media, seekMs: 0, outputOffsetMs: 0, animate, intermission: entry.showId === 'lkp-intermissions',
    ...(bounded ? { limitMs: entry.durationMs } : {}), programme: entry, programmeOffsetMs: 0 };
  const segment = plan.segments[0]!;
  const span = spliceSpan(plan.segments, 0);
  const internal = segment.type !== 'content' && segment.type !== 'credits';
  const { playoutPlan: _plan, ...base } = entry;
  return {
    entry: { ...base, id: `${entry.id}:0`, mediaPath: segment.mediaPath, durationMs: span.durationMs,
      endsAtMs: entry.startsAtMs + span.durationMs,
      ...(internal ? { showId: 'lkp-internal', listingVisibility: 'hidden' as const } : {}) },
    media: internal ? undefined : segment.type === 'content' && segment.subtitles && media ? { ...media, mediaPath: segment.mediaPath, subtitles: segment.subtitles } : media,
    sourceMediaId: internal ? undefined : segment.mediaId,
    seekMs: internal ? 0 : segment.fromMs, outputOffsetMs: 0, animate: internal ? false : animate,
    limitMs: span.durationMs, intermission: segment.type === 'intermission', ...(span.ranges ? { spliceRanges: span.ranges, ...((segment.type === 'content' || segment.type === 'credits') && segment.spliceCuts ? { spliceCuts: segment.spliceCuts } : {}) } : {}),
    programme: entry, programmeOffsetMs: 0,
  };
}

/** A piece counts as complete this close to its planned length, once its encoder has been silent this long. */
const endedToleranceMs = 1500;
const endedSilenceMs = 1000;

async function transcodeEntry(
  target: EncoderTarget, config: AppConfig, sinks: Writable[], stopAtMs: number, pastOffsetMs: number,
  onChild: (child: ChildProcess | undefined) => void, queue: EncoderQueue,
  next: () => EncoderTarget | undefined, phase: ContinuityState,
): Promise<{ code: number | null; endedAtMs: number }> {
  const deadline = stopAtMs;
  phase.transportEndsAtMs = undefined;
  const source = queue.acquire(target);
  const child = source.child;
  onChild(child);
  phase.current = { scheduleEntryId: target.entry.id,
    title: `${source.target.entry.showTitle}: ${source.target.entry.episodeTitle}`,
    actualStartMs: target.entry.startsAtMs + pastOffsetMs,
    plannedStartMs: target.plannedStartsAtMs ?? target.entry.startsAtMs,
    plannedOffsetMs: target.plannedOffsetMs ?? 0, plannedDurationMs: target.entry.durationMs };
  const actualClockMs = target.entry.startsAtMs + target.outputOffsetMs;
  const nominalEndMs = actualClockMs + pastOffsetMs + (target.limitMs ?? Number.POSITIVE_INFINITY);
  const sourceClockMs = source.target.entry.startsAtMs + source.target.outputOffsetMs;
  const timestampOffsetMs = (actualClockMs % 86_400_000) - (sourceClockMs % 86_400_000);
  let lastEmitMs = Date.now();
  // The steady table first: teletext adds its own entry to it.
  const muxers = [queue.subtitleTracks?.forPiece(), queue.teletext?.forPiece(source.target.seekMs, source.teletextSubtitles)].filter(mux => mux !== undefined);
  const pacer = new TransportPacer(config.video.muxRate,
    actualClockMs + pastOffsetMs, queue.continuity, timestampOffsetMs,
    () => { lastEmitMs = Date.now(); queue.heartbeat.beat(); },
    (packet, elapsedMs) => { for (const mux of muxers) mux(packet, elapsedMs); });
  if (target.limitMs !== undefined) pacer.plannedEndMs = phase.current.plannedStartMs + phase.current.plannedOffsetMs + target.limitMs + pastOffsetMs;
  const drained = finished(pacer, { cleanup: true });
  void drained.catch(() => {});
  for (const sink of sinks) pacer.pipe(sink, { end: false });
  source.transport.pipe(pacer);
  // Always hold the next source from the start of the current piece. Unexpected
  // early EOF must not beat a timer tied to the nominal programme boundary.
  queue.prepare(next(), phase.leadMs);
  // A stopped queue has cut the source off without an end, so nothing else would
  // finish the pacer: the process then outlived systemd's stop timeout.
  const timer = setInterval(() => {
    if (queue.stopped || Date.now() >= deadline) { clearInterval(timer); queue.release(source); pacer.destroy(); }
  }, 10);
  // Liveness: a hung encoder (e.g. a stalled USB read) would otherwise leave the
  // channel silent until the scheduled boundary. Data held in the pacer means
  // the outputs stopped consuming instead; restarting the encoder cannot fix that.
  let stall: Error | undefined;
  const stallTimer = setInterval(() => {
    const silentMs = Date.now() - lastEmitMs;
    if (queue.stopped || silentMs < queue.outputStallMs || Date.now() >= deadline) return;
    clearInterval(stallTimer);
    const seconds = Math.round(silentMs / 1000);
    stall = pacer.readableLength > 0
      ? new OutputStallError(`Broadcast outputs accepted no transport for ${seconds} s`)
      : new EncoderStallError(`Programme encoder produced no transport for ${seconds} s`);
    log('error', 'Playout stalled', { scheduleEntryId: target.entry.id, kind: stall.name, silentMs });
    queue.release(source); pacer.destroy(stall);
  }, 1000);
  // An encoder that has sent the whole piece may still not exit, as in some
  // programmes with sponsor cuts. The piece is over, so go on with the next one
  // while the transmitter's reserve still covers the wait.
  let complete = false;
  const endTimer = setInterval(() => {
    const silentMs = Date.now() - lastEmitMs, missingMs = nominalEndMs - pacer.endsAtMs;
    if (queue.stopped || silentMs < endedSilenceMs || missingMs > endedToleranceMs || pacer.readableLength || source.transport.readableLength) return;
    clearInterval(endTimer); clearInterval(stallTimer);
    complete = true;
    log('warn', 'Programme encoder did not exit at the end; going on', { scheduleEntryId: target.entry.id, silentMs, missingMs: Math.round(missingMs), stderr: source.stderr.trim().slice(-500) });
    source.child.kill('SIGKILL');
    source.transport.unpipe(pacer);
    pacer.finish();
  }, 100);
  try {
    const code = await source.done;
    try { await drained; }
    catch (error) { if (!stall && !queue.stopped && Date.now() < deadline) throw error; }
    if (stall) throw stall;
    const earlyByMs = deadline - Date.now();
    if (!queue.stopped && !complete && code !== 0 && earlyByMs > 1000 && Date.now() < nominalEndMs - 1000) {
      throw new Error(`FFmpeg exited ${Math.round(earlyByMs)} ms before boundary (code ${code}): ${source.stderr.trim()}`);
    }
    // EOF advances the sequence immediately; the immutable schedule is the
    // timing reference for later recovery, never a reason to reopen this item.
    phase.transportEndsAtMs = pacer.endsAtMs;
    return { code: complete ? 0 : code, endedAtMs: Date.now() };
  } finally {
    clearInterval(timer); clearInterval(stallTimer); clearInterval(endTimer);
    source.transport.unpipe(pacer);
    for (const sink of sinks) pacer.unpipe(sink);
    pacer.destroy(); queue.release(source); onChild(undefined);
  }
}

async function transcodePlayout(
  entry: ScheduleEntry, media: MediaItem | undefined, elapsedMs: number, animate: LogoMotion,
  config: AppConfig, sinks: Writable[], stopAtMs: number, pastOffsetMs: number,
  onChild: (child: ChildProcess | undefined) => void, queue: EncoderQueue,
  nextProgramme: () => EncoderTarget | undefined, phase: ContinuityState,
): Promise<{ code: number | null; endedAtMs: number }> {
  const plan = entry.playoutPlan;
  if (!plan) {
    const runtimeEntry = { ...entry, startsAtMs: pieceStartMs(Date.now(), phase.transportEndsAtMs) - pastOffsetMs };
    const result = await transcodeEntry({ entry: runtimeEntry, media, seekMs: elapsedMs,
      outputOffsetMs: 0, animate, intermission: entry.showId === 'lkp-intermissions',
      ...(config.station?.enabled ? { limitMs: entry.durationMs - elapsedMs } : {}),
      plannedStartsAtMs: entry.startsAtMs, plannedOffsetMs: elapsedMs, programme: entry, programmeOffsetMs: elapsedMs },
      config, sinks, stopAtMs, pastOffsetMs, onChild, queue, nextProgramme, phase);
    phase.leadMs = entry.endsAtMs + pastOffsetMs - result.endedAtMs;
    return result;
  }
  const position = locatePlayoutPosition(plan, elapsedMs);
  if (!position) return { code: 0, endedAtMs: Date.now() };
  const { playoutPlan: _plan, ...baseEntry } = entry;
  let cumulativeMs = plan.segments.slice(0, position.segmentIndex).reduce((sum, segment) => sum + segment.durationMs, 0);
  let last = { code: 0 as number | null, endedAtMs: Date.now() };
  const leftOut = new Set<number>();
  for (let index = position.segmentIndex; index < plan.segments.length;) {
    if (queue.stopped || Date.now() >= stopAtMs) return last;
    const segment = plan.segments[index]!;
    const segmentElapsedMs = index === position.segmentIndex ? position.offsetMs : 0;
    const span = spliceSpan(plan.segments, index, segmentElapsedMs);
    const fullSpanMs = span.durationMs + segmentElapsedMs;
    const segmentEndMs = entry.startsAtMs + cumulativeMs + fullSpanMs;
    if (segment.type === 'intermission' && !availableDuring(segment.availability, Date.now(), segment.durationMs-segmentElapsedMs)) {
      log('warn', 'Seasonal intermission omitted outside its permitted dates', { intermissionId: segment.intermissionId });
      cumulativeMs += segment.durationMs;
      index = span.end;
      continue;
    }
    if (segment.type === 'ad' && !adAvailableAt({ ...segment, durationMs: segment.durationMs - segmentElapsedMs }, Date.now())) {
      log('warn', 'Seasonal advertisement omitted outside its permitted dates', { adId: segment.adId });
      cumulativeMs += segment.durationMs;
      index = span.end;
      continue;
    }
    if (leftOut.has(index)) {
      log('info', 'Ident left out to make up time', { scheduleEntryId: entry.id, intermissionId: segment.type === 'intermission' ? segment.intermissionId : undefined });
      cumulativeMs += segment.durationMs;
      index = span.end;
      continue;
    }
    const internal = segment.type !== 'content' && segment.type !== 'credits';
    const target: EncoderTarget = {
      entry: { ...baseEntry, id: `${entry.id}:${index}`, startsAtMs: pieceStartMs(Date.now(), phase.transportEndsAtMs) - pastOffsetMs,
        endsAtMs: segmentEndMs, durationMs: fullSpanMs, mediaPath: segment.mediaPath,
        ...(internal ? { showId: 'lkp-internal', listingVisibility: 'hidden' as const } : {}) },
      media: internal ? undefined : segment.type === 'content' && segment.subtitles && media ? { ...media, mediaPath: segment.mediaPath, subtitles: segment.subtitles } : media, seekMs: (internal ? 0 : segment.fromMs) + segmentElapsedMs,
      sourceMediaId: internal ? undefined : segment.mediaId,
      outputOffsetMs: 0, animate: index === 0 ? animate : segmentElapsedMs ? false : episodeMotion(plan.segments, index),
      limitMs: span.durationMs, ...(span.ranges ? { spliceRanges: span.ranges, ...((segment.type === 'content' || segment.type === 'credits') && segment.spliceCuts ? { spliceCuts: segment.spliceCuts } : {}) } : {}),
      intermission: segment.type === 'intermission',
      fixedIntermission: segment.type === 'intermission' && plan.segments[index - 1]?.type === 'ad',
      plannedStartsAtMs: entry.startsAtMs + cumulativeMs, plannedOffsetMs: segmentElapsedMs,
      programme: entry, programmeOffsetMs: cumulativeMs + segmentElapsedMs,
    };
    const nextSegment = (): EncoderTarget | undefined => {
      let followingIndex = span.end, startsAtMs = segmentEndMs;
      const current = phase.current!, lateMs = current.actualStartMs - pastOffsetMs - current.plannedStartMs - current.plannedOffsetMs;
      const ident = plan.segments[followingIndex];
      // An ident between two episodes can make up a delay; the episodes cannot.
      if (config.station?.enabled && !internal && ident?.type === 'intermission' && followingIndex + 1 < plan.segments.length && leaveOut(ident.durationMs, lateMs)) {
        leftOut.add(followingIndex);
        followingIndex++; startsAtMs += ident.durationMs;
      }
      const following = plan.segments[followingIndex];
      if (!following) return nextProgramme();
      const followingSpan = spliceSpan(plan.segments, followingIndex);
      const followingInternal = following.type !== 'content' && following.type !== 'credits';
      return {
        entry: { ...baseEntry, id: `${entry.id}:${followingIndex}`, startsAtMs,
          endsAtMs: startsAtMs + followingSpan.durationMs, durationMs: followingSpan.durationMs,
          mediaPath: following.mediaPath,
          ...(followingInternal ? { showId: 'lkp-internal', listingVisibility: 'hidden' as const } : {}) },
        media: followingInternal ? undefined : following.type === 'content' && following.subtitles && media ? { ...media, mediaPath: following.mediaPath, subtitles: following.subtitles } : media,
        sourceMediaId: followingInternal ? undefined : following.mediaId,
        seekMs: followingInternal ? 0 : following.fromMs, outputOffsetMs: 0, animate: episodeMotion(plan.segments, followingIndex),
        limitMs: followingSpan.durationMs, ...(followingSpan.ranges ? { spliceRanges: followingSpan.ranges, ...((following.type === 'content' || following.type === 'credits') && following.spliceCuts ? { spliceCuts: following.spliceCuts } : {}) } : {}),
        intermission: following.type === 'intermission',
        fixedIntermission: following.type === 'intermission' && plan.segments[followingIndex - 1]?.type === 'ad',
        programme: entry, programmeOffsetMs: startsAtMs - entry.startsAtMs,
      };
    };
    last = await transcodeEntry(target, config, sinks, stopAtMs, pastOffsetMs, onChild, queue, nextSegment, phase);
    phase.leadMs = segmentEndMs + pastOffsetMs - last.endedAtMs;
    cumulativeMs += fullSpanMs;
    index = span.end;
  }
  return last;
}

export function scheduleTimeForBroadcast(realTimeMs: number, pastOffsetMs: number): number {
  return realTimeMs - pastOffsetMs;
}

export function shiftScheduleForBroadcast(entries: ScheduleEntry[], pastOffsetMs: number): ScheduleEntry[] {
  if (!pastOffsetMs) return entries;
  return entries.map((entry) => ({
    ...entry,
    startsAtMs: entry.startsAtMs + pastOffsetMs,
    endsAtMs: entry.endsAtMs + pastOffsetMs,
  }));
}

function writeBroadcastEpg(db: LkpDatabase, config: AppConfig, realNowMs: number, pastOffsetMs: number): void {
  const scheduleNowMs = scheduleTimeForBroadcast(realNowMs, pastOffsetMs);
  const entries = db.listSchedule(scheduleNowMs - 86_400_000, scheduleNowMs + config.schedule.epgDays * 86_400_000);
  writeEpgAtomic(shiftScheduleForBroadcast(entries, pastOffsetMs), config);
}

let guideRefresh: Promise<void> | undefined;
/** The same guide as writeBroadcastEpg, without holding up the transport. */
export function refreshBroadcastEpg(db: LkpDatabase, config: AppConfig, pastOffsetMs: number, stopped: () => boolean = () => false): Promise<void> {
  return guideRefresh ??= (async () => {
    const from = scheduleTimeForBroadcast(Date.now(), pastOffsetMs) - 86_400_000, dayMs = 86_400_000;
    const entries = new Map<string, ScheduleEntry>();
    for (let day = 0; day <= config.schedule.epgDays; day++) {
      if (stopped()) return;
      for (const entry of db.listSchedule(from + day * dayMs, from + (day + 1) * dayMs)) entries.set(entry.id, entry);
      await setImmediate();
    }
    await writeEpgGradually(shiftScheduleForBroadcast([...entries.values()], pastOffsetMs), config, stopped);
  })().catch(error => log('warn', 'Guide update failed; keeping the last one', { error: String(error) }))
    .finally(() => { guideRefresh = undefined; });
}

function prepareFifo(config: AppConfig): void {
  fs.mkdirSync(path.dirname(config.broadcast.fifo), { recursive: true });
  try {
    const stat = fs.lstatSync(config.broadcast.fifo);
    if (!stat.isFIFO()) fs.unlinkSync(config.broadcast.fifo);
    else fs.unlinkSync(config.broadcast.fifo);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
  }
  const result = spawnSync('mkfifo', [config.broadcast.fifo], { encoding: 'utf8' });
  if (result.status !== 0) throw new Error(`Could not create transport FIFO: ${result.stderr}`);
}

/**
 * The configured cores that this process may use. A preview over SSH is held to
 * core 0 (scripts/install-broadcast-cores.sh), where asking for others fails.
 */
export function usableCores(list: string | undefined, allowed = allowedCores()): string | undefined {
  if (!list || !allowed) return list || undefined;
  const cores = (value: string) => value.split(',').flatMap(part => { const [from, to = from] = part.split('-').map(Number); return Array.from({ length: to! - from! + 1 }, (_, index) => from! + index); });
  const permitted = new Set(cores(allowed));
  return cores(list).filter(core => permitted.has(core)).join(',') || undefined;
}

function allowedCores(): string | undefined {
  try { return /^Cpus_allowed_list:\s*([0-9,-]+)$/m.exec(fs.readFileSync('/proc/self/status', 'utf8'))?.[1]; }
  catch { return undefined; }
}

/** The transmitter cannot wait, so the encoder yields to it where they share a core. */
export function encoderCommand(config: Pick<AppConfig, 'video'>, ffmpegArgs: string[], allowed?: string): { command: string; args: string[] } {
  const { nice } = config.video, cpuAffinity = usableCores(config.video.cpuAffinity, allowed);
  const [command, ...args] = [...(nice ? ['nice', '-n', String(nice)] : []), ...(cpuAffinity ? ['taskset', '--cpu-list', cpuAffinity] : []), 'ffmpeg', ...ffmpegArgs];
  return { command: command!, args };
}

/** GNU Radio runs one thread per block; pinning the process keeps them all off the encoder's cores. */
export function transmitterCommand(config: Pick<AppConfig, 'broadcast'>, allowed?: string): { command: string; args: string[] } {
  const cores = usableCores(config.broadcast.cpuAffinity, allowed);
  return cores ? { command: 'taskset', args: ['--cpu-list', cores, 'python3'] } : { command: 'python3', args: [] };
}

function startRfPipeline(config: AppConfig, acknowledged: boolean, verbose: boolean): { sink: Writable; tsp: ChildProcess; transmitter: ChildProcess } {
  if (!acknowledged) throw new Error('RF transmission requires --i-understand-rf (and compliance with local spectrum rules)');
  prepareFifo(config);
  const modulator = transmitterCommand(config);
  const transmitter = spawnLogged(modulator.command, [...modulator.args, config.broadcast.transmitter, '--source', config.broadcast.fifo,
    '--frequency', String(config.broadcast.frequencyHz), '--gain', String(config.broadcast.gainDb), '--amplitude', String(config.broadcast.amplitude),
    '--seconds', '0', '--i-understand-rf'], { stdio: ['ignore', 'inherit', verbose ? 'pipe' : 'inherit'] }, verbose);
  const tspArgs = ['--realtime', '-I', 'file', '-', '-P', 'continuity', '--fix', '-P', 'eitinject',
    '--files', config.epg.output, '--terrestrial', '--time', 'system', '--ts-id', String(config.channel.transportStreamId),
    // No 'regulate': playout paces the stream itself. After a pause it sends
    // faster, and that must reach the transmitter to refill its reserve.
    '-P', 'pcrbitrate', '-O', 'file', config.broadcast.fifo];
  const tsp = spawnLogged('tsp', tspArgs, { stdio: ['pipe', 'inherit', verbose ? 'pipe' : 'inherit'] }, verbose);
  return { sink: tsp.stdin!, tsp, transmitter };
}

export function internetFfmpegArgs(config: AppConfig): string[] {
  const segment = path.join(config.internet.hlsDirectory, 'segment-%09d.ts');
  const playlist = path.join(config.internet.hlsDirectory, 'stream.m3u8');
  return [
    '-hide_banner', '-loglevel', 'warning', '-nostdin',
    '-fflags', '+genpts+discardcorrupt', '-f', 'mpegts', '-i', 'pipe:0',
    '-map', '0:v:0', '-map', '0:a:0',
    // Video is the exact already-encoded channel output. Only the small audio
    // stream is converted from DVB MP2 to browser-compatible AAC.
    // Declares the copied video's existing rate for HLS master metadata only.
    '-c:v', 'copy', '-b:v', config.video.bitrate, '-c:a', 'aac', '-b:a', config.internet.audioBitrate, '-ar', '48000', '-ac', '2',
    '-f', 'hls', '-hls_time', String(config.internet.segmentSeconds),
    '-hls_list_size', String(config.internet.playlistSegments),
    // Retain another playlist's worth of segments for delayed requests/retries.
    '-hls_delete_threshold', String(config.internet.playlistSegments),
    '-hls_start_number_source', 'epoch',
    '-master_pl_name', 'master.m3u8',
    '-hls_flags', 'delete_segments+append_list+omit_endlist+independent_segments+program_date_time+temp_file',
    '-hls_segment_filename', segment, playlist,
  ];
}

function startInternetPipeline(config: AppConfig): { sink: Writable; relay: ChildProcess } {
  fs.mkdirSync(config.internet.hlsDirectory, { recursive: true, mode: 0o700 });
  for (const name of fs.readdirSync(config.internet.hlsDirectory)) {
    if (/^((?:master|stream)\.m3u8|segment-\d+\.ts)(\.tmp)?$/.test(name)) fs.unlinkSync(path.join(config.internet.hlsDirectory, name));
  }
  const relay = spawnLogged('ffmpeg', internetFfmpegArgs(config), { stdio: ['pipe', 'ignore', 'inherit'] }, true);
  if (!relay.stdin) throw new Error('Internet HLS relay has no input pipe');
  return { sink: relay.stdin, relay };
}

// The relay can stay alive yet stop publishing (e.g. a full disk). While paced
// transport has been flowing long enough for several segments, an unchanged
// playlist means viewers are frozen; fail so systemd restarts the pipeline.
export function hlsPlaylistStale(config: AppConfig, heartbeat: OutputHeartbeat, now = Date.now()): string | undefined {
  const limitMs = Math.max(45_000, config.internet.segmentSeconds * 8000);
  if (heartbeat.flowingForMs(now) < limitMs) return undefined;
  let modifiedMs = 0;
  try { modifiedMs = fs.statSync(path.join(config.internet.hlsDirectory, 'stream.m3u8')).mtimeMs; }
  catch { /* never written */ }
  const ageMs = now - modifiedMs;
  return ageMs > limitMs ? `Internet HLS relay has not updated its playlist for ${Math.round(Math.min(ageMs, now - heartbeat.flowingSinceMs) / 1000)} s` : undefined;
}

function watchHlsPlaylist(config: AppConfig, heartbeat: OutputHeartbeat, fail: (error: Error) => void): () => void {
  const timer = setInterval(() => {
    const stale = hlsPlaylistStale(config, heartbeat);
    if (!stale) return;
    clearInterval(timer);
    log('error', 'Internet HLS output stalled', { reason: stale });
    fail(new OutputStallError(stale));
  }, 5000);
  timer.unref();
  return () => clearInterval(timer);
}

export async function runBroadcast(db: LkpDatabase, config: AppConfig, options: BroadcastOptions): Promise<void> {
  if (config.station?.enabled && (config.station.activateAtMs ?? 0) > Date.now()) config.station = { ...config.station, enabled: false };
  const pastOffsetMs = options.pastOffsetMs ?? 0;
  // Playout writes two small rows per programme. Waiting for the card each time
  // would stop the transport; a power cut may cost the last rows of the log.
  db.db.pragma('synchronous = NORMAL');
  // Leave folding the log into the database to the other programs that use it.
  db.db.pragma('wal_autocheckpoint = 0');
  if (!Number.isSafeInteger(pastOffsetMs)) throw new Error('pastOffsetMs must be a non-negative safe integer');
  const epgOffsetMs = options.dryRun ? 0 : pastOffsetMs;
  const logo = prepareLogo(config, true);
  ensureSchedule(db, config);
  const now = Date.now();
  writeBroadcastEpg(db, config, now, epgOffsetMs);
  if (pastOffsetMs) {
    log('info', 'Broadcast clock shifted into the past', {
      pastOffsetMs,
      scheduleTime: new Date(scheduleTimeForBroadcast(now, pastOffsetMs)).toISOString(),
    });
  }
  const mediaById = new Map(db.listMedia(false).map((media) => [media.id, media]));
  let tsp: ChildProcess | undefined;
  let transmitter: ChildProcess | undefined;
  let internetRelay: ChildProcess | undefined;
  let currentFfmpeg: ChildProcess | undefined;
  const serviceDeadline = options.maxSeconds ? Date.now() + options.maxSeconds * 1000 : Number.POSITIVE_INFINITY;
  const stallMs = options.outputStallMs ?? defaultOutputStallMs;
  const mode = options.mode ?? config.broadcast.mode;
  const teletext = config.teletext?.enabled && (options.dryRun || mode !== 'internet') ? new TeletextService(config.channel.serviceId) : undefined;
  const encoderQueue = new EncoderQueue(config, logo, options.verbose, readRotationLibrary(config), db, stallMs, teletext, new SubtitleTracks(config.epg.language));
  const heartbeat = encoderQueue.heartbeat;
  let stopping = false;
  let outputFailure: Error | undefined;
  const sinks: Writable[] = [];
  const failOutput = (error: Error): void => {
    if (stopping || outputFailure) return;
    outputFailure = error;
    encoderQueue.stop(); stopChild(currentFfmpeg);
  };
  const watch = (child: ChildProcess, name: string) => child.once('close', (code, signal) => {
    failOutput(new Error(`${name} stopped unexpectedly (code ${code ?? 'none'}, signal ${signal ?? 'none'})`));
  });
  const monitors: Array<() => void> = [];
  if (options.dryRun) {
    const output = path.resolve(options.output ?? path.join(config.storage.runtimeDirectory, 'preview.ts'));
    fs.mkdirSync(path.dirname(output), { recursive: true });
    sinks.push(fs.createWriteStream(output));
    log('info', 'Dry-run transport stream output opened', { output });
  } else {
    if (mode === 'dvb' || mode === 'both') {
      const pipeline = startRfPipeline(config, options.rfAcknowledged, options.verbose);
      ({ tsp, transmitter } = pipeline); sinks.push(pipeline.sink);
      watch(tsp, 'TSDuck pipeline'); watch(transmitter, 'HackRF transmitter');
      log('info', 'DVB-T output started', { frequencyHz: config.broadcast.frequencyHz, gainDb: config.broadcast.gainDb });
    }
    if (mode === 'internet' || mode === 'both') {
      const pipeline = startInternetPipeline(config);
      internetRelay = pipeline.relay;
      sinks.push(new DetachedOutput(pipeline.sink, skipping => log('warn', skipping ? 'Internet stream cannot keep up; skipping transport' : 'Internet stream keeps up again')));
      watch(internetRelay, 'Internet HLS relay');
      monitors.push(watchHlsPlaylist(config, heartbeat, failOutput));
      log('info', 'Internet HLS output started', { directory: config.internet.hlsDirectory, videoCodec: 'copy', audioCodec: 'aac' });
    }
    if (!sinks.length) throw new Error(`No output sink for mode ${mode}`);
    const watchdogSeconds = Number(process.env.LKP_WATCHDOG_SECONDS ?? 90);
    monitors.push(startSystemdWatchdog(heartbeat, {
      timeoutMs: Number.isFinite(watchdogSeconds) ? watchdogSeconds * 1000 : 90_000,
      stallMs: stallMs + 10_000, log,
    }));
  }
  if (teletext) {
    const refresh = () => {
      try { teletext.update(refreshTeletextPages(db, config, Date.now() - pastOffsetMs)); }
      catch { log('warn', 'Teletext guide update failed; keeping the last available pages'); }
    };
    refresh();
    const timer = setInterval(refresh, 10_000);
    monitors.push(() => clearInterval(timer));
  }

  // An output that goes away while its last bytes are written must not crash the process.
  for (const sink of sinks) sink.on('error', error => failOutput(new Error(`Broadcast output failed: ${error.message}`)));

  const stop = (): void => { stopping = true; encoderQueue.stop(); stopChild(currentFfmpeg); stopChild(tsp); stopChild(transmitter); stopChild(internetRelay); };
  process.once('SIGINT', stop); process.once('SIGTERM', stop);
  let first = true;
  let guideTimer: NodeJS.Timeout | undefined;
  let cursor: ScheduleEntry | undefined, aired: ScheduleEntry | undefined;
  const completedProfileEntries = new Set<string>();
  const phase: ContinuityState = { leadMs: 0 };
  const statusFile = path.join(config.storage.runtimeDirectory, options.dryRun ? 'playout-preview-status.json' : 'playout-status.json');
  fs.mkdirSync(path.dirname(statusFile), { recursive: true });
  let statusWrite: Promise<void> | undefined;
  const publishStatus = (state: PlayoutStatus['state'] = 'running'): void => {
    const current = phase.current;
    const updatedAtMs = Date.now();
    const elapsedMs = current ? Math.max(0, updatedAtMs - current.actualStartMs) : 0;
    const leadMs = current ? current.plannedStartMs + Math.min(current.plannedDurationMs,
      current.plannedOffsetMs + elapsedMs) - scheduleTimeForBroadcast(updatedAtMs, pastOffsetMs) : phase.leadMs;
    const status: PlayoutStatus = { version: 1, state, updatedAtMs, pid: process.pid,
      capabilities: ['channel-profiles-v1'],
      leadMs, driftMs: -leadMs, direction: Math.abs(leadMs) < 250 ? 'on-time' : leadMs > 0 ? 'ahead' : 'behind',
      current: current ? { scheduleEntryId: current.scheduleEntryId, title: current.title,
        actualStartMs: current.actualStartMs, plannedStartMs: current.plannedStartMs } : null,
      next: state === 'running' ? encoderQueue.nextStatus() : null };
    if (state !== 'running') { writePlayoutStatus(statusFile, status); return; }
    statusWrite ??= writePlayoutStatusSoon(statusFile, status).catch(() => {}).finally(() => { statusWrite = undefined; });
  };
  const fallbackState=recoveryState();
  const onAir = (entry: ScheduleEntry) => presentedBreaks(entry, config.channel.timezone,
    () => readBumpers(config), (from, to) => db.listSchedule(from, to));
  const trailerFor = liveTrailers(config, db, target => fs.existsSync(target.mediaPath) &&
    (!config.station?.enabled || channelEntryAllowed(target, mediaById.get(target.mediaId), config.station, target.startsAtMs, config.children, mediaById)),
    () => encoderQueue.clips);
  const recover=(entry:ScheduleEntry,from:number,until:number)=>playableRecovery(entry,from,until,[...mediaById.values()],config,fallbackState,readRotationLibrary(config),db.listAds(),readBumpers(config));
  const following = (entry: ScheduleEntry) => db.currentAt(entry.endsAtMs) ?? db.nextAfter(entry.endsAtMs);
  const follow = (entry: ScheduleEntry, lateMs: number) => ({ lateMs, ...afterDelay(entry, lateMs, following,
    (ident, late) => ident.presentation?.profile !== 'ln' && ident.showId === 'lkp-intermissions' && Boolean(recoveryIntermission(encoderQueue.clips, ident.durationMs, -late, ident.startsAtMs))) });
  const playbackLog = new PlaybackLog(db, log);
  let planned: ({ after: string } & ReturnType<typeof follow>) | undefined;
  const statusTimer = setInterval(() => publishStatus(), 1000);
  publishStatus();
  try {
    while (!stopping) {
      if (outputFailure) throw outputFailure;
      const realNowMs = Date.now();
      const scheduleNowMs = scheduleTimeForBroadcast(realNowMs, pastOffsetMs);
      refreshChildrenAge(db,config);
      if (config.station && !config.station.enabled) {
        const updated = loadStationConfig(config.projectRoot);
        if (updated?.enabled && ((updated.activateAtMs ?? 0) <= scheduleNowMs || cursor?.presentation)) config.station = updated;
      }
      if (config.station?.enabled && cursor) {
        // The order of the schedule leads, not the clock. Keep what was prepared
        // for this delay; decide again only if the last piece took much longer.
        const lateMs = scheduleNowMs - cursor.startsAtMs;
        const choice = planned?.after === cursor.id && Math.abs(planned.lateMs - lateMs) < onTimeMs ? planned : follow(cursor, lateMs);
        for (const left of choice.leftOut) log('info', 'Break left out to make up time', { scheduleEntryId: left.id, durationMs: left.durationMs, lateMs });
        cursor = choice.entry;
        if (cursor && scheduleNowMs - cursor.startsAtMs >= maxLateMs) {
          log('warn', 'Playout is far behind the schedule; joining it at the clock', { lateMs: scheduleNowMs - cursor.startsAtMs });
          cursor = undefined;
        }
      }
      planned = undefined;
      let entry = cursor ?? db.currentAt(scheduleNowMs) ?? db.nextAfter(scheduleNowMs);
      // Channel, season and age rules hold for the time that was scheduled.
      const ruleMs = entry && cursor && !first ? entry.startsAtMs : scheduleNowMs;
      if (entry) entry = onAir(entry);
      let committedProfileEntryId = entry?.id;
      if (entry && committedProfileEntryId && config.station?.enabled && completedProfileEntries.has(committedProfileEntryId)) {
        const window = profileWindow(ruleMs, config.station), end = Math.min(entry.endsAtMs, window.endsAtMs);
        if (end - scheduleNowMs <= 80) {
          await heartbeat.idle(waitUntil(end + pastOffsetMs, () => stopping));
          continue;
        }
        const asset = stationAssets(config).get(window.profile === 'ln' ? 'continuity' : 'day-continuity')!;
        entry = { ...entry, id: `${entry.id}:completed-recovery`, mediaId: `station-${window.profile}`,
          showId: `station-${window.profile}`, showTitle: config.station.profiles[window.profile].name,
          episodeTitle: 'Eine kleine Pause', description: 'Das Programm geht gleich weiter.', startsAtMs: scheduleNowMs,
          endsAtMs: end, durationMs: end - scheduleNowMs, mediaPath: asset.path, listingVisibility: 'hidden',
          presentation: { profile: window.profile, kind: 'gap', loop: true } };
      }
      if (entry && config.station?.enabled) {
        if (!mediaById.has(entry.mediaId) || entry.playoutPlan?.assembly?.sources.some(s=>!mediaById.has(s.mediaId))) {
          for (const found of db.listMedia(false)) mediaById.set(found.id,found);
        }
        if (!channelEntryAllowed(entry, mediaById.get(entry.mediaId), config.station, ruleMs, config.children, mediaById) || !fs.existsSync(entry.mediaPath)) {
          const window = profileWindow(ruleMs, config.station), asset = stationAssets(config).get(window.profile === 'ln' ? 'continuity' : 'day-continuity')!;
          const end = Math.min(entry.endsAtMs, window.endsAtMs);
          if (end - scheduleNowMs <= 80 && cursor) { cursor = following(entry); continue; }
          entry = { ...entry, id: `${entry.id}:profile-fallback`, mediaId: `station-${window.profile}`, showId: `station-${window.profile}`,
            showTitle: config.station.profiles[window.profile].name, episodeTitle: 'Eine kleine Pause', description: 'Das Programm geht gleich weiter.',
            startsAtMs: scheduleNowMs, endsAtMs: end, durationMs: end - scheduleNowMs, mediaPath: asset.path, listingVisibility: 'hidden',
            presentation: { profile: window.profile, kind: 'gap', loop: true } };
        }
      }
      if (config.station?.enabled && cursor && cursor.startsAtMs > scheduleNowMs + onTimeMs) {
        const profile = profileWindow(scheduleNowMs, config.station).profile;
        const assets = stationAssets(config), asset = assets.get(profile === 'ln' ? 'continuity' : 'day-continuity')!;
        entry = { ...cursor, id: `${cursor.id}:clock-recovery`, startsAtMs: scheduleNowMs, endsAtMs: cursor.startsAtMs,
          durationMs: cursor.startsAtMs - scheduleNowMs, mediaPath: asset.path, listingVisibility: 'hidden',
          presentation: { profile, kind: 'gap', loop: true } };
        committedProfileEntryId = undefined;
      }
      if(entry?.presentation?.kind==='gap'){const {playoutPlan:_plan,...plain}=entry;entry=plain;}
      if(entry?.presentation?.kind==='gap' && entry.durationMs>5000)entry=recover(entry,scheduleNowMs,entry.endsAtMs);
      if (!entry) throw new Error(`Schedule does not cover ${new Date(scheduleNowMs).toISOString()}`);
      if (first && entry.startsAtMs > scheduleNowMs) await heartbeat.idle(waitUntil(entry.startsAtMs + pastOffsetMs, () => stopping));
      if (stopping || Date.now() >= serviceDeadline) break;
      const actualStartMs = Date.now();
      const actualScheduleStartMs = scheduleTimeForBroadcast(actualStartMs, pastOffsetMs);
      if (!pastOffsetMs) entry = trailerFor(entry, first ? actualScheduleStartMs : Math.min(actualScheduleStartMs, entry.startsAtMs));
      const seekMs = first || config.station?.enabled ? startSeekMs(actualScheduleStartMs - entry.startsAtMs, first) : 0;
      const coldStartResume = first && seekMs > 1000;
      const eventId = randomUUID();
      playbackLog.start({
        id: eventId, scheduleEntryId: entry.id, plannedStartMs: entry.startsAtMs, plannedEndMs: entry.endsAtMs,
        actualStartMs, initialSeekMs: seekMs, coldStartResume, status: 'started',
      });
      log('info', 'Programme playout started', { scheduleEntryId: entry.id, title: `${entry.showTitle}: ${entry.episodeTitle}`, seekMs, coldStartResume });
      // The guide takes the Pi hundreds of milliseconds. Write it once the new
      // programme runs, in small steps, and never between two programmes.
      clearTimeout(guideTimer);
      if (!first) guideTimer = setTimeout(() => void refreshBroadcastEpg(db, config, epgOffsetMs, () => stopping), 2000);
      try {
        const profileEndMs = config.station?.enabled ? profileWindow(seekMs ? actualScheduleStartMs : Math.min(actualScheduleStartMs, entry.startsAtMs), config.station).endsAtMs + pastOffsetMs : Number.POSITIVE_INFINITY;
        const boundaryMs = config.station?.enabled ? Math.min(serviceDeadline, entry.endsAtMs + pastOffsetMs, profileEndMs) : serviceDeadline;
        // A guard against endless pieces, not a cut: whatever starts late ends late.
        const deadline = config.station?.enabled ? Math.min(serviceDeadline, entry.endsAtMs + pastOffsetMs + maxLateMs, profileEndMs + lateHandoverMs) : serviceDeadline;
        const nextProgramme = () => {
          if (options.once) return undefined;
          let nextEntry = following(entry);
          if (nextEntry && config.station?.enabled && phase.current) {
            const { actualStartMs, plannedStartMs, plannedOffsetMs } = phase.current;
            planned = { after: nextEntry.id, ...follow(nextEntry, actualStartMs - pastOffsetMs - plannedStartMs - plannedOffsetMs) };
            nextEntry = planned.entry;
          }
          if (!nextEntry) return undefined;
          const next = onAir(nextEntry);
          const prepared = pastOffsetMs ? next : trailerFor(next, Math.min(Date.now(), next.startsAtMs));
          return firstEncoderTarget(prepared, mediaById.get(prepared.mediaId), programmeMotion(entry, prepared), Boolean(config.station?.enabled));
        };
        const result = await transcodePlayout(entry, mediaById.get(entry.mediaId), seekMs, !first && seekMs < 1000 && programmeMotion(aired, entry), config, sinks, deadline, pastOffsetMs, (child) => { currentFfmpeg = child; }, encoderQueue, nextProgramme, phase);
        if (config.station?.enabled && !stopping && Date.now() < boundaryMs - onTimeMs) {
          // EOF recovery stays on this profile until its committed boundary.
          // It never reopens a completed programme or carries night content into daytime.
          const profile = profileWindow(scheduleTimeForBroadcast(Date.now(), pastOffsetMs), config.station).profile;
          const assets = stationAssets(config), asset = assets.get(profile === 'ln' ? 'continuity' : 'day-continuity') ?? assets.get('ident')!;
          const start = scheduleTimeForBroadcast(Date.now(), pastOffsetMs), duration = boundaryMs - Date.now();
          const filler: ScheduleEntry = { ...entry, id: `${entry.id}:recovery`, mediaId: `station-${profile}`, showId: `station-${profile}`,
            startsAtMs: start, endsAtMs: start + duration, durationMs: duration, mediaPath: asset.path,
            listingVisibility: 'hidden', presentation: { profile, kind: 'gap', loop: true } };
          const recovery=recover(filler,start,start+duration);
          await transcodePlayout(recovery, mediaById.get(recovery.mediaId), 0, false, config, sinks, Math.min(serviceDeadline,recovery.endsAtMs+pastOffsetMs), pastOffsetMs, child => { currentFfmpeg = child; }, encoderQueue, nextProgramme, phase);
        }
        if (outputFailure) throw outputFailure;
        const realEntryEndMs = entry.endsAtMs + pastOffsetMs;
        if (Date.now() >= serviceDeadline || stopping) {
          playbackLog.finish(eventId, 'interrupted', 'bounded preview completed');
          break;
        }
        const earlyByMs = realEntryEndMs - result.endedAtMs;
        if (result.code !== 0 && earlyByMs > 1000) throw new Error(`FFmpeg exited ${Math.round(earlyByMs)} ms before boundary (code ${result.code})`);
        playbackLog.finish(eventId, 'completed');
        aired = entry;
        if (config.station?.enabled && committedProfileEntryId) completedProfileEntries.add(committedProfileEntryId);
      } catch (error) {
        playbackLog.finish(eventId, 'failed', error instanceof Error ? error.message : String(error));
        if (config.station?.enabled && committedProfileEntryId) completedProfileEntries.add(committedProfileEntryId);
        log('error', 'Programme playout failed; wall-clock schedule remains authoritative', { scheduleEntryId: entry.id, error: String(error) });
        if (stopping) break;
        // Blocked outputs need their processes restarted; exit for systemd.
        if (error instanceof OutputStallError) failOutput(error);
        if (outputFailure) throw outputFailure;
        phase.leadMs = entry.endsAtMs + pastOffsetMs - Date.now();
        if (config.station?.enabled) {
          const fallbackNowMs = scheduleTimeForBroadcast(Date.now(), pastOffsetMs);
          const fallbackWindow = profileWindow(fallbackNowMs, config.station);
          const fallbackProfile = fallbackWindow.profile;
          const fallbackDeadline = Math.min(serviceDeadline, entry.endsAtMs + pastOffsetMs,
            fallbackWindow.endsAtMs + pastOffsetMs);
          if (fallbackDeadline > Date.now() + 80) {
            const id = fallbackProfile === 'ln' ? 'continuity' : 'day-continuity';
            const asset = stationAssets(config).get(id);
            if (!asset) throw new Error(`Missing safe fallback asset: ${id}`);
            const start = scheduleTimeForBroadcast(Date.now(), pastOffsetMs);
            const end = scheduleTimeForBroadcast(fallbackDeadline, pastOffsetMs);
            const filler: ScheduleEntry = { ...entry, id: `${entry.id}:failure-recovery`, mediaId: `station-${fallbackProfile}`,
              showId: `station-${fallbackProfile}`, showTitle: config.station.profiles[fallbackProfile].name,
              episodeTitle: 'Eine kleine Pause', description: 'Das Programm geht gleich weiter.', startsAtMs: start,
              endsAtMs: end, durationMs: end - start, mediaPath: asset.path, listingVisibility: 'hidden',
              presentation: { profile: fallbackProfile, kind: 'gap', loop: true } };
            const recovery=recover(filler,start,end);
            await transcodePlayout(recovery, mediaById.get(recovery.mediaId), 0, false, config, sinks, Math.min(serviceDeadline,recovery.endsAtMs+pastOffsetMs), pastOffsetMs,
              child => { currentFfmpeg = child; }, encoderQueue, () => undefined, phase);
          } else if (fallbackDeadline > Date.now()) {
            await heartbeat.idle(waitUntil(fallbackDeadline, () => stopping));
          }
        }
      }
      cursor = following(entry);
      if (!cursor && !options.once) throw new Error('Schedule has no next item');
      phase.current = undefined;
      publishStatus();
      log('info', 'Continuity timing after item', { scheduleEntryId: entry.id, leadMs: phase.leadMs });
      first = false;
      if (options.once) break;
      if (Date.now() >= serviceDeadline) break;
    }
  } finally {
    stopping = true;
    for (const stopMonitor of monitors) stopMonitor();
    clearInterval(statusTimer); clearTimeout(guideTimer);
    playbackLog.close();
    phase.current = undefined;
    await statusWrite;
    publishStatus('stopped');
    encoderQueue.stop();
    for (const sink of sinks) sink.end();
    if (options.dryRun && sinks[0]) await finished(sinks[0], { cleanup: true });
    stopChild(tsp); stopChild(transmitter); stopChild(internetRelay);
    process.removeListener('SIGINT', stop); process.removeListener('SIGTERM', stop);
  }
}
