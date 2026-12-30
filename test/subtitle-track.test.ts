import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { finished } from 'node:stream/promises';
import { test } from 'node:test';
import { onAirSubtitle } from '../src/playout.js';
import { SubtitleTrack, subtitlePid } from '../src/subtitle-track.js';
import { mpegSectionCrc, TeletextService } from '../src/teletext.js';
import { TransportPacer } from '../src/transport.js';

const bitrate = 4_976_471;
const pidOf = (packet: Buffer) => (packet[1]! & 31) << 8 | packet[2]!;
const packetsOf = (data: Buffer) => Array.from({ length: data.length / 188 }, (_, index) => data.subarray(index * 188, index * 188 + 188));

/** One piece as playout encodes it, with captions copied from another stream. */
function piece(file: string, language: string, captions?: string): Buffer {
  execFileSync('ffmpeg', ['-nostdin', '-v', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc2=s=640x360:r=30:d=3', '-f', 'lavfi', '-i', 'sine=r=48000:d=3',
    ...(captions ? ['-i', captions] : []), '-map', '0:v', '-map', '1:a', ...(captions ? ['-map', '2:s:0', '-c:s', 'copy', '-streamid', `2:${subtitlePid}`,
      '-metadata:s:s:0', `language=${language}`] : []), '-t', '3', '-c:v', 'libx264', '-preset', 'ultrafast', '-tune', 'zerolatency', '-g', '60', '-c:a', 'mp2', '-ac', '2',
    '-metadata:s:a:0', `language=${language}`, '-mpegts_service_id', '4097', '-mpegts_flags', '+system_b+nit+resend_headers', '-muxrate', String(bitrate),
    '-muxdelay', '0.7', '-muxpreload', '0.7', '-streamid', '0:0x100', '-streamid', '1:0x101', '-f', 'mpegts', file]);
  return fs.readFileSync(file);
}
const muxed = (data: Buffer, mux: (packet: Buffer, elapsedMs: number) => void): Buffer => {
  const out = Buffer.from(data);
  packetsOf(out).forEach((packet, index) => mux(packet, index * 188 * 8000 / bitrate));
  return out;
};

test('the program table stays the same with, without and again with captions, and empty pages fill the pieces without', { timeout: 60_000 }, async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'lkp-subtitle-track-'));
  try {
    const plain = piece(path.join(root, 'plain.ts'), 'deu'), source = path.join(root, 'captions.ts');
    fs.writeFileSync(source, muxed(plain, new SubtitleTrack('ces').forPiece()));
    const pieces = [piece(path.join(root, 'cs.ts'), 'ces', source), plain, piece(path.join(root, 'de.ts'), 'deu', source), piece(path.join(root, 'en.ts'), 'eng')];
    const pmts = (data: Buffer) => packetsOf(data).filter(packet => pidOf(packet) === 0x1000);
    const table = (packet: Buffer) => packet.subarray(5, 8 + (packet.readUInt16BE(6) & 0x0fff));
    assert.ok(new Set(pieces.map(data => table(pmts(data)[0]!).toString('hex'))).size > 1, 'FFmpeg alone changes the table');
    assert.ok(pieces.every(data => (table(pmts(data)[0]!)[5]! >> 1 & 31) === 0), 'and never its version');

    const track = new SubtitleTrack('ces'), counters = new Map<number, number>(), sent: Buffer[][] = [];
    for (const data of pieces) {
      // Sent at once: the pacer only waits for what is due.
      const pacer = new TransportPacer(bitrate, Date.now() - 60_000, counters, 0, undefined, track.forPiece()), out: Buffer[] = [];
      pacer.on('data', (chunk: Buffer) => out.push(Buffer.from(chunk)));
      pacer.end(Buffer.from(data));
      await finished(pacer);
      sent.push(packetsOf(Buffer.concat(out)));
    }
    const all = sent.flat(), tables = new Set(all.filter(packet => pidOf(packet) === 0x1000).map(packet => table(packet).toString('hex')));
    assert.equal(tables.size, 1);
    const section = Buffer.from([...tables][0]!, 'hex');
    assert.equal(mpegSectionCrc(section), 0);
    assert.notEqual(section[5]! >> 1 & 31, 0);
    assert.ok(section.includes(Buffer.from([0x06, 0xe1, 0x20, 0xf0, 10, 0x59, 8, 0x63, 0x65, 0x73, 0x14, 0, 1, 0, 1])));
    const last = new Map<number, number>();
    for (const packet of all) {
      const pid = pidOf(packet), counter = packet[3]! & 15;
      if (pid === 0x1fff || !(packet[3]! & 0x10)) continue;
      if (last.has(pid)) assert.equal(counter, (last.get(pid)! + 1) & 15, `PID ${pid}`);
      last.set(pid, counter);
    }
    sent.forEach((packets, index) => {
      const at = packets.flatMap((packet, position) => pidOf(packet) === subtitlePid && packet[1]! & 0x40 ? [position * 188 * 8000 / bitrate] : []);
      assert.ok(at.length >= 9 && at.length <= 14, `piece ${index}: ${at.length} pages`);
      assert.ok(at.every((ms, page) => !page || ms - at[page - 1]! < 700), `piece ${index}`);
      // Nothing but null packets and the table was touched.
      const before = packetsOf(pieces[index]!);
      packets.forEach((packet, position) => {
        const old = pidOf(before[position]!);
        if (old !== 0x1fff && old !== 0x1000) assert.deepEqual(packet.subarray(4), before[position]!.subarray(4));
      });
    });
    const output = path.join(root, 'all.ts');
    fs.writeFileSync(output, Buffer.concat(sent[1]!));
    const probe = JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'stream=codec_name,id:stream_tags=language', '-of', 'json', output], { encoding: 'utf8' })) as { streams: Array<{ codec_name: string; id: string; tags?: { language?: string } }> };
    assert.deepEqual(probe.streams.map(stream => [stream.codec_name, stream.id]), [['h264', '0x100'], ['mp2', '0x101'], ['dvb_subtitle', '0x120']]);
    assert.equal(probe.streams[2]!.tags?.language, 'ces');

    // Teletext still adds its own entry, and the table stays the same too.
    const teletext = new TeletextService(4097);
    const both = new Set(pieces.flatMap(data => { const a = track.forPiece(), b = teletext.forPiece(0); return pmts(muxed(data, (packet, ms) => { a(packet, ms); b(packet, ms); })); }).map(packet => table(packet).toString('hex')));
    assert.equal(both.size, 1);
    assert.equal(mpegSectionCrc(Buffer.from([...both][0]!, 'hex')), 0);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('one language goes out when a programme has several, the same one every time', () => {
  const tracks = (...languages: string[]) => languages.map(language => ({ language }));
  assert.deepEqual(onAirSubtitle(tracks('en', 'de')), tracks('de'));
  assert.deepEqual(onAirSubtitle(tracks('sk', 'en', 'cs')), tracks('cs'));
  assert.deepEqual(onAirSubtitle(tracks('fr', 'en')), tracks('en'));
  assert.deepEqual(onAirSubtitle([]), []);
});
