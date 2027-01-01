import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { TeletextService, mpegSectionCrc } from '../src/teletext.js';
import { teletextPages } from '../src/teletext-pages.js';
import { teletextCues } from '../src/teletext-subtitles.js';
import { config } from './helpers.js';

test('DVB TS signals native teletext, preserves service/audio/video and decodes one subtitle page per language', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'lkp-teletext-'));
  try {
    const app = config(root), original = path.join(root, 'input.ts'), output = path.join(root, 'output.ts');
    execFileSync('ffmpeg', ['-nostdin', '-v', 'error', '-f', 'lavfi', '-i', 'color=c=navy:s=320x180:r=30',
      '-f', 'lavfi', '-i', 'anullsrc=r=48000:cl=stereo', '-t', '5', '-c:v', 'mpeg2video', '-threads', '1',
      '-c:a', 'mp2', '-streamid', '0:256', '-streamid', '1:257', '-mpegts_service_id', String(app.channel.serviceId),
      '-muxrate', String(app.video.muxRate), '-f', 'mpegts', original]);
    const input = fs.readFileSync(original), remuxed = Buffer.from(input);
    const service = new TeletextService(app.channel.serviceId);
    // Five seconds hold some of the pages only.
    service.update(teletextPages([], Date.UTC(2026, 11, 12, 14), app).filter(page => page.number < 200 || page.number > 400));
    const captions = (language: string, text: string) => ({ language, cues: teletextCues(`1\n00:00:02,000 --> 00:00:05,000\n${text}\n`, 30_000) });
    const mux = service.forPiece(2_500, [captions('en', 'Good evening!'), captions('de', 'Schöne Grüße!'), captions('cs', 'Černý Ďábel, kůň a Ólaf')]);
    let count = 0, pmt = 0;
    for (let offset = 0; offset < input.length; offset += 188) {
      const packet = remuxed.subarray(offset, offset + 188);
      const oldPid = (packet[1]! & 31) << 8 | packet[2]!;
      mux(packet, offset * 8000 / app.video.muxRate);
      if (oldPid === 0x1000) {
        const crcSection = packet.subarray(5, 8 + (packet.readUInt16BE(6) & 0x0fff));
        assert.equal(mpegSectionCrc(crcSection), 0);
        assert.ok(crcSection.includes(Buffer.from([0x56, 10, 0x64, 0x65, 0x75, 0x09, 0x00])));
        assert.ok(!crcSection.includes(Buffer.from('mul')), 'subtitle pages are not offered as a subtitle language');
        assert.notEqual(crcSection[5]! >> 1 & 31, 0);
        pmt++;
      } else if (oldPid !== 0x1fff) {
        assert.deepEqual(packet, input.subarray(offset, offset + 188));
      } else if (((packet[1]! & 31) << 8 | packet[2]!) === 0x130) {
        packet[3] = 0x10 | count++ & 15;
        assert.deepEqual([...packet.subarray(4, 13)], [0, 0, 1, 0xbd, 0, 178, 0x84, 0x80, 0x24]);
      }
    }
    assert.ok(count >= 180 && count <= 251, `${count} packets`);
    assert.ok(pmt > 1);
    fs.writeFileSync(output, remuxed);
    const probe = JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'stream=codec_name,id',
      '-of', 'json', output], { encoding: 'utf8' })) as { streams: Array<{ codec_name: string; id: string }> };
    assert.deepEqual(probe.streams.map(s => s.codec_name), ['mpeg2video', 'mp2', 'dvb_teletext']);
    assert.equal(probe.streams.at(-1)?.id, '0x130');
    const codecs = execFileSync('ffmpeg', ['-hide_banner', '-decoders'], { encoding: 'utf8' });
    if (codecs.includes('libzvbi_teletextdec')) {
      const text = (page: string) => execFileSync('ffmpeg', ['-nostdin', '-v', 'error', '-txt_default_region', '0', '-txt_page', page, '-txt_format', 'text',
        '-i', output, '-map', '0:s:0', '-c:s', 'srt', '-f', 'srt', 'pipe:1'], { encoding: 'utf8' });
      const shown = { 881: /Černý Ďábel, kůň a Ólaf/, 882: /Schöne Grüße!/, 883: /Good evening!/, 888: /Černý Ďábel, kůň a Ólaf/ };
      for (const [page, words] of Object.entries(shown)) {
        const found = text(page);
        assert.match(found, words);
        for (const other of Object.values(shown)) if (String(other) !== String(words)) assert.doesNotMatch(found, other, `page ${page}`);
      }
      assert.equal(text('884').trim(), '', 'a language without captions has an empty page');
      assert.match(text('100'), /K I D S   P R E M I U M[^]*Jetzt & gleich[^]*881/);
      assert.match(text('415'), /JESCHISCHEK[^]*Der Igel/);
      assert.match(text('101'), /JETZT UND GLEICH/);
    }
  } finally { fs.rmSync(root, { force: true, recursive: true }); }
});

test('every teletext page fits the screen', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'lkp-teletext-'));
  try {
    const pages = teletextPages([], Date.UTC(2026, 11, 12, 14), config(root));
    assert.equal(new Set(pages.map(page => page.number)).size, pages.length);
    for (const { number, rows } of pages) {
      assert.ok(rows.length <= 23, `${number}: ${rows.length} rows`);
      rows.forEach((row, index) => assert.ok(Array.from(row).length <= 40, `${number}, row ${index + 1}: ${Array.from(row).length} cells`));
    }
  } finally { fs.rmSync(root, { force: true, recursive: true }); }
});

test('Lundenburg Nacht has its own front page while it broadcasts', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'lkp-teletext-'));
  try {
    const now = Date.UTC(2026, 11, 12, 22), app = config(root);
    const entry = (profile: string, startsAtMs: number, kind: string) => ({ showId: profile, showTitle: profile, startsAtMs, endsAtMs: startsAtMs + 600_000, episodeTitle: '',
      listingVisibility: kind === 'gap' ? 'hidden' : 'public', presentation: { profile, kind } }) as never;
    const front = (...entries: never[]) => teletextPages(entries, now, app)[0]!;
    const day = front(entry('lkp', now - 60_000, 'programme'), entry('ln', now + 540_000, 'programme'));
    const night = front(entry('lkp', now - 660_000, 'programme'), entry('ln', now - 60_000, 'gap'));
    assert.equal(day.station, 'LUNDENBURG KIDS PREMIUM');
    assert.ok(day.rows.some(row => row.includes('K I D S')));
    assert.equal(night.station, 'LUNDENBURG NACHT');
    assert.ok(night.rows.some(row => row.includes('N A C H T')) && !night.rows.some(row => row.includes('K I D S')));
    assert.ok(night.rows.length <= 23 && night.rows.every(row => Array.from(row).length <= 40));
  } finally { fs.rmSync(root, { force: true, recursive: true }); }
});

test('the whole carousel comes round quickly and page 100 often', () => {
  const service = new TeletextService(4097);
  service.update(Array.from({ length: 45 }, (_, index) => ({ number: 100 + index, station: 'LKP', rows: Array<string>(23).fill('x') })));
  const next = () => (service as unknown as { nextPage(): { number: number } }).nextPage().number;
  const sent = Array.from({ length: 60 }, next);
  assert.equal(new Set(sent).size, 45);
  const index = sent.flatMap((page, at) => page === 100 ? [at] : []);
  assert.ok(index.every((at, i) => !i || at - index[i - 1]! <= 9));
});
