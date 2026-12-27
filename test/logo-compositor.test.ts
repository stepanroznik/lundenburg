import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { prepareLogo } from '../src/logo.js';
import { buildFfmpegArgs } from '../src/playout.js';
import { buildScheduleEntries } from '../src/schedule.js';
import { config, item } from './helpers.js';

const ffmpegAvailable = spawnSync('ffmpeg', ['-version'], { stdio: 'ignore' }).status === 0;

test('train returns to the static logo and holds it through EOF',
  { skip: !ffmpegAvailable, timeout: 30_000 }, () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'lkp-logo-compositor-'));
    try {
      const c = config(root);
      c.video.width = 320;
      c.video.height = 240;
      c.logo = { ...c.logo, path: path.resolve('assets/logo/lkp-logo.svg'), width: 120, left: 64, top: 64 };

      const media = item('a', 1);
      const entry = buildScheduleEntries([media], 'seed', 0, 10_000)[0]!;
      const frameBytes = c.video.width * c.video.height * 3 / 2;
      const render = (animate: boolean): Buffer => {
        const logo = prepareLogo(c);
        const args = buildFfmpegArgs(entry, media, 0, 3000, animate, c, logo);
        const filter = args[args.indexOf('-filter_complex') + 1]!;
        // Exercise the production compositor with synthetic programme pixels,
        // without invoking playout, a schedule database or an output service.
        const result = spawnSync('ffmpeg', ['-hide_banner', '-loglevel', 'error',
          '-filter_complex_threads', '1', '-f', 'lavfi', '-i', 'color=c=0x336699:s=320x240:r=30:d=3',
          '-framerate', '30', '-i', args[args.indexOf('-framerate') + 3]!, '-filter_complex', filter, '-map', '[v]',
          '-an', '-c:v', 'rawvideo', '-threads', '1', '-pix_fmt', 'yuv420p', '-f', 'rawvideo', 'pipe:1'],
        { maxBuffer: 16 * 1024 * 1024, timeout: 15_000 });
        assert.equal(result.status, 0, result.error?.message ?? result.stderr.toString());
        assert.equal(result.stdout.length, frameBytes * 90);
        return result.stdout;
      };
      const cold = render(false).subarray(0, frameBytes);
      // Cover both a frame-aligned endpoint and a duration between frames.
      for (const durationMs of [1100, 1117]) {
        c.logo.transitionDurationMs = durationMs;
        const animation = render(true);
        const first = animation.subarray(0, frameBytes);
        assert.equal(animation.subarray(frameBytes * 15, frameBytes * 16).equals(first), false,
          'the train still animates');
        for (const frame of [Math.ceil(durationMs * 30 / 1000), 60, 89]) {
          assert.ok(animation.subarray(frame * frameBytes, (frame + 1) * frameBytes).equals(first),
            `frame ${frame} must restore and hold the original clean logo`);
        }

        assert.ok(first.subarray(0, 320 * 240).equals(cold.subarray(0, 320 * 240)),
          'the resting logo must keep its cold-start position and luma');
      }
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

test('repair only known programme marks, leaving clean masters and intermissions alone', () => {
  const c = config('/tmp/lkp-cover-test');
  const media = item('unser-sandmaennchen', 1);
  const entry = buildScheduleEntries([media], 'seed', 0, 10000)[0]!;
  const filter = (show: string, broadcaster?: string, id = 'mock', source = 'mediathek', hidden = false) => {
    const current = { ...item(show, 1), id, technical: { acquisition: { source, broadcaster } } };
    const args = buildFfmpegArgs(hidden ? { ...entry, listingVisibility: 'hidden' } : entry, current,
      4000, 6000, false, c, { path: '/test.png', width: 120, height: 70 });
    const graph = args[args.indexOf('-filter_complex') + 1]!;
    assert.doesNotMatch(graph, /drawbox|\[1:v:0\]scale/);
    return graph;
  };
  assert.match(filter('sesamstrasse', 'KiKA'), /delogo=x=120:y=32:w=14:h=102,delogo=x=88:y=68:w=108:h=50/);
  assert.match(filter('bob-a-bobek', 'ČT', 'mock', 'ct'), /setsar=24,delogo=x=146:y=54:w=86:h=62,setsar=1,delogo=x=236:y=64/);
  assert.match(filter('byl-jednou-jeden-zivot', 'ČT', 'mock', 'ct'), /delogo=x=146:y=66:w=86:h=62/);
  assert.match(filter('rakosnicek', 'ČT', 'mock', 'ct'), /delogo=x=236:y=64:w=170:h=44/);
  const short = filter('bob-a-bobek', 'ČT', '1e716e850673ad7fb20aa750', 'ct');
  assert.match(short, /delogo=x=238:y=56:w=36:h=54/);
  assert.doesNotMatch(short, /w=170/);
  assert.match(filter('rakosnicek', 'ČT', '285f39b9620bf24040df9170', 'ct'), /delogo=x=236:y=66:w=36:h=62/);
  assert.match(filter('tolle-tiere', 'ORF'), /delogo=x=64:y=50:w=106/);
  assert.match(filter('servus-kasperl', 'ORF'), /delogo=x=168:y=58:w=52/);
  assert.match(filter('unsere-heimat', 'ORF', '474b74ec5f1aaac9ebafaf3e'), /delogo=x=54:y=46:w=238/);
  assert.match(filter('unsere-heimat', 'ARD'), /delogo=x=138:y=66:w=162/);
  assert.match(filter('unsere-heimat', '3Sat'), /delogo=x=94:y=74:w=70/);
  assert.doesNotMatch(filter('servus-kasperl', 'ORF', '225f1e9815916184b8d7bae7'), /delogo/);
  assert.doesNotMatch(filter('unser-sandmaennchen', 'KiKA'), /delogo/);
  assert.doesNotMatch(filter('sesamstrasse', undefined, 'mock', 'youtube'), /delogo/);
  assert.doesNotMatch(filter('sesamstrasse', 'KiKA', 'mock', 'mediathek', true), /delogo|overlay/);
  c.video.width = 960;
  c.video.height = 540;
  assert.match(filter('sesamstrasse', 'KiKA'), /delogo=x=60:y=16:w=8:h=52,delogo=x=44:y=34:w=54:h=26/);
});

test('the moving train hides the watermark but retains the picture through the open tracks and final hold',
  { skip: !ffmpegAvailable, timeout: 30000 }, () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'lkp-cover-'));
    try {
      const c = config(root);
      c.logo.path = path.resolve('assets/logo/lkp-logo.svg');
      c.logo.width = 120;
      c.logo.transitionDurationMs = 2200;
      const logo = prepareLogo(c);
      // Measure the actual raster. The P opening and the gap between the
      // L and K must stay clear on video, including the thin white edge.
      assert.equal(logo.width, 120);
      assert.equal(logo.height, 73);
      const rgba = execFileSync('ffmpeg', ['-v', 'error', '-threads', '1', '-i', logo.sequence!,
        '-threads', '1', '-pix_fmt', 'rgba', '-f', 'rawvideo', 'pipe:1'], { maxBuffer: 3_000_000 });
      const stride = logo.width * logo.height * 4;
      assert.equal(rgba.length, 67 * stride);
      let sawGreen = false;
      for (let frame = 0; frame < 67; frame++) {
        const at = (x: number, y: number) => frame * stride + 4 * (y * logo.width + x);
        for (let y = 22; y <= 27; y++) {
          for (let x = 90; x <= 96; x++) assert.ok(rgba[at(x, y) + 3]! <= 5, 'P opening');
          for (let x = 20; x <= 22; x++) assert.ok(rgba[at(x, y) + 3]! <= 5, 'letter spacing');
        }
        // Just above the windows the wave reaches the tail but never enters the cab.
        if (rgba[at(79, 57) + 1]! > rgba[at(79, 57)]!) sawGreen = true;
        for (let x = 84; x < 97; x++) {
          const pixel = at(x, 57);
          assert.ok(rgba[pixel]! > 190 && rgba[pixel + 1]! < 65, 'cab must stay raspberry');
        }
      }
      assert.ok(sawGreen, 'the colour wave must reach the rear of the train');
      const media = item('byl-jednou-jeden-zivot', 1);
      const entry = buildScheduleEntries([media], 'seed', 0, 10000)[0]!;
      const args = buildFfmpegArgs(entry, media, 0, 3000, true, c, logo);
      const filter = args[args.indexOf('-filter_complex') + 1]!;
      // Change the two simulated source marks independently of the picture.
      // An opaque rectangle would pass the first comparison but fail the second.
      const pixels = (picture: string, mark: string) => {
        const input = `color=c=${picture}:s=1920x1080:r=30:d=3,` +
          `drawbox=x=152:y=72:w=74:h=50:color=${mark}:t=fill,drawbox=x=240:y=80:w=160:h=36:color=${mark}:t=fill`;
        const result = spawnSync('ffmpeg', ['-v', 'error', '-filter_complex_threads', '1',
          '-f', 'lavfi', '-i', input,
          '-framerate', '30', '-i', logo.sequence!, '-filter_complex', filter + ';[v]crop=252:60:150:66[check]',
          '-map', '[check]', '-threads', '1', '-pix_fmt', 'yuv420p', '-f', 'rawvideo', 'pipe:1'],
        { maxBuffer: 4000000, timeout: 10000 });
        assert.equal(result.status, 0, result.stderr.toString());
        assert.equal(result.stdout.length, 252 * 60 * 1.5 * 90);
        return result.stdout;
      };
      const red = pixels('red', 'white');
      assert.ok(red.equals(pixels('red', 'black')));
      const blue = pixels('blue', 'white');
      // Inside the P counter, above the train, on every frame.
      for (let i = 0; i < 90; i++) {
        const at = i * 252 * 60 * 1.5 + (84 - 66) * 252 + (298 - 150);
        assert.ok(red[at]! > blue[at]! + 25, `picture hidden at frame ${i}`);
      }
    } finally { fs.rmSync(root, { recursive: true, force: true }); }
  });
