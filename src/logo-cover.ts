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

// Sizes in 1920x1080 pixels. The patch is one round-cornered shape around the
// logo and the source mark. It fades over `feather`, and when a long mark makes
// it wide it grows taller as well, so it never reads as a stripe.
const patchMargin = 6, feather = 46, minimumAspect = .62;
// A light blur over the whole patch and a strong one towards its middle.
const outerSigma = 5, innerSigma = 15;
// Blurs hold no fine detail, so they are made on a copy this many times smaller.
// FFmpeg has no fast ARM code for gblur, so its area matters most on the Pi.
const shrink = 2;
// Space between a black bar and the logo when the source mark sat on the bar.
const barGap = 12;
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

function softPatch(regions: Region[], video: Pick<AppConfig['video'], 'width' | 'height'>,
  logo: { left: number; top: number; width: number; height: number }, edge: number): string {
  const sx = video.width / 1920, sy = video.height / 1080;
  const down = (value: number) => 2 * Math.floor(value / 2);
  const up = (value: number) => 2 * Math.ceil(value / 2);
  const n = (value: number) => Number(value.toFixed(2));
  // Only the picture side counts. The bar next to it is simply black again.
  const boxes = [...regions.map(([x, y, w, h]) => [x * sx, y * sy, (x + w) * sx, (y + h) * sy] as const),
    [logo.left, logo.top, logo.left + logo.width, logo.top + logo.height] as const].filter(b => b[2] > edge);
  const x0 = Math.max(edge, Math.min(...boxes.map(b => b[0]))), x1 = Math.max(...boxes.map(b => b[2]));
  const y0 = Math.min(...boxes.map(b => b[1])), y1 = Math.max(...boxes.map(b => b[3]));
  const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
  const a = (x1 - x0) / 2 + patchMargin * sx, b = Math.max((y1 - y0) / 2 + patchMargin * sy, a * minimumAspect);
  const f = feather * sy;
  const left = Math.max(edge, down(cx - a - f)), top = Math.max(0, down(cy - b - f));
  // The smaller copy needs whole chroma pixels as well.
  const step = 2 * shrink, size = (value: number, limit: number) => step * Math.min(Math.ceil(value / step), Math.floor(limit / step));
  const width = size(cx + a + f - left, video.width - left), height = size(cy + b + f - top, video.height - top);
  // Pixels outside the superellipse, along the ray from its centre, turned into
  // an S-shaped fade. `reach` below 1 narrows the fade for the strong blur.
  const x = `(X-${n(cx - left)})`, y = `(Y-${n(cy - top)})`;
  const d = `max(pow(pow(abs(${x})/${n(a)},3)+pow(abs(${y})/${n(b)},3),1/3),0.001)`;
  const fade = (start: number, end: number) => {
    const t = `clip((${n(end * f)}-(1-1/${d})*hypot(${x},${y}))/${n((end - start) * f)},0,1)`;
    return `${t}*${t}*(3-2*${t})`;
  };
  // Both blurs are mixed first and laid over the picture in one go. `cover` is
  // how much of the picture they replace together, `depth` the share of the
  // strong one in that mix.
  const store = `st(0,${fade(-.1, 1)});st(1,${fade(-.55, .5)});st(2,1-(1-ld(0))*(1-ld(1)))`;
  const matte = (value: string) => `color=black:s=${width}x${height},trim=end_frame=1,format=gray,geq=lum='${store};255*${value}'`;
  const blur = (sigma: number) => `gblur=sigma=${n(Math.max(.75, sigma * sy / shrink))}:steps=2`;
  const bar = edge > 0 ? regions.filter(r => r[0] * sx < edge).map(([rx, ry, , h]) => {
    const l = down(rx * sx) - 4, t = down(ry * sy) - 4;
    return `drawbox=x=${l}:y=${t}:w=${edge - l}:h=${up(h * sy) + 8}:color=black:t=fill,`;
  }).join('') : '';
  // The mattes are single frames, computed once per encoder and then repeated.
  // The full picture is touched once.
  return `${bar}split[scene][patch];[patch]crop=${width}:${height}:${left}:${top},scale=iw/${shrink}:ih/${shrink}:flags=area,` +
    `${blur(outerSigma)},split[light][deep];[deep]${blur(innerSigma)}[deeper];` +
    `${matte('ld(2)')}[cover];${matte('ld(1)/max(ld(2),0.001)')},scale=iw/${shrink}:ih/${shrink}:flags=area[depth];` +
    `[deeper][depth]alphamerge[inner];[light][inner]overlay=format=yuv420,scale=${width}:${height}:flags=bilinear[soft];` +
    `[soft][cover]alphamerge[mixed];[scene][mixed]overlay=${left}:${top}:format=yuv420`;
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
  const edge = pictureEdge(mark, video, media);
  // Keep the whole logo on the picture, also where the source mark was not.
  const wanted = down(cx * sx - logo.width / 2);
  const left = Math.max(0, edge > 0 && wanted < edge + barGap * sx ? up(edge + barGap * sx) : wanted);
  const top = Math.max(0, down(cy * sy - logo.height / 2));
  // Repair rectangles and their streaks would still read as boxes. Melt them
  // into the picture through one soft patch around the logo.
  if (video.width >= 640 && video.height >= 360) {
    filters.push(softPatch(regions, video, { left, top, width: logo.width, height: logo.height }, edge));
  }
  return {
    filters: filters.join(','),
    left, top, edge,
  };
}
