import type { AppConfig, MediaItem, ScheduleEntry } from './types.js';

// Measurements in the padded 1920×1080 picture. Use a little clean
// margin for delogo's boundary samples. Treat separate marks independently
// to retain the picture between them. The optional fifth value biases sampling vertically.
type Region = [x: number, y: number, w: number, h: number, horizontalDistance?: number];
// `bar` is where the picture starts in files of this mark that carry their own
// black bars, measured on the masters.
type Mark = { centre: [number, number]; regions: Region[]; bar?: number };
const marks = {
  ct: { centre: [298, 86], bar: 220, regions: [[146, 54, 86, 62, 24], [236, 64, 170, 44]] },
  ctLower: { centre: [266, 98], bar: 60, regions: [[146, 66, 86, 62], [236, 76, 170, 44]] },
  ctPillar: { centre: [320, 86], bar: 260, regions: [[146, 54, 86, 62, 24], [236, 64, 170, 44, 4]] },
  ctOne: { centre: [208, 86], bar: 220, regions: [[146, 54, 90, 62, 24], [238, 56, 36, 54, 8]] },
  ctOneLower: { centre: [208, 98], bar: 220, regions: [[146, 66, 86, 62, 24], [236, 66, 36, 62, 8]] },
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

// The ribbon of the L as thick strokes, in the 1010x1124 units of the logo
// artwork: the tail, the upper loop, the stem and the foot.
const ribbon: [number, number, number, number, number][] = [
  [200, 165, 420, 330, 90], [420, 390, 690, 390, 95], [690, 390, 830, 240, 105], [830, 240, 720, 110, 105],
  [720, 110, 540, 220, 105], [540, 220, 420, 500, 105], [420, 500, 420, 690, 100], [270, 790, 120, 890, 110],
  [120, 890, 280, 1010, 110], [270, 790, 520, 870, 110], [520, 870, 760, 950, 105], [760, 950, 910, 910, 95],
];
// Sizes in 1920x1080 pixels: spread around the ribbon and the source mark, and
// the softness of the matte's edge and of the picture inside it.
const ribbonSpread = 7, markSpread = 6, edgeSigma = 8, pictureSigma = 8;
// Single episodes with their own bars, by catalogue ID.
const episodeBars = new Map([
  ['3deb8e2192b76bb29128dff1', 256], ['fd724c03bb120c72e5fa982c', 256],
  ['a5027c80f63a0cde316a3298', 256], ['ba3581a385dfb63c5d72ffd9', 260],
]);

// A narrower file is pillarboxed by playout, so its own dimensions give the edge
// (matching the scale and pad). Otherwise use the bar measured for the episode or mark.
function pictureEdge(mark: SourceMark, video: Pick<AppConfig['video'], 'width' | 'height'>, media?: MediaItem): number {
  const streams = media?.technical.streams as { codec_type?: string; width?: number; height?: number;
    disposition?: { attached_pic?: number } }[] | undefined;
  const picture = streams?.find(s => s.codec_type === 'video' && !s.disposition?.attached_pic);
  const width = picture?.width && picture.height ? Math.round(video.height * picture.width / picture.height) : video.width;
  const pillarbox = 2 * Math.floor((video.width - width) / 4);
  if (pillarbox > 0) return pillarbox;
  const { bar: usual = 0 }: Mark = marks[mark];
  const bar = episodeBars.get(media?.id ?? '') ?? usual;
  return 2 * Math.floor(bar * video.width / 3840);
}

function softMatte(regions: Region[], video: Pick<AppConfig['video'], 'width' | 'height'>,
  logo: { left: number; top: number; width: number; height: number }, pillarEdge: number): string {
  const sx = video.width / 1920, sy = video.height / 1080;
  const down = (value: number) => 2 * Math.floor(value / 2);
  const up = (value: number) => 2 * Math.ceil(value / 2);
  const k = logo.width / 1010, spread = markSpread * sy;
  const strokes = ribbon.map(([ax, ay, bx, by, r]) => ({ ax: logo.left + ax * k, ay: logo.top + ay * k,
    bx: logo.left + bx * k, by: logo.top + by * k, r: r * k + ribbonSpread * sy }));
  const boxes = regions.map(([x, y, w, h]) => ({ x0: x * sx, y0: y * sy, x1: (x + w) * sx, y1: (y + h) * sy }));
  const reach = Math.ceil(3 * edgeSigma * sy);
  const left = Math.max(0, down(Math.min(...boxes.map(b => b.x0 - (b.y1 - b.y0) / 2 - spread), ...strokes.map(s => Math.min(s.ax, s.bx) - s.r)) - reach));
  const top = Math.max(0, down(Math.min(...boxes.map(b => b.y0 - spread), ...strokes.map(s => Math.min(s.ay, s.by) - s.r)) - reach));
  const width = Math.min(video.width, up(Math.max(...boxes.map(b => b.x1 + (b.y1 - b.y0) / 2 + spread), ...strokes.map(s => Math.max(s.ax, s.bx) + s.r)) + reach)) - left;
  const height = Math.min(video.height, up(Math.max(...boxes.map(b => b.y1 + spread), ...strokes.map(s => Math.max(s.ay, s.by) + s.r)) + reach)) - top;
  const n = (value: number) => Number(value.toFixed(2));
  const shapes = [
    ...strokes.map(s => {
      const x = `(X-${n(s.ax - left)})`, y = `(Y-${n(s.ay - top)})`, dx = n(s.bx - s.ax), dy = n(s.by - s.ay);
      const along = `clip((${x}*${dx}+${y}*${dy})/${n(dx * dx + dy * dy)},0,1)`;
      return `lte(hypot(${x}-${dx}*${along},${y}-${dy}*${along}),${n(s.r)})`;
    }),
    // A stadium per source rectangle: round ends, and every corner stays inside.
    ...boxes.map(b => {
      const x = `max(max(${n(b.x0 - left)}-X,X-${n(b.x1 - left)}),0)`;
      return `lte(hypot(${x},Y-${n((b.y0 + b.y1) / 2 - top)}),${n((b.y1 - b.y0) / 2 + spread)})`;
    }),
  ];
  const blur = `gblur=sigma=${n(Math.max(2, pictureSigma * sy))}:steps=3`;
  // Blur each side of a pillarbox edge on its own, so black and picture never mix.
  const edge = pillarEdge - left;
  const picture = pillarEdge > 0 && edge > 0 && edge < width
    ? `split[before][after];[before]crop=${edge}:${height}:0:0,${blur}[bar];` +
      `[after]crop=${width - edge}:${height}:${edge}:0,${blur}[view];[bar][view]hstack`
    : blur;
  // One matte frame is computed per encoder and then repeated.
  return `split[scene][patch];[patch]crop=${width}:${height}:${left}:${top},${picture}[soft];` +
    `color=black:s=${width}x${height},trim=end_frame=1,format=gray,geq=lum='255*gt(${shapes.join('+')},0)',` +
    `gblur=sigma=${n(Math.max(1.5, edgeSigma * sy))}:steps=3[feather];` +
    `[soft][feather]alphamerge[repair];[scene][repair]overlay=${left}:${top}`;
}

export function logoTreatment(mark: SourceMark, video: Pick<AppConfig['video'], 'width' | 'height'>,
  logo: { width: number; height: number }, media?: MediaItem) {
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
  const left = Math.max(0, down(cx * sx - logo.width / 2));
  const top = Math.max(0, down(cy * sy - logo.height / 2));
  // Repair rectangles and their streaks would still read as boxes. Blur them
  // through one soft matte shaped after the L, which widens over the source mark.
  if (video.width >= 640 && video.height >= 360) {
    filters.push(softMatte(regions, video, { left, top, width: logo.width, height: logo.height }, pictureEdge(mark, video, media)));
  }
  return {
    filters: filters.join(','),
    left, top,
  };
}
