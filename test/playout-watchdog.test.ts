import { usableCores, encoderCommand, transmitterCommand } from '../src/playout.js';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { test } from 'node:test';
import { LkpDatabase } from '../src/database.js';
import { hlsPlaylistStale, runBroadcast } from '../src/playout.js';
import { OutputHeartbeat, startSystemdWatchdog } from '../src/playout-watchdog.js';
import { loadConfig } from '../src/config.js';
import { config, item } from './helpers.js';

const ffmpegAvailable = spawnSync('ffmpeg', ['-version'], { stdio: 'ignore' }).status === 0;

test('heartbeat is healthy while output flows or playout waits deliberately', async () => {
  let now = 1_000_000;
  const heartbeat = new OutputHeartbeat(() => now);
  assert.equal(heartbeat.healthy(30_000), false, 'not healthy before any output');
  heartbeat.beat(); now += 29_000;
  assert.equal(heartbeat.healthy(30_000), true);
  now += 2_000;
  assert.equal(heartbeat.healthy(30_000), false);
  let release!: () => void;
  const waiting = heartbeat.idle(new Promise<void>(resolve => { release = resolve; }));
  assert.equal(heartbeat.healthy(30_000), true, 'a deliberate wait counts as healthy');
  release(); await waiting;
  now += 31_000;
  assert.equal(heartbeat.healthy(30_000), false);
});

test('systemd watchdog arms only after output starts and stops feeding when output stalls', t => {
  t.mock.timers.enable({ apis: ['setInterval', 'Date'] });
  const heartbeat = new OutputHeartbeat();
  const messages: string[][] = [];
  const stop = startSystemdWatchdog(heartbeat, { timeoutMs: 8000, stallMs: 5000,
    env: { NOTIFY_SOCKET: '/run/systemd/notify' }, notify: m => messages.push(m) });
  t.mock.timers.tick(4000);
  assert.deepEqual(messages, [], 'startup work must never be judged by the watchdog');
  heartbeat.beat(); t.mock.timers.tick(2000);
  assert.deepEqual(messages, [['WATCHDOG_USEC=8000000', 'WATCHDOG=1']]);
  heartbeat.beat(); t.mock.timers.tick(2000);
  assert.deepEqual(messages.at(-1), ['WATCHDOG=1']);
  const fed = messages.length;
  t.mock.timers.tick(2000);
  assert.equal(messages.length, fed + 1, 'four seconds of silence is still within the stall limit');
  for (let step = 0; step < 5; step += 1) t.mock.timers.tick(2000);
  assert.equal(messages.length, fed + 1, 'feeding stops once output has been silent for the stall limit');
  stop();
  assert.doesNotThrow(() => startSystemdWatchdog(heartbeat, { timeoutMs: 8000, stallMs: 5000, env: {} })(),
    'outside systemd the watchdog is inert');
});

test('a relay which stops updating its playlist is detected only while transport flows', t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'lkp-hls-stale-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const c = config(root);
  fs.mkdirSync(c.internet.hlsDirectory, { recursive: true });
  const playlist = path.join(c.internet.hlsDirectory, 'stream.m3u8');
  let now = Date.now();
  const heartbeat = new OutputHeartbeat(() => now);
  heartbeat.beat();
  fs.writeFileSync(playlist, '#EXTM3U\n');
  for (let elapsed = 0; elapsed < 60_000; elapsed += 1000) { now += 1000; heartbeat.beat(); }
  assert.match(hlsPlaylistStale(c, heartbeat, now) ?? '', /has not updated its playlist/);
  fs.utimesSync(playlist, new Date(now), new Date(now));
  assert.equal(hlsPlaylistStale(c, heartbeat, now), undefined);
  now += 120_000; fs.utimesSync(playlist, new Date(now - 120_000), new Date(now - 120_000));
  assert.equal(hlsPlaylistStale(c, heartbeat, now), undefined, 'upstream silence is not blamed on the relay');
});

test('a hung encoder is stopped and recorded instead of silencing the channel until its boundary',
  { skip: !ffmpegAvailable, timeout: 30_000 }, async t => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'lkp-stall-'));
    const originalPath = process.env.PATH;
    t.after(() => { process.env.PATH = originalPath; fs.rmSync(root, { recursive: true, force: true }); });
    const c = config(root);
    c.video = { ...c.video, cpuAffinity: '' };
    c.logo = { ...c.logo, path: path.resolve('assets/logo/lkp-logo.svg') };
    c.schedule.horizonDays = 1;
    const hung = path.join(root, 'hung.mp4');
    fs.writeFileSync(hung, '');
    const realFfmpeg = spawnSync('sh', ['-c', 'command -v ffmpeg'], { encoding: 'utf8' }).stdout.trim();
    const bin = path.join(root, 'bin'); fs.mkdirSync(bin);
    // Simulates a read blocked on the media drive: alive, but no output.
    fs.writeFileSync(path.join(bin, 'ffmpeg'), `#!/bin/sh
for arg do case "$arg" in */hung.mp4) exec sleep 60;; esac; done
exec '${realFfmpeg.replaceAll("'", "'\\''")}' "$@"
`, { mode: 0o755 });
    process.env.PATH = `${bin}:${originalPath}`;
    const db = new LkpDatabase(c.storage.database);
    try {
      const media = { ...item('a', 1, 3 * 86_400_000), mediaPath: hung };
      db.replaceMedia([media]);
      const start = Date.now() - 1000;
      db.insertSchedule([{ id: 'hung-programme', sequence: 0, mediaId: media.id, showId: media.showId,
        showTitle: media.showTitle, episodeTitle: media.episodeTitle, description: '',
        startsAtMs: start, endsAtMs: start + 3 * 86_400_000, durationMs: 3 * 86_400_000, mediaPath: hung, subtitleLanguages: [] }]);
      const begun = Date.now();
      await runBroadcast(db, c, { dryRun: true, once: true, rfAcknowledged: false, verbose: false,
        output: path.join(root, 'out.ts'), outputStallMs: 1500 });
      assert.ok(Date.now() - begun < 15_000, 'the stalled piece must end long before its boundary');
      const [attempt] = db.listPlayback(start, start + 86_400_000);
      assert.equal(attempt?.status, 'failed');
      assert.match(attempt?.error ?? '', /Programme encoder produced no transport/);
    } finally { db.close(); }
  });

test('the encoder yields to the modulator on the core they share', () => {
  const c = config('/tmp/lkp-encoder');
  c.video.cpuAffinity = '1,3';
  assert.deepEqual(encoderCommand(c, ['-i', 'x'], '0-3'), { command: 'taskset', args: ['--cpu-list', '1,3', 'ffmpeg', '-i', 'x'] });
  c.video.nice = 10;
  assert.deepEqual(encoderCommand(c, ['-i', 'x'], '0-3'), { command: 'nice', args: ['-n', '10', 'taskset', '--cpu-list', '1,3', 'ffmpeg', '-i', 'x'] });
  c.video.cpuAffinity = ''; delete c.video.nice;
  assert.deepEqual(encoderCommand(c, ['-i', 'x'], '0-3'), { command: 'ffmpeg', args: ['-i', 'x'] });
});

test('a preview held to core 0 does not ask for the cores of the broadcast', () => {
  const c = config('/tmp/lkp-preview');
  c.video.cpuAffinity = '1,3'; c.broadcast.cpuAffinity = '2,3';
  assert.deepEqual([usableCores('1,3', '0'), usableCores('1,3', '0-3'), usableCores('0-2', '1-3'), usableCores('', '0-3')], [undefined, '1,3', '1,2', undefined]);
  assert.equal(encoderCommand(c, [], '0').command, 'ffmpeg');
  assert.equal(transmitterCommand(c, '0').command, 'python3');
});

test('the modulator is pinned to its own cores when configured', () => {
  const c = config('/tmp/lkp-affinity');
  assert.deepEqual(transmitterCommand(c, '0-3'), { command: 'python3', args: [] });
  c.broadcast.cpuAffinity = '2,3';
  assert.deepEqual(transmitterCommand(c, '0-3'), { command: 'taskset', args: ['--cpu-list', '2,3', 'python3'] });
});

test('nothing between playout and the outputs lies on the system card', () => {
  const live = loadConfig(path.resolve('config/lkp.yaml'));
  assert.match(live.broadcast.fifo, /^\/dev\/shm\//);
  assert.match(live.internet.hlsDirectory, /^\/dev\/shm\//);
});
