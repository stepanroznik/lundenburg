import { createHash } from 'node:crypto';
import type { Breakpoint, EditorialMarker } from '../types.js';

export interface SponsorCut { startMs: number; endMs: number }
export interface SponsorBlockResult {
  version: 1;
  sourceId: string;
  sourceDurationMs: number;
  checkedAtMs: number;
  cuts: SponsorCut[];
  operation?: string;
  /** Source means the media still uses its original, uncut timeline. Missing means legacy prepared media. */
  timelineMode?: 'source';
}

const categories = ['sponsor', 'selfpromo'] as const;
const provider = 'https://sponsor.ajay.app';
const maxResponse = 1024 * 1024;
const videoIdPattern = /^[\w-]{11}$/;

export class SponsorBlockUnavailable extends Error {
  constructor(readonly status?: number) {
    super(status ? `SponsorBlock returned HTTP ${status}` : 'SponsorBlock unavailable or invalid response');
  }
}

export function youtubeSourceId(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  try {
    const url = new URL(value);
    if (url.protocol !== 'https:' || url.username || url.password || url.port) return undefined;
    const youtube = ['www.youtube.com', 'youtube.com', 'm.youtube.com'].includes(url.hostname);
    const id = youtube && url.pathname === '/watch' ? url.searchParams.get('v')
      : youtube && url.pathname.startsWith('/shorts/') ? url.pathname.slice(8)
      : url.hostname === 'youtu.be' ? url.pathname.slice(1) : null;
    return id && videoIdPattern.test(id) ? id : undefined;
  } catch {
    return undefined;
  }
}

function cutPlan(data: unknown, sourceId: string, hash: string, durationMs: number): SponsorCut[] {
  if (!Array.isArray(data)) throw new SponsorBlockUnavailable();
  const matches = data.filter(row => row?.videoID === sourceId);
  if (!matches.length) return [];
  const [video] = matches;
  if (matches.length !== 1 || (video.hash !== undefined && video.hash !== hash) || !Array.isArray(video.segments))
    throw new SponsorBlockUnavailable();
  const cuts: SponsorCut[] = [];
  for (const segment of video.segments) {
    if (!segment || typeof segment !== 'object') throw new SponsorBlockUnavailable();
    if (!categories.some(category => segment.category === category) || segment.actionType !== 'skip') continue;
    if (!Array.isArray(segment.segment) || segment.segment.length !== 2 ||
        !segment.segment.every((value: unknown) => typeof value === 'number' && Number.isFinite(value)))
      throw new SponsorBlockUnavailable();
    const [start, end] = segment.segment as [number, number];
    const startMs = Math.round(start * 1000), endMs = Math.round(end * 1000);
    const editionDurationMs = Number(segment.videoDuration) * 1000;
    if ((editionDurationMs > 0 && Math.abs(editionDurationMs - durationMs) > 1000) ||
        startMs < 0 || endMs > durationMs + 500 || endMs <= startMs || startMs >= durationMs)
      throw new Error('SponsorBlock segment does not match the local edition');
    cuts.push({ startMs, endMs: Math.min(endMs, durationMs) });
  }
  cuts.sort((a, b) => a.startMs - b.startMs || a.endMs - b.endMs);
  const merged: SponsorCut[] = [];
  for (const cut of cuts) {
    const last = merged.at(-1);
    if (last && last.endMs >= cut.startMs) last.endMs = Math.max(last.endMs, cut.endMs);
    else merged.push(cut);
  }
  // Reject outliers requiring editorial review before erasing an edition.
  if (merged.length > 64 || durationMs - removedDuration(merged) < 1000)
    throw new Error('SponsorBlock would remove the entire programme or leave unusable ranges');
  return merged;
}

export async function checkSponsorBlock(sourceId: string, sourceDurationMs: number, request: typeof fetch = fetch): Promise<SponsorBlockResult> {
  if (!videoIdPattern.test(sourceId) || !Number.isSafeInteger(sourceDurationMs) || sourceDurationMs <= 0)
    throw new Error('SponsorBlock requires a verified YouTube ID and duration');
  const hash = createHash('sha256').update(sourceId).digest('hex');
  const endpoint = new URL(`/api/skipSegments/${hash.slice(0, 4)}`, provider);
  endpoint.searchParams.set('categories', JSON.stringify(categories));
  endpoint.searchParams.set('actionTypes', '["skip"]');
  let cuts: SponsorCut[] = [];
  let response: Response;
  try {
    response = await request(endpoint, { redirect: 'error', signal: AbortSignal.timeout(8000), headers: { accept: 'application/json' } });
  } catch {
    throw new SponsorBlockUnavailable();
  }
  if (response.status !== 404) {
    if (!response.ok || !response.body) {
      await response.body?.cancel();
      throw new SponsorBlockUnavailable(response.status);
    }
    const reader = response.body.getReader();
    const chunks: Uint8Array[] = [];
    let length = 0;
    let data: unknown;
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        length += value.length;
        if (length > maxResponse) throw new SponsorBlockUnavailable();
        chunks.push(value);
      }
      data = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    } catch {
      throw new SponsorBlockUnavailable();
    } finally {
      await reader.cancel().catch(() => undefined);
    }
    cuts = cutPlan(data, sourceId, hash, sourceDurationMs);
  } else {
    await response.body?.cancel();
  }
  return { version: 1, sourceId, sourceDurationMs, checkedAtMs: Date.now(), cuts };
}

export function removedDuration(cuts: readonly SponsorCut[]): number {
  return cuts.reduce((sum, cut) => sum + cut.endMs - cut.startMs, 0);
}

export function retainedRanges(durationMs: number, cuts: readonly SponsorCut[]): SponsorCut[] {
  let startMs = 0;
  const ranges: SponsorCut[] = [];
  for (const cut of cuts) {
    if (cut.startMs > startMs) ranges.push({ startMs, endMs: cut.startMs });
    startMs = cut.endMs;
  }
  if (startMs < durationMs) ranges.push({ startMs, endMs: durationMs });
  return ranges;
}

export function retimePoint(ms: number, cuts: readonly SponsorCut[]): number {
  return ms - cuts.reduce((removed, cut) => removed + Math.max(0, Math.min(ms, cut.endMs) - cut.startMs), 0);
}

function deletedPoint(ms: number, cuts: readonly SponsorCut[]): boolean {
  return cuts.some(cut => cut.startMs <= ms && ms < cut.endMs);
}

export function retimeEditorial(markers: readonly EditorialMarker[], breakpoints: readonly Breakpoint[], cuts: readonly SponsorCut[], durationMs: number) {
  return {
    markers: markers.flatMap(marker => {
      const startMs = retimePoint(marker.startMs, cuts);
      const sourceEndMs = marker.endMs ?? (marker.kind === 'credits' ? durationMs : undefined);
      if (sourceEndMs === undefined) return deletedPoint(marker.startMs, cuts) ? [] : [{ ...marker, startMs }];
      const endMs = retimePoint(sourceEndMs, cuts);
      return endMs <= startMs ? [] : [{ ...marker, startMs, ...(marker.endMs !== undefined ? { endMs } : {}) }];
    }),
    breakpoints: breakpoints.flatMap(point => deletedPoint(point.atMs, cuts) ? [] : [{ ...point, atMs: retimePoint(point.atMs, cuts) }]),
  };
}

function timestamp(hours: string, minutes: string, seconds: string, fraction: string): number {
  return ((Number(hours) * 60 + Number(minutes)) * 60 + Number(seconds)) * 1000 + Number(fraction.padEnd(3, '0'));
}

function srtStamp(ms: number): string {
  const part = (value: number, width = 2) => String(value).padStart(width, '0');
  return `${part(Math.floor(ms / 3600000))}:${part(Math.floor(ms / 60000) % 60)}:${part(Math.floor(ms / 1000) % 60)},${part(ms % 1000, 3)}`;
}

export function retimeSrt(text: string, cuts: readonly SponsorCut[]): string {
  const cues: string[] = [];
  const content = text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').trim();
  if (!content) return '';
  for (const block of content.split(/\n(?:[ \t]*\n)+/)) {
    const match = /^(?:\d+[ \t]*\n)?(\d{2,}):([0-5]\d):([0-5]\d)[,.](\d{3})[ \t]+-->[ \t]+(\d{2,}):([0-5]\d):([0-5]\d)[,.](\d{3})([^\n]*)\n([\s\S]+)$/.exec(block);
    if (!match) throw new Error('Invalid SRT cue in SponsorBlock source asset');
    const startMs = timestamp(match[1]!, match[2]!, match[3]!, match[4]!);
    const endMs = timestamp(match[5]!, match[6]!, match[7]!, match[8]!);
    if (!Number.isSafeInteger(startMs) || !Number.isSafeInteger(endMs) || endMs <= startMs)
      throw new Error('Invalid SRT timing in SponsorBlock source asset');
    const start = retimePoint(startMs, cuts), end = retimePoint(endMs, cuts);
    if (end > start) cues.push(`${cues.length + 1}\n${srtStamp(start)} --> ${srtStamp(end)}${match[9]}\n${match[10]}\n`);
  }
  return cues.join('\n');
}

function assStamp(ms: number): string {
  return srtStamp(Math.round(ms / 10) * 10).slice(0, -1).replace(',', '.').replace(/^0(?=\d:)/, '');
}

export function retimeAss(text: string, cuts: readonly SponsorCut[]): string {
  let inEvents = false, startIndex = -1, endIndex = -1;
  return text.replace(/\r\n?/g, '\n').split('\n').flatMap(line => {
    if (/^\[.*\]$/.test(line)) inEvents = line.toLowerCase() === '[events]';
    if (!inEvents) return [line];
    if (/^Format:/i.test(line)) {
      const fields = line.slice(7).split(',').map(field => field.trim().toLowerCase());
      startIndex = fields.indexOf('start');
      endIndex = fields.indexOf('end');
      if (fields.at(-1) !== 'text' || startIndex < 0 || endIndex < 0) throw new Error('Unsupported ASS events layout');
    }
    const event = /^(Dialogue|Comment):[ \t]*(.*)$/i.exec(line);
    if (!event) return [line];
    const fields = event[2]!.split(',');
    const time = (index: number) => {
      const match = /^(\d+):([0-5]\d):([0-5]\d)\.(\d{2})$/.exec(fields[index]?.trim() ?? '');
      if (!match) throw new Error('Invalid ASS timing in SponsorBlock source asset');
      return timestamp(match[1]!, match[2]!, match[3]!, match[4]!);
    };
    const sourceStart = time(startIndex), sourceEnd = time(endIndex);
    if (sourceEnd <= sourceStart) throw new Error('Invalid ASS timing in SponsorBlock source asset');
    const start = assStamp(retimePoint(sourceStart, cuts)), end = assStamp(retimePoint(sourceEnd, cuts));
    if (start === end) return [];
    fields[startIndex] = start;
    fields[endIndex] = end;
    return [`${event[1]}: ${fields.join(',')}`];
  }).join('\n');
}
