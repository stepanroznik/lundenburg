import fs from 'node:fs';
import { sourceEpisodeNumbers } from '../../catalogue.js';
import type { MediaItem, ScheduleEntry } from '../../types.js';

export const announcementWindowMs = 14 * 24 * 3_600_000;

export interface Announcement {
  kind: 'new-show' | 'new-season';
  /** Set for a new season, so that each season gets its own reviewed master. */
  season?: number;
}

/** First time each show and season was seen. Zero marks the initial library. */
export interface SeenShows {
  version: 1;
  shows: Record<string, number>;
  seasons: Record<string, number>;
}

const seasonKey = (showId: string, season: number) => `${showId}:${season}`;

/** Only a missing file means "no history yet"; a broken one must not reset it. */
export function readSeen(file: string): SeenShows | undefined {
  let contents: string;
  try { contents = fs.readFileSync(file, 'utf8'); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
    throw error;
  }
  const seen = JSON.parse(contents) as SeenShows;
  if (seen?.version !== 1 || !seen.shows || !seen.seasons) throw new Error(`Invalid trailer history: ${file}`);
  return seen;
}

/**
 * Compare scheduled airings with the history. The first run records the whole
 * catalogue as already known. Later, a show or season counts as new for two
 * weeks from the first time one of its episodes appears in the schedule.
 */
export function findAnnouncements(previous: SeenShows | undefined, entries: readonly ScheduleEntry[],
  catalogue: readonly MediaItem[], now: number): { seen: SeenShows; announcements: Map<string, Announcement> } {
  const seen: SeenShows = { version: 1, shows: { ...previous?.shows }, seasons: { ...previous?.seasons } };
  if (!previous) {
    for (const media of catalogue) {
      seen.shows[media.showId] = 0;
      const { season } = sourceEpisodeNumbers(media);
      if (season !== undefined) seen.seasons[seasonKey(media.showId, season)] = 0;
    }
  }
  const sources = new Map(catalogue.map(media => [media.id, media]));
  const announcements = new Map<string, Announcement>();
  const recent = (first: number) => first > 0 && now - first < announcementWindowMs;
  for (const entry of entries) {
    const ids = entry.playoutPlan?.assembly?.sources.map(source => source.mediaId) ?? [entry.mediaId];
    for (const id of ids) {
      const media = sources.get(id);
      if (!media || media.showId !== entry.showId) continue;
      const { season } = sourceEpisodeNumbers(media);
      const newShow = (seen.shows[media.showId] ??= now);
      let newSeason: number | undefined;
      if (season !== undefined) {
        // Seasons of a show that is itself new are part of that announcement.
        const known = Object.keys(seen.seasons).some(key => key.startsWith(`${media.showId}:`));
        newSeason = (seen.seasons[seasonKey(media.showId, season)] ??= known && !recent(newShow) ? now : 0);
      }
      if (recent(newShow)) announcements.set(entry.id, { kind: 'new-show' });
      else if (newSeason !== undefined && recent(newSeason) && !announcements.has(entry.id)) {
        announcements.set(entry.id, { kind: 'new-season', season: season! });
      }
    }
  }
  return { seen, announcements };
}
