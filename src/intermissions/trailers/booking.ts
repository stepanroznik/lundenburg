import fs from 'node:fs';
import path from 'node:path';
import { DateTime } from 'luxon';
import type { LkpDatabase } from '../../database.js';
import { assertMediaStorage } from '../../media-storage.js';
import type { AppConfig } from '../../types.js';
import { acquireWeatherLock } from '../../weather/lock.js';
import { findAnnouncements, readSeen } from './announcements.js';
import { planTrailers, trailerDay } from './plan.js';
import { bookedTrailerTimes, publishTrailers, readApprovals, takenPlacements, trailerLookaheadGuardMs, trailerRoot, writeJsonAtomic } from './publication.js';

export const minimumTrailersPerDay = 2;
type ScheduleReader = Pick<LkpDatabase, 'currentAt' | 'listSchedule' | 'listMedia'>;

export function planBooking(db: ScheduleReader, config: AppConfig, days = 7, now = Date.now(),
  only: (showId: string) => boolean = () => true) {
  const soon = now + trailerLookaheadGuardMs;
  const end = DateTime.fromMillis(now, { zone: config.channel.timezone }).plus({ days }).toMillis();
  const catalogue = db.listMedia().filter(media => only(media.showId));
  const approvals = readApprovals(config);
  const entries = db.listSchedule(soon, end);
  const seenFile = path.join(trailerRoot(config), 'seen.json');
  // Disabled media count as known, so re-enabling a show does not announce it.
  const { seen, announcements } = findAnnouncements(readSeen(seenFile), entries, db.listMedia(false), now);
  const taken = takenPlacements(config, db, now);
  const plan = planTrailers(entries, catalogue, config.channel.timezone, soon, new Set(approvals.keys()), announcements, taken);
  return { plan, catalogue, approvals, seen, seenFile, taken };
}

/**
 * Part of every schedule generation: book approved trailers into the new
 * timetable and name the coming days that have too few. A failure here must not
 * undo or fail the schedule; the trailer timer tries again.
 */
export function bookTrailers(db: ScheduleReader, config: AppConfig, now = Date.now()): void {
  if (!config.intermissions?.enabled) return;
  try {
    assertMediaStorage(config);
    const root = trailerRoot(config);
    fs.mkdirSync(root, { recursive: true });
    const unlock = acquireWeatherLock(path.join(root, '.lock'));
    try {
      const { plan, seen, seenFile } = planBooking(db, config, 7, now);
      writeJsonAtomic(seenFile, seen);
      publishTrailers(config, db, plan, now);
    } finally { unlock(); }
    const zone = config.channel.timezone, booked = bookedTrailerTimes(config, db, now);
    const short = [1, 2, 3, 4, 5, 6].map(offset => trailerDay(DateTime.fromMillis(now, { zone }).plus({ days: offset }).toMillis(), zone))
      .filter(day => booked.filter(time => trailerDay(time.fromMs, zone) === day).length < minimumTrailersPerDay);
    if (short.length) console.warn(`Fewer than ${minimumTrailersPerDay} trailers can air on: ${short.join(', ')}`);
  } catch (error) {
    console.warn(`Trailers were not booked: ${error instanceof Error ? error.message : String(error)}`);
  }
}
