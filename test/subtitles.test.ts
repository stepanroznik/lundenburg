import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { execFileSync, spawnSync } from 'node:child_process';
import { test } from 'node:test';
import { LkpDatabase } from '../src/database.js';
import { config, item } from './helpers.js';
import { earlierCaptionText, subtitleCacheDirectory, textSubtitleTracks, prepareSubtitle, preparedSubtitleTracks, prepareSplicedSubtitle, preparedSplicedSubtitleTracks } from '../src/subtitles.js';
import { prepareTeletextSubtitle } from '../src/teletext-subtitles.js';
import { captionSources } from '../src/scheduled-captions.js';
import { ttmlToSrt } from '../src/acquisition/subtitle-text.js';
import { normalizeAss, repairSrt } from '../src/subtitle-style.js';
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
    const layout = wideDecoded as unknown as { maxRegions: number; sharedRows: number };
    assert.equal(layout.sharedRows, 0, 'TVs may drop a region beside another one');
    assert.equal(layout.maxRegions, 2);
    const times = execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'packet=pts_time', '-of', 'csv=p=0', wide], { encoding: 'utf8' }).trim().split('\n').map(parseFloat);
    assert.ok(times.every((time, index) => !index || time - times[index - 1]! <= 0.2505), 'A longer wait for a subtitle packet holds back live picture and sound');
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
    fs.writeFileSync(path.join(oldDir, 'ready.json'), JSON.stringify({ revision: 'dvb-libass-v2', path: path.join(oldDir, 'subtitles.mkv'), language: 'en', width: 1920, height: 1080 }));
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
        assert.match(fs.readFileSync(args[0]!, 'utf8'), /0:00:03\.00,0:00:04\.00,Default,,0,0,0,,After cut/);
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

test('captions from any source get one size, and effects become plain text', () => {
  const ass = (resolution: number, size: number, events: string[]) => `[Script Info]\nPlayResY: ${resolution}\n\n[V4+ Styles]\nFormat: Name, Fontname, Fontsize, Italic, Alignment\nStyle: Default,Arial,${size},0,2\nStyle: Song,Fancy,${size * 2},-1,8\n\n[Events]\nFormat: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text\n${events.join('\n')}\n`;
  const dialogue = (result: string) => result.split('\n').filter(line => line.startsWith('Dialogue:'));
  const line = 'Dialogue: 0,0:00:01.00,0:00:03.00,Default,,0,0,0,,{\\fs90\\b1}Hello, {\\i1}you{\\i0}\\Nthere';
  assert.equal(normalizeAss(ass(288, 16, [line])), normalizeAss(ass(1080, 72, [line])), 'source size and canvas must not matter');
  assert.deepEqual(dialogue(normalizeAss(ass(288, 16, [line]))), ['Dialogue: 0,0:00:01.00,0:00:03.00,Default,,0,0,0,,Hello, {\\i1}you{\\i0}\\Nthere']);
  const effects = normalizeAss(ass(1080, 72, [
    ...Array.from({ length: 50 }, (_, i) => `Dialogue: ${i % 2},0:00:0${1 + Math.floor(i * 4 / 100)}.${String(i * 4 % 100).padStart(2, '0')},0:00:0${1 + Math.floor((i + 1) * 4 / 100)}.${String((i + 1) * 4 % 100).padStart(2, '0')},Default,,0,0,0,,{\\pos(900,${100 + i})}SUGAR RUSH`),
    'Dialogue: 0,0:00:01.00,0:00:03.00,Default,,0,0,0,,{\\p1}m 0 0 l 100 0 100 100{\\p0}',
    'Dialogue: 0,0:00:05.00,0:00:06.00,Song,,0,0,0,,{\\k20}La {\\k20}la',
    'Comment: 0,0:00:05.00,0:00:06.00,Default,,0,0,0,,note',
  ]));
  assert.deepEqual(dialogue(effects), [
    'Dialogue: 0,0:00:01.00,0:00:03.00,Top,,0,0,0,,SUGAR RUSH',
    'Dialogue: 0,0:00:05.00,0:00:06.00,Top,,0,0,0,,{\\i1}La la',
  ]);
});

test('a programme needs the captions of every file and edit in its plan', () => {
  const media = item('a', 1, 7000), entry = buildScheduleEntries([media], 's', 0, 7000)[0]!;
  assert.deepEqual(captionSources(entry), [{ mediaId: media.id, mediaPath: media.mediaPath }]);
  const cuts = [{ startMs: 1000, endMs: 2000 }];
  const content = (mediaId: string, fromMs: number, spliceCuts?: typeof cuts) => ({ type: 'content' as const, mediaId, mediaPath: `/${mediaId}.mp4`, fromMs, toMs: fromMs + 1000, durationMs: 1000, ...(spliceCuts ? { spliceCuts } : {}) });
  const plan = { version: 1 as const, programmeEventId: 'p', sourceDurationMs: 4000, durationMs: 4000, warnings: [], segments: [
    content('one', 0), { type: 'intermission' as const, mediaPath: '/break.mp4', durationMs: 1000, intermissionId: 'i' }, content('one', 1000), content('two', 0, cuts), content('two', 2000, cuts)] };
  assert.deepEqual(captionSources({ ...entry, playoutPlan: plan }), [{ mediaId: 'one', mediaPath: '/one.mp4' }, { mediaId: 'two', mediaPath: '/two.mp4', cuts }]);
});

test('text extracted for an earlier renderer is reused without reading the film', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'lkp-earlier-subs-')), app = config(root);
  try {
    fs.mkdirSync(path.join(app.storage.runtimeDirectory, 'tools/dvb-subtitles'), { recursive: true });
    fs.writeFileSync(path.join(app.storage.runtimeDirectory, 'tools/dvb-subtitles/render'), 'new renderer');
    const old = path.join(root, 'old-render'); fs.writeFileSync(old, 'old renderer');
    const media = { ...item('s', 1), mediaPath: path.join(root, 'episode.mkv') }; fs.writeFileSync(media.mediaPath, 'film');
    const track = { language: 'en', kind: 'embedded' as const, codec: 'subrip', streamIndex: 2 };
    assert.equal(earlierCaptionText(media, track, app, old), undefined);
    const renderer = createHash('sha256').update('old renderer').digest('hex');
    const directory = subtitleCacheDirectory(media, track, app, undefined, undefined, { revision: 'dvb-libass-v1', renderer });
    fs.mkdirSync(directory, { recursive: true });
    fs.writeFileSync(path.join(directory, 'source.ass'), 'text'); fs.writeFileSync(path.join(directory, 'ready.json'), '{}');
    assert.equal(earlierCaptionText(media, track, app, old), path.join(directory, 'source.ass'));
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('the check before a renderer switch finds scheduled captions that are missing', { skip: !fs.existsSync(renderer), timeout: 120000 }, () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'lkp-subtitle-check-'));
  try {
    const settings = path.join(root, 'lkp.yaml');
    fs.writeFileSync(settings, fs.readFileSync('config/lkp.yaml', 'utf8').replace(/^\s*mountPoint:.*$/m, ''));
    const env = { ...process.env, LKP_CONFIG: settings, LKP_MEDIA_ROOT: root, LKP_GENERATED_MEDIA_ROOT: path.join(root, '.generated'), LKP_DATABASE: path.join(root, 'lkp.sqlite') };
    const caption = (id: string) => { const file = path.join(root, `${id}.cs.srt`); fs.copyFileSync('test/fixtures/dvb-subtitles.srt', file); fs.writeFileSync(path.join(root, `${id}.mp4`), 'film'); return file; };
    const media = ['soon', 'joined', 'later'].map((id, index) => ({ ...item(id, 1, 7000), id, mediaPath: path.join(root, `${id}.mp4`), subtitles: [{ language: 'cs', kind: 'sidecar' as const, codec: 'srt', path: caption(id) }], index }));
    const db = new LkpDatabase(env.LKP_DATABASE);
    try {
      db.replaceMedia(media);
      const [soon, joined, later] = media as [typeof media[0], typeof media[0], typeof media[0]];
      const at = (one: typeof soon, inDays: number, sequence: number) => { const start = Date.now() + 3600000 + inDays * 86400000; return buildScheduleEntries([one], 's', start, start + 7000, sequence)[0]!; };
      const piece = (one: typeof soon) => ({ type: 'content' as const, mediaId: one.id, mediaPath: one.mediaPath, subtitles: one.subtitles, fromMs: 0, toMs: 7000, durationMs: 7000 });
      // One programme that joins two episodes: only the first is its own media.
      const first = at(soon, 0, 0);
      db.insertSchedule([{ ...first, playoutPlan: { version: 1, programmeEventId: first.id, sourceDurationMs: 14000, durationMs: 14000, segments: [piece(soon), piece(joined)], warnings: [] } }, at(later, 5, 1)]);
    } finally { db.close(); }
    const cli = (...args: string[]) => { const run = spawnSync('npx', ['tsx', 'src/subtitles-cli.ts', ...args], { env, encoding: 'utf8' }); return { status: run.status, last: JSON.parse(run.stdout.trim().split('\n').at(-1) || '{}') as Record<string, unknown>, error: run.stderr }; };
    assert.deepEqual([cli('check', '--days', '3').status, cli('check', '--days', '6').last.missing], [1, 3]);
    const prepared = cli('prepare', '--days', '3');
    assert.equal(prepared.last.prepared, 2, prepared.error);
    assert.deepEqual([cli('check', '--days', '3').status, cli('check', '--days', '6').last.missing], [0, 1]);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('the second line survives a line of spaces between the two', async () => {
  const cue = (gap: string) => `1\n00:00:01,000 --> 00:00:03,000\nKdyž má někdo u mě vystupovat,${gap}musí chodit líp než baletka.\n\n2\n00:00:04,000 --> 00:00:06,000\nDobře.\n`;
  assert.equal(repairSrt(cue('\n')), undefined, 'a sound file keeps its identity');
  assert.equal(repairSrt(cue('\n\n')), undefined, 'FFmpeg keeps both lines around an empty one');
  assert.equal(repairSrt(cue('\n').replace('\n\n2', '\n  \n2')), undefined, 'a gap between captions is no gap inside one');
  assert.equal(repairSrt(cue('\n   \n')), cue('\n'));
  assert.equal(repairSrt(cue('\r\n \t\r\n')), cue('\n'));
  // As stored for Rákosníček and Sesamstraße.
  assert.equal(repairSrt(cue('\n    \n\n    ')), cue('\n    '));
  const ttml = '<tt><body><div><p begin="00:00:01.000" end="00:00:03.000">\n  <span>eins</span>\n  <br/>\n  <span>zwei</span>\n</p></div></body></tt>';
  assert.match(ttmlToSrt(ttml)!, /\neins\nzwei\n/);
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'lkp-second-line-')), app = config(root);
  try {
    fs.mkdirSync(app.media.root, { recursive: true });
    fs.mkdirSync(path.join(app.storage.runtimeDirectory, 'tools/dvb-subtitles'), { recursive: true });
    const fake = path.join(app.storage.runtimeDirectory, 'tools/dvb-subtitles/render'); fs.writeFileSync(fake, 'renderer');
    const file = path.join(root, 'a.cs.srt'); fs.writeFileSync(file, cue('\n    \n\n    '));
    const teletext = JSON.parse(fs.readFileSync(await prepareTeletextSubtitle({ mediaPath: path.join(root, 'a.mp4') }, { language: 'cs', kind: 'sidecar', codec: 'srt', path: file }, app, 7000), 'utf8')) as { cues: Array<{ text: string }> };
    assert.deepEqual(teletext.cues.map(one => one.text), ['Když má někdo u mě vystupovat, musí chodit líp než baletka.', 'Dobře.']);
    const lost = path.join(root, 'earlier.ass'); fs.writeFileSync(lost, 'text that already lost the second line');
    let styled = '';
    await assert.rejects(prepareSubtitle({ mediaPath: path.join(root, 'a.mp4') }, { language: 'cs', kind: 'sidecar', codec: 'srt', path: file }, app, 7000, async (command, args) => {
      if (command === 'ffmpeg') execFileSync(command, args);
      else { styled = fs.readFileSync(args[0]!, 'utf8'); throw new Error('stop here'); }
      return '';
    }, undefined, lost), /stop here/);
    assert.match(styled, /Když má někdo u mě vystupovat,\\Nmusí chodit líp než baletka\./);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});
