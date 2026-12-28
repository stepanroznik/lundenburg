import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { prepareLogo } from '../src/logo.js';
import { logoTreatment, sourceMark } from '../src/logo-cover.js';
import { buildFfmpegArgs } from '../src/playout.js';
import { buildScheduleEntries } from '../src/schedule.js';
import { config, item } from './helpers.js';

const ffmpegAvailable = spawnSync('ffmpeg', ['-version'], { stdio: 'ignore' }).status === 0;

test('repair only known programme marks, leaving clean masters and intermissions alone', () => {
  const c = config('/tmp/lkp-cover-test');
  const media = item('unser-sandmaennchen', 1);
  const entry = buildScheduleEntries([media], 'seed', 0, 10000)[0]!;
  const filter = (show: string, broadcaster?: string, id = 'mock', source = 'mediathek', hidden = false) => {
    const current = { ...item(show, 1), id, technical: { acquisition: { source, broadcaster } } };
    const args = buildFfmpegArgs(hidden ? { ...entry, listingVisibility: 'hidden' } : entry, current,
      4000, 6000, false, c, { path: '/test.png', width: 120, height: 70 });
    const graph = args[args.indexOf('-filter_complex') + 1]!;
    assert.doesNotMatch(graph, /\[1:v:0\]scale/);
    // The only plates are black ones on a black bar, and they end where the picture starts.
    const edge = { 'bob-a-bobek': 220, rakosnicek: id === '285f39b9620bf24040df9170' ? 220 : 260, 'byl-jednou-jeden-zivot': 60 }[show] ?? 0;
    for (const [, x, w, colour] of graph.matchAll(/drawbox=x=(\d+):y=\d+:w=(\d+):h=\d+:color=(\w+)/g)) {
      assert.ok(colour === 'black' && edge && Number(x) + Number(w) === edge, `plate over the picture in ${show}`);
    }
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

test('the repaired corner unwraps and returns to a translucent still without exposing a source mark',
  { skip: !ffmpegAvailable, timeout: 90000 }, () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'lkp-cover-'));
    try {
      const c = config(root);
      c.logo.path = path.resolve('assets/logo/lkp-logo.svg');
      c.logo.width = 92;
      c.logo.transitionDurationMs = 1117;
      const logo = prepareLogo(c);
      assert.equal(logo.width, 92);
      assert.equal(logo.height, 102);
      assert.ok(logo.repaired && logo.sequence && logo.repaired.sequence);
      for (const sequence of [logo.sequence, logo.repaired.sequence]) {
        const first = fs.readFileSync(sequence.replace('%03d', '000'));
        assert.ok(first.equals(fs.readFileSync(sequence.replace('%03d', '034'))));
        assert.ok(!first.equals(fs.readFileSync(sequence.replace('%03d', '015'))));
      }
      const media = item('byl-jednou-jeden-zivot', 1);
      const entry = { ...buildScheduleEntries([media], 'seed', 0, 10000)[0]!, id: 'two' };
      const args = buildFfmpegArgs(entry, media, 0, 3000, true, c, logo);
      assert.ok(args.includes(logo.repaired.sequence));
      const cold = buildFfmpegArgs(entry, media, 5000, 3000, false, c, logo);
      assert.ok(cold.includes(logo.repaired.path));
      assert.ok(buildFfmpegArgs(entry, media, 0, 800, true, c, logo).includes(logo.repaired.path));
      assert.ok(buildFfmpegArgs({ ...entry, id: 'one' }, media, 0, 3000, true, c, logo).includes(logo.repaired.path));
      assert.ok(buildFfmpegArgs({ ...entry, id: 'one' }, media, 0, 3000, 'always', c, logo).includes(logo.repaired.sequence));
      assert.ok(buildFfmpegArgs(entry, item('other', 1), 0, 3000, true, c, logo).includes(logo.sequence));
      const filter = args[args.indexOf('-filter_complex') + 1]!;
      // Change the two simulated source marks independently of the picture.
      // An opaque rectangle would pass the first comparison but fail the second.
      const pixels = (picture: string, mark: string) => {
        const input = `color=c=${picture}:s=1920x1080:r=30:d=3,` +
          `drawbox=x=152:y=72:w=74:h=50:color=${mark}:t=fill,drawbox=x=240:y=80:w=160:h=36:color=${mark}:t=fill`;
        const result = spawnSync('ffmpeg', ['-v', 'error', '-filter_complex_threads', '1',
          '-f', 'lavfi', '-i', input,
          '-framerate', '30', '-i', logo.repaired!.sequence!, '-filter_complex', filter + ';[v]crop=252:60:150:66[check]',
          '-map', '[check]', '-threads', '1', '-pix_fmt', 'yuv420p', '-f', 'rawvideo', 'pipe:1'],
        { maxBuffer: 4000000, timeout: 10000 });
        assert.equal(result.status, 0, result.stderr.toString());
        assert.equal(result.stdout.length, 252 * 60 * 1.5 * 90);
        return result.stdout;
      };
      const red = pixels('red', 'white');
      assert.ok(red.equals(pixels('red', 'black')));
      const blue = pixels('blue', 'white');
      const bytes = 252 * 60 * 1.5;
      for (const i of [34, 60, 89]) assert.ok(red.subarray(i*bytes, (i+1)*bytes).equals(red.subarray(0,bytes)));
      assert.ok(!red.subarray(15*bytes, 16*bytes).equals(red.subarray(0, bytes)));
      // At the feathered edge the underlying picture must remain visible.
      for (let i = 0; i < 90; i++) {
        const at = i * 252 * 60 * 1.5 + (84 - 66) * 252 + (168 - 150);
        assert.ok(red[at]! > blue[at]! + 25, `picture hidden at frame ${i}`);
      }
    } finally { fs.rmSync(root, { recursive: true, force: true }); }
  });

test('the blur matte covers each source rectangle and fades out softly instead of ending in a box',
  { skip: !ffmpegAvailable, timeout: 60000 }, () => {
    const entry = buildScheduleEntries([item('tolle-tiere', 1)], 'seed', 0, 10000)[0]!;
    const treatment = logoTreatment(sourceMark(entry)!, { width: 1920, height: 1080 }, { width: 92, height: 102 });
    const { filters } = treatment;
    const matte = filters.slice(filters.indexOf('color=black:s='), filters.indexOf('[cover]'));
    const [, width, height] = matte.match(/s=(\d+)x(\d+)/)!.map(Number);
    const [, left, top] = filters.match(/overlay=(\d+):(\d+):format=yuv420$/)!.map(Number);
    const result = spawnSync('ffmpeg', ['-v', 'error', '-filter_complex', matte, '-frames:v', '1',
      '-pix_fmt', 'gray', '-f', 'rawvideo', 'pipe:1'], { maxBuffer: 4000000, timeout: 30000 });
    assert.equal(result.status, 0, result.stderr.toString());
    const at = (x: number, y: number) => result.stdout[(y - top!) * width! + x - left!]!;
    // The ORF rectangle is opaque across the whole width of the mark.
    for (const x of [72, 117, 162]) assert.ok(at(x, 76) > 240, `mark uncovered at ${x}`);
    for (const corner of [0, width! - 1, width! * (height! - 1), width! * height! - 1]) assert.ok(result.stdout[corner]! < 8);
    // No step between neighbouring pixels is large enough to read as an edge.
    for (let y = 0; y < height!; y++) for (let x = 1; x < width!; x++) {
      assert.ok(Math.abs(result.stdout[y * width! + x]! - result.stdout[y * width! + x - 1]!) < 24);
    }
  });

test('the blur never mixes the black bar into a picture of any width',
  { skip: !ffmpegAvailable, timeout: 60000 }, () => {
    // 988x720 starts at x=219 in the 1080p raster, not at the 4:3 position.
    // The 16:9 files carry their bars, so their edge is the one measured for the mark.
    for (const [mark, width, height, edge, id] of [['ct', 988, 720, 218], ['ctPillar', 720, 576, 284],
      ['ct', 1920, 1080, 220], ['ctOne', 1920, 1080, 220], ['ctOneLower', 1920, 1080, 220],
      ['ctPillar', 1920, 1080, 260], ['swr', 1920, 1080, 256, 'fd724c03bb120c72e5fa982c']] as const) {
      const media = item('bob-a-bobek', 1);
      if (id) media.id = id;
      media.technical = { streams: [{ codec_type: 'video', width, height }] };
      const { filters } = logoTreatment(mark, { width: 1920, height: 1080 }, { width: 92, height: 102 }, media);
      const result = spawnSync('ffmpeg', ['-v', 'error', '-filter_complex_threads', '1', '-f', 'lavfi', '-i',
        `color=black:s=1920x1080,drawbox=x=${edge}:y=0:w=${1920 - edge}:h=1080:color=white:t=fill`,
        '-vf', 'format=yuv420p,' + filters.slice(Math.max(0, filters.search(/(drawbox=[^,]*,)*split\[scene\]/))), '-frames:v', '1',
        '-pix_fmt', 'gray', '-f', 'rawvideo', 'pipe:1'], { maxBuffer: 4000000, timeout: 30000 });
      assert.equal(result.status, 0, result.stderr.toString());
      for (let y = 40; y < 140; y++) {
        assert.ok(result.stdout[y * 1920 + edge - 1]! < 3 && result.stdout[y * 1920 + edge]! > 252, `${mark} ${width}x${height} row ${y}`);
      }
    }
  });
