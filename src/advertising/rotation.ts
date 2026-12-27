import { DateTime } from 'luxon';
import type { AdBumper } from '../editorial.js';
import type { ScheduleEntry } from '../types.js';

const cast = ['knurpsi', 'sisi', 'schalinka', 'haluschka'];

// Rotate the opening presenter with the local date. Count breaks, not spots,
// programme rows or scheduling attempts. Manifest order never determines airtime.
export function bumperFor(available: AdBumper[], date: string, ordinal: number) {
  const pool = cast.flatMap(name => available.find(b => b.character === name) ?? []);
  if (!pool.length) return undefined;
  const day = Date.parse(date) / 86_400_000;
  return pool[(day + ordinal) % pool.length];
}

// Previously committed assemblies all named the first file alphabetically.
// Rebind only an equal-length WERBUNG introduction, keeping the programme,
// spots, boundaries and stored plan intact, including on prefetch and restart.
export function presentedBreaks(entry: ScheduleEntry, zone: string, available: () => AdBumper[],
  history: (from: number, to: number) => ScheduleEntry[]): ScheduleEntry {
  const plan = entry.playoutPlan;
  if (!plan?.assembly || plan.assembly.slot === 'recovery' || !plan.segments.some(s => s.type === 'ad-ident')) return entry;
  const pool = available();
  if (!pool.length) return entry;
  const day = DateTime.fromMillis(entry.startsAtMs, { zone }).startOf('day');
  let ordinal = 0;
  for (const row of history(day.toMillis(), entry.startsAtMs)) {
    if (row.startsAtMs < day.toMillis() || !row.playoutPlan?.assembly) continue;
    for (const s of row.playoutPlan.segments) if (s.type === 'ad-ident') ordinal++;
  }
  const segments = plan.segments.map(s => {
    if (s.type !== 'ad-ident') return s;
    const requested = bumperFor(pool, day.toISODate()!, ordinal++);
    // Different lengths can only rotate among an exact-duration subset.
    const bumper = requested?.durationMs === s.durationMs ? requested :
      bumperFor(pool.filter(b => b.durationMs === s.durationMs), day.toISODate()!, ordinal - 1);
    return bumper ? { ...s, character: bumper.character, mediaPath: bumper.mediaPath } : s;
  });
  const first = segments[0]!;
  return { ...entry, mediaPath: first.type === 'ad-ident' ? first.mediaPath : entry.mediaPath, playoutPlan: { ...plan, segments } };
}
