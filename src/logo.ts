import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { pathToFileURL } from 'node:url';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import type { AppConfig } from './types.js';

interface Artwork { path: string; sequence?: string }
export interface PreparedLogo extends Artwork {
  width: number;
  height: number;
  repaired?: Artwork & { dx: number; dy: number };
}

// Custom station art (including Nacht) always uses its own static file.
const rainbow = 'e8d2be5b57cf859960a0386231d6ed4c8bc9b6cd23449b2244eac7a277f858b2';
const even = (x: number) => 2 * Math.ceil(x / 2);
const name = (i: number) => String(i).padStart(3, '0') + '.png';

function cacheMotion(temp: string, program: string, last: number, width: number, opacity: number) {
  const chrome = [process.env.LKP_LOGO_BROWSER, path.join(os.homedir(), '.cache/ms-playwright/chromium-1187/chrome-linux/chrome'),
    '/usr/bin/chromium', '/usr/bin/google-chrome', '/usr/bin/chromium-browser'].find(f => f && fs.existsSync(f));
  if (!chrome) throw new Error('Chromium unavailable');
  const html = path.join(temp, 'render.html');
  const profile = path.join(temp, 'profile');
  // The only script is the bundled pen. No media, URLs or custom SVG are evaluated.
  fs.writeFileSync(html, `<!doctype html><body><script>${program}\ncornerFrames(${width},${opacity},${last})</script>`);
  const dom = execFileSync(chrome, ['--headless', '--disable-gpu', '--disable-background-networking',
    '--disable-extensions', '--no-first-run', '--no-sandbox', '--user-data-dir=' + profile,
    '--dump-dom', pathToFileURL(html).href], { encoding: 'utf8', maxBuffer: 128 << 20, timeout: 60_000,
    env: { ...process.env, HOME: temp, XDG_CONFIG_HOME: profile }, stdio: ['ignore', 'pipe', 'pipe'] });
  const result = JSON.parse(dom.split('<body>')[1]!.split('</body>')[0]!) as (number | [string, string])[];
  if (result.length !== last + 1) throw new Error('Incomplete corner animation');
  fs.rmSync(profile, { recursive: true, force: true });
  fs.unlinkSync(html);
  for (const [variant, folder] of ['clean', 'repaired'].entries()) {
    const dir = path.join(temp, folder);
    fs.mkdirSync(dir);
    result.forEach((frame, i) => {
      const file = path.join(dir, name(i));
      if (typeof frame === 'number') fs.linkSync(path.join(dir, name(frame)), file);
      else fs.writeFileSync(file, Buffer.from(frame[variant]!, 'base64'));
    });
    const w = variant ? width + 2 * even(width * 1.65) : width;
    const h = Math.round(width * 1124 / 1010) + (variant ? 2 * even(width * .43) : 0);
    execFileSync('ffmpeg', ['-nostdin', '-v', 'error', '-i', path.join(dir, name(0)),
      '-vf', `crop=${w}:${h}:0:0`, '-threads', '1', path.join(dir, 'still.png')]);
  }
}

// Prewarm once off air. FFmpeg reads only the finite sequence or a compact
// still, then holds the last frame. A missing renderer cannot take playout down.
export function prepareLogo(config: AppConfig, cachedOnly = false): PreparedLogo {
  const { width, opacity, transitionDurationMs } = config.logo;
  const source = fs.readFileSync(config.logo.path);
  const animated = createHash('sha256').update(source).digest('hex') === rainbow;
  const last = animated ? Math.ceil(config.video.fps * transitionDurationMs / 1000) : 0;
  if (!Number.isSafeInteger(last) || last < 0 || last > 600) throw new Error('Invalid logo animation frame count');
  const program = animated ? ['pen', 'corner'].map(file =>
    fs.readFileSync(new URL(`./branding/flow/${file}.js`, import.meta.url), 'utf8').replace('export function createPen', 'function createPen')
      .replace(/^\/\/# sourceMappingURL=.*$/gm, '')).join('\n') : '';
  const key = createHash('sha256').update(source).update(program).update(JSON.stringify([6, width, opacity, last])).digest('hex');
  const root = path.join(config.storage.runtimeDirectory, 'graphics');
  const directory = path.join(root, key);
  fs.mkdirSync(root, { recursive: true });
  if (!animated) return staticLogo(config, root, key);
  // Never wait on Chromium inside the live encoder watchdog. A station
  // without a prewarmed cache can still put the correct L on screen.
  if (cachedOnly && !fs.existsSync(directory)) {
    console.warn('Motion cache missing. Using the static L until the next prewarmed start.');
    return staticLogo(config, root, key);
  }
  if (!fs.existsSync(directory)) {
    const temp = fs.mkdtempSync(path.join(root, 'logo-'));
    try {
      try { cacheMotion(temp, program, last, width, opacity); }
      catch (error) {
        console.warn('Using the still L because motion preparation failed:', String(error).slice(0, 180));
        return staticLogo(config, root, key);
      }
      try { fs.renameSync(temp, directory); } catch (error) {
        if (!fs.existsSync(directory)) throw error;
      }
    } finally { fs.rmSync(temp, { recursive: true, force: true }); }
  }
  const art = (variant: string) => ({ path: path.join(directory, variant, 'still.png'), sequence: path.join(directory, variant, '%03d.png') });
  return { ...art('clean'), width, height: Math.round(width * 1124 / 1010),
    repaired: { ...art('repaired'), dx: even(width * 1.65), dy: even(width * .43) } };
}

function staticLogo(config: AppConfig, root: string, key: string): PreparedLogo {
  const { width, opacity } = config.logo;
  const file = path.join(root, key + '.png');
  if (!fs.existsSync(file)) {
    const tmp = file + '.' + process.pid + '.png';
    execFileSync('ffmpeg', ['-v', 'error', '-nostdin', '-y', '-i', config.logo.path, '-filter_threads', '1',
      '-vf', `scale=${width}:-1,format=rgba,colorchannelmixer=aa=${opacity}`, '-threads', '1', tmp], { timeout: 30_000 });
    fs.renameSync(tmp, file);
  }
  return { path: file, width, height: fs.readFileSync(file).readUInt32BE(20) };
}
