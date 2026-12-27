import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { loadConfig } from '../src/config.js';
import { LkpDatabase } from '../src/database.js';
import type { AppConfig, MediaItem } from '../src/types.js';

// Review sheets showing where each source broadcaster burns its logo. Reads the
// catalogue and media only; everything it writes goes into --out.
// Sheet layout: one row per programme, columns at 20 %, 50 % and 95 % (credits).
// Each tile is the top-left 640x360 of the 1920x1080 playout picture, with grid
// lines every 40 px and brighter ones every 200 px, counted from the tile corner.
const positions = [0.2, 0.5, 0.95];
const frameFilter = 'scale=1920:1080:force_original_aspect_ratio=decrease,' +
  'pad=1920:1080:(ow-iw)/2:(oh-ih)/2:color=black,setsar=1,crop=640:360:0:0,format=rgb24,' +
  'drawgrid=w=40:h=40:t=1:color=white@0.35,drawgrid=w=200:h=200:t=2:color=yellow@0.9';

function ffmpeg(args: string[]): void {
  execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-nostdin', '-y', '-filter_threads', '1', ...args],
    { stdio: ['ignore', 'ignore', 'pipe'], timeout: 180_000 });
}

function broadcasterOf(item: MediaItem): string {
  const acquisition = item.technical.acquisition as { broadcaster?: unknown } | undefined;
  return typeof acquisition?.broadcaster === 'string' && acquisition.broadcaster ? acquisition.broadcaster : 'unknown';
}

function slug(value: string): string {
  return value.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60) || 'x';
}

/** First, middle and last, so samples span seasons and acquisition dates. */
function spread<T>(items: T[]): T[] {
  if (items.length <= 3) return items;
  return [0, Math.floor((items.length - 1) / 2), items.length - 1].map((i) => items[i]!);
}

function extractFrame(item: MediaItem, position: number, output: string): boolean {
  try {
    ffmpeg(['-threads', '1', '-ss', (item.durationMs * position / 1000).toFixed(3), '-i', item.mediaPath,
      '-map', '0:v:0', '-vf', frameFilter, '-frames:v', '1', '-threads', '1', output]);
  } catch (error) {
    console.warn(`Failed frame at ${position * 100} %: ${item.mediaPath}: ${(error as Error).message.trim()}`);
  }
  return fs.existsSync(output);
}

export function sampleSourceLogos(config: AppConfig, out: string, show?: string): void {
  const database = new LkpDatabase(config.storage.database, { readonly: true });
  let media: MediaItem[];
  try { media = database.listMedia(); } finally { database.close(); }

  const groups = new Map<string, { showId: string; broadcaster: string; items: MediaItem[] }>();
  for (const item of media) {
    if (show && item.showId !== show) continue;
    const broadcaster = broadcasterOf(item);
    const key = JSON.stringify([item.showId, broadcaster]);
    const group = groups.get(key) ?? { showId: item.showId, broadcaster, items: [] };
    group.items.push(item);
    groups.set(key, group);
  }
  if (!groups.size) throw new Error(show ? `No enabled media for show '${show}'` : 'No enabled media in the catalogue');

  fs.mkdirSync(out, { recursive: true });
  const index: string[] = [];
  const names = new Set<string>();
  for (const { showId, broadcaster, items } of groups.values()) {
    const present = items.filter((item) => {
      if (fs.existsSync(item.mediaPath)) return true;
      console.warn(`Missing file: ${item.mediaPath}`);
      return false;
    });
    const samples = spread(present);
    const base = `${slug(showId)}__${slug(broadcaster)}`;
    let name = `${base}.png`;
    for (let n = 2; names.has(name); n++) name = `${base}-${n}.png`;
    names.add(name);

    const temporary = fs.mkdtempSync(path.join(os.tmpdir(), 'lkp-logos-'));
    try {
      let extracted = 0;
      for (let i = 0; i < 9; i++) {
        const frame = path.join(temporary, `${i}.png`);
        const item = samples[Math.floor(i / 3)];
        // A black tile keeps the rows and columns in place.
        if (item && extractFrame(item, positions[i % 3]!, frame)) extracted++;
        else ffmpeg(['-f', 'lavfi', '-i', 'color=black:s=640x360', '-vf', 'format=rgb24', '-frames:v', '1', frame]);
      }
      if (!extracted) { console.warn(`No frames: ${showId} / ${broadcaster}`); continue; }
      ffmpeg(['-framerate', '1', '-i', path.join(temporary, '%d.png'), '-vf', 'tile=3x3', '-frames:v', '1', '-threads', '1', path.join(out, name)]);
    } finally {
      fs.rmSync(temporary, { recursive: true, force: true });
    }
    index.push([`${name}\t${showId}\t${broadcaster}`,
      ...samples.map((item, i) => `  row ${i + 1}: ${item.showTitle} - ${item.episodeTitle}`)].join('\n'));
    console.log(name);
  }
  fs.writeFileSync(path.join(out, 'index.txt'), index.join('\n') + '\n');
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { values } = parseArgs({ options: { out: { type: 'string' }, show: { type: 'string' } } });
  if (!values.out) throw new Error('Usage: node --import tsx scripts/sample-source-logos.ts --out DIR [--show ID]');
  // The Pi is broadcasting: ffmpeg children inherit the lowest priority.
  os.setPriority(os.constants.priority.PRIORITY_LOW);
  sampleSourceLogos(loadConfig(), path.resolve(values.out), values.show);
}
