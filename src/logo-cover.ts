import type { AppConfig, MediaItem, ScheduleEntry } from './types.js';

// Measurements in the padded 1920×1080 picture. Use a little clean
// margin for delogo's boundary samples. Treat separate marks independently
// to retain the picture between them. The optional fifth value biases sampling vertically.
type Region = [x: number, y: number, w: number, h: number, horizontalDistance?: number];
type Mark = { centre: [number, number]; regions: Region[] };
const marks = {
  ct: { centre: [298, 86], regions: [[146, 54, 86, 62, 24], [236, 64, 170, 44]] },
  ctLower: { centre: [266, 98], regions: [[146, 66, 86, 62], [236, 76, 170, 44]] },
  ctPillar: { centre: [320, 86], regions: [[146, 54, 86, 62, 24], [236, 64, 170, 44, 4]] },
  ctOne: { centre: [208, 86], regions: [[146, 54, 90, 62, 24], [238, 56, 36, 54, 8]] },
  ctOneLower: { centre: [208, 98], regions: [[146, 66, 86, 62, 24], [236, 66, 36, 62, 8]] },
  ndr: { centre: [140, 90], regions: [[120, 32, 14, 102], [88, 68, 108, 50]] },
  orf: { centre: [118, 76], regions: [[64, 50, 106, 52]] },
  orfOn: { centre: [142, 76], regions: [[62, 50, 104, 50], [168, 58, 52, 34]] },
  orfHd: { centre: [170, 86], regions: [[54, 46, 238, 78]] },
  swr: { centre: [218, 94], regions: [[138, 66, 162, 58, 6]] },
  sat: { centre: [156, 108], regions: [[94, 74, 70, 72], [164, 74, 58, 36]] },
} satisfies Record<string, Mark>;
type SourceMark = keyof typeof marks;

// Catalogue IDs survive refresh and conform. ČT1 and the longer iVysílání
// mark occur in the same series. Some ORF recordings are clean.
const overrides = new Map<string, SourceMark | null>([
  ['1e716e850673ad7fb20aa750', 'ctOne'],
  ['208ba43d03aa2c2facd13f68', 'ctOne'],
  ['29173a299eeb05f3c2bbdfd8', 'ctOne'],
  ['398354dd391a84d319fe4ebe', 'ctOne'],
  ['3a6e0f5a7d9df26c247b18f2', 'ctOne'],
  ['918e21f2096e77649b2f3bfc', 'ctOne'],
  ['9b01b7305486a35deecd3a36', 'ctOne'],
  ['9eb2e59da5ce735febd1ca1a', 'ctOne'],
  ['efe72d7874737dd58a254838', 'ctOne'],
  ['285f39b9620bf24040df9170', 'ctOneLower'],
  ['296992f3ea0baf8bebb8b3b8', 'ctOneLower'],
  ['4497849aa5e8a6925192baef', 'ctOneLower'],
  ['67cacfdbc9d9aaec7c70bf45', 'ctOneLower'],
  ['883a94863a854290a228c73c', 'ctOneLower'],
  ['c1dddc2c10bd51a9c18da1b2', 'ctOneLower'],
  ['ec81da95214dbfe657c6f35e', 'ctOneLower'],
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

export function sourceMark(entry: ScheduleEntry, media?: MediaItem): SourceMark | undefined {
  const id = media?.id ?? entry.mediaId;
  if (overrides.has(id)) return overrides.get(id) ?? undefined;
  const show = media?.showId ?? entry.showId;
  const acquisition = media?.technical.acquisition as { source?: string; broadcaster?: string } | undefined;
  const source = acquisition?.source;
  const broadcaster = typeof acquisition?.broadcaster === 'string' ? acquisition.broadcaster.trim().toLowerCase() : undefined;
  if (source === 'ct' || broadcaster === 'čt' ||
      (!source && ['bob-a-bobek', 'byl-jednou-jeden-zivot', 'rakosnicek'].includes(show))) {
    if (show === 'rakosnicek') return 'ctPillar';
    if (show === 'byl-jednou-jeden-zivot') return 'ctLower';
    return 'ct';
  }
  if (source && source !== 'mediathek') return undefined;
  // KiKA distributes both clean programmes and NDR-branded Sesamstraße.
  if (show === 'sesamstrasse' || broadcaster === 'ndr') return 'ndr';
  if (show === 'servus-kasperl') return 'orfOn';
  if (show === 'tolle-tiere') return 'orf';
  if (broadcaster === '3sat') return 'sat';
  if (broadcaster === 'swr' || (show === 'unsere-heimat' && broadcaster === 'ard')) return 'swr';
  return undefined;
}

export function logoTreatment(mark: SourceMark, video: Pick<AppConfig['video'], 'width' | 'height'>,
  logo: { width: number; height: number }) {
  const { centre: [cx, cy], regions }: Mark = marks[mark];
  const sx = video.width / 1920, sy = video.height / 1080;
  const down = (value: number) => 2 * Math.floor(value / 2);
  const up = (value: number) => 2 * Math.ceil(value / 2);
  const filters = regions.map(([x, y, w, h, bias]) => {
    const left = Math.max(2, down(x * sx)), top = Math.max(2, down(y * sy));
    const width = Math.max(2, up((x + w) * sx) - left), height = Math.max(2, up((y + h) * sy) - top);
    const repair = `delogo=x=${left}:y=${top}:w=${width}:h=${height}`;
    // delogo weights distances by pixel aspect. Prefer the pixels above
    // and below a pillarbox edge to avoid dragging colour into black bars.
    // No resampling takes place. Restore square pixels before compositing.
    return bias ? `setsar=${bias},${repair},setsar=1` : repair;
  });
  // Long marks can leave vertical streaks. Soften only that crop, with a
  // feathered single-frame matte. Keep pillarbox boundaries untouched.
  const wide = regions.find(([, , w]) => w >= 160);
  if (wide && video.width >= 640 && video.height >= 360) {
    const [x, y, w, h] = wide;
    const px = up(16 * sx), py = up(16 * sy);
    const left = down(x * sx) - px, top = down(y * sy) - py;
    const width = up(w * sx) + 2 * px, height = up(h * sy) + 2 * py;
    const sigma = Math.max(2, Math.round(6 * sy));
    filters.push(`split[scene][patch];[patch]crop=${width}:${height}:${left}:${top},gblur=sigma=${sigma + 2}:steps=3[soft];` +
      `color=white:s=${width-2*px+4}x${height-2*py+4},trim=end_frame=1,format=gray,` +
      `pad=${width}:${height}:${px-2}:${py-2}:color=black,` +
      `gblur=sigma=${sigma}:steps=3[feather];[soft][feather]alphamerge[repair];[scene][repair]overlay=${left}:${top}`);
  }
  return {
    filters: filters.join(','),
    left: Math.max(0, down(cx * sx - logo.width / 2)),
    top: Math.max(0, down(cy * sy - logo.height / 2)),
  };
}
