import { DateTime } from 'luxon';
import { isCatalogueMovie } from '../../catalogue.js';
import type { CharacterId } from '../../characters/types.js';
import type { MediaItem, ScheduleEntry } from '../../types.js';
import { stableId } from '../../util.js';
import { intermissionShowId } from '../rotation.js';
import type { Announcement } from './announcements.js';
import { trailerFps } from './display.js';
import { trailerIntro, trailerTitle, trailerVoice, type TrailerLanguage } from './intros.js';
export type { TrailerLanguage } from './intros.js';

export const trailerRevision = 2;
export { trailerFps } from './display.js';
/** Title, one sentence about the show and the time need about ten seconds. */
export const minimumSlotMs = 9_000;
export const maximumSlotMs = 12_000;
export const minimumNoticeMs = 5 * 60_000;
const maximumNoticeMs = 3 * 3_600_000;
export const minimumTrailerSpacingMs = 30 * 60_000;
const idealNoticeMs = 30 * 60_000;
export const maximumTrailersPerDay = 4;
/** Length of a trailer that takes an advertisement's place; the approved masters are made for it. */
export const adTrailerMs = 10_048;
/** Advertisements of about 10, 15 and 20 s: what is left can be filled with whole idents. */
const replaceableAdMs = [[9_950, 10_500], [14_500, 15_500], [19_500, 20_500]] as const;
export const trailerDay = (ms: number, zone: string): string => DateTime.fromMillis(ms, { zone }).toISODate()!;
export interface TrailerSpec {
  id: string;
  showId: string;
  title: string;
  language: TrailerLanguage;
  presenter: CharacterId;
  time: string;
  frames: number;
  line: string;
  /** Where the spoken time begins in `line`. */
  timeAt: number;
  announcement?: Announcement;
}
/** Where a trailer can air: a whole intermission, or one advertisement of a break. */
export interface TrailerSlot {
  id: string;
  /** Index of the replaced advertisement in the entry's playout plan. */
  segment?: number;
  startsAtMs: number;
  endsAtMs: number;
  /** The length the trailer is made for. */
  durationMs: number;
  mediaPath: string;
  /** The break has no other advertisement, so it would hold the trailer alone. */
  onlyAd?: boolean;
}
export interface TrailerPlacement {
  slotId: string;
  segment?: number;
  slotStartMs: number;
  slotEndMs: number;
  slotMediaPath: string;
  targetId: string;
  targetStartMs: number;
  trailer: TrailerSpec;
}
export interface TrailerPlan {
  placements: TrailerPlacement[];
  unplaced: Array<{ showId: string; title: string; language?: TrailerLanguage; reason: string }>;
}

export function trailerTime(ms: number, zone: string): string {
  // Schedules drift by seconds. 7:59:58 is announced as 8:00, but 9:00:39 stays 9:00.
  return DateTime.fromMillis(ms + 15_000, { zone }).toFormat('HH:mm');
}

const announcementLines: Record<Announcement['kind'], Record<TrailerLanguage, (title: string) => string>> = {
  'new-show': {
    de: title => `Neu bei uns: ${title}!`, cs: title => `Nový pořad: ${title}!`,
    sk: title => `Nová relácia: ${title}!`,
  },
  'new-season': {
    de: title => `Neue Folgen von ${title}!`, cs: title => `Nové díly: ${title}!`,
    sk: title => `Nové časti: ${title}!`,
  },
};

export function trailerSpec(target: ScheduleEntry, slot: Pick<TrailerSlot, 'durationMs'>, zone: string,
  announcement?: Announcement): TrailerSpec | undefined {
  const voice = trailerVoice(target.showId, target.audioLanguage);
  if (!voice) return undefined;
  const { presenter, language } = voice;
  const title = trailerTitle(target.showId, target.showTitle, language);
  if (!title || title.length > 95) return undefined;
  const time = trailerTime(target.startsAtMs, zone);
  const frames = Math.ceil(slot.durationMs * trailerFps / 1_000);
  const hour = Number(time.slice(0, 2)), minute = time.slice(3);
  const when = {
    de: `Heute um ${hour} Uhr${minute === '00' ? '' : ` ${minute}`}`,
    cs: `Dnes ${[2, 3, 4, 12, 13, 14, 20, 21, 22, 23].includes(hour) ? 've' : 'v'} ${hour}:${minute}`,
    sk: `Dnes o ${hour}:${minute}`,
  }[language];
  const opening = announcement ? announcementLines[announcement.kind][language](title) : `${title}!`;
  const lead = [opening, trailerIntro(target.showId, language)].filter(Boolean).join(' ');
  const line = `${lead} ${when}.`;
  const season = announcement?.season === undefined ? [] : [announcement.season];
  return { id: stableId(trailerRevision, target.showId, title, language, presenter, time, frames, line, ...season),
    showId: target.showId, title, language, presenter, time, frames, line, timeAt: lead.length + 1, ...(announcement ? { announcement } : {}) };
}

export function trailerSlot(slot: ScheduleEntry): boolean {
  if (slot.showId !== intermissionShowId || slot.listingVisibility !== 'hidden' ||
      (slot.presentation && slot.presentation.profile !== 'lkp') ||
      slot.durationMs !== slot.endsAtMs - slot.startsAtMs ||
      slot.durationMs < minimumSlotMs || slot.durationMs > maximumSlotMs) return false;
  const plan = slot.playoutPlan;
  if (!plan) return true;
  const first = plan.segments[0];
  return plan.segments.length === 1 && first?.type === 'intermission' && !first.availability &&
    first.durationMs === slot.durationMs && first.mediaPath === slot.mediaPath &&
    plan.sourceDurationMs === slot.durationMs && !plan.assembly?.sources.length;
}

export function trailerSlots(entry: ScheduleEntry): TrailerSlot[] {
  if (trailerSlot(entry)) return [{ id: entry.id, startsAtMs: entry.startsAtMs, endsAtMs: entry.endsAtMs,
    durationMs: entry.durationMs, mediaPath: entry.mediaPath }];
  const segments = entry.playoutPlan?.segments;
  if (!segments || entry.presentation && (entry.presentation.profile !== 'lkp' || entry.presentation.block === 'christmas')) return [];
  const slots: TrailerSlot[] = [];
  let startsAtMs = entry.startsAtMs;
  segments.forEach((segment, index) => {
    // The last advertisement of a break, so the trailer follows the paid spots.
    if (segment.type === 'ad' && segments[index + 1]?.type !== 'ad' &&
        replaceableAdMs.some(([from, to]) => segment.durationMs >= from && segment.durationMs <= to)) {
      slots.push({ id: entry.id, segment: index, startsAtMs, endsAtMs: startsAtMs + segment.durationMs,
        durationMs: adTrailerMs, mediaPath: segment.mediaPath, onlyAd: segments[index - 1]?.type !== 'ad' });
    }
    startsAtMs += segment.durationMs;
  });
  return slots;
}

export function trailerTarget(entry: ScheduleEntry): boolean {
  return !entry.showId.startsWith('lkp-') && !entry.showId.startsWith('station-') && entry.listingVisibility !== 'hidden' &&
    (!entry.presentation || entry.presentation.profile === 'lkp' && entry.presentation.kind === 'programme');
}

export function matchesTrailerPlacement(entry: ScheduleEntry, target: ScheduleEntry, placement: TrailerPlacement, zone: string): boolean {
  const slot = trailerSlots(entry).find(candidate => candidate.segment === placement.segment);
  return Boolean(slot) && trailerTarget(target) && slot!.id === placement.slotId && slot!.startsAtMs === placement.slotStartMs &&
    slot!.endsAtMs === placement.slotEndMs && slot!.mediaPath === placement.slotMediaPath &&
    target.id === placement.targetId && target.startsAtMs === placement.targetStartMs &&
    target.startsAtMs >= slot!.endsAtMs + minimumNoticeMs && target.startsAtMs <= slot!.endsAtMs + maximumNoticeMs &&
    DateTime.fromMillis(target.startsAtMs, { zone }).hasSame(DateTime.fromMillis(slot!.startsAtMs, { zone }), 'day') &&
    trailerSpec(target, slot!, zone, placement.trailer.announcement)?.id === placement.trailer.id;
}

/**
 * Each day, assign intermissions and advertisements to regular shows, at most one per show and language.
 * An intermission is used before an advertisement, and a short advertisement before a long one.
 * The master can be reused on another date with the same civil time and length.
 * Reviewed masters are placed first, so a trailer still to be made never takes their break.
 * At most four air per day, at least a half hour apart.
 * New shows and seasons are placed first. Until the announcement is approved,
 * an approved ordinary trailer for the same show keeps airing.
 */
export function planTrailers(entries: readonly ScheduleEntry[], catalogue: readonly MediaItem[], zone: string,
  earliestMs: number, approved: ReadonlySet<string> = new Set(),
  announcements: ReadonlyMap<string, Announcement> = new Map(), taken: readonly TrailerPlacement[] = []): TrailerPlan {
  const series = new Map<string, MediaItem>();
  const sources = new Map<string, MediaItem>();
  for (const media of catalogue) {
    if (!media.enabled || isCatalogueMovie(media) || media.broadcast && !media.broadcast.profiles.includes('lkp')) continue;
    series.set(media.showId, media);
    sources.set(media.id, media);
  }
  const slots = entries.flatMap(trailerSlots).filter(slot => slot.startsAtMs >= earliestMs).sort((a, b) => a.endsAtMs - b.endsAtMs);
  // How much an option costs: nothing for an intermission, else the advertisement's length.
  const cost = new Map(slots.map(slot => [`${slot.id}:${slot.segment}`, slot.segment === undefined ? 0 :
    slot.endsAtMs - slot.startsAtMs + (slot.onlyAd ? 1 : 0)]));
  const costOf = (option: TrailerPlacement) => cost.get(`${option.slotId}:${option.segment}`)!;
  const programmes = new Map<string, ScheduleEntry[]>();
  for (const entry of entries) {
    const source = sources.get(entry.playoutPlan?.assembly?.sources[0]?.mediaId ?? entry.mediaId);
    if (entry.startsAtMs < earliestMs || !trailerTarget(entry) || source?.showId !== entry.showId) continue;
    const key = `${trailerDay(entry.startsAtMs, zone)}:${entry.showId}:${trailerVoice(entry.showId, entry.audioLanguage)?.language ?? ''}`;
    const group = programmes.get(key) ?? [];
    group.push(entry);
    programmes.set(key, group);
  }
  const optionsFor = (targets: readonly ScheduleEntry[], announce: boolean) => {
    const options: TrailerPlacement[] = [];
    for (const target of targets) {
      const announcement = announce ? announcements.get(target.id) : undefined;
      if (announce && !announcement) continue;
      for (const slot of slots) {
        if (slot.endsAtMs < target.startsAtMs - maximumNoticeMs) continue;
        if (slot.endsAtMs > target.startsAtMs - minimumNoticeMs) break;
        if (!DateTime.fromMillis(target.startsAtMs, { zone }).hasSame(DateTime.fromMillis(slot.startsAtMs, { zone }), 'day')) continue;
        const trailer = trailerSpec(target, slot, zone, announcement);
        if (!trailer) break;
        options.push({ slotId: slot.id, ...(slot.segment === undefined ? {} : { segment: slot.segment }), slotStartMs: slot.startsAtMs, slotEndMs: slot.endsAtMs, slotMediaPath: slot.mediaPath,
          targetId: target.id, targetStartMs: target.startsAtMs, trailer });
      }
    }
    return options.sort((a, b) => Number(approved.has(b.trailer.id)) - Number(approved.has(a.trailer.id)) ||
      costOf(a) - costOf(b) || b.trailer.frames - a.trailer.frames ||
      Math.abs(a.targetStartMs - a.slotEndMs - idealNoticeMs) - Math.abs(b.targetStartMs - b.slotEndMs - idealNoticeMs) ||
      a.slotStartMs - b.slotStartMs);
  };
  const groups = [...programmes.values()].map(group => {
    const news = optionsFor(group, true);
    return { entry: group[0]!, options: news.length ? news : optionsFor(group, false),
      fallback: news.length && !news.some(option => approved.has(option.trailer.id))
        ? optionsFor(group, false).filter(option => approved.has(option.trailer.id)) : [] };
  });
  // Trailers already aired or about to air count towards the day.
  const placements: TrailerPlacement[] = [...taken], unplaced: TrailerPlan['unplaced'] = [];
  const day = (option: TrailerPlacement) => trailerDay(option.slotStartMs, zone);
  const free = (option: TrailerPlacement) =>
    placements.every(existing => Math.abs(existing.slotStartMs - option.slotStartMs) >= minimumTrailerSpacingMs);
  const airs = (option: TrailerPlacement) => free(option) && (!approved.has(option.trailer.id) ||
    placements.filter(existing => approved.has(existing.trailer.id) && day(existing) === day(option)).length < maximumTrailersPerDay);
  const isNews = (options: TrailerPlacement[]) => Number(Boolean(options[0]?.trailer.announcement));
  const ready = (options: TrailerPlacement[]) => Number(options.some(option => approved.has(option.trailer.id)));
  // Spread the daily four over the shows that have had the fewest so far.
  const booked = new Map<string, number>();
  const count = (option: TrailerPlacement) => booked.set(option.trailer.showId, (booked.get(option.trailer.showId) ?? 0) + 1);
  taken.forEach(count);
  /** Groups with their chosen option first, if time order airs more approved trailers than the given order. */
  const fuller = (todays: typeof groups, today: string): typeof groups | undefined => {
    const room = maximumTrailersPerDay - placements.filter(existing => day(existing) === today).length;
    const open = todays.filter(({ entry }) => !taken.some(existing => day(existing) === today && existing.trailer.showId === entry.showId &&
      existing.trailer.language === trailerVoice(entry.showId, entry.audioLanguage)?.language));
    const usable = (group: typeof groups[number]) => [...group.options, ...group.fallback].filter(option => approved.has(option.trailer.id));
    const pick = (candidates: Array<{ group: typeof groups[number]; option: TrailerPlacement }>) => {
      const picked: typeof candidates = [];
      for (const candidate of candidates) {
        if (picked.length >= room) break;
        if (free(candidate.option) && picked.every(other => other.group !== candidate.group &&
            Math.abs(other.option.slotStartMs - candidate.option.slotStartMs) >= minimumTrailerSpacingMs)) picked.push(candidate);
      }
      return picked;
    };
    const preferred = pick(open.flatMap(group => usable(group).map(option => ({ group, option }))));
    const earliest = pick(open.flatMap(group => usable(group).map(option => ({ group, option })))
      .sort((a, b) => a.option.slotStartMs - b.option.slotStartMs));
    if (earliest.length <= preferred.length) return undefined;
    const first = earliest.map(({ group, option }) => ({ ...group, options: [option], fallback: [] }));
    return [...first, ...todays.filter(group => !earliest.some(candidate => candidate.group === group))];
  };
  const days = [...new Set(groups.map(group => trailerDay(group.entry.startsAtMs, zone)))].sort();
  const missed = new Map<string, TrailerPlan['unplaced'][number]>(), placed = new Set<string>();
  for (const today of days) {
    const todays = groups.filter(group => trailerDay(group.entry.startsAtMs, zone) === today);
    todays.sort((a, b) => ready([...b.options, ...b.fallback]) - ready([...a.options, ...a.fallback]) ||
      isNews(b.options) - isNews(a.options) ||
      (booked.get(a.entry.showId) ?? 0) - (booked.get(b.entry.showId) ?? 0) || a.options.length - b.options.length ||
      a.entry.startsAtMs - b.entry.startsAtMs || a.entry.showId.localeCompare(b.entry.showId));
    // Filling the day comes before variety: should the order above let one trailer
    // block two others, take the approved ones in time order instead.
    const order = fuller(todays, today) ?? todays;
    const trailedToday = ({ entry }: typeof order[number]) => taken.some(existing => day(existing) === today &&
      existing.trailer.showId === entry.showId && existing.trailer.language === trailerVoice(entry.showId, entry.audioLanguage)?.language);
    // Finished trailers take their breaks before any still to be made can block one.
    const finished = new Map<typeof order[number], { ordinary?: TrailerPlacement; chosen?: TrailerPlacement }>();
    for (const group of order) {
      if (trailedToday(group)) continue;
      const ordinary = group.fallback.find(airs);
      if (ordinary) { placements.push(ordinary); count(ordinary); }
      const chosen = group.options.find(option => approved.has(option.trailer.id) && airs(option));
      if (chosen) { placements.push(chosen); count(chosen); }
      finished.set(group, { ...(ordinary ? { ordinary } : {}), ...(chosen ? { chosen } : {}) });
    }
    for (const group of order) {
      const { entry, options } = group;
      const language = trailerVoice(entry.showId, entry.audioLanguage)?.language;
      const key = `${entry.showId}:${language ?? ''}`;
      if (trailedToday(group)) {
        placed.add(key);
        continue;
      }
      const { ordinary, chosen: ready } = finished.get(group) ?? {};
      const chosen = ready ?? options.find(option => !approved.has(option.trailer.id) && airs(option));
      if (chosen && !ready) placements.push(chosen);
      if (chosen || ordinary) placed.add(key);
      else missed.set(key, { showId: entry.showId, title: entry.showTitle, ...(language ? { language } : {}),
        reason: !language ? 'No established trailer voice for the scheduled language' : 'No suitable same-day intermission slot' });
    }
  }
  unplaced.push(...[...missed].filter(([key]) => !placed.has(key)).map(([, value]) => value));
  const scheduled = new Set([...programmes.values()].map(group => group[0]!.showId));
  for (const [showId, media] of series) {
    if (!scheduled.has(showId)) unplaced.push({ showId, title: media.showTitle, reason: 'No eligible LKP airing in the schedule window' });
  }
  return { placements: placements.filter(placement => !taken.includes(placement)).sort((a, b) => a.slotStartMs - b.slotStartMs), unplaced };
}
