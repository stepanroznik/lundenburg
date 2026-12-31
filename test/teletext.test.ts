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

test('DVB TS signals native teletext, preserves service/audio/video and decodes page 888', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'lkp-teletext-'));
  try {
    const app = config(root), original = path.join(root, 'input.ts'), output = path.join(root, 'output.ts');
    execFileSync('ffmpeg', ['-nostdin', '-v', 'error', '-f', 'lavfi', '-i', 'color=c=navy:s=320x180:r=30',
      '-f', 'lavfi', '-i', 'anullsrc=r=48000:cl=stereo', '-t', '5', '-c:v', 'mpeg2video', '-threads', '1',
      '-c:a', 'mp2', '-streamid', '0:256', '-streamid', '1:257', '-mpegts_service_id', String(app.channel.serviceId),
      '-muxrate', String(app.video.muxRate), '-f', 'mpegts', original]);
    const input = fs.readFileSync(original), remuxed = Buffer.from(input);
    const service = new TeletextService(app.channel.serviceId);
    service.update(teletextPages([], Date.UTC(2026, 11, 12, 14), app));
    const cues = teletextCues('1\n00:00:02,000 --> 00:00:04,000\nGuten Abend!\n', 30_000);
    const mux = service.forPiece(2_500, { language: 'de', cues });
    let count = 0, pmt = 0;
    for (let offset = 0; offset < input.length; offset += 188) {
      const packet = remuxed.subarray(offset, offset + 188);
      const oldPid = (packet[1]! & 31) << 8 | packet[2]!;
      mux(packet, offset * 8000 / app.video.muxRate);
      if (oldPid === 0x1000) {
        const crcSection = packet.subarray(5, 8 + (packet.readUInt16BE(6) & 0x0fff));
        assert.equal(mpegSectionCrc(crcSection), 0);
        assert.ok(crcSection.includes(Buffer.from([0x56, 10, 0x64, 0x65, 0x75, 0x09, 0x00])));
        assert.ok(!crcSection.includes(Buffer.from('mul')), 'page 888 is not offered as a subtitle language');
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
      const text = (page: string) => execFileSync('ffmpeg', ['-nostdin', '-v', 'error', '-txt_page', page, '-txt_format', 'text',
        '-i', output, '-map', '0:s:0', '-c:s', 'srt', '-f', 'srt', 'pipe:1'], { encoding: 'utf8' });
      assert.match(text('888'), /Guten Abend!/);
      assert.match(text('100'), /LUNDENBURG KIDS PREMIUM/);
      assert.match(text('101'), /JETZT UND GLEICH/);
    }
  } finally { fs.rmSync(root, { force: true, recursive: true }); }
});

test('the whole carousel comes round quickly and page 100 often', () => {
  const service = new TeletextService(4097);
  service.update(Array.from({ length: 45 }, (_, index) => ({ number: 100 + index, rows: Array<string>(23).fill('x') })));
  const next = () => (service as unknown as { nextPage(): { number: number } }).nextPage().number;
  const sent = Array.from({ length: 60 }, next);
  assert.equal(new Set(sent).size, 45);
  const index = sent.flatMap((page, at) => page === 100 ? [at] : []);
  assert.ok(index.every((at, i) => !i || at - index[i - 1]! <= 9));
});
