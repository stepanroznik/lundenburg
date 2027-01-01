/** The teletext pictures, drawn on the grid of mosaic points. A point is a quarter wider than it is high. */
import type { Picture } from './encode.js';

const K = 0, R = 1, G = 2, Y = 3, B = 4, M = 5, C = 6, W = 7;
type Point = readonly [number, number];
type Shape = (x: number, y: number) => boolean;

const ellipse = (cx: number, cy: number, rx: number, ry: number): Shape => (x, y) => ((x - cx) / rx) ** 2 + ((y - cy) / ry) ** 2 <= 1;
const box = (x0: number, y0: number, x1: number, y1: number): Shape => (x, y) => x >= x0 && x < x1 && y >= y0 && y < y1;
const polygon = (...points: Point[]): Shape => (x, y) => {
  let inside = false;
  points.forEach(([ax, ay], at) => {
    const [bx, by] = points[(at + 1) % points.length]!;
    if (ay > y !== by > y && x < (bx - ax) * (y - ay) / (by - ay) + ax) inside = !inside;
  });
  return inside;
};
const both = (a: Shape, b: Shape): Shape => (x, y) => a(x, y) && b(x, y);

class Canvas {
  readonly pixels: Uint8Array;
  constructor(readonly width: number, readonly height: number) { this.pixels = new Uint8Array(width * height); }
  /** A point belongs to a shape when its middle does. */
  add(colour: number, ...shapes: Shape[]): this {
    for (let y = 0; y < this.height; y++) for (let x = 0; x < this.width; x++)
      if (shapes.some(shape => shape(x + .5, y + .5))) this.pixels[y * this.width + x] = colour;
    return this;
  }
  /** Points written out, one letter per point; a space leaves the picture as it is. */
  stamp(x0: number, y0: number, rows: string[]): this {
    rows.forEach((row, y) => Array.from(row).forEach((letter, x) => {
      const colour = 'KRGYBMCW'.indexOf(letter);
      if (colour >= 0 && x0 + x < this.width && y0 + y < this.height) this.pixels[(y0 + y) * this.width + x0 + x] = colour;
    }));
    return this;
  }
  picture(): Picture { return { width: this.width, height: this.height, pixels: this.pixels }; }
}

/**
 * Button eyes with a glint. In the glint's own row of characters the eye fills its
 * cells, which the change to white needs. So they go to an even column and to a
 * row that divides by three.
 */
const eye = [
  '  KKKK  ',
  ' KKKKKK ',
  ' KKKKKK ',
  'KKWWKKKK',
  'KKWWKKKK',
  'KKWWKKKK',
  'KKKKKKKK',
  'KKKKKKKK',
  ' KKKKKK ',
  ' KKKKKK ',
  '  KKKK  ',
];
/** Eyes for a white face, which need no rim. */
const darkEye = [
  '  KKKK  ',
  ' KKKKKK ',
  ' KWWKKK ',
  'KKWWKKKK',
  'KKWWKKKK',
  'KKKKKKKK',
  'KKKKKKKK',
  ' KKKKWK ',
  ' KKKKKK ',
  '  KKKK  ',
];
/** A wide smile with raised corners. */
const smile = [
  'KK            KK',
  ' KK          KK ',
  '  KKK      KKK  ',
  '    KKKKKKKK    ',
];

function knurpsi(): Picture {
  return new Canvas(48, 54)
    .add(R, ellipse(24, 58, 21, 14))
    .add(K, box(12, 44, 36, 54)).add(B, box(14, 45, 34, 54)).add(C, box(20, 48, 28, 54))
    .add(R, ellipse(9, 8, 5, 6), ellipse(39, 8, 5, 6))
    .add(Y, box(8, 6, 12, 12), box(36, 6, 40, 12))
    .add(R, ellipse(24, 23, 20, 20))
    // One colour for the whole face, as on the others: a light muzzle needs a thick black frame.
    .stamp(10, 15, eye).stamp(30, 15, eye)
    .stamp(20, 24, [' KKKKKK ', 'KKKKKKKK', ' KKKKKK ', '   KK   '])
    .stamp(15, 30, [
      'KK              KK',
      ' KKK          KKK ',
      '   KKKKKKKKKKKK   ',
    ])
    // A small tooth under the smile.
    .add(K, box(20, 33, 28, 37)).add(W, box(22, 33, 26, 36))
    .picture();
}

function sisi(): Picture {
  return new Canvas(48, 54)
    .add(W, ellipse(24, 60, 20, 13))
    .add(K, polygon([13, 47], [35, 47], [38, 54], [10, 54]))
    .add(M, polygon([15, 47], [33, 47], [36, 54], [12, 54]))
    .add(W, ellipse(10, 13, 6, 13), ellipse(38, 13, 6, 13))
    .add(K, box(8, 3, 16, 20), box(32, 3, 40, 20))
    .add(M, both(ellipse(10, 13, 5, 12), box(10, 3, 14, 20)), both(ellipse(38, 13, 5, 12), box(34, 3, 38, 20)))
    .add(K, ellipse(24, 32, 19.5, 17.5))
    .add(W, ellipse(24, 32, 18, 16.5))
    // Crown.
    .add(K, polygon([14, 18], [14, 7], [34, 7], [34, 18]))
    .add(Y, polygon([16, 17], [16, 9], [20, 13], [24, 7], [28, 13], [32, 9], [32, 17]))
    .add(R, box(23, 13, 25, 15))
    .stamp(11, 23, darkEye).stamp(29, 23, darkEye)
    // Beside the pink nose the face has to end with a whole cell.
    .add(K, box(4, 36, 8, 39), box(40, 36, 44, 39))
    .add(M, polygon([21, 35], [27, 35], [24, 38.5]))
    .stamp(16, 39, smile)
    .add(Y, ellipse(24, 50.5, 2.5, 2.5))
    .picture();
}

function schalinka(): Picture {
  return new Canvas(48, 54)
    .add(G, ellipse(23, 59, 20, 14))
    .add(Y, polygon([20, 46], [28, 46], [25, 49.5], [30, 49.5], [22, 56], [23, 51.5], [18, 51.5]))
    // Three separate spikes, so that they aren't taken for a crown.
    .add(Y, polygon([6, 9], [8, 2], [13, 9]), polygon([15, 9], [20, 0], [25, 9]), polygon([27, 9], [32, 2], [34, 9]))
    .add(G, ellipse(21, 27, 19, 17.5))
    // The snout, with an outline towards the head.
    .add(K, ellipse(28, 33, 20, 11))
    .add(G, ellipse(28, 33.5, 18.5, 9.5))
    .stamp(8, 12, eye).stamp(24, 12, eye)
    .add(K, box(30, 28, 32, 30), box(38, 28, 40, 30))
    .stamp(20, 34, ['KK                KK', ' KK              KK ', '  KKK          KKK  ', '    KKKKKKKKKKKK    '])
    .picture();
}

function haluschka(): Picture {
  const curls = [[9, 20], [9, 12], [16, 6], [24, 4.5], [32, 6], [39, 12], [39, 20]] as const;
  const fringe = [[14, 15], [20.5, 16.5], [27.5, 16.5], [34, 15]] as const;
  return new Canvas(48, 54)
    .add(W, ellipse(24, 59, 20, 13))
    .add(K, polygon([13, 45], [35, 45], [38, 54], [10, 54]))
    .add(B, polygon([15, 46], [33, 46], [36, 54], [12, 54]))
    .add(C, polygon([14, 46], [34, 46], [32, 50], [24, 52], [16, 50]))
    // Ears that stick out at the sides and droop a little.
    .add(M, polygon([10, 27], [10, 31], [6, 34], [2, 34], [2, 31], [5, 27]), polygon([38, 27], [38, 31], [42, 34], [46, 34], [46, 31], [43, 27]))
    .add(W, ...curls.map(([x, y]) => ellipse(x, y, 4.8, 5.2)), ellipse(24, 15, 14, 9))
    .add(K, ellipse(24, 29.5, 15, 15.5))
    .add(W, ellipse(24, 29.5, 13.5, 14.5))
    // The face, then the fringe of curls that hangs over it.
    .add(K, ...fringe.map(([x, y]) => ellipse(x, y, 4.3, 4.5)))
    .add(W, ...fringe.map(([x, y]) => ellipse(x, y - 1.5, 4.3, 4.5)))
    .stamp(13, 7, ['KKK', 'K K', '  K', 'KK ']).stamp(22, 5, ['KKK', 'K K', '  K', 'KK ']).stamp(32, 8, ['KKK', 'K K', '  K', 'KK '])
    .stamp(13, 22, darkEye).stamp(27, 22, darkEye)
    .add(K, polygon([21, 33.5], [27, 33.5], [24, 37]))
    .stamp(16, 37, smile)
    .picture();
}

function jeschischek(): Picture {
  const quills: Point[] = [[30, 8], [31, 1], [26, 5], [23, 0], [19, 6], [14, 2], [13, 9], [6, 7], [8, 14], [1, 15], [5, 21], [0, 25], [5, 29], [0, 34], [5, 37], [0, 43], [6, 44], [2, 54], [26, 54], [26, 20]];
  return new Canvas(48, 54)
    .add(R, polygon(...quills))
    .add(G, polygon([20, 42], [38, 42], [42, 54], [16, 54]))
    // Snow collar.
    .add(K, box(13, 38, 42, 47))
    .add(W, ellipse(16, 42, 3.5, 3.5), ellipse(22, 43, 4, 3.5), ellipse(28, 43, 4, 3.5), ellipse(34, 43, 4, 3.5), ellipse(39, 42, 3, 3.5))
    .add(K, ellipse(28, 24, 15.5, 16.5), polygon([34, 15], [47, 22], [47, 27], [38, 36]))
    .add(Y, ellipse(28, 24, 14, 15.5), polygon([34, 15], [44, 18], [44, 27], [38, 36]))
    .add(K, ellipse(14, 22, 5.5, 6)).add(R, ellipse(14, 22, 4, 5)).add(M, ellipse(14, 22, 2, 3))
    .add(K, box(44, 14, 48, 36), box(42, 27, 44, 30)).add(B, ellipse(46, 23, 2, 3.5))
    .stamp(28, 15, eye)
    .add(M, ellipse(24, 30, 3, 2))
    .add(K, polygon([30, 32], [32, 32], [35, 34], [38, 33], [40, 31], [41, 32], [38, 36], [34, 36]))
    .add(Y, ellipse(29, 48.5, 2.5, 2.5))
    .picture();
}

/** Lundenburg Nacht: its sign, a moon and stars over the roofs of the town, with a few lit windows. */
export function night(): Picture {
  const canvas = new Canvas(80, 24);
  const moon = ellipse(57, 8, 8, 8), shade = ellipse(61, 5.5, 7, 7.5);
  canvas.add(W, box(14, 1, 18, 15), box(14, 12, 26, 15), box(30, 1, 34, 15), box(42, 1, 46, 15), polygon([30, 1], [35, 1], [46, 15], [41, 15]))
    .add(Y, both(moon, (x, y) => !shade(x, y)))
    .add(W, box(4, 3, 5, 4), box(8, 9, 9, 10), box(70, 2, 71, 3), box(75, 7, 76, 8), box(72, 12, 73, 13));
  const roofs: Array<[number, number, number]> = [[2, 12, 17], [13, 21, 19], [22, 28, 16], [29, 40, 18], [41, 51, 19], [52, 58, 16], [59, 69, 18], [70, 79, 17]];
  for (const [from, to, top] of roofs) canvas.add(B, polygon([from - 1, top + 2], [(from + to) / 2, top - 1], [to + 1, top + 2]));
  canvas.add(B, box(2, 20, 80, 24));
  for (const x of [6, 16, 24, 32, 36, 46, 54, 64, 74]) canvas.add(Y, box(x, 21, x + 2, 23));
  return canvas.picture();
}

export const portraits: Record<string, () => Picture> = { knurpsi, sisi, schalinka, haluschka, jeschischek };

/** Letters of six by nine points, strokes of two. */
const letters: Record<string, string[]> = {
  L: ['##', '##', '##', '##', '##', '##', '##', '######', '######'],
  U: ['##  ##', '##  ##', '##  ##', '##  ##', '##  ##', '##  ##', '##  ##', '######', ' ####'],
  N: ['##  ##', '##  ##', '### ##', '### ##', '######', '## ###', '## ###', '##  ##', '##  ##'],
  D: ['####', '#####', '##  ##', '##  ##', '##  ##', '##  ##', '##  ##', '#####', '####'],
  E: ['######', '######', '##', '#####', '#####', '##', '##', '######', '######'],
  B: ['#####', '######', '##  ##', '#####', '#####', '##  ##', '##  ##', '######', '#####'],
  R: ['#####', '######', '##  ##', '##  ##', '#####', '####', '## ##', '##  ##', '##  ##'],
  G: [' ####', '######', '##', '##', '## ###', '## ###', '##  ##', '######', ' ####'],
};

/** The town's name across the page: in the colours of the logo's rainbow by day, in white by night. */
export function nameplate(colours = 'RYGCMRYGCM'): Picture {
  const canvas = new Canvas(80, 9);
  Array.from('LUNDENBURG').forEach((letter, at) => canvas.stamp(at * 8 + 2, 0, letters[letter]!.map(row => row.replaceAll('#', colours[at]!))));
  return canvas.picture();
}

/** The four friends side by side on a meadow, for the front page. Two-point black eyes need no colour change. */
export function friends(): Picture {
  const canvas = new Canvas(80, 24);
  const eyes = (x: number, y: number) => canvas.add(K, box(x - 4, y, x - 2, y + 3), box(x + 2, y, x + 4, y + 3));
  const face = (x: number, y: number) => eyes(x, y).add(K, box(x - 1, y + 4, x + 1, y + 5))
    .stamp(x - 4, y + 6, ['K      K', ' KKKKKK ']);
  canvas.add(R, ellipse(5, 8, 2.5, 3), ellipse(17, 8, 2.5, 3), ellipse(11, 14, 8, 8.5));
  eyes(11, 10).add(K, box(9, 14, 13, 16), box(6, 17, 16, 18), box(8, 18, 14, 21)).add(W, box(10, 18, 12, 21));
  canvas.add(W, ellipse(27, 6, 2, 6), ellipse(35, 6, 2, 6), ellipse(31, 15, 8, 7.5));
  face(31, 11);
  canvas.add(Y, polygon([43, 6], [44, 1], [47, 6]), polygon([48, 6], [50, 0], [53, 6]), polygon([54, 6], [56, 1], [57, 6]))
    .add(G, ellipse(50, 15, 8, 8), ellipse(53, 18, 6, 4.5));
  eyes(50, 10).add(K, box(55, 15, 56, 16), box(57, 15, 58, 16)).stamp(47, 18, ['K         K', ' KKKKKKKKK ']);
  // Wool over a small white face, pink ears at the sides.
  canvas.add(W, ...[[64.5, 12], [65.5, 8], [68.8, 5.6], [73.2, 5.6], [76.5, 8], [77.5, 12]].map(([x, y]) => ellipse(x!, y!, 2.3, 2.7)), ellipse(71, 11, 5.5, 5.5))
    .add(K, box(62, 15, 80, 24)).add(W, both(ellipse(71, 16.5, 5.4, 6.6), box(66, 13, 76, 24)))
    .add(W, ellipse(68, 11, 2, 2), ellipse(71, 11.5, 2, 2), ellipse(74, 11, 2, 2))
    .add(M, box(62, 15, 64, 18), box(78, 15, 80, 18))
    .add(K, box(67, 15, 69, 18), box(73, 15, 75, 18), box(70, 18, 72, 19)).stamp(69, 20, ['K  K', ' KK ']);
  return canvas.picture();
}
