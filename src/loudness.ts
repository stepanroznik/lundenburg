import fs from 'node:fs';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import type { AppConfig } from './types.js';
import { execute, reserve } from './acquisition/io.js';
import { assertMediaStorage } from './media-storage.js';
import { acquireWeatherLock } from './weather/lock.js';

export const programmeLufs = -23;
export const programmeTruePeak = -2; // Headroom for the final MP2/AAC encodes.
const revision = 1;
const target = `I=${programmeLufs}:TP=${programmeTruePeak}:LRA=20`;
const stereo = 'aresample=48000:async=1:first_pts=0,aformat=channel_layouts=stereo';
const minimumReserve = 100 * 1024 ** 3;

interface Measurement {
  integratedLufs: number | null;
  truePeakDb: number | null;
  rangeLu: number;
  thresholdLufs: number;
  offsetLu: number | null;
}
export interface LoudnessRecord {
  revision: number;
  kind: 'normalized' | 'within-target' | 'silent' | 'no-audio';
  input?: Measurement;
  output?: Measurement;
  audioBytes?: number;
}
interface LoudnessOptions {
  guard?: () => void;
  reserveBytes?: number;
  /** Final path when preparing an asset that will be renamed on the same volume. */
  playoutPath?: string;
}

function cache(mediaPath: string, config: AppConfig, keyPath = mediaPath) {
  const stat = fs.statSync(mediaPath);
  const identity = JSON.stringify([revision, path.resolve(keyPath), stat.size, stat.mtimeMs]);
  const key = createHash('sha256').update(identity).digest('hex');
  const directory = path.join(config.media.generatedRoot, 'lkp-loudness', key.slice(0, 2), key);
  return { directory, identity, record: path.join(directory, 'loudness.json'), audio: path.join(directory, 'audio.mka') };
}

function readReady(files: ReturnType<typeof cache>): LoudnessRecord | undefined {
  try {
    const record = JSON.parse(fs.readFileSync(files.record, 'utf8')) as LoudnessRecord;
    if (record.revision !== revision) return;
    if (record.kind === 'silent' || record.kind === 'no-audio' || record.kind === 'within-target') return record;
    if (record.kind === 'normalized' && record.audioBytes && fs.statSync(files.audio).size === record.audioBytes) return record;
  } catch { /* Missing cache falls back to the source. */ }
}

export function cachedLoudness(mediaPath: string, config: AppConfig): { record: LoudnessRecord; audio?: string } | undefined {
  try {
    const files = cache(mediaPath, config);
    const record = readReady(files);
    if (record) return { record, ...(record.kind === 'normalized' ? { audio: files.audio } : {}) };
  } catch { /* Asset access is handled by the normal playout path. */ }
}

function loudnormMeasurement(log: string): Measurement {
  const block = log.match(/\{\s*"input_i"[\s\S]*?\}/g)?.at(-1);
  if (!block) throw new Error('FFmpeg returned no loudness measurement');
  const values = JSON.parse(block) as Record<string, string>;
  const number = (key: string) => {
    const value = Number(values[key]);
    if (Number.isFinite(value)) return value;
    if (/^[+-]?inf$/.test(values[key] ?? '')) return null;
    throw new Error(`Invalid loudness measurement ${key}`);
  };
  return {
    integratedLufs: number('input_i'), truePeakDb: number('input_tp'),
    rangeLu: number('input_lra') ?? 0, thresholdLufs: number('input_thresh') ?? -70,
    offsetLu: number('target_offset'),
  };
}

const inputArgs = (file: string) => ['-nostdin', '-hide_banner', '-nostats', '-threads', '1',
  '-filter_threads', '1', '-copyts', '-start_at_zero', '-i', file, '-map', '0:a:0'];

async function measure(file: string, guard?: () => void): Promise<Measurement> {
  const log = await execute('ffmpeg', [...inputArgs(file), '-af',
    `${stereo},ebur128=peak=true:framelog=verbose`, '-f', 'null', '-'], guard, 0, true);
  const summary = log.slice(log.lastIndexOf('Summary:'));
  const integrated = /\bI:\s*(-?[\d.]+) LUFS/.exec(summary);
  const threshold = /\bThreshold:\s*(-?[\d.]+) LUFS/.exec(summary);
  const range = /\bLRA:\s*([\d.]+) LU/.exec(summary);
  const peak = /\bPeak:\s*(-inf|-?[\d.]+) dBFS/.exec(summary);
  if (!integrated || !threshold || !range || !peak) throw new Error('FFmpeg returned no EBU R 128 measurement');
  const value = Number(integrated[1]);
  return { integratedLufs: value <= -70 ? null : value, truePeakDb: peak[1] === '-inf' ? null : Number(peak[1]),
    rangeLu: Number(range[1]), thresholdLufs: Number(threshold[1]), offsetLu: null };
}

async function secondPass(file: string, input: Measurement, guard?: () => void): Promise<string> {
  const gain = programmeLufs - input.integratedLufs!;
  // Use measured constant gain for ordinary assets and retain their dynamics.
  // Only peak-limited material needs loudnorm's oversampled dynamic pass.
  if (input.truePeakDb !== null && input.truePeakDb + gain <= programmeTruePeak - .2) return `${stereo},volume=${gain}dB`;
  const log = await execute('ffmpeg', [...inputArgs(file), '-af', `${stereo},loudnorm=${target}:print_format=json`, '-f', 'null', '-'], guard, 0, true);
  const measured = loudnormMeasurement(log);
  if (measured.integratedLufs === null) throw new Error('No audible signal from loudnorm');
  return `${stereo},loudnorm=${target}:linear=true:measured_I=${measured.integratedLufs}`
    + `:measured_TP=${measured.truePeakDb ?? -99}:measured_LRA=${measured.rangeLu}:measured_thresh=${measured.thresholdLufs}:offset=${measured.offsetLu ?? 0}`;
}

export async function prepareLoudness(mediaPath: string, config: AppConfig, options: LoudnessOptions = {}): Promise<LoudnessRecord> {
  assertMediaStorage(config);
  const { guard, playoutPath, reserveBytes = minimumReserve } = options;
  const files = cache(mediaPath, config, playoutPath);
  const ready = readReady(files);
  if (ready) return ready;
  guard?.();
  fs.mkdirSync(files.directory, { recursive: true });
  const unlock = acquireWeatherLock(path.join(files.directory, '.lock'));
  const temporary = path.join(files.directory, `audio-${randomUUID()}.partial.mka`);
  try {
    const probe = JSON.parse(await execute(config.media.ffprobe, ['-v', 'error', '-select_streams', 'a:0',
      '-show_entries', 'stream=index:format=duration', '-of', 'json', mediaPath], guard)) as { streams: unknown[]; format: { duration: string } };
    let record: LoudnessRecord;
    if (!probe.streams.length) record = { revision, kind: 'no-audio' };
    else {
      const input = await measure(mediaPath, guard);
      if (input.integratedLufs === null) record = { revision, kind: 'silent', input };
      else if (Math.abs(input.integratedLufs - programmeLufs) <= .5 && input.truePeakDb !== null && input.truePeakDb <= programmeTruePeak)
        record = { revision, kind: 'within-target', input, output: input };
      else {
        const inputDuration = Number(probe.format.duration);
        if (!Number.isFinite(inputDuration) || inputDuration <= 0) throw new Error('Could not establish the source timeline for loudness preparation');
        reserve(config.media.generatedRoot, Math.ceil(inputDuration * 32_000), reserveBytes);
        const filter = await secondPass(mediaPath, input, guard);
        await execute('ffmpeg', [...inputArgs(mediaPath), '-v', 'error', '-af', filter, '-c:a', 'aac', '-b:a', '192k', '-ar', '48000', temporary], guard, 0);
        const output = await measure(temporary, guard);
        if (output.integratedLufs === null || Math.abs(output.integratedLufs - programmeLufs) > 1 ||
            output.truePeakDb === null || output.truePeakDb > -1) throw new Error('Normalized audio failed EBU R 128 output checks');
        record = { revision, kind: 'normalized', input, output, audioBytes: fs.statSync(temporary).size };
      }
    }
    guard?.();
    if (cache(mediaPath, config, playoutPath).identity !== files.identity) throw new Error('Media changed during loudness preparation');
    if (record.kind === 'normalized') fs.renameSync(temporary, files.audio);
    const recordTemp = `${files.record}.partial`;
    fs.writeFileSync(recordTemp, JSON.stringify(record) + '\n');
    fs.renameSync(recordTemp, files.record);
    return record;
  } finally {
    fs.rmSync(temporary, { force: true });
    unlock();
  }
}
