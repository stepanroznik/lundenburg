import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { MAX_SUBTITLE_BYTES } from './subtitle-network.js';
import { execute } from './io.js';

const cueTime = '(\\d{2,}):([0-5]\\d):([0-5]\\d)[,.](\\d{3})';
const timingLine = new RegExp(`^${cueTime}\\s+-->\\s+${cueTime}(?:[ \\t]+.*)?$`);

export function validateSrt(text: string, durationMs: number): boolean {
  if (!Number.isFinite(durationMs) || durationMs <= 0 ||
      !text.trim() || /[\u0000\uFFFD]/.test(text) || Buffer.byteLength(text) > MAX_SUBTITLE_BYTES) return false;
  const blocks = text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').trim().split(/\n[ \t]*\n+/);
  let previous = -1;
  for (const block of blocks) {
    const lines = block.split('\n');
    if (/^\d+$/.test(lines[0]?.trim() ?? '')) lines.shift();
    const timing = timingLine.exec(lines.shift()?.trim() ?? '');
    if (!timing || !lines.some(line => line.trim())) return false;
    const time = (i: number) => (Number(timing[i]) * 3600 + Number(timing[i + 1]) * 60 + Number(timing[i + 2])) * 1000 + Number(timing[i + 3]);
    const start = time(1), end = time(5);
    if (start < previous || end <= start || end > durationMs + 1500) return false;
    previous = start;
  }
  return true;
}

export async function normalizeSubtitle(text: string, directory: string, guard: () => void): Promise<string> {
  if (Buffer.byteLength(text) > MAX_SUBTITLE_BYTES) throw new Error('Subtitle file too large');
  const clean = text.replace(/^\uFEFF/, '').trimStart();
  const ttml = ttmlToSrt(clean);
  if (ttml !== undefined) return ttml;
  if (timingLine.test(clean.split(/\r?\n/, 2)[0]!.trim()) ||
      /^\d+\s*\r?\n/.test(clean)) return clean;
  const format = /^WEBVTT(?:\s|$)/.test(clean) ? 'webvtt' : /^\[(?:Script Info|Events)\]/i.test(clean) ? 'ass' : undefined;
  if (!format) throw new Error('Unknown subtitle format');
  const scratch = path.join(directory, `.subtitle-${randomUUID()}`);
  try {
    fs.writeFileSync(scratch, clean, { flag: 'wx' });
    return await execute('ffmpeg', ['-nostdin', '-v', 'error', '-protocol_whitelist', 'file,pipe',
      '-f', format, '-i', scratch, '-c:s', 'srt', '-f', 'srt', 'pipe:1'], guard, 15_000);
  } catch {
    guard();
    throw new Error('Subtitle conversion failed');
  } finally { fs.rmSync(scratch, { force: true }); }
}

export async function validateSidecar(file: string, durationMs: number, guard: () => void): Promise<boolean> {
  guard();
  if (fs.statSync(file).size > MAX_SUBTITLE_BYTES) return false;
  const text = new TextDecoder('utf-8', { fatal: true }).decode(fs.readFileSync(file));
  if (/[\u0000\uFFFD]/.test(text)) return false;
  const parsed = await normalizeSubtitle(text, path.dirname(file), guard);
  if (validateSrt(parsed, durationMs)) return true;
  if (path.extname(file).toLowerCase() !== '.srt') return false;
  // Older broadcaster exports can contain blank lines inside cue text.
  // Check their original clocks before using the same parser as DVB preparation,
  // so formatting repairs cannot silently discard out-of-range timings.
  const clocks = text.split(/\r\n?|\n/).map(line => line.trim())
    .filter(line => /^\d{2,}:\d\d:\d\d.*-->/.test(line));
  if (!validateSrt(clocks.map(clock => `${clock}\nCaption`).join('\n\n'), durationMs)) return false;
  const decoded = await execute('ffmpeg', ['-nostdin', '-v', 'error', '-protocol_whitelist', 'file,pipe',
    '-f', 'srt', '-i', file, '-map', '0:s:0', '-c:s', 'srt', '-f', 'srt', 'pipe:1'], guard, 15_000);
  return validateSrt(decoded, durationMs);
}

/** Publish without overwriting an operator's file, including across concurrent writers. */
export function publishSubtitle(output: string, text: string, guard: () => void): boolean {
  const temporary = `${output}.${randomUUID()}.partial`;
  try {
    guard();
    fs.writeFileSync(temporary, text, { flag: 'wx', flush: true });
    fs.linkSync(temporary, output);
    return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'EEXIST') return false;
    throw error;
  } finally { fs.rmSync(temporary, { force: true }); }
}

export function ttmlToSrt(xml: string): string | undefined {
  if (!/<(?:[\w-]+:)?tt[\s>]/i.test(xml)) return undefined;
  if (/<(?:[\w-]+:)?(?:body|div)\b[^>]*\b(?:begin|end|dur)=/i.test(xml))
    throw new Error('Unsupported relative subtitle timing');
  const fps = Number(/(?:\w+:)?frameRate=["']([0-9.]+)["']/.exec(xml)?.[1] ?? 25);
  if (!Number.isFinite(fps) || fps <= 0 || /(?:\w+:)?frameRateMultiplier=/i.test(xml))
    throw new Error('Unsupported TTML timebase');
  const time = (value: string): number => {
    const clock = /^(\d+):([0-5]\d):([0-5]\d)(?:[.,](\d+)|:(\d+))?$/.exec(value);
    if (clock) {
      if (Number(clock[5]) >= fps) throw new Error('Invalid TTML frame number');
      return (Number(clock[1]) * 3600 + Number(clock[2]) * 60 + Number(clock[3])) * 1000 +
        Number(`0.${clock[4] ?? 0}`) * 1000 + (clock[5] ? Number(clock[5]) / fps * 1000 : 0);
    }
    const offset = /^(\d+(?:\.\d+)?)(ms|s|m|h)$/.exec(value);
    if (offset) return Number(offset[1]) * ({ ms: 1, s: 1000, m: 60_000, h: 3_600_000 }[offset[2] as 's']);
    throw new Error('Invalid TTML timestamp');
  };
  const stamp = (ms: number) => {
    const n = Math.round(ms);
    return `${String(Math.floor(n / 3_600_000)).padStart(2, '0')}:${String(Math.floor(n / 60_000) % 60).padStart(2, '0')}:${String(Math.floor(n / 1000) % 60).padStart(2, '0')},${String(n % 1000).padStart(3, '0')}`;
  };
  const entries: string[] = [];
  for (const match of xml.matchAll(/<(?:[\w-]+:)?p\b([^>]*)>([\s\S]*?)<\/(?:[\w-]+:)?p>/gi)) {
    const attribute = (name: string) => new RegExp(`(?:^|\\s)${name}=(["'])(.*?)\\1`).exec(match[1]!)?.[2];
    const begin = attribute('begin'), end = attribute('end'), duration = attribute('dur');
    if (!begin || (!end && !duration)) throw new Error('Subtitle paragraph lacks absolute bounds');
    const start = time(begin);
    const text = match[2]!.replace(/<(?:[\w-]+:)?br\s*\/?>/gi, '\n').replace(/<[^>]*>/g, '')
      .replace(/&(?:lt|gt|quot|apos|amp|#(?:x[0-9a-f]+|[0-9]+));/gi, entity => {
        const key = entity.slice(1, -1);
        if (key.startsWith('#')) return String.fromCodePoint(key[1]?.toLowerCase() === 'x' ? parseInt(key.slice(2), 16) : Number(key.slice(1)));
        return ({ lt: '<', gt: '>', quot: '"', apos: "'", amp: '&' } as Record<string, string>)[key] ?? entity;
      }).split('\n').map(line => line.trim()).filter(Boolean).join('\n');
    if (text) entries.push(`${entries.length + 1}\n${stamp(start)} --> ${stamp(end ? time(end) : start + time(duration!))}\n${text}\n`);
  }
  if (!entries.length) throw new Error('No TTML paragraphs');
  return entries.join('\n');
}
