/** Source-clock cuts for an unmodified edition. Legacy prepared editions do not use this timeline. */
export interface TimelineCut { startMs: number; endMs: number }
export interface TimelineRange { fromMs: number; toMs: number }

import fs from 'node:fs';
import path from 'node:path';
import type { AppConfig, MediaItem } from './types.js';
import { youtubeSourceId } from './acquisition/sponsorblock.js';

/** Use only audited findings whose identity, duration and file signature still match. */
export function withAuditedSponsorTimelines(items: MediaItem[], config: AppConfig): MediaItem[] {
  let findings: Record<string, any>;
  try {
    const report = JSON.parse(fs.readFileSync(path.join(config.storage.runtimeDirectory, 'sponsorblock', 'report.json'), 'utf8'));
    if (report.version !== 1 || !report.findings || typeof report.findings !== 'object') return items;
    findings = report.findings;
  } catch { return items; }
  return items.map(item => {
    const acquisition = item.technical.acquisition as { source?: string; sourceId?: string; sourceUrl?: string; sponsorBlock?: unknown } | undefined;
    const finding = findings[item.id];
    if (!acquisition || acquisition.source !== 'youtube' || !acquisition.sourceId || youtubeSourceId(acquisition.sourceUrl) !== acquisition.sourceId || acquisition.sponsorBlock || !finding ||
        !['needs-cut', 'deferred', 'processing'].includes(finding.state) || finding.sourceId !== acquisition.sourceId ||
        finding.result?.sourceId !== acquisition.sourceId || finding.result?.sourceDurationMs !== item.durationMs ||
        !finding.signature || !Array.isArray(finding.result?.cuts) || !finding.result.cuts.length) return item;
    try {
      const stat = fs.statSync(item.mediaPath);
      if (stat.size !== finding.signature.size || stat.mtimeMs !== finding.signature.mtime) return item;
      retainedTimeline(item.durationMs, finding.result.cuts);
      return { ...item, technical: { ...item.technical, acquisition: { ...acquisition, sponsorBlock: { ...finding.result, timelineMode: 'source' } } } };
    } catch { return item; }
  });
}

export function sourceTimeline(item: MediaItem): TimelineRange[] | undefined {
  const acquisition = item.technical.acquisition as { sponsorBlock?: { timelineMode?: string; sourceDurationMs?: number; cuts?: TimelineCut[] } } | undefined;
  const sponsor = acquisition?.sponsorBlock;
  if (sponsor?.timelineMode !== 'source') return undefined;
  if (sponsor.sourceDurationMs !== item.durationMs || !Array.isArray(sponsor.cuts)) throw new Error('SponsorBlock timeline does not match the source');
  return retainedTimeline(item.durationMs, sponsor.cuts);
}

export function sourceCuts(item: MediaItem): TimelineCut[] | undefined {
  if (!sourceTimeline(item)) return undefined;
  const acquisition = item.technical.acquisition as { sponsorBlock: { cuts: TimelineCut[] } };
  return acquisition.sponsorBlock.cuts.map(cut => ({ ...cut }));
}

export function editedDuration(item: MediaItem): number {
  const ranges = sourceTimeline(item);
  return ranges ? ranges.reduce((sum, range) => sum + range.toMs - range.fromMs, 0) : item.durationMs;
}

export function retainedTimeline(durationMs: number, cuts: readonly TimelineCut[]): TimelineRange[] {
  if (!Number.isSafeInteger(durationMs) || durationMs <= 0) throw new Error('Invalid source duration');
  let cursor = 0;
  const ranges: TimelineRange[] = [];
  for (const cut of cuts) {
    if (!Number.isSafeInteger(cut.startMs) || !Number.isSafeInteger(cut.endMs) || cut.startMs < cursor || cut.endMs <= cut.startMs || cut.endMs > durationMs)
      throw new Error('Invalid or overlapping SponsorBlock cuts');
    if (cut.startMs > cursor) ranges.push({ fromMs: cursor, toMs: cut.startMs });
    cursor = cut.endMs;
  }
  if (cursor < durationMs) ranges.push({ fromMs: cursor, toMs: durationMs });
  if (!ranges.length) throw new Error('SponsorBlock cuts remove the entire source');
  return ranges;
}

/** Intersect an edited-clock window with the original retained source ranges. */
export function sourceWindow(ranges: readonly TimelineRange[], fromMs: number, toMs: number): TimelineRange[] {
  if (!Number.isSafeInteger(fromMs) || !Number.isSafeInteger(toMs) || fromMs < 0 || toMs <= fromMs) throw new Error('Invalid edited window');
  let offset = 0;
  const result: TimelineRange[] = [];
  for (const range of ranges) {
    const length = range.toMs - range.fromMs;
    const start = Math.max(fromMs, offset), end = Math.min(toMs, offset + length);
    if (end > start) result.push({ fromMs: range.fromMs + start - offset, toMs: range.fromMs + end - offset });
    offset += length;
  }
  if (toMs > offset) throw new Error('Edited window exceeds source');
  return result;
}
