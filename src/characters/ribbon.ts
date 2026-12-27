import { brandColors } from './brand.js';

// The LKP mark is one five-colour ribbon that writes a script L. Every logo,
// ident and transition uses this geometry; stripes are true offsets of a single
// centreline, so the ribbon can be drawn on, trimmed or extended at any point.
type Point = readonly [number, number];
type Curve = readonly [Point, Point, Point, Point];
interface Sample { x: number; y: number; nx: number; ny: number; length: number }

/** Bounds of the finished ribbon, including its width: about 0..960 square. */
export const ribbonSize = 960;
export const ribbonWidth = 160;
export const ribbonColors = brandColors.slice(0, 5);

const start: Point = [162, 141];
const mark: readonly (readonly [Point, Point, Point])[] = [
  [[250, 244], [388, 342], [528, 342]], [[668, 342], [758, 276], [758, 188]], [[758, 118], [700, 80], [620, 80]],
  [[470, 80], [392, 240], [392, 432]], [[392, 500], [410, 560], [410, 640]], [[410, 780], [335, 872], [224, 872]],
  [[140, 872], [82, 820], [82, 750]], [[82, 672], [146, 622], [234, 622]], [[412, 622], [476, 826], [700, 826]],
  [[782, 826], [846, 795], [894, 746]],
];
// The run-in continues the opening stroke backwards, off the left of the screen.
const runIn: Curve = [[-1500, 40], [-900, -420], [-120, -188], start];

function curves(from: Point, rest: typeof mark): Curve[] {
  let previous = from;
  return rest.map(([a, b, c]) => { const curve: Curve = [previous, a, b, c]; previous = c; return curve; });
}
function sample(list: readonly Curve[], steps: number): Sample[] {
  const out: Sample[] = [];
  list.forEach((c, index) => {
    for (let k = index ? 1 : 0; k <= steps; k++) {
      const t = k / steps, u = 1 - t;
      const at = (i: 0 | 1) => u ** 3 * c[0][i] + 3 * u * u * t * c[1][i] + 3 * u * t * t * c[2][i] + t ** 3 * c[3][i];
      const slope = (i: 0 | 1) => u * u * (c[1][i] - c[0][i]) + 2 * u * t * (c[2][i] - c[1][i]) + t * t * (c[3][i] - c[2][i]);
      const x = at(0), y = at(1), dx = slope(0), dy = slope(1), h = Math.hypot(dx, dy), last = out.at(-1);
      out.push({ x, y, nx: -dy / h, ny: dx / h, length: last ? last.length + Math.hypot(x - last.x, y - last.y) : 0 });
    }
  });
  return out;
}

const lead = sample([runIn], 48), body = sample(curves(start, mark), 20);
const leadLength = lead.at(-1)!.length;
const path: Sample[] = [...lead, ...body.slice(1).map(p => ({ ...p, length: p.length + leadLength }))];
const total = path.at(-1)!.length;
/** Position of the visible L's first point, as a fraction of the whole path. */
export const markStart = leadLength / total;

// The strand is split where it crosses itself, so later strands lie on top.
const strandBreaks = [0, leadLength + body[60]!.length, leadLength + body[106]!.length, total];

function pointAt(length: number): Sample {
  const next = Math.max(1, path.findIndex(p => p.length >= length));
  const a = path[next - 1]!, b = path[next]!, t = Math.max(0, Math.min(1, (length - a.length) / (b.length - a.length || 1)));
  const mix = (key: keyof Sample) => a[key] + (b[key] - a[key]) * t;
  return { x: mix('x'), y: mix('y'), nx: mix('nx'), ny: mix('ny'), length };
}
function offsetPath(from: number, to: number, offset: number): string {
  const points = [pointAt(from), ...path.filter(p => p.length > from && p.length < to), pointAt(to)];
  return `M${points.map(p => `${(p.x + p.nx * offset).toFixed(1)} ${(p.y + p.ny * offset).toFixed(1)}`).join('L')}`;
}

export interface RibbonStrand { edge: string; stripes: { d: string; color: string }[] }
/** Visible ribbon between two fractions of the path; markStart..1 is the logo. */
export function ribbonStrands(from = markStart, to = 1): RibbonStrand[] {
  const stripe = ribbonWidth / ribbonColors.length, strands: RibbonStrand[] = [];
  for (let i = 0; i < strandBreaks.length - 1; i++) {
    const a = Math.max(from * total, strandBreaks[i]!), b = Math.min(to * total, strandBreaks[i + 1]!);
    if (b - a < 1) continue;
    // Overlap the stripes at a joint and start the edge just after it, so the
    // edge never cuts a hairline across the ribbon.
    const joined = a > from * total, tucked = joined ? a - 10 : a;
    strands.push({ edge: offsetPath(joined ? Math.min(a + 14, b - .5) : a, b, 0),
      stripes: ribbonColors.map((color, n) => ({ color, d: offsetPath(tucked, b, (n - 2) * stripe) })) });
  }
  return strands;
}
