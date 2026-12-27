import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { prepareLogo } from '../src/logo.js';
import { logoCoverFor, plateRect, validateLogoCovers } from '../src/logo-cover.js';
import { buildFfmpegArgs } from '../src/playout.js';
import { buildScheduleEntries } from '../src/schedule.js';
import { config, item } from './helpers.js';

const area = { x: 80, y: 40, width: 320, height: 120 };

test('source logo covers are chosen by show and broadcaster, first match first', () => {
  const media = item('a', 1);
  media.technical = { acquisition: { broadcaster: 'ČT' } };
  const entry = buildScheduleEntries([media], 'seed', 0, 10_000)[0]!;
  const covers = validateLogoCovers([
    { shows: ['other'], area },
    { shows: [entry.showId], broadcasters: ['ORF'], area },
    { broadcasters: ['ČT'], area: { ...area, x: 90 } },
    { shows: [entry.showId], area },
  ]);
  assert.equal(logoCoverFor(covers, entry, media), covers[2]);
  assert.equal(logoCoverFor(covers, entry, undefined), covers[3]);
  assert.equal(logoCoverFor(covers.slice(0, 2), entry, media), undefined);
  assert.equal(logoCoverFor(undefined, entry, media), undefined);
  assert.throws(() => validateLogoCovers([{ area }]), /shows or broadcasters/);
  assert.throws(() => validateLogoCovers([{ shows: ['a'], area: { ...area, x: 900 } }]), /top-left quarter/);
  assert.throws(() => validateLogoCovers([{ shows: [], area }]), /non-empty/);
});

const ffmpegAvailable = spawnSync('ffmpeg', ['-version'], { stdio: 'ignore' }).status === 0;

test('the backplate hides the source logo for the whole programme and only where configured',
  { skip: !ffmpegAvailable, timeout: 60_000 }, () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'lkp-logo-cover-'));
    try {
      const c = config(root);
      c.video.width = 960;
      c.video.height = 540;
      c.logo = { ...c.logo, path: path.resolve('assets/logo/lkp-logo.svg'), width: 60, left: 48, top: 27 };
      const logo = prepareLogo(c);
      const media = item('a', 1);
      const entry = buildScheduleEntries([media], 'seed', 0, 10_000)[0]!;
      const source = { x: area.x / 2, y: area.y / 2, width: area.width / 2, height: area.height / 2 };
      const frameBytes = 960 * 540 * 3 / 2;
      const render = (animate: boolean): Buffer => {
        const args = buildFfmpegArgs(entry, media, 0, 2000, animate, c, logo);
        const filter = args[args.indexOf('-filter_complex') + 1]!;
        const stills = args.flatMap((arg, i) => arg === '-i' && args[i + 1]!.endsWith('.png')
          ? ['-framerate', '30', '-i', args[i + 1]!] : []);
        // A black box stands in for the broadcaster's logo.
        const result = spawnSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-filter_complex_threads', '1',
          '-f', 'lavfi', '-i', `color=c=0x336699:s=960x540:r=30:d=2,drawbox=x=${source.x}:y=${source.y}:w=${source.width}:h=${source.height}:color=black:t=fill`,
          ...stills, '-filter_complex', filter, '-map', '[v]', '-an', '-c:v', 'rawvideo', '-pix_fmt', 'yuv420p', '-f', 'rawvideo', 'pipe:1'],
        { maxBuffer: 64 * 1024 * 1024, timeout: 30_000 });
        assert.equal(result.status, 0, result.error?.message ?? result.stderr.toString());
        assert.equal(result.stdout.length, frameBytes * 60);
        return result.stdout;
      };
      const luma = (video: Buffer, frame: number, x: number, y: number) => video[frame * frameBytes + y * 960 + x]!;
      const corners = [[source.x, source.y], [source.x + source.width - 1, source.y],
        [source.x, source.y + source.height - 1], [source.x + source.width - 1, source.y + source.height - 1]] as const;

      const plain = render(false);
      assert.ok(luma(plain, 0, ...corners[3]) < 40, 'without a rule the source logo stays visible');

      c.logo.covers = [{ shows: [entry.showId], area }];
      for (const animate of [false, true]) {
        const covered = render(animate);
        for (const frame of [0, 15, 59]) for (const corner of corners) {
          // Only the plate or the bug above it may show inside the source logo's box.
          assert.notEqual(luma(covered, frame, ...corner), luma(plain, 0, ...corners[3]), `frame ${frame} at ${corner}`);
        }
        assert.ok(luma(covered, 59, ...corners[3]) > 220, 'plate over the far corner');
        assert.equal(luma(covered, 59, 900, 500), luma(plain, 59, 900, 500), 'the rest of the picture is untouched');
      }
      const rect = plateRect(c.logo.covers[0]!, c, logo);
      assert.ok(rect.x <= source.x && rect.y <= source.y && rect.x + rect.width >= source.x + source.width &&
        rect.y + rect.height >= source.y + source.height);

      c.logo.covers = [{ shows: ['other'], area }];
      assert.ok(render(false).equals(plain), 'other shows are unaffected');
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });
