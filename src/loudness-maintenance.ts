import fs from 'node:fs';
import path from 'node:path';
import type { AppConfig } from './types.js';
import type { LkpDatabase } from './database.js';
import { BroadcastGuard, Deferred } from './acquisition/io.js';
import { loadAcquisitionConfig } from './acquisition/model.js';
import { stationAssets } from './channel-schedule.js';
import { readBumpers } from './schedule.js';
import { readRotationLibrary } from './intermissions/rotation.js';
import { assertMediaStorage } from './media-storage.js';
import { acquireWeatherLock } from './weather/lock.js';
import { weatherRendering } from './weather/rendering.js';
import { cachedLoudness, prepareLoudness } from './loudness.js';

interface Asset { id: string; path: string; kind: 'ad' | 'generated' | 'programme' }
function inventory(config: AppConfig, db: LkpDatabase, now: number): Asset[] {
  const assets = new Map<string, Asset>();
  const add = (asset: Asset) => { if (!assets.has(asset.path)) assets.set(asset.path, asset); };
  for (const ad of db.listAds(false)) add({ id: ad.id, path: ad.mediaPath, kind: 'ad' });
  for (const clip of readRotationLibrary(config)) add({ id: clip.id, path: clip.mediaPath, kind: 'generated' });
  for (const bumper of readBumpers(config)) add({ id: bumper.character, path: bumper.mediaPath, kind: 'generated' });
  if (config.station?.enabled) for (const asset of stationAssets(config).values()) add({ id: asset.id, path: asset.path, kind: 'generated' });

  const programmes = new Map(db.listMedia().map(item => [item.mediaPath, item]));
  const addScheduled = (file: string, id: string) => {
    const item = programmes.get(file);
    add({ id: item?.id ?? id, path: file, kind: item ? 'programme' : 'generated' });
  };
  for (const entry of db.listSchedule(now, now + 8 * 86_400_000)) {
    addScheduled(entry.mediaPath, entry.mediaId);
    for (const segment of entry.playoutPlan?.segments ?? []) addScheduled(segment.mediaPath, entry.mediaId);
  }
  for (const item of programmes.values()) add({ id: item.id, path: item.mediaPath, kind: 'programme' });
  return [...assets.values()];
}

export async function maintainLoudness(config: AppConfig, db: LkpDatabase, options: {
  report?: boolean; adsOnly?: boolean; generatedOnly?: boolean; limit?: number; minutes?: number; weather?: () => boolean;
}, log: (data: Record<string, unknown>) => void): Promise<void> {
  const now = Date.now();
  assertMediaStorage(config);
  const items = inventory(config, db, now).filter(item =>
    (!options.adsOnly || item.kind === 'ad') && (!options.generatedOnly || item.kind === 'generated'));
  if (options.report) {
    const rows = items.map(item => ({ ...item, loudness: cachedLoudness(item.path, config)?.record ?? null }));
    log({ assets: rows.length, ready: rows.filter(row => row.loudness).length, items: rows });
    return;
  }
  const weather = options.weather ?? weatherRendering;
  if (weather()) { log({ status: 'waiting', reason: 'A weather edition is being made' }); return; }
  const policy = loadAcquisitionConfig(config);
  const until = now + (options.minutes ?? 20) * 60_000;
  const guard = new BroadcastGuard(config, db, policy, until);
  fs.mkdirSync(config.storage.runtimeDirectory, { recursive: true });
  const unlock = acquireWeatherLock(path.join(config.storage.runtimeDirectory, 'loudness.lock'));
  let completed = 0, cached = 0, failed = 0, deferred = 0, stopping = false;
  const stop = () => { stopping = true; };
  process.once('SIGINT', stop); process.once('SIGTERM', stop);
  try {
    for (const item of items) {
      if (stopping || weather() || Date.now() >= until || completed >= (options.limit ?? Infinity)) break;
      if (cachedLoudness(item.path, config)) { cached++; continue; }
      try {
        const measurement = await prepareLoudness(item.path, config, {
          reserveBytes: policy.reserveBytes,
          guard: () => {
            if (stopping) throw new Deferred('Loudness job stopping');
            if (weather()) throw new Deferred('A weather edition is being made');
            guard.check(item.path);
          },
        });
        completed++;
        log({ id: item.id, kind: item.kind, status: 'ready', measurement });
      } catch (error) {
        const status = error instanceof Deferred ? 'deferred' : 'failed';
        if (status === 'deferred') deferred++; else failed++;
        log({ id: item.id, kind: item.kind, status, reason: error instanceof Error ? error.message : String(error) });
      }
    }
    log({ assets: items.length, completed, cached, failed, deferred, pending: items.length - completed - cached });
  } finally { unlock(); process.off('SIGINT', stop); process.off('SIGTERM', stop); }
}
