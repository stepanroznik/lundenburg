import type { SponsorCut } from './acquisition/sponsorblock.js';
import { captionSources } from './scheduled-captions.js';
import { preparedSplicedSubtitleTracks, preparedSubtitleTracks, textSubtitleTracks } from './subtitles.js';
import type { AppConfig, MediaItem, ScheduleEntry } from './types.js';

export interface ScheduledCaptions {
  entry: ScheduleEntry;
  mediaId: string;
  mediaPath: string;
  cuts?: readonly SponsorCut[];
  item: MediaItem | undefined;
  /** Languages that have caption text. */
  languages: string[];
  /** Languages that this renderer has not prepared yet. */
  missing: string[];
}

/** Every file and edit in these programmes once, in schedule order, with the captions playout would lack. */
export function scheduledCaptions(entries: ScheduleEntry[], media: ReadonlyMap<string, MediaItem>, config: AppConfig): ScheduledCaptions[] {
  const found = new Map<string, ScheduledCaptions>();
  for (const entry of entries) for (const source of captionSources(entry)) {
    const key = JSON.stringify([source.mediaPath, source.cuts]);
    if (found.has(key)) continue;
    // Same choice as playout: the catalogue's tracks if it has this very file.
    const known = media.get(source.mediaId);
    const item = known && (known.mediaPath === source.mediaPath ? known : { ...known, mediaPath: source.mediaPath, subtitles: source.subtitles ?? known.subtitles });
    const piece = { ...entry, mediaPath: source.mediaPath };
    const ready = new Set((source.cuts ? preparedSplicedSubtitleTracks(piece, item, config, source.cuts) : preparedSubtitleTracks(piece, item, config)).map(track => track.language));
    const languages = textSubtitleTracks(piece, item).map(track => track.language);
    found.set(key, { entry, mediaId: source.mediaId, mediaPath: source.mediaPath, ...(source.cuts ? { cuts: source.cuts } : {}), item,
      languages, missing: languages.filter(language => !ready.has(language)) });
  }
  return [...found.values()];
}
