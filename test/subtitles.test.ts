import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { test } from 'node:test';
import { config, item } from './helpers.js';
import { textSubtitleTracks, prepareSubtitle, preparedSubtitleTracks, prepareSplicedSubtitle, preparedSplicedSubtitleTracks } from '../src/subtitles.js';
import { buildFfmpegArgs } from '../src/playout.js';
import { buildScheduleEntries } from '../src/schedule.js';

test('text selection prefers a sidecar, skips failed sync, and preserves native DVB', () => {
  const media = item('a', 1, 7000), entry = buildScheduleEntries([media], 's', 0, 7000)[0]!;
  media.subtitles = [
    { language: 'cs', kind: 'embedded', codec: 'subrip', streamIndex: 2 },
    { language: 'cs', kind: 'sidecar', codec: 'srt', path: '/captions.cs.srt' },
    { language: 'de', kind: 'embedded', codec: 'subrip', streamIndex: 3, syncStatus: 'failed' },
    { language: 'en', kind: 'dvb-bitmap', codec: 'dvb_subtitle', streamIndex: 4 },
    { language: 'en', kind: 'sidecar', codec: 'srt', path: '/captions.en.srt' },
  ];
  assert.deepEqual(textSubtitleTracks(entry, media).map(t => [t.language, t.path]), [['cs', '/captions.cs.srt']]);
});

const renderer = path.resolve('runtime/tools/dvb-subtitles/render');
test('actual DVB captions survive muxing, seeking and unchanged source video', { skip: !fs.existsSync(renderer), timeout: 120000 }, async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'lkp-dvb-subtitles-'));
  try {
    const c = config(root);
    c.media.root = root;
    c.storage.runtimeDirectory = path.resolve('runtime');
    c.media.generatedRoot = path.join(root, 'generated');
    const source = path.join(root, 'source.mp4'), logo = path.join(root, 'logo.png');
    execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=c=blue:s=320x180:r=30:d=7', '-f', 'lavfi', '-i', 'anullsrc=r=48000:cl=stereo', '-t', '7', '-c:v', 'libx264', '-threads', '1', '-preset', 'ultrafast', '-c:a', 'aac', source]);
    execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=c=white:s=16x16', '-frames:v', '1', '-threads', '1', logo]);
    const media = { ...item('a', 1, 7000), mediaPath: source, subtitles: [{ language: 'cs', kind: 'sidecar' as const, codec: 'srt', path: path.resolve('test/fixtures/dvb-subtitles.srt') }] };
    const entry = buildScheduleEntries([media], 's', 0, 7000)[0]!;
    const before = fs.statSync(source).mtimeMs;
    await prepareSubtitle(entry, media.subtitles[0]!, c, 7000);
    assert.equal(preparedSubtitleTracks(entry, media, c).length, 1);
    // Editorial/ad plans change event duration, not the source-caption cache.
    assert.equal(preparedSubtitleTracks({ ...entry, durationMs: 5000 }, media, c).length, 1);
    for (const seek of [0, 2000]) {
      const args = buildFfmpegArgs(entry, media, seek, 7000 - seek, false, c, { path: logo, width: 16, height: 16 });
      const output = path.join(root, `playout-${seek}.ts`);
      args[args.length - 1] = output;
      assert.match(args.join(' '), /-c:s copy/);
      // Without this, live output pauses until the next subtitle arrives.
      assert.equal(args[args.indexOf('-max_interleave_delta') + 1], '300000');
      assert.match(args.join(' '), /language=ces/);
      execFileSync('ffmpeg', args, { timeout: 45000, stdio: ['ignore', 'ignore', 'pipe'] });
      const decoded = JSON.parse(execFileSync(renderer, ['--verify', output], { encoding: 'utf8' })) as { nonempty: number; clear: number; maxDepth: number; whitePixels: number; blackPixels: number };
      assert.ok(decoded.nonempty >= 2, 'Cold starts must retain the caption already active at the seek point');
      assert.ok(decoded.clear > 0);
      assert.equal(decoded.maxDepth, 4, 'Broadcast regions must use TV-compatible 4-bit encoding');
      assert.ok(decoded.whitePixels > 100, 'Decoded captions must contain white glyphs, not just black outlines');
      assert.ok(decoded.blackPixels > 100, 'Decoded captions must retain black outlines');
      const probe = JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-show_streams', '-show_data', '-of', 'json', output], { encoding: 'utf8' })) as { streams: Array<{ codec_name: string; extradata?: string; tags?: { language?: string } }> };
      const subtitles = probe.streams.find(s => s.codec_name === 'dvb_subtitle' && s.tags?.language === 'ces');
      assert.ok(subtitles);
      assert.match(subtitles.extradata ?? '', /0001 0001 14/, 'HD display sets must advertise DVB HD type 0x14, not legacy type 0x10');
    }
    assert.equal(fs.statSync(source).mtimeMs, before);
    const wide = path.join(root, 'wide.mkv');
    execFileSync(renderer, [path.resolve('test/fixtures/dvb-subtitles-wide.ass'), wide, '1920', '1080', '4000', 'deu']);
    const wideDecoded = JSON.parse(execFileSync(renderer, ['--verify', wide], { encoding: 'utf8' })) as { nonempty: number; whitePixels: number; maxDepth: number };
    assert.ok(wideDecoded.nonempty > 0 && wideDecoded.whitePixels > 100);
    assert.equal(wideDecoded.maxDepth, 4, 'Distant positioned ASS captions must fit DVB object/pixel limits');
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('a conformed replacement inherits rendered embedded captions under its new file identity', async () => {
  const { carryEmbeddedSubtitleCaches, subtitleCacheDirectory } = await import('../src/subtitles.js');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'lkp-subcarry-')), app = config(root);
  try {
    fs.mkdirSync(path.join(app.storage.runtimeDirectory, 'tools/dvb-subtitles'), { recursive: true });
    fs.writeFileSync(path.join(app.storage.runtimeDirectory, 'tools/dvb-subtitles/render'), 'renderer');
    const media = { ...item('s', 1), mediaPath: path.join(root, 'episode.mkv'), subtitles: [{ language: 'en', kind: 'embedded' as const, codec: 'subrip', streamIndex: 2 }] };
    fs.writeFileSync(media.mediaPath, 'conformed');
    const oldStat = { size: 10, mtimeMs: 1 }, newStat = { size: fs.statSync(media.mediaPath).size, mtimeMs: fs.statSync(media.mediaPath).mtimeMs };
    const track = media.subtitles[0]!, oldDir = subtitleCacheDirectory(media, track, app, oldStat);
    fs.mkdirSync(oldDir, { recursive: true });
    fs.writeFileSync(path.join(oldDir, 'subtitles.mkv'), 'bitmaps');
    fs.writeFileSync(path.join(oldDir, 'ready.json'), JSON.stringify({ revision: 'dvb-libass-v1', path: path.join(oldDir, 'subtitles.mkv'), language: 'en', width: 1920, height: 1080 }));
    assert.equal(preparedSubtitleTracks({ mediaPath: media.mediaPath } as never, media, app).length, 0);
    assert.equal(carryEmbeddedSubtitleCaches(media, oldStat, newStat, app), 1);
    const [prepared] = preparedSubtitleTracks({ mediaPath: media.mediaPath } as never, media, app);
    assert.equal(fs.readFileSync(prepared!.path!, 'utf8'), 'bitmaps');
    assert.notEqual(path.dirname(prepared!.path!), oldDir);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('cut-specific subtitle cache retimes cues and never replaces physical-clock captions', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'lkp-spliced-subs-')), app = config(root);
  try {
    fs.mkdirSync(app.media.root, { recursive: true });
    fs.mkdirSync(path.join(app.storage.runtimeDirectory, 'tools/dvb-subtitles'), { recursive: true });
    const renderer = path.join(app.storage.runtimeDirectory, 'tools/dvb-subtitles/render');
    fs.writeFileSync(renderer, 'fixture renderer');
    const caption = path.join(root, 'episode.de.srt'); fs.writeFileSync(caption, 'source');
    const media = { ...item('s', 1, 10000), mediaPath: path.join(root, 'episode.mp4'), subtitles: [
      { language: 'de', kind: 'sidecar' as const, codec: 'srt', path: caption },
    ] };
    const entry = { mediaPath: media.mediaPath } as never;
    const commands: string[][] = [];
    const run = async (command: string, args: string[]) => {
      commands.push([command, ...args]);
      if (command === 'ffmpeg') fs.writeFileSync(args.at(-1)!, '[Events]\nFormat: Layer, Start, End, Text\nDialogue: 0,0:00:05.00,0:00:06.00,After cut\n');
      else if (command === renderer && args[0] !== '--verify') {
        assert.match(fs.readFileSync(args[0]!, 'utf8'), /0:00:03\.00,0:00:04\.00,After cut/);
        assert.equal(args[4], '8000');
        fs.writeFileSync(args[1]!, 'bitmap');
      } else if (command === renderer) return JSON.stringify({ nonempty: 1, maxDepth: 4 });
      else return JSON.stringify({ streams: [{ codec_name: 'dvb_subtitle', tags: { language: 'deu' } }] });
      return '';
    };
    const cuts = [{ startMs: 2000, endMs: 4000 }];
    const output = await prepareSplicedSubtitle(entry, media.subtitles[0]!, app, 10000, cuts, run);
    assert.equal(preparedSubtitleTracks(entry, media, app).length, 0);
    assert.equal(preparedSplicedSubtitleTracks(entry, media, app, cuts)[0]?.path, output);
    assert.equal(preparedSplicedSubtitleTracks(entry, media, app, [{ startMs: 2000, endMs: 4500 }]).length, 0);
    const count = commands.length;
    assert.equal(await prepareSplicedSubtitle(entry, media.subtitles[0]!, app, 10000, cuts, run), output);
    assert.equal(commands.length, count, 'valid cache is reused');
    await assert.rejects(() => prepareSplicedSubtitle(entry, media.subtitles[0]!, app, 10000, [{ startMs: 0, endMs: 10000 }], run));
    await assert.rejects(() => prepareSplicedSubtitle(entry, { language: 'de', kind: 'dvb-bitmap' }, app, 10000, cuts, run));
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('real DVB renderer emits source-cut captions on the edited clock', { skip: !process.env.LKP_DVB_RENDER_RUNTIME, timeout: 120000 }, async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'lkp-spliced-dvb-real-')), app = config(root);
  try {
    fs.mkdirSync(app.media.root, { recursive: true });
    app.storage.runtimeDirectory = process.env.LKP_DVB_RENDER_RUNTIME!;
    const caption = path.join(root, 'episode.de.srt');
    fs.writeFileSync(caption, '1\n00:00:05,000 --> 00:00:06,000\nAfter cut\n');
    const track = { language: 'de', kind: 'sidecar' as const, codec: 'srt', path: caption };
    const output = await prepareSplicedSubtitle({ mediaPath: path.join(root, 'episode.mp4') }, track, app, 10000,
      [{ startMs: 2000, endMs: 4000 }]);
    const data = JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-select_streams', 's:0', '-show_packets', '-of', 'json', output], { encoding: 'utf8' })) as { packets: Array<{ pts_time: string }> };
    assert.ok(data.packets.some(packet => Math.abs(Number(packet.pts_time) - 3) < 0.1), 'caption should start at 3 s after cutting 2 s');
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});
