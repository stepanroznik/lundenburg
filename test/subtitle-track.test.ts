import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { finished } from 'node:stream/promises';
import { test } from 'node:test';
import { onAirSubtitles } from '../src/playout.js';
import { SubtitleTracks, subtitlePids } from '../src/subtitle-track.js';
import { mpegSectionCrc, TeletextService } from '../src/teletext.js';
import { TransportPacer } from '../src/transport.js';

const bitrate = 4_976_471;
const pidOf = (packet: Buffer) => (packet[1]! & 31) << 8 | packet[2]!;
const packetsOf = (data: Buffer) => Array.from({ length: data.length / 188 }, (_, index) => data.subarray(index * 188, index * 188 + 188));

const codes: Record<string, string> = { cs: 'ces', de: 'deu', en: 'eng', sk: 'slk' };
/** One piece as playout encodes it, with captions copied from another stream. */
function piece(file: string, captions?: string, languages: string[] = []): Buffer {
  execFileSync('ffmpeg', ['-nostdin', '-v', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc2=s=640x360:r=30:d=3', '-f', 'lavfi', '-i', 'sine=r=48000:d=3',
    ...languages.flatMap(() => ['-i', captions!]), '-map', '0:v', '-map', '1:a', ...languages.flatMap((_, index) => ['-map', `${index + 2}:s:0`]),
    ...(languages.length ? ['-c:s', 'copy'] : []),
    ...languages.flatMap((language, index) => ['-streamid', `${index + 2}:${subtitlePids[language]}`, `-metadata:s:s:${index}`, `language=${codes[language]}`]),
    '-t', '3', '-c:v', 'libx264', '-preset', 'ultrafast', '-tune', 'zerolatency', '-g', '60', '-c:a', 'mp2', '-ac', '2',
    '-metadata:s:a:0', `language=${codes[languages[0] ?? 'en']}`, '-mpegts_service_id', '4097', '-mpegts_flags', '+system_b+nit+resend_headers', '-muxrate', String(bitrate),
    '-muxdelay', '0.7', '-muxpreload', '0.7', '-streamid', '0:0x100', '-streamid', '1:0x101', '-f', 'mpegts', file]);
  return fs.readFileSync(file);
}
const muxed = (data: Buffer, mux: (packet: Buffer, elapsedMs: number) => void): Buffer => {
  const out = Buffer.from(data);
  packetsOf(out).forEach((packet, index) => mux(packet, index * 188 * 8000 / bitrate));
  return out;
};
const table = (packet: Buffer) => packet.subarray(5, 8 + (packet.readUInt16BE(6) & 0x0fff));
/** The distinct tables of a piece, with their version and [PID, language] of each subtitle track. */
const tables = (packets: Buffer[]) => [...new Set(packets.filter(packet => pidOf(packet) === 0x1000).map(packet => table(packet).toString('hex')))].map(hex => {
  const section = Buffer.from(hex, 'hex'), tracks: Array<[number, string]> = [];
  assert.equal(mpegSectionCrc(section), 0);
  for (let at = 12 + (section.readUInt16BE(10) & 0xfff); at < section.length - 4; at += 5 + (section.readUInt16BE(at + 3) & 0xfff))
    if (section[at + 5] === 0x59) tracks.push([section.readUInt16BE(at + 1) & 0x1fff, section.toString('latin1', at + 7, at + 10)]);
  return { hex, version: section[5]! >> 1 & 31, tracks };
});

test('the program table lists the languages of the programme, pieces without captions keep them, and the version changes with them', { timeout: 60_000 }, async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'lkp-subtitle-track-'));
  try {
    const plain = piece(path.join(root, 'plain.ts')), source = path.join(root, 'captions.ts');
    fs.writeFileSync(source, muxed(plain, new SubtitleTracks('ces').forPiece()));
    const german = piece(path.join(root, 'de.ts'), source, ['de']), all4 = piece(path.join(root, 'all.ts'), source, ['cs', 'de', 'sk', 'en']);
    const pieces = [plain, german, plain, all4, plain, german];
    const cs: [number, string] = [0x120, 'ces'], de: [number, string] = [0x121, 'deu'], every = [cs, de, [0x123, 'slk'], [0x122, 'eng']];
    const expected = [[cs], [de], [de], every, every, [de]];
    const track = new SubtitleTracks('ces'), counters = new Map<number, number>(), sent: Buffer[][] = [];
    for (const data of pieces) {
      // Sent at once: the pacer only waits for what is due.
      const pacer = new TransportPacer(bitrate, Date.now() - 60_000, counters, 0, undefined, track.forPiece()), out: Buffer[] = [];
      pacer.on('data', (chunk: Buffer) => out.push(Buffer.from(chunk)));
      pacer.end(Buffer.from(data));
      await finished(pacer);
      sent.push(packetsOf(Buffer.concat(out)));
    }
    const listed = sent.map(tables);
    listed.forEach((found, index) => {
      assert.equal(found.length, 1, `piece ${index} has one table`);
      assert.deepEqual(found[0]!.tracks, expected[index]);
    });
    // The same languages give the same table, others another version.
    assert.equal(listed[1]![0]!.hex, listed[2]![0]!.hex);
    assert.equal(listed[1]![0]!.hex, listed[5]![0]!.hex);
    assert.equal(listed[3]![0]!.hex, listed[4]![0]!.hex);
    assert.equal(new Set([0, listed[0]![0]!.version, listed[1]![0]!.version, listed[3]![0]!.version]).size, 4);

    const last = new Map<number, number>();
    for (const packet of sent.flat()) {
      const pid = pidOf(packet), counter = packet[3]! & 15;
      if (pid === 0x1fff || !(packet[3]! & 0x10)) continue;
      if (last.has(pid)) assert.equal(counter, (last.get(pid)! + 1) & 15, `PID ${pid}`);
      last.set(pid, counter);
    }
    sent.forEach((packets, index) => {
      for (const [pid, language] of expected[index]!) {
        const at = packets.flatMap((packet, position) => pidOf(packet) === pid && packet[1]! & 0x40 ? [position * 188 * 8000 / bitrate] : []);
        assert.ok(at.length >= 9 && at.length <= 14, `piece ${index}, ${language}: ${at.length} pages`);
        assert.ok(at.every((ms, page) => !page || ms - at[page - 1]! < 700), `piece ${index}, ${language}`);
      }
      // Nothing but null packets and the table was touched.
      const before = packetsOf(pieces[index]!);
      packets.forEach((packet, position) => {
        const old = pidOf(before[position]!);
        if (old !== 0x1fff && old !== 0x1000) assert.deepEqual(packet.subarray(4), before[position]!.subarray(4));
      });
    });
    const output = path.join(root, 'kept.ts');
    fs.writeFileSync(output, Buffer.concat(sent[4]!));
    const probe = JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'stream=codec_name,id:stream_tags=language', '-of', 'json', output], { encoding: 'utf8' })) as { streams: Array<{ codec_name: string; id: string; tags?: { language?: string } }> };
    assert.deepEqual(probe.streams.filter(stream => stream.codec_name === 'dvb_subtitle').map(stream => [stream.id, stream.tags?.language]).sort(),
      [['0x120', 'ces'], ['0x121', 'deu'], ['0x122', 'eng'], ['0x123', 'slk']]);

    // Teletext still finds room for its own entry beside all four languages.
    const a = track.forPiece(), b = new TeletextService(4097).forPiece(0);
    const both = tables(packetsOf(muxed(all4, (packet, ms) => { a(packet, ms); b(packet, ms); })));
    assert.equal(both.length, 1);
    assert.equal(both[0]!.tracks.length, 4);
    assert.ok(both[0]!.hex.includes('06e130f011'), 'teletext entry');
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('all languages go out, Czech first', () => {
  assert.throws(() => new SubtitleTracks('fra'));
  const tracks = (...languages: string[]) => languages.map(language => ({ language }));
  assert.deepEqual(onAirSubtitles(tracks('en', 'de')), tracks('de', 'en'));
  assert.deepEqual(onAirSubtitles(tracks('sk', 'en', 'fr', 'cs')), tracks('cs', 'sk', 'en'));
  assert.deepEqual(onAirSubtitles([]), []);
});
