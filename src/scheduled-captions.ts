import type { ScheduleEntry, SubtitleTrack } from './types.js';
import type { SponsorCut } from './acquisition/sponsorblock.js';

export interface CaptionSource {
  mediaId: string;
  mediaPath: string;
  /** What playout falls back to when the catalogue no longer has this file. */
  subtitles?: SubtitleTrack[];
  /** The edit saved with the plan, which is what goes on air. */
  cuts?: readonly SponsorCut[];
}

/**
 * Every file whose captions one scheduled programme needs. A programme may join
 * several episodes: its own mediaId and mediaPath name only the first.
 */
export function captionSources(entry: ScheduleEntry): CaptionSource[] {
  const found = new Map<string, CaptionSource>();
  for (const segment of entry.playoutPlan?.segments ?? []) {
    if (segment.type !== 'content' && segment.type !== 'credits') continue;
    const source: CaptionSource = { mediaId: segment.mediaId ?? entry.mediaId, mediaPath: segment.mediaPath,
      ...(segment.subtitles ? { subtitles: segment.subtitles } : {}), ...(segment.spliceCuts?.length ? { cuts: segment.spliceCuts } : {}) };
    found.set(JSON.stringify([source.mediaPath, source.cuts]), source);
  }
  return found.size ? [...found.values()] : [{ mediaId: entry.mediaId, mediaPath: entry.mediaPath }];
}
