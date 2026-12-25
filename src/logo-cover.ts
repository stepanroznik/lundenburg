import type { AppConfig, MediaItem, ScheduleEntry } from './types.js';

// Opaque bounds in the padded 1920x1080 output, not the unscaled source.
// ČT1 and iVysílání occur within the same series. Allow the full wordmark.
const plates = {
  ct: [136, 44, 280, 88],
  ndr: [70, 24, 144, 116],
  orf: [50, 34, 136, 88],
  orfOn: [50, 34, 188, 88],
  orfHd: [44, 34, 248, 102],
  swr: [124, 48, 192, 90],
  sat: [78, 60, 162, 100],
} as const;
type Plate = keyof typeof plates;

// Some ORF copies have clean masters. Explicit catalogue IDs take precedence
// over show defaults. These IDs survive catalogue refresh and media conform.
const overrides = new Map<string, Plate | null>([
  ['225f1e9815916184b8d7bae7', null],
  ['233529c383ebbee1457774e4', null],
  ['329c62a50bb762cddcbf2389', null],
  ['6d8459ab4539571eb6796226', null],
  ['807c14e91b70007018a374f9', null],
  ['a7f3eb27d3c2fb64f1b4701b', null],
  ['c8355d6e33ca61033569c844', null],
  ['d63fd3ba2d2bf25802be5923', null],
  ['e8b6709f02e63c9d416c689d', null],
  ['f3686498b0aff1712755b98a', null],
  ['f51adb8be4405ddcd4f005c1', null],
  ['474b74ec5f1aaac9ebafaf3e', 'orfHd'],
  ['b5c58b343050519b65cc9175', 'orfHd'],
  ['8749c762afa31e94788bcd39', 'orfOn'],
]);

export function sourcePlate(entry: ScheduleEntry, media?: MediaItem): Plate | undefined {
  const id = media?.id ?? entry.mediaId;
  if (overrides.has(id)) return overrides.get(id) ?? undefined;
  const show = media?.showId ?? entry.showId;
  const acquisition = media?.technical.acquisition as { source?: string; broadcaster?: string } | undefined;
  const source = acquisition?.source;
  const broadcaster = typeof acquisition?.broadcaster === 'string' ? acquisition.broadcaster.trim().toLowerCase() : undefined;
  if (source === 'ct' || broadcaster === 'čt') return 'ct';
  if (!source && ['bob-a-bobek', 'byl-jednou-jeden-zivot', 'rakosnicek'].includes(show)) return 'ct';
  if (source && source !== 'mediathek') return undefined;
  // KiKA distributes both clean programmes and NDR-branded Sesamstraße.
  if (show === 'sesamstrasse' || broadcaster === 'ndr') return 'ndr';
  if (show === 'servus-kasperl') return 'orfOn';
  if (show === 'tolle-tiere') return 'orf';
  if (broadcaster === '3sat') return 'sat';
  if (broadcaster === 'swr' || (show === 'unsere-heimat' && broadcaster === 'ard')) return 'swr';
  return undefined;
}

export function coverBounds(plate: Plate, video: AppConfig['video']) {
  const [x, y, w, h] = plates[plate];
  // Round outward to chroma boundaries, even for scaled previews.
  const left = 2 * Math.floor(x * video.width / 3840);
  const top = 2 * Math.floor(y * video.height / 2160);
  return { left, top, width: 2 * Math.ceil((x + w) * video.width / 3840) - left,
    height: 2 * Math.ceil((y + h) * video.height / 2160) - top };
}
