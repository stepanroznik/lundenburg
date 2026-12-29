import assert from 'node:assert/strict';
import { test } from 'node:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { discoverSidecars, episodeTitleFromTemplate, findShowMetadataFile, isDiscoverableMediaFile, parseEpisodeFilename } from '../src/media.js';
import { buildFfmpegArgs, internetFfmpegArgs, preparedRangeMatches, scheduleTimeForBroadcast, shiftScheduleForBroadcast } from '../src/playout.js';
import { buildScheduleEntries } from '../src/schedule.js';
import { config, item } from './helpers.js';

test('a prebuffered encoder is reused only for the exact source range', () => {
  assert.equal(preparedRangeMatches({ seekMs: 12000, limitMs: 4000 }, { seekMs: 12000, limitMs: 4000 }), true);
  assert.equal(preparedRangeMatches({ seekMs: 12000, limitMs: 4000 }, { seekMs: 12001, limitMs: 4000 }), false);
  assert.equal(preparedRangeMatches({ seekMs: 12000, limitMs: 4000 }, { seekMs: 12000, limitMs: 3999 }), false);
  assert.equal(preparedRangeMatches({ seekMs: 12000 }, { seekMs: 12000, limitMs: 4000 }), false);
});

test('conventional episode filenames are parsed without duplicating metadata', () => {
  assert.deepEqual(parseEpisodeFilename('S01E03 - Tělesná stráž.mp4'), { season: 1, episode: 3, title: 'Tělesná stráž' });
});

test('nested media inherits metadata from its show root', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'lkp-show-root-'));
  try {
    const nested = path.join(root, 'Bluey', 'download-folder', 'season-1');
    fs.mkdirSync(nested, { recursive: true });
    fs.writeFileSync(path.join(root, 'Bluey', 'show.yaml'), 'id: bluey\ntitle: Bluey\n');
    assert.equal(findShowMetadataFile(root, nested), path.join(root, 'Bluey', 'show.yaml'));
    assert.equal(findShowMetadataFile(root, root), undefined);
    assert.throws(() => findShowMetadataFile(root, path.dirname(root)), /outside media root/);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('incomplete conversion files are excluded from media discovery', () => {
  const extensions = new Set(['.mp4', '.mkv']);
  assert.equal(isDiscoverableMediaFile('Folge 1.mp4', extensions), true);
  assert.equal(isDiscoverableMediaFile('Folge 1.mp4.lkp-partial.mp4', extensions), false);
  assert.equal(isDiscoverableMediaFile('Folge 1.partial.mp4', extensions), false);
});

test('show templates provide German catalogue titles without renaming source media', () => {
  assert.equal(episodeTitleFromTemplate('Staffel {season}, Folge {episode}', { season: 1, episode: 7, title: 'release-name' }), 'Staffel 1, Folge 7');
  assert.equal(episodeTitleFromTemplate('Folge {episode}', { episode: 42, title: 'source title' }), 'Folge 42');
});

test('unsuffixed subtitle sidecars inherit the declared show language', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'lkp-sidecars-'));
  try {
    const media = path.join(root, 'Folge 1.mp4');
    fs.writeFileSync(media, '');
    fs.writeFileSync(path.join(root, 'Folge 1.srt'), '');
    fs.writeFileSync(path.join(root, 'Folge 1.cs.ass'), '');
    assert.deepEqual(
      discoverSidecars(media, new Set(['cs', 'de', 'en']), 'de').map((track) => [track.language, track.codec]),
      [['cs', 'ass'], ['de', 'srt']],
    );
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('cold start uses static logo while a real transition plays one unwrap sequence', () => {
  const c = config('/tmp/lkp-test');
  const media = item('a', 1);
  const entry = buildScheduleEntries([media], 'seed', 0, 10_000)[0]!;
  const cold = buildFfmpegArgs(entry, media, 5_000, 5_000, false, c, { path: '/tmp/logo.png', sequence: '/tmp/unwrap/%03d.png', width: 220, height: 234 }).join(' ');
  const transition = buildFfmpegArgs(entry, media, 0, 10_000, true, c, { path: '/tmp/logo.png', sequence: '/tmp/unwrap/%03d.png', width: 220, height: 234 }).join(' ');
  assert.ok(!cold.includes('rotate='));
  assert.ok(!cold.includes('-loop'));
  assert.match(cold, /eof_action=repeat:repeatlast=1/);
  assert.ok(cold.includes('/tmp/logo.png'));
  assert.ok(transition.includes('/tmp/unwrap/%03d.png'));
  assert.ok(!transition.includes('rotate='));
  assert.match(transition, /-filter_complex_threads 1/);
  assert.match(transition, /-threads 2/);
  assert.ok(!transition.includes('-c:s dvbsub'));
  assert.ok(!transition.includes('-max_interleave_delta'));
});

test('past broadcast offset shifts lookup time and EPG times without changing the stored entry', () => {
  const media = item('a', 1);
  const entry = buildScheduleEntries([media], 'seed', 1_000_000, 2_000_000)[0]!;
  const offset = 90 * 60_000;
  const shifted = shiftScheduleForBroadcast([entry], offset)[0]!;

  assert.equal(scheduleTimeForBroadcast(10_000_000, offset), 4_600_000);
  assert.equal(shifted.startsAtMs, entry.startsAtMs + offset);
  assert.equal(shifted.endsAtMs, entry.endsAtMs + offset);
  assert.equal(entry.startsAtMs, 1_000_000);
});

test('Internet HLS reuses encoded video and converts only audio for browsers', () => {
  const args = internetFfmpegArgs(config('/tmp/lkp-test')).join(' ');
  assert.match(args, /-c:v copy/);
  assert.match(args, /-c:a aac/);
  assert.match(args, /-hls_time 2/);
  assert.match(args, /-master_pl_name master\.m3u8/);
  assert.match(args, /-hls_start_number_source epoch/);
  assert.ok(args.includes('-hls_delete_threshold ' + config('/tmp/lkp-test').internet.playlistSegments));
  assert.match(args, /delete_segments/);
});
