import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { bundle } from '@remotion/bundler';
import { openBrowser, renderMedia, renderStill, selectComposition } from '@remotion/renderer';
import { execute, reserve } from '../../acquisition/io.js';
import { ffprobe } from '../../media.js';
import type { AppConfig, MediaItem } from '../../types.js';
import { loadWeatherConfig } from '../../weather/config.js';
import { SpeechCache } from '../../weather/speech.js';
import { chooseTrailerFootage, savedTrailerFootage } from './footage.js';
import { maximumSlotMs, trailerFps, type TrailerSpec } from './plan.js';
import { masterDigest, trailerPreviewDirectory, trailerRoot, writeJsonAtomic } from './publication.js';
import { joinTrailerSpeech, trailerSpeechAtoms, type TrailerSpeech } from './speech.js';
import type { TrailerProps } from './Show.js';

const publicSpeech = path.resolve('runtime/weather/public');
const leadFrames = 7;
const logoFrames = 32;
const stationReserveBytes = 100 * 1024 ** 3;

export function fitTrailerSpeech(trailer: TrailerSpec, speech: TrailerSpeech) {
  const logoFrom = trailer.frames - logoFrames;
  const room = (logoFrom - leadFrames - 4) / trailerFps;
  if (!(room > 0) || !(speech.duration > 0)) throw new Error('Invalid trailer speech timing');
  const speed = Math.max(1, speech.duration / room);
  if (speed > 1.10) throw new Error('The complete spoken line is too long for this intermission; select a longer slot');
  const cues = speech.cues.map(cue => ({ ...cue, start: cue.start / speed, end: cue.end / speed }));
  // The time label appears just after the presenter starts saying the time.
  const announcementFrame = leadFrames + Math.round((speech.timeStart / speed + .35) * trailerFps);
  const props: TrailerProps = { trailer, leadFrames, logoFrom, announcementFrame, cues };
  return { props, parts: speech.parts, timeStart: speech.timeStart, speed };
}

/**
 * Takes only staged, mute footage and previously prepared speech. Rendering
 * cannot contact a voice provider or read any source programme files.
 */
export async function renderTrailerMedia(config: AppConfig, work: string, publicDirectory: string, props: TrailerProps,
  speech: Pick<ReturnType<typeof fitTrailerSpeech>, 'parts' | 'timeStart' | 'speed'>,
  guard: () => void): Promise<number> {
  guard();
  const { trailer } = props;
  const serveUrl = await bundle({ entryPoint: path.join(config.projectRoot, 'src/intermissions/trailers/video.tsx'), publicDir: publicDirectory,
    webpackOverride: settings => ({ ...settings, resolve: { ...settings.resolve,
      extensionAlias: { ...settings.resolve?.extensionAlias, '.js': ['.js', '.ts', '.tsx'] } } }) });
  const browserExecutable = process.env.INTERMISSION_BROWSER || process.env.WEATHER_BROWSER ||
    ['/usr/bin/chromium', '/usr/bin/chromium-browser', '/usr/bin/google-chrome'].find(file => fs.existsSync(file));
  const output = path.join(work, 'trailer.mp4');
  try {
    const browser = await openBrowser('chrome', { ...(browserExecutable ? { browserExecutable } : {}), logLevel: 'error',
      chromeMode: browserExecutable?.includes('headless') ? 'headless-shell' : 'chrome-for-testing' });
    try {
      const composition = await selectComposition({ serveUrl, id: 'ShowTrailer', inputProps: props, puppeteerInstance: browser });
      const common = { serveUrl, composition, inputProps: props, puppeteerInstance: browser };
      const stillFrames = [leadFrames + 2, props.announcementFrame + 8, props.logoFrom - 1, props.trailer.frames - 1];
      for (const [index, frame] of stillFrames.entries()) {
        guard();
        await renderStill({ ...common, output: path.join(work, `review-${index + 1}.png`),
          frame: Math.max(0, Math.min(trailer.frames - 1, frame)), imageFormat: 'png', scale: .5, logLevel: 'error' });
      }
      const muted = path.join(work, 'muted.mp4');
      const cancel = { value: undefined as (() => void) | undefined };
      let interrupted: unknown;
      const watcher = setInterval(() => {
        try { guard(); }
        catch (error) { interrupted = error; cancel.value?.(); }
      }, 1000);
      watcher.unref();
      try {
        await renderMedia({ ...common, outputLocation: muted, codec: 'h264', muted: true, pixelFormat: 'yuv420p', videoBitrate: '3800k',
          colorSpace: 'bt709', x264Preset: 'fast', concurrency: 1, logLevel: 'error', cancelSignal: listener => { cancel.value = listener; } });
      } catch (error) { throw interrupted ?? error; }
      finally { clearInterval(watcher); }
      if (interrupted) throw interrupted;
      const duration = trailer.frames / trailerFps;
      const [lead, time] = speech.parts;
      const cut = (part: typeof lead) => `atrim=start=${part.from}:end=${part.to},asetpts=PTS-STARTPTS,afade=t=in:d=0.02,areverse,afade=t=in:d=0.05,areverse`;
      const audioFilter = `[1:a]${cut(lead)}[lead];[2:a]${cut(time)},adelay=${Math.round(speech.timeStart * 1000)}:all=1[time];` +
        `[lead][time]amix=inputs=2:duration=longest:normalize=0,atempo=${speech.speed},adelay=${Math.round(leadFrames / trailerFps * 1000)}:all=1,apad[speech]`;
      await execute('ffmpeg', ['-hide_banner', '-nostdin', '-v', 'error', '-i', muted, '-i', path.join(publicSpeech, lead.audio), '-i', path.join(publicSpeech, time.audio),
        '-filter_complex', audioFilter, '-map', '0:v:0', '-map', '[speech]',
        '-c:v', 'copy', '-c:a', 'aac', '-ac', '2', '-ar', '48000', '-b:a', '192k',
        '-t', duration.toFixed(5), '-movflags', '+faststart', output], guard, 40_000);
      fs.rmSync(muted);
    } finally { await browser.close({ silent: true }); }
    const probe = await ffprobe(config.media.ffprobe, output);
    const video = probe.streams.find(stream => stream.codec_type === 'video'), audio = probe.streams.find(stream => stream.codec_type === 'audio');
    const durationMs = Math.round(Number(probe.format.duration) * 1000);
    if (probe.streams.length !== 2 || video?.codec_name !== 'h264' || video.width !== 1920 || video.height !== 1080 ||
        video.r_frame_rate !== '30/1' || audio?.codec_name !== 'aac' || audio.channels !== 2 || Number(audio.sample_rate) !== 48_000 ||
        !Number.isSafeInteger(durationMs) || durationMs > maximumSlotMs || Math.abs(durationMs - trailer.frames * 1000 / trailerFps) > 40) {
      throw new Error('Rendered trailer failed 1080p30, AAC stereo, or duration validation');
    }
    await execute('ffmpeg', ['-hide_banner', '-v', 'error', '-nostdin', '-xerror', '-threads', '1', '-i', output, '-f', 'null', '-'], guard, 45_000);
    return durationMs;
  } finally { if (path.dirname(serveUrl) === os.tmpdir()) fs.rmSync(serveUrl, { recursive: true, force: true }); }
}

export async function renderTrailer(config: AppConfig, trailer: TrailerSpec, catalogue: readonly MediaItem[],
  guard: (file?: string) => void, mode: 'cache' | 'tts'): Promise<{ file: string; sha256: string }> {
  const destination = trailerPreviewDirectory(config, trailer.id);
  if (fs.existsSync(destination)) {
    const record = JSON.parse(fs.readFileSync(path.join(destination, 'review.json'), 'utf8')) as { id: string; sha256: string };
    const file = path.join(destination, 'trailer.mp4');
    if (record.id !== trailer.id || await masterDigest(file) !== record.sha256) throw new Error('The staged review master has changed');
    return { file, sha256: record.sha256 };
  }
  guard();
  reserve(config.media.generatedRoot, 150 * 1024 ** 2, stationReserveBytes);
  const cache = new SpeechCache(loadWeatherConfig(), mode);
  const speak = async (): Promise<TrailerSpeech> => {
    const [lead, time] = trailerSpeechAtoms(trailer);
    return joinTrailerSpeech(await cache.get(lead), await cache.get(time));
  };
  const cached = mode === 'cache' ? await speak() : undefined;
  if (cached) fitTrailerSpeech(trailer, cached);
  const parent = path.dirname(destination);
  fs.mkdirSync(parent, { recursive: true });
  const job = fs.mkdtempSync(path.join(parent, '.trailer-'));
  const publicDirectory = path.join(job, 'public'), work = path.join(job, 'review');
  try {
    fs.mkdirSync(path.join(publicDirectory, 'fonts'), { recursive: true });
    fs.mkdirSync(work);
    fs.copyFileSync(path.join(config.projectRoot, 'assets/weather/fonts/Fredoka.ttf'), path.join(publicDirectory, 'fonts/Fredoka.ttf'));
    const clipMs = Math.ceil((trailer.frames - logoFrames + 7) * 1000 / trailerFps);
    const footage = savedTrailerFootage(trailer, path.join(trailerRoot(config), 'footage'), clipMs, publicDirectory)
      ?? await chooseTrailerFootage(trailer, catalogue, clipMs, publicDirectory, guard);
    const speech = cached ?? await speak();
    const fit = fitTrailerSpeech(trailer, speech);
    const durationMs = await renderTrailerMedia(config, work, publicDirectory, fit.props, fit, guard);
    const sha256 = await masterDigest(path.join(work, 'trailer.mp4'));
    writeJsonAtomic(path.join(work, 'review.json'), { id: trailer.id, trailer, footage, durationMs, sha256, preview: false });
    fs.renameSync(work, destination);
    return { file: path.join(destination, 'trailer.mp4'), sha256 };
  } finally { fs.rmSync(job, { recursive: true, force: true }); }
}
