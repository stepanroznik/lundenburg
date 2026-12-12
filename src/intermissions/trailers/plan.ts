import { DateTime } from 'luxon';
import { isCatalogueMovie } from '../../catalogue.js';
import type { CharacterId } from '../../characters/types.js';
import type { MediaItem, ScheduleEntry } from '../../types.js';
import { normalizeLanguage, stableId } from '../../util.js';
import { intermissionShowId } from '../rotation.js';
import { trailerFps } from './display.js';

export const trailerRevision = 1;
export { trailerFps } from './display.js';
export const minimumSlotMs = 4_500;
export const maximumSlotMs = 12_000;
export const minimumNoticeMs = 5 * 60_000;
const maximumNoticeMs = 3 * 3_600_000;
export const minimumTrailerSpacingMs = 30 * 60_000;
const idealNoticeMs = 30 * 60_000;
const presenters = { de: 'knurpsi', cs: 'schalinka', sk: 'haluschka', en: 'sisi' } as const satisfies Record<string, CharacterId>;
export type TrailerLanguage = keyof typeof presenters;
export interface TrailerSpec {
  id: string;
  showId: string;
  title: string;
  language: TrailerLanguage;
  presenter: CharacterId;
  time: string;
  frames: number;
  line: string;
}
export interface TrailerPlacement {
  slotId: string;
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

export function trailerLanguage(language?: string): TrailerLanguage | undefined {
  if (language === 'zxx' || language === 'neutral') return 'de';
  const code = normalizeLanguage(language);
  return code && Object.hasOwn(presenters, code) ? code as TrailerLanguage : undefined;
}

export function trailerTime(ms: number, zone: string): string {
  return DateTime.fromMillis(ms, { zone }).toFormat('HH:mm');
}

export function trailerSpec(target: ScheduleEntry, slot: ScheduleEntry, zone: string): TrailerSpec | undefined {
  const language = trailerLanguage(target.audioLanguage);
  const title = target.showTitle.replace(/\s+/gu, ' ').trim();
  if (!language || !title || title.length > 95) return undefined;
  const time = trailerTime(target.startsAtMs, zone);
  const frames = Math.ceil(slot.durationMs * trailerFps / 1_000);
  const hour = Number(time.slice(0, 2)), minute = time.slice(3);
  const when = {
    de: `Heute um ${hour} Uhr${minute === '00' ? '' : ` ${minute}`}`,
    cs: `Dnes v ${time}`,
    sk: `Dnes o ${time}`,
    en: `Today at ${hour % 12 || 12}${minute === '00' ? '' : `:${minute}`} ${hour < 12 ? 'AM' : 'PM'}`,
  }[language];
  const presenter = language === 'de' && Number.parseInt(stableId(target.showId).slice(0, 2), 16) % 2 ? 'sisi' : presenters[language];
  const line = `${title}! ${when}.`;
  return { id: stableId(trailerRevision, target.showId, title, language, presenter, time, frames, line),
    showId: target.showId, title, language, presenter, time, frames, line };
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

export function trailerTarget(entry: ScheduleEntry): boolean {
  return !entry.showId.startsWith('lkp-') && !entry.showId.startsWith('station-') && entry.listingVisibility !== 'hidden' &&
    (!entry.presentation || entry.presentation.profile === 'lkp' && entry.presentation.kind === 'programme');
}

export function matchesTrailerPlacement(slot: ScheduleEntry, target: ScheduleEntry, placement: TrailerPlacement, zone: string): boolean {
  return trailerSlot(slot) && trailerTarget(target) && slot.id === placement.slotId && slot.startsAtMs === placement.slotStartMs &&
    slot.endsAtMs === placement.slotEndMs && slot.mediaPath === placement.slotMediaPath &&
    target.id === placement.targetId && target.startsAtMs === placement.targetStartMs &&
    target.startsAtMs >= slot.endsAtMs + minimumNoticeMs && target.startsAtMs <= slot.endsAtMs + maximumNoticeMs &&
    DateTime.fromMillis(target.startsAtMs, { zone }).hasSame(DateTime.fromMillis(slot.startsAtMs, { zone }), 'day') &&
    trailerSpec(target, slot, zone)?.id === placement.trailer.id;
}

/**
 * Assign an existing whole intermission to each regular show/language where possible.
 * The master can be reused on another date with the same civil time and length.
 * Prefer reviewed masters and reserve at least a half hour between trailers.
 */
export function planTrailers(entries: readonly ScheduleEntry[], catalogue: readonly MediaItem[], zone: string,
  earliestMs: number, approved: ReadonlySet<string> = new Set()): TrailerPlan {
  const series = new Map<string, MediaItem>();
  const sources = new Map<string, MediaItem>();
  for (const media of catalogue) {
    if (!media.enabled || isCatalogueMovie(media) || media.broadcast && !media.broadcast.profiles.includes('lkp')) continue;
    series.set(media.showId, media);
    sources.set(media.id, media);
  }
  const slots = entries.filter(entry => entry.startsAtMs >= earliestMs && trailerSlot(entry)).sort((a, b) => a.endsAtMs - b.endsAtMs);
  const programmes = new Map<string, ScheduleEntry[]>();
  for (const entry of entries) {
    const source = sources.get(entry.playoutPlan?.assembly?.sources[0]?.mediaId ?? entry.mediaId);
    if (entry.startsAtMs < earliestMs || !trailerTarget(entry) || source?.showId !== entry.showId) continue;
    const key = `${entry.showId}:${trailerLanguage(entry.audioLanguage) ?? ''}`;
    const group = programmes.get(key) ?? [];
    group.push(entry);
    programmes.set(key, group);
  }
  const groups = [...programmes.values()].map(group => {
    const options: TrailerPlacement[] = [];
    for (const target of group) {
      for (const slot of slots) {
        if (slot.endsAtMs < target.startsAtMs - maximumNoticeMs) continue;
        if (slot.endsAtMs > target.startsAtMs - minimumNoticeMs) break;
        if (!DateTime.fromMillis(target.startsAtMs, { zone }).hasSame(DateTime.fromMillis(slot.startsAtMs, { zone }), 'day')) continue;
        const trailer = trailerSpec(target, slot, zone);
        if (!trailer) break;
        options.push({ slotId: slot.id, slotStartMs: slot.startsAtMs, slotEndMs: slot.endsAtMs, slotMediaPath: slot.mediaPath,
          targetId: target.id, targetStartMs: target.startsAtMs, trailer });
      }
    }
    return { entry: group[0]!, options };
  });
  const placements: TrailerPlacement[] = [], unplaced: TrailerPlan['unplaced'] = [];
  groups.sort((a, b) => a.options.length - b.options.length || a.entry.startsAtMs - b.entry.startsAtMs || a.entry.showId.localeCompare(b.entry.showId));
  for (const { entry, options } of groups) {
    const language = trailerLanguage(entry.audioLanguage);
    options.sort((a, b) => Number(approved.has(b.trailer.id)) - Number(approved.has(a.trailer.id)) ||
      b.trailer.frames - a.trailer.frames ||
      Math.abs(a.targetStartMs - a.slotEndMs - idealNoticeMs) - Math.abs(b.targetStartMs - b.slotEndMs - idealNoticeMs) ||
      a.slotStartMs - b.slotStartMs);
    const chosen = options.find(option => placements.every(existing => Math.abs(existing.slotStartMs - option.slotStartMs) >= minimumTrailerSpacingMs));
    if (chosen) placements.push(chosen);
    else unplaced.push({ showId: entry.showId, title: entry.showTitle, ...(language ? { language } : {}),
      reason: !language ? 'No established trailer voice for the scheduled language' : 'No suitable same-day intermission slot' });
  }
  const scheduled = new Set([...programmes.values()].map(group => group[0]!.showId));
  for (const [showId, media] of series) {
    if (!scheduled.has(showId)) unplaced.push({ showId, title: media.showTitle, reason: 'No eligible LKP airing in the schedule window' });
  }
  return { placements: placements.sort((a, b) => a.slotStartMs - b.slotStartMs), unplaced };
}
