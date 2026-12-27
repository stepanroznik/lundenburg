import fs from 'node:fs';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { deflateSync } from 'node:zlib';
import type { PreparedLogo } from './logo.js';
import type { AppConfig, LogoCover, MediaItem, ScheduleEntry } from './types.js';

// Source logo areas are measured on the 1920x1080 frame playout produces
// (after scaling and padding), and follow other output rasters from there.
const referenceWidth = 1920;
const referenceHeight = 1080;
// The margin exceeds radius * (1 - 1/sqrt(2)), so a rounded corner never
// uncovers the corner of the measured area.
const margin = 12;
const radius = 20;
const color = [0xff, 0xfa, 0xf0] as const;

export function validateLogoCovers(raw: unknown): LogoCover[] {
  if (raw === undefined || raw === null) return [];
  if (!Array.isArray(raw)) throw new Error('logo.covers must be a list');
  return raw.map((value, index) => {
    const name = `logo.covers[${index}]`;
    const cover = (value ?? {}) as Partial<LogoCover>;
    for (const key of ['shows', 'broadcasters'] as const) {
      const list = cover[key];
      if (list !== undefined && (!Array.isArray(list) || !list.length || list.some(x => typeof x !== 'string' || !x))) {
        throw new Error(`${name}.${key} must be a non-empty list of names`);
      }
    }
    if (!cover.shows && !cover.broadcasters) throw new Error(`${name} needs shows or broadcasters`);
    const { x, y, width, height } = cover.area ?? {} as LogoCover['area'];
    if (![x, y, width, height].every(Number.isInteger) || x < 0 || y < 0 || width < 1 || height < 1 ||
      x + width > referenceWidth / 2 || y + height > referenceHeight / 2) {
      throw new Error(`${name}.area must be whole pixels inside the top-left quarter of 1920x1080`);
    }
    return { ...(cover.shows ? { shows: cover.shows } : {}), ...(cover.broadcasters ? { broadcasters: cover.broadcasters } : {}), area: { x, y, width, height } };
  });
}

// The first match wins, so list show-specific exceptions before broadcaster rules.
// A rule with both keys needs both to match.
export function logoCoverFor(covers: readonly LogoCover[] | undefined, entry: ScheduleEntry, media: MediaItem | undefined): LogoCover | undefined {
  const broadcaster = (media?.technical.acquisition as { broadcaster?: string } | undefined)?.broadcaster;
  return covers?.find(cover => (!cover.shows || cover.shows.includes(entry.showId)) &&
    (!cover.broadcasters || (broadcaster !== undefined && cover.broadcasters.includes(broadcaster))));
}

export interface PlateRect { x: number; y: number; width: number; height: number }

// One backplate holds both the source logo and the LKP bug. The bug keeps its
// usual position, so only the plate differs between programmes.
export function plateRect(cover: LogoCover, config: AppConfig, logo: PreparedLogo): PlateRect {
  const sx = config.video.width / referenceWidth, sy = config.video.height / referenceHeight;
  const { area } = cover;
  const left = Math.min(area.x * sx, config.logo.left) - margin * sx;
  const top = Math.min(area.y * sy, config.logo.top) - margin * sy;
  const right = Math.max((area.x + area.width) * sx, config.logo.left + logo.width) + margin * sx;
  const bottom = Math.max((area.y + area.height) * sy, config.logo.top + logo.height) + margin * sy;
  // Even edges survive 4:2:0 chroma subsampling.
  const x = Math.max(0, Math.floor(left / 2) * 2), y = Math.max(0, Math.floor(top / 2) * 2);
  return { x, y,
    width: Math.min(config.video.width, Math.ceil(right / 2) * 2) - x,
    height: Math.min(config.video.height, Math.ceil(bottom / 2) * 2) - y };
}

function crc32(data: Buffer): number {
  let crc = 0xffffffff;
  for (const byte of data) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1));
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function chunk(type: string, data: Buffer): Buffer {
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const out = Buffer.alloc(body.length + 8);
  out.writeUInt32BE(data.length, 0);
  body.copy(out, 4);
  out.writeUInt32BE(crc32(body), body.length + 4);
  return out;
}

// An opaque rounded rectangle. It is written here rather than by FFmpeg so that
// preparing the next programme never blocks on another process.
function platePng(width: number, height: number, corner: number): Buffer {
  const rows = Buffer.alloc((width * 4 + 1) * height);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const dx = Math.max(corner - x - 0.5, x + 0.5 - (width - corner), 0);
      const dy = Math.max(corner - y - 0.5, y + 0.5 - (height - corner), 0);
      const alpha = Math.max(0, Math.min(1, corner - Math.hypot(dx, dy) + 0.5));
      rows.set([...color, Math.round(alpha * 255)], y * (width * 4 + 1) + 1 + x * 4);
    }
  }
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header.set([8, 6, 0, 0, 0], 8);
  return Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'),
    chunk('IHDR', header), chunk('IDAT', deflateSync(rows)), chunk('IEND', Buffer.alloc(0))]);
}

export function preparePlate(rect: PlateRect, config: AppConfig): string {
  const corner = Math.round(radius * Math.min(config.video.width / referenceWidth, config.video.height / referenceHeight));
  const key = createHash('sha256').update(JSON.stringify([1, rect.width, rect.height, corner, color])).digest('hex');
  const directory = path.join(config.storage.runtimeDirectory, 'graphics');
  const output = path.join(directory, `plate-${key}.png`);
  if (!fs.existsSync(output)) {
    fs.mkdirSync(directory, { recursive: true });
    const temporary = path.join(directory, `plate-${key}-${randomUUID()}.tmp`);
    fs.writeFileSync(temporary, platePng(rect.width, rect.height, corner));
    fs.renameSync(temporary, output);
  }
  return output;
}
