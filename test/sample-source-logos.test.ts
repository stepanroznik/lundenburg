import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { sampleSourceLogos } from '../scripts/sample-source-logos.js';
import { LkpDatabase } from '../src/database.js';
import { config, item } from './helpers.js';

test('source logo sheets are grouped by show and broadcaster and skip missing files', (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'lkp-logo-sheets-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const video = path.join(root, 'a.mp4');
  execFileSync('ffmpeg', ['-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc=s=640x480:r=5:d=4', '-pix_fmt', 'yuv420p', video]);

  const database = new LkpDatabase(config(root).storage.database);
  database.upsertMedia([
    { ...item('a', 1, 4000), mediaPath: video, technical: { acquisition: { broadcaster: 'KiKA' } } },
    { ...item('b', 1, 4000), mediaPath: path.join(root, 'missing.mp4') },
  ]);
  database.close();

  const out = path.join(root, 'out');
  sampleSourceLogos(config(root), out);

  const index = fs.readFileSync(path.join(out, 'index.txt'), 'utf8');
  assert.deepEqual(fs.readdirSync(out).sort(), ['a__kika.png', 'index.txt']);
  assert.match(index, /a__kika\.png\ta\tKiKA\n {2}row 1: Show a - /);
  const size = execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'stream=width,height', '-of', 'csv=p=0', path.join(out, 'a__kika.png')]);
  assert.equal(size.toString().trim(), '1920,1080');
});
