import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { LkpDatabase } from '../src/database.js';
import { cachedLoudness } from '../src/loudness.js';
import { maintainLoudness } from '../src/loudness-maintenance.js';
import { loadWeatherConfig } from '../src/weather/config.js';
import { editionWindow, OpenMeteoProvider } from '../src/weather/forecast.js';
import { waitForWeather, weatherRendering } from '../src/weather/rendering.js';
import { config, item } from './helpers.js';

test('a weather service counts as rendering only while its control group holds processes', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'lkp-weather-first-'));
  try {
    const groups = ['system', 'user'].map(name => path.join(root, name));
    assert.equal(weatherRendering(groups), false);
    fs.mkdirSync(groups[1]!);
    fs.writeFileSync(path.join(groups[1]!, 'cgroup.events'), 'populated 1\nfrozen 0\n');
    assert.equal(weatherRendering(groups), true);
    fs.writeFileSync(path.join(groups[1]!, 'cgroup.events'), 'populated 0\nfrozen 0\n');
    assert.equal(weatherRendering(groups), false);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('scheduled downloads wait for a weather render, but not forever', async () => {
  let checks = 0;
  await waitForWeather(() => ++checks < 4, 1);
  assert.equal(checks, 4);
  await waitForWeather(() => true, 1, 10);
});

test('the audio job does not start during a weather render and stops cleanly when one begins', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'lkp-weather-first-'));
  const app = config(root);
  fs.mkdirSync(path.join(root, 'config'));
  fs.mkdirSync(app.media.root);
  for (const name of ['content-acquisition.yaml', 'nacht-acquisition.yaml']) fs.copyFileSync(path.resolve('config', name), path.join(root, 'config', name));
  const db = new LkpDatabase(app.storage.database);
  try {
    const media = [1, 2].map(episode => {
      const mediaPath = path.join(app.media.root, `${episode}.wav`);
      execFileSync('ffmpeg', ['-nostdin', '-v', 'error', '-f', 'lavfi', '-i', 'sine=frequency=620:sample_rate=48000:duration=1', mediaPath]);
      return { ...item('show', episode, 1000), mediaPath };
    });
    db.upsertMedia(media);
    const run = async (weather: () => boolean) => {
      const lines: Array<Record<string, unknown>> = [];
      await maintainLoudness(app, db, { weather }, line => { lines.push(line); });
      return lines;
    };
    assert.deepEqual((await run(() => true)).map(line => line.status), ['waiting']);
    // The weather starts after the first file was picked up.
    let checks = 0;
    const interrupted = await run(() => ++checks > 2);
    assert.deepEqual(interrupted.map(line => line.status), ['deferred', undefined]);
    assert.ok(media.every(entry => !cachedLoudness(entry.mediaPath, app)));
    assert.equal(fs.existsSync(path.join(app.storage.runtimeDirectory, 'loudness.lock')), false);
  } finally { db.close(); fs.rmSync(root, { recursive: true, force: true }); }
});

test('every weather start time is accepted by the generator and leaves the forecast valid in its slot', () => {
  const c = loadWeatherConfig();
  const timer = fs.readFileSync(path.resolve('deploy/systemd/lkp-weather-afternoon.timer'), 'utf8');
  const script = fs.readFileSync(path.resolve('scripts/set-weather-times.sh'), 'utf8');
  const calendar = (text: string) => [...text.matchAll(/^OnCalendar=(\*.+)$/gm)].map(match => match[1]);
  assert.deepEqual(calendar(script), calendar(timer));
  for (const [edition, start, slot] of [['morning', '04:15', '06:05'], ['afternoon', '13:15', '15:00'], ['evening', '16:30', '18:30']] as const) {
    const startMs = Date.parse(`2026-12-31T${start}:00+01:00`), slotMs = Date.parse(`2026-12-31T${slot}:00+01:00`);
    const window = editionWindow(edition, new Date(startMs), c);
    assert.ok(startMs >= window.from.toMillis() - c.generationLeadMinutes * 60_000, `${edition} is due at ${start}`);
    assert.ok(slotMs + 10 * 60_000 <= startMs + c.maxForecastAgeMinutes * 60_000, `${edition} is still valid at ${slot}`);
  }
});

test('the forecast request is tried again after a failure, and an old forecast is not used when all tries fail', async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'lkp-weather-first-')), c = loadWeatherConfig();
  const at = new Date(), hour = Math.floor(at.getTime() / 3_600_000) * 3600, hours = Array.from({ length: 72 }, (_, index) => hour + (index - 12) * 3600);
  const location = { hourly_units: { temperature_2m: '°C', wind_speed_10m: 'km/h' }, hourly: { time: hours, temperature_2m: hours.map(() => 7), weather_code: hours.map(() => 3),
    precipitation_probability: hours.map(() => 10), wind_speed_10m: hours.map(() => 9) } };
  let failures = 2, requests = 0;
  t.mock.method(console, 'warn', () => {});
  t.mock.method(globalThis, 'fetch', async () => {
    requests++;
    if (failures-- > 0) throw new DOMException('The operation was aborted due to timeout', 'TimeoutError');
    return new Response(JSON.stringify([location, location, location, location]));
  });
  try {
    const provider = new OpenMeteoProvider(c, root, [1, 1, 1]);
    assert.equal((await provider.getForecast(at, 'evening')).forecast.stale, false);
    assert.equal(requests, 3);
    const cache = path.join(root, 'last-source.json'), saved = JSON.parse(fs.readFileSync(cache, 'utf8'));
    fs.writeFileSync(cache, JSON.stringify({ ...saved, fetchedAt: new Date(Date.now() - (c.maxForecastAgeMinutes + 1) * 60_000).toISOString() }));
    failures = Infinity; requests = 0;
    await assert.rejects(provider.getForecast(at, 'evening'), /cached forecast expired/);
    assert.equal(requests, 4);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('the weather outweighs other work of the same user but keeps yielding inside its group', () => {
  const unit = fs.readFileSync(path.resolve('deploy/systemd/lkp-weather-afternoon.service'), 'utf8');
  assert.ok(Number(/^CPUWeight=(\d+)$/m.exec(unit)?.[1]) > 100, 'more than the default of other services');
  assert.match(unit, /^CPUAffinity=0$/m);
  assert.match(fs.readFileSync(path.resolve('deploy/systemd/broadcast.slice'), 'utf8'), /^CPUWeight=1000$/m);
});
