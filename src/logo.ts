import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { JunctionSvg } from './branding/Junction.js';
import { JunctionCornerSvg } from './branding/JunctionCorner.js';
import type { AppConfig } from './types.js';

export interface PreparedLogo { path: string; width: number; height: number; sequence?: string }

export function junctionFrame(progress: number, corner = false): string {
  return renderToStaticMarkup(createElement(corner ? JunctionCornerSvg : JunctionSvg, { progress })) + '\n';
}

// Rasterize once at startup. The encoder reads one finite image sequence at a
// real transition, then framesync holds its last PNG. No per-programme SVG work.
export function prepareLogo(config: AppConfig): PreparedLogo {
  const { width, opacity, transitionDurationMs } = config.logo;
  const source = fs.readFileSync(config.logo.path);
  const animated = source.equals(Buffer.from(junctionFrame(0)));
  const corner = animated && width <= 160;
  const last = animated ? Math.ceil(config.video.fps * transitionDurationMs / 1000) : 0;
  if (!Number.isSafeInteger(last) || last < 0 || last > 600) throw new Error('Invalid logo animation frame count');
  const hash = createHash('sha256').update(source).update(JSON.stringify([2, width, opacity, last]));
  // Include all motion artwork in the key even when the resting SVG is unchanged.
  const frames = Array.from({ length: last + 1 }, (_, i) =>
    animated ? Buffer.from(junctionFrame(last ? i / last : 0, corner)) : source);
  for (const frame of frames) hash.update(frame);
  const root = path.join(config.storage.runtimeDirectory, 'graphics');
  const directory = path.join(root, hash.digest('hex'));
  const output = path.join(directory, '000.png');
  if (!fs.existsSync(directory)) {
    fs.mkdirSync(root, { recursive: true });
    const temp = fs.mkdtempSync(path.join(root, 'logo-'));
    try {
      const inputs = animated ? frames.map((frame, i) => {
        const file = path.join(temp, String(i).padStart(3, '0') + '.svg');
        fs.writeFileSync(file, frame);
        return file;
      }) : [];
      const result = spawnSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-nostdin',
        '-threads', '1', '-i', animated ? path.join(temp, '%03d.svg') : config.logo.path, '-filter_threads', '1',
        '-vf', `scale=${width}:-1,format=rgba,colorchannelmixer=aa=${opacity}`,
        '-frames:v', String(last + 1), '-threads', '1', '-start_number', '0', path.join(temp, '%03d.png')],
      { encoding: 'utf8', timeout: 30_000 });
      if (result.status !== 0 || !fs.existsSync(path.join(temp, String(last).padStart(3, '0') + '.png')))
        throw new Error(`Logo preparation failed: ${result.error?.message ?? result.stderr}`);
      for (const file of inputs) fs.unlinkSync(file);
      try { fs.renameSync(temp, directory); } catch (error) {
        if (!fs.existsSync(output)) throw error; // Another process finished first.
      }
    } finally { fs.rmSync(temp, { recursive: true, force: true }); }
  }
  const png = fs.readFileSync(output);
  if (png.length < 24 || png.subarray(0, 8).toString('hex') !== '89504e470d0a1a0a') {
    throw new Error(`Invalid cached logo: ${output}`);
  }
  return { path: output, width: png.readUInt32BE(16), height: png.readUInt32BE(20),
    ...(animated ? { sequence: path.join(directory, '%03d.png') } : {}) };
}
