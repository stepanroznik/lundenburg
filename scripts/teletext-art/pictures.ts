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

/** Big round eyes. At an even column their black rims leave the cells that a colour change needs. */
const eye = [
  '  KKKKKK  ',
  ' KKWWWWKK ',
  'KKWWWWWWKK',
  'KKWWWWWWKK',
  'KKWWKKWWKK',
  'KKWKWKKWKK',
  'KKWKKKKWKK',
  'KKWKKKKWKK',
  'KKWWKKWWKK',
  'KKWWWWWWKK',
  ' KKWWWWKK ',
  '  KKKKKK  ',
];

function knurpsi(): Picture {
  return new Canvas(48, 54)
    .add(R, ellipse(24, 58, 21, 14))
    .add(K, box(12, 44, 36, 54)).add(B, box(14, 45, 34, 54)).add(C, box(20, 48, 28, 54))
    .add(R, ellipse(8, 9, 5, 6), ellipse(39, 9, 5, 6))
    .add(Y, ellipse(8, 9, 2, 3), ellipse(39, 9, 2, 3))
    .add(K, ellipse(24, 23, 20.5, 22))
    .add(R, ellipse(24, 22, 19, 21))
    .stamp(10, 9, eye).stamp(28, 9, eye)
    .add(K, ellipse(24, 32, 14.5, 9.5))
    .add(Y, ellipse(24, 32, 13, 8.5))
    .add(K, ellipse(24, 25.5, 4.5, 3)).add(W, box(21, 24, 23, 25))
    .add(K, box(23.5, 28, 24.5, 33), polygon([14, 31], [16, 31], [19, 33], [29, 33], [32, 31], [34, 31], [30, 35], [18, 35]))
    .add(K, box(19, 33, 29, 41)).add(W, box(20, 34, 28, 40)).add(K, box(23.5, 34, 24.5, 40))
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
    .stamp(10, 22, eye).stamp(28, 22, eye)
    .add(M, polygon([21, 36], [27, 36], [24, 39.5]))
    .add(K, polygon([17, 41], [19, 41], [21, 43], [27, 43], [29, 41], [31, 41], [28, 45], [20, 45]))
    .add(Y, ellipse(24, 50.5, 2.5, 2.5))
    .picture();
}

function schalinka(): Picture {
  return new Canvas(48, 54)
    .add(G, ellipse(23, 59, 20, 14))
    .add(Y, polygon([20, 46], [28, 46], [25, 49.5], [30, 49.5], [22, 56], [23, 51.5], [18, 51.5]))
    .add(Y, polygon([8, 9], [6, 3], [11, 6], [14, 0], [18, 5], [22, 0], [25, 5], [31, 1], [32, 9]))
    .add(G, ellipse(21, 27, 19, 17.5))
    // The snout, with an outline towards the head.
    .add(K, ellipse(28, 33, 20, 11))
    .add(G, ellipse(28, 33.5, 18.5, 9.5))
    .stamp(8, 13, eye).stamp(26, 13, eye)
    .add(K, box(30, 28, 32, 30), box(38, 28, 40, 30))
    .add(K, polygon([14, 33], [16, 33], [22, 37], [34, 37], [41, 33], [43, 33], [35, 40], [21, 40]))
    .add(W, polygon([20, 36], [24, 37], [22, 40]), polygon([33, 37], [37, 36], [35, 40]))
    .picture();
}

function haluschka(): Picture {
  const wool = [[11, 9, 7, 7], [19, 6, 7, 6], [29, 6, 7, 6], [37, 9, 7, 7], [8, 12, 5, 5], [40, 12, 5, 5]] as const;
  return new Canvas(48, 54)
    .add(W, ellipse(24, 59, 20, 13))
    .add(K, polygon([13, 45], [35, 45], [38, 54], [10, 54]))
    .add(B, polygon([15, 46], [33, 46], [36, 54], [12, 54]))
    .add(C, polygon([14, 46], [34, 46], [32, 50], [24, 52], [16, 50]))
    .add(M, ellipse(5, 27, 4, 3.5), ellipse(43, 27, 4, 3.5))
    .add(K, ellipse(24, 29, 16, 17))
    .add(Y, ellipse(24, 29, 14, 16))
    .add(K, ...wool.map(([x, y, rx, ry]) => ellipse(x, y, rx + 1, ry + 1.5)))
    .add(W, ...wool.map(([x, y, rx, ry]) => ellipse(x, y, rx, ry)), box(10, 4, 38, 15))
    .add(K, box(0, 15, 48, 18)).add(W, box(4, 15, 12, 18), box(36, 15, 44, 18), box(12, 15, 36, 17))
    .add(K, box(14, 7, 16, 10), box(15, 10, 18, 11), box(24, 4, 26, 7), box(25, 7, 28, 8), box(33, 8, 35, 11), box(34, 11, 37, 12))
    .stamp(12, 19, eye).stamp(26, 19, eye)
    .add(K, ellipse(24, 33.5, 3.5, 2.5))
    .add(K, polygon([17, 37], [19, 37], [22, 39], [26, 39], [29, 37], [31, 37], [27, 41], [21, 41]))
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
    .add(K, box(44, 14, 48, 36)).add(B, ellipse(46, 23, 2, 3.5))
    .stamp(26, 13, eye)
    .add(M, ellipse(24, 30, 3, 2))
    .add(K, polygon([30, 32], [32, 32], [35, 34], [38, 33], [40, 31], [41, 32], [38, 36], [34, 36]))
    .add(Y, ellipse(29, 48.5, 2.5, 2.5))
    .picture();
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

/** The town's name across the page, each letter in a colour of the logo's rainbow. */
export function nameplate(): Picture {
  const canvas = new Canvas(80, 9), colours = 'RYGCMRYGCM';
  Array.from('LUNDENBURG').forEach((letter, at) => canvas.stamp(at * 8 + 2, 0, letters[letter]!.map(row => row.replaceAll('#', colours[at]!))));
  return canvas.picture();
}

/** The four friends side by side on a meadow, for the front page. Two-point black eyes need no colour change. */
export function friends(): Picture {
  const canvas = new Canvas(80, 24);
  const face = (x: number, y: number) => canvas.add(K, box(x - 4, y, x - 2, y + 4), box(x + 2, y, x + 4, y + 4))
    .add(K, box(x - 1, y + 5, x + 1, y + 7), box(x - 4, y + 7, x - 2, y + 8), box(x + 2, y + 7, x + 4, y + 8), box(x - 2, y + 8, x + 2, y + 9));
  canvas.add(R, ellipse(5, 8, 2.5, 3), ellipse(17, 8, 2.5, 3), ellipse(11, 14, 8, 8.5));
  face(11, 10);
  canvas.add(K, box(8, 18, 14, 21)).add(W, box(10, 18, 12, 21));
  canvas.add(W, ellipse(27, 6, 2, 6), ellipse(35, 6, 2, 6), ellipse(31, 15, 8, 7.5));
  face(31, 11);
  canvas.add(Y, polygon([43, 6], [44, 1], [47, 4], [50, 0], [53, 4], [56, 1], [57, 6])).add(G, ellipse(50, 15, 8, 8), ellipse(54, 18, 7, 4.5));
  canvas.add(K, box(45, 11, 47, 15), box(53, 11, 55, 15), box(56, 16, 57, 17), box(59, 16, 60, 17), box(48, 20, 58, 21), box(46, 19, 48, 20));
  canvas.add(W, ellipse(65, 5, 3, 4), ellipse(70, 3.5, 4, 3.5), ellipse(75, 5, 3, 4), box(64, 5, 77, 9)).add(K, box(62, 9, 80, 10))
    .add(Y, both(ellipse(70.5, 14, 7.5, 9), box(62, 9, 80, 24)));
  face(70, 11);
  return canvas.picture();
}
