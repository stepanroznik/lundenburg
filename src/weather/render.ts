import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { bundle } from '@remotion/bundler';
import { renderMedia, renderStill, selectComposition } from '@remotion/renderer';
import type { Episode } from './model.js';
import type { RegionMap } from './geography.js';
import type { WeatherConfig } from './config.js';
import { writeWeatherSounds } from './sounds.js';
import { prepareAtlas } from './atlas-cache.js';

async function bundleWeather(outDir: string): Promise<string> {
  return bundle({
    outDir,
    entryPoint: path.resolve('src/weather/video/index.tsx'),
    publicDir: path.resolve('runtime/weather/public'),
    // NodeNext source imports use .js specifiers; Webpack must also resolve
    // those specifiers to the original .ts/.tsx files before compilation.
    webpackOverride: (configuration) => ({
      ...configuration,
      resolve: {
        ...configuration.resolve,
        extensionAlias: {
          ...configuration.resolve?.extensionAlias,
          '.js': ['.js', '.ts', '.tsx'],
        },
      },
    }),
  });
}

export function prepareSting(): void {
  const root = 'runtime/weather/public';
  fs.mkdirSync(root, { recursive: true });
  fs.cpSync('assets/weather/fonts', path.join(root, 'fonts'), { recursive: true });
  writeWeatherSounds(root);
}
export async function renderEpisode(episode: Episode, output: string, c: WeatherConfig, options: { still?: number; scale?: number; frames?: [number, number] } = {}): Promise<void> {
  const started = Date.now();
  const mapPath = 'assets/weather/region.json';
  if (!fs.existsSync(mapPath)) throw new Error('Real map snapshot missing. Run npm run weather:map first.');
  const map = JSON.parse(fs.readFileSync(mapPath, 'utf8')) as RegionMap;
  if (!map.features?.length) throw new Error('Real map snapshot is empty');
  prepareSting();
  const atlas = prepareAtlas(map);
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'lkp-weather-bundle-'));
  try {
    const serveUrl = await bundleWeather(directory);
    const browserExecutable = process.env.WEATHER_BROWSER || ['/usr/bin/chromium', '/usr/bin/chromium-browser', '/usr/bin/chromium-headless-shell', '/usr/bin/google-chrome'].find(p => fs.existsSync(p));
    const inputProps = { episode, atlas };
    const composition = await selectComposition({ serveUrl, id: 'Weather', inputProps, ...(browserExecutable ? { browserExecutable } : {}) });
    const setupMs = Date.now() - started;
    const common = { serveUrl, composition, inputProps, outputLocation: output, ...(browserExecutable ? { browserExecutable } : {}) };
    if (options.still !== undefined) { await renderStill({ ...common, output, frame: options.still, imageFormat: 'png', scale: options.scale ?? 1 }); return; }
    let lastProgress = -1;
    let renderedDoneIn: number | null = null;
    let encodedDoneIn: number | null = null;
    const concurrency = Math.max(1, Math.min(os.availableParallelism(), Number(process.env.WEATHER_RENDER_CONCURRENCY) || c.concurrency));
    const result = await renderMedia({ ...common, codec: 'h264', audioCodec: 'aac', audioBitrate: '192k', videoBitrate: '3800k', pixelFormat: 'yuv420p', x264Preset: 'medium', concurrency, scale: options.scale ?? 1, ...(options.frames ? { frameRange: options.frames } : {}), onProgress: (p) => {
      renderedDoneIn = p.renderedDoneIn ?? renderedDoneIn;
      encodedDoneIn = p.encodedDoneIn ?? encodedDoneIn;
      const percent = Math.floor(p.progress * 100);
      if (percent !== lastProgress && percent % 10 === 0) { lastProgress = percent; process.stdout.write(`\rRendering ${percent}%`); }
    } });
    const timing = { setupMs, framesMs: renderedDoneIn, encodingMs: encodedDoneIn, totalMs: Date.now() - started, concurrency, frameCount: options.frames ? options.frames[1] - options.frames[0] + 1 : episode.durationInFrames, slowestFrames: result.slowestFrames };
    fs.writeFileSync(path.join(path.dirname(output), options.frames ? 'preview-render-timing.json' : 'render-timing.json'), JSON.stringify(timing, null, 2));
    process.stdout.write(`\nRender timing: ${JSON.stringify(timing)}\n`);
  } finally { fs.rmSync(directory, { recursive: true, force: true }); }
}
