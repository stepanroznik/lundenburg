import fs from 'node:fs';
import path from 'node:path';
import { loadWeatherConfig, type WeatherConfig } from '../../weather/config.js';
import { cacheHash, speechParameters, speechRoot, type SpeechAtom } from '../../weather/speech.js';
import type { AppConfig } from '../../types.js';
import type { planBooking } from './booking.js';
import { maximumTrailersPerDay, trailerDay, type TrailerSpec } from './plan.js';
import { trailerRoot, writeJsonAtomic } from './publication.js';
import { trailerSpeechAtoms } from './speech.js';

/** Characters of new narration the trailers may buy, so the weather report never runs short. */
export const recordingLimits = { day: 120, month: 2_000 } as const;
const dayMs = 24 * 3_600_000;
/** Today and the two days after: further ahead the timetable may still change. */
const daysAhead = 3;

const recorded = (atom: SpeechAtom, weather: WeatherConfig): boolean => {
  const directory = path.join(speechRoot, cacheHash(speechParameters(atom, weather)));
  return fs.existsSync(path.join(directory, 'asset.json')) && fs.existsSync(path.join(directory, 'speech.wav'));
};

/** A reviewed clip of the show is saved, so a new time needs no new shot selection. */
export const hasClip = (config: AppConfig, showId: string): boolean =>
  fs.existsSync(path.join(trailerRoot(config), 'footage', `${showId}.mp4`));

interface Recording { at: number; characters: number }
const ledger = (config: AppConfig) => path.join(trailerRoot(config), 'recordings.json');
function readLedger(config: AppConfig): Recording[] {
  // A broken ledger must stop new spending, so only a missing one counts as empty.
  if (!fs.existsSync(ledger(config))) return [];
  return JSON.parse(fs.readFileSync(ledger(config), 'utf8')) as Recording[];
}

export function withinLimits(records: readonly Recording[], characters: number, now: number): boolean {
  const since = (ms: number) => records.filter(record => record.at > now - ms).reduce((sum, record) => sum + record.characters, 0);
  return since(dayMs) + characters <= recordingLimits.day && since(30 * dayMs) + characters <= recordingLimits.month;
}

export interface Production {
  trailer: TrailerSpec;
  /** New characters to record; zero when both recordings exist. */
  characters: number;
}

/**
 * Trailers worth making now: only the time may be new. The show's sentence and
 * its clip must already exist from a reviewed trailer. Days with the fewest
 * trailers come first, and none gets more than the day's maximum.
 */
export function productionQueue(config: AppConfig, booking: Pick<ReturnType<typeof planBooking>, 'plan' | 'approvals' | 'taken'>,
  now: number, weather: WeatherConfig = loadWeatherConfig()): Production[] {
  const zone = config.channel.timezone;
  const days = Array.from({ length: daysAhead }, (_, offset) => trailerDay(now + offset * dayMs, zone));
  const ready = new Map(days.map(day => [day, booking.taken.filter(placement => trailerDay(placement.slotStartMs, zone) === day).length]));
  const candidates = new Map<string, Array<Production & { startsAtMs: number }>>(days.map(day => [day, []]));
  for (const { trailer, slotStartMs } of booking.plan.placements) {
    const day = trailerDay(slotStartMs, zone);
    if (!ready.has(day)) continue;
    if (booking.approvals.has(trailer.id)) { ready.set(day, ready.get(day)! + 1); continue; }
    if (trailer.announcement || !hasClip(config, trailer.showId)) continue;
    const [lead, time] = trailerSpeechAtoms(trailer);
    if (!recorded(lead, weather)) continue;
    candidates.get(day)!.push({ trailer, characters: recorded(time, weather) ? 0 : time.text.length, startsAtMs: slotStartMs });
  }
  const wanted = days.map(day => ({ day, items: candidates.get(day)!
    .sort((a, b) => a.characters - b.characters || a.startsAtMs - b.startsAtMs)
    .slice(0, Math.max(0, maximumTrailersPerDay - ready.get(day)!)) }));
  // One per day in turn, the emptiest day first.
  const queue: Production[] = [], seen = new Set<string>();
  for (let round = 0; wanted.some(({ items }) => items.length > round); round++) {
    for (const { items } of [...wanted].sort((a, b) => ready.get(a.day)! - ready.get(b.day)!)) {
      const item = items[round];
      if (!item || seen.has(item.trailer.id)) continue;
      seen.add(item.trailer.id);
      queue.push({ trailer: item.trailer, characters: item.characters });
    }
  }
  return queue;
}

/**
 * Record, render and approve up to `limit` trailers without review, within the
 * recording limits. A failed one is skipped and tried again by a later run.
 */
export async function produceTrailers(config: AppConfig, queue: readonly Production[], limit: number,
  make: (trailer: TrailerSpec, audio: 'cache' | 'tts') => Promise<void>,
  weather: WeatherConfig = loadWeatherConfig(), now = Date.now()): Promise<{ made: string[]; failed: Array<{ id: string; reason: string }> }> {
  const records = readLedger(config), made: string[] = [], failed: Array<{ id: string; reason: string }> = [];
  for (const { trailer } of queue) {
    if (made.length + failed.length >= limit) break;
    const time = trailerSpeechAtoms(trailer)[1];
    // Checked again here: an earlier trailer may have recorded the same time.
    const buys = !recorded(time, weather);
    if (buys && !withinLimits(records, time.text.length, now)) continue;
    if (buys) {
      // Counted before the request, so that no failure can repeat it unnoticed.
      records.push({ at: now, characters: time.text.length });
      writeJsonAtomic(ledger(config), records.filter(record => record.at > now - 30 * dayMs));
    }
    try { await make(trailer, buys ? 'tts' : 'cache'); made.push(trailer.id); }
    catch (error) { failed.push({ id: trailer.id, reason: error instanceof Error ? error.message : String(error) }); }
  }
  return { made, failed };
}
