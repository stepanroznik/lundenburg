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

test('source plates use the actual programme and leave clean masters uncovered', () => {
  const c = config('/tmp/lkp-cover-test');
  const media = item('unser-sandmaennchen', 1);
  const entry = buildScheduleEntries([media], 'seed', 0, 10000)[0]!;
  const filter = (show: string, broadcaster?: string, id = 'mock', source = 'mediathek', hidden = false) => {
    const current = { ...item(show, 1), id, technical: { acquisition: { source, broadcaster } } };
    const args = buildFfmpegArgs(hidden ? { ...entry, listingVisibility: 'hidden' } : entry, current,
      4000, 6000, false, c, { path: '/test.png', width: 120, height: 70 });
    return args[args.indexOf('-filter_complex') + 1]!;
  };
  assert.match(filter('sesamstrasse', 'KiKA'), /drawbox=x=70:y=24:w=144:h=116/);
  assert.match(filter('rakosnicek', 'ČT', 'mock', 'ct'), /drawbox=x=136:y=44:w=280:h=88/);
  assert.match(filter('tolle-tiere', 'ORF'), /drawbox=x=50:y=34:w=136/);
  assert.match(filter('servus-kasperl', 'ORF'), /drawbox=x=50:y=34:w=188/);
  assert.match(filter('unsere-heimat', 'ORF', '474b74ec5f1aaac9ebafaf3e'), /drawbox=x=44:y=34:w=248/);
  assert.match(filter('unsere-heimat', 'ARD'), /drawbox=x=124:y=48:w=192/);
  assert.match(filter('unsere-heimat', '3Sat'), /drawbox=x=78:y=60:w=162/);
  assert.doesNotMatch(filter('servus-kasperl', 'ORF', '225f1e9815916184b8d7bae7'), /drawbox/);
  assert.doesNotMatch(filter('unser-sandmaennchen', 'KiKA'), /drawbox/);
  assert.doesNotMatch(filter('sesamstrasse', undefined, 'mock', 'youtube'), /drawbox/);
  assert.doesNotMatch(filter('sesamstrasse', 'KiKA', 'mock', 'mediathek', true), /drawbox|overlay/);
});

test('source pixels cannot leak through the moving train, its transparent holes or the final hold',
  { skip: !ffmpegAvailable, timeout: 30000 }, () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'lkp-cover-'));
    try {
      const c = config(root);
      c.logo.path = path.resolve('assets/logo/lkp-logo.svg');
      c.logo.width = 120;
      c.logo.transitionDurationMs = 2200;
      const logo = prepareLogo(c);
      // Sample the strip above the windows in every 120 px frame. The
      // rainbow must reach the tail without recolouring the cab itself.
      const strip = execFileSync('ffmpeg', ['-v', 'error', '-threads', '1', '-i', logo.sequence!,
        '-filter_threads', '1', '-vf', 'format=rgb24,crop=18:1:79:52',
        '-threads', '1', '-f', 'rawvideo', 'pipe:1']);
      assert.equal(strip.length, 67 * 18 * 3);
      let sawGreen = false;
      for (let offset = 0; offset < strip.length; offset += 18 * 3) {
        if (strip[offset + 1]! > strip[offset]!) sawGreen = true;
        for (let x = 5; x < 18; x++) {
          const pixel = offset + x * 3;
          assert.ok(strip[pixel]! > 190 && strip[pixel + 1]! < 65, 'cab must stay raspberry');
        }
      }
      assert.ok(sawGreen, 'the colour wave must reach the rear of the train');
      const media = item('byl-jednou-jeden-zivot', 1);
      const entry = buildScheduleEntries([media], 'seed', 0, 10000)[0]!;
      const args = buildFfmpegArgs(entry, media, 0, 3000, true, c, logo);
      const filter = args[args.indexOf('-filter_complex') + 1]!;
      // Compare all Y, U and V samples over the measured ČT watermark for
      // radically different programme pictures, including both ends of the clip.
      const pixels = (colour: string) => {
        const result = spawnSync('ffmpeg', ['-v', 'error', '-filter_complex_threads', '1',
          '-f', 'lavfi', '-i', `color=c=${colour}:s=1920x1080:r=30:d=3`,
          '-framerate', '30', '-i', logo.sequence!, '-filter_complex', filter + ';[v]crop=252:70:150:54[check]',
          '-map', '[check]', '-threads', '1', '-pix_fmt', 'yuv420p', '-f', 'rawvideo', 'pipe:1'],
        { maxBuffer: 4000000, timeout: 10000 });
        assert.equal(result.status, 0, result.stderr.toString());
        assert.equal(result.stdout.length, 252 * 70 * 1.5 * 90);
        return result.stdout;
      };
      assert.ok(pixels('red').equals(pixels('blue')));
    } finally { fs.rmSync(root, { recursive: true, force: true }); }
  });
