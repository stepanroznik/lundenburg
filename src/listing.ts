import { DateTime } from 'luxon';
import type { ScheduleEntry } from './types.js';
import { weatherEditionTitle } from './weather/model.js';

export const weatherShow = {
  showId: 'lkp-weather', showTitle: 'Die Wetterfreunde',
  description: 'Das Wetter in Lundenburg, Wien, Brno und Bratislava.', audioLanguage: 'mul', subtitleLanguages: ['de', 'cs', 'sk'],
};
export const weatherEpisodeTitle = (edition: Parameters<typeof weatherEditionTitle>[0]) => `Am ${weatherEditionTitle(edition)}`;

/** An edition has to be finished this long before its slot to air there. */
const weatherDeadlineMs = 60_000;

/**
 * Each weather slot holds stand-in programmes until its edition is made. Listings
 * name the weather there from the start, like any other show. Once the slot is due
 * without an edition they name what really airs.
 */
export function announceWeather(entries: ScheduleEntry[], now = Date.now()): ScheduleEntry[] {
  const result: ScheduleEntry[] = [];
  for (let i = 0; i < entries.length;) {
    const first = entries[i]!;
    let next = i + 1;
    if (first.presentation?.block === 'weather') {
      while (entries[next]?.presentation?.block === 'weather' && entries[next]!.startsAtMs - first.startsAtMs < 30 * 60_000) next++;
    }
    const slot = entries.slice(i, next);
    i = next;
    if (first.presentation?.block !== 'weather' || first.startsAtMs <= now + weatherDeadlineMs || slot.some(entry => entry.showId === weatherShow.showId)) {
      result.push(...slot);
      continue;
    }
    const { season: _season, episode: _episode, playoutPlan: _plan, ...slotEntry } = first;
    const endsAtMs = slot.at(-1)!.endsAtMs, hour = DateTime.fromMillis(first.startsAtMs, { zone: 'Europe/Prague' }).hour;
    result.push({ ...slotEntry, ...weatherShow, mediaId: 'weather-planned', mediaPath: '', listingVisibility: 'public',
      episodeTitle: weatherEpisodeTitle(hour < 12 ? 'morning' : hour < 17 ? 'afternoon' : 'evening'),
      endsAtMs, durationMs: endsAtMs - first.startsAtMs, presentation: { profile: 'lkp', kind: 'programme', block: 'weather' } });
  }
  return result;
}

export function isPublicScheduleEntry(entry: ScheduleEntry): boolean {
  if (entry.showId === 'lkp-intermissions' && entry.listingVisibility === 'public') return true;
  if (entry.showId === 'lkp-weather') return true;
  if (entry.listingVisibility === 'hidden') return false;
  return !entry.showId.startsWith('lkp-');
}

// Internal continuity items remain in the authoritative schedule, but public
// listings extend the preceding programme across them instead of exposing a
// fake EPG/XLSX programme or leaving a hole in the timeline.
export function publicSchedule(entries: ScheduleEntry[], now = Date.now()): ScheduleEntry[] {
  const visible: ScheduleEntry[] = [];
  for (const entry of announceWeather(entries, now)) {
    if (isPublicScheduleEntry(entry)) {
      visible.push({ ...entry });
      continue;
    }
    const previous = visible.at(-1);
    if (previous && previous.endsAtMs === entry.startsAtMs) {
      previous.endsAtMs = entry.endsAtMs;
      previous.durationMs = previous.endsAtMs - previous.startsAtMs;
    }
  }
  return visible;
}
