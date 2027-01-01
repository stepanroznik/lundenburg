import type { TeletextPage } from './teletext-pages.js';
import { automaticSubtitlePage, subtitlePageLanguages, subtitlePages, type TeletextCue, type TeletextSubtitles } from './teletext-subtitles.js';

const teletextPid = 0x130;
export const pmtPid = 0x1000; // FFmpeg's fixed single-service PMT PID.
export const videoPid = 0x100; // Explicit FFmpeg stream mapping in playout.
export const nullPid = 0x1fff;
export const packetBytes = 188;
/** One packet of three lines for each field of a 50 Hz picture: some 45 pages come round in about 10 s. */
const packetEveryMs = 20;
/** Empty packets come in bursts between the pictures, so a packet may make up this much delay. */
const packetLateMs = 60;
/** A TV opens page 100 first, so that page goes out again after this many others. */
const pagesPerIndex = 8;
const hamming = [0x15, 0x02, 0x49, 0x5e, 0x64, 0x73, 0x38, 0x2f, 0xd0, 0xc7, 0x8c, 0x9b, 0xa1, 0xb6, 0xfd, 0xea];

function reverseByte(value: number): number {
  value = (value & 0x55) << 1 | (value >> 1 & 0x55);
  value = (value & 0x33) << 2 | (value >> 2 & 0x33);
  return (value & 0x0f) << 4 | value >> 4;
}

function parity(value: number): number {
  let bits = value;
  bits ^= bits >> 4; bits ^= bits >> 2; bits ^= bits >> 1;
  return value | ((bits & 1) ^ 1) << 7;
}

const nationalPositions = [0x23, 0x24, 0x40, 0x5b, 0x5c, 0x5d, 0x5e, 0x5f, 0x60, 0x7b, 0x7c, 0x7d, 0x7e];
const national: Record<string, string> = { de: '#$§ÄÖÜ^_°äöüß', cs: '#ůčťžýířéáěúš', sk: '#ůčťžýířéáěúš', en: '£$@←½→↑#—¼‖¾÷' };
const options: Record<string, number> = { en: 0, de: 8, cs: 6, sk: 6 };
/** Accents that a letter outside the national set can get, by combining mark. */
const accents: Record<string, number> = { '\u0300': 1, '\u0301': 2, '\u0302': 3, '\u0303': 4, '\u0304': 5, '\u0306': 6, '\u0307': 7, '\u0308': 8, '\u030a': 10, '\u0327': 11, '\u030b': 13, '\u0328': 14, '\u030c': 15 };
/** Mosaic characters, written in page rows as private-use characters, one for each code. */
const mosaicBase = 0xe000;

function characterData(text: string, width: number, language: string): number[] {
  const local = national[language] ?? national.en!;
  const mapped = Array.from(text.normalize('NFC').replace(/[’‘]/g, "'").replace(/[“”]/g, '"').replace(/[–—]/g, '-'), character => {
    const mosaic = character.charCodeAt(0) - mosaicBase;
    if (mosaic >= 0x20 && mosaic <= 0x7f) return mosaic;
    const localIndex = local.indexOf(character);
    if (localIndex >= 0) return nationalPositions[localIndex]!;
    if (character.charCodeAt(0) < 0x20) return character.charCodeAt(0); // Generated spacing attributes.
    const normalized = character.normalize('NFD').replace(/\p{M}/gu, '').charCodeAt(0);
    return normalized >= 0x20 && normalized <= 0x7e && !nationalPositions.includes(normalized) ? normalized : 0x20;
  });
  return Array.from({ length: width }, (_, index) => parity(mapped[index] ?? 0x20));
}

/** Hamming 24/18: 18 data bits in three bytes. */
function triplet(address: number, mode: number, data: number): number[] {
  const value = address | mode << 6 | data << 11;
  let word = 0;
  for (let position = 1, bit = 0; position < 24; position++) if (position & position - 1) word |= (value >> bit++ & 1) << position - 1;
  const odd = (covered: (position: number) => boolean) => {
    let bits = 0;
    for (let position = 1; position <= 24; position++) if (covered(position)) bits ^= word >> position - 1 & 1;
    return bits;
  };
  for (let parityBit = 1; parityBit < 24; parityBit <<= 1) if (!odd(position => (position & parityBit) > 0)) word |= 1 << parityBit - 1;
  if (!odd(() => true)) word |= 1 << 23;
  return [word & 255, word >> 8 & 255, word >> 16 & 255];
}

/**
 * A national set has only some of a language's letters: the Czech one lacks ň, ď, ó
 * and most accented capitals. Packets X/26 put the whole letter over the plain one
 * in the row. TVs that don't know them keep the plain letter.
 */
function accentLines(magazine: number, rows: ReadonlyArray<{ row: number; text: string }>, language: string): DataLine[] {
  const local = national[language] ?? national.en!, triplets: number[][] = [];
  for (const { row, text } of rows) {
    let placed = false;
    Array.from(text.normalize('NFC')).slice(0, 40).forEach((character, column) => {
      const [letter, mark, ...more] = character.normalize('NFD');
      if (!mark || more.length || local.includes(character) || !accents[mark] || !/[A-Za-z]/.test(letter!)) return;
      if (!placed) triplets.push(triplet(row === 24 ? 40 : 40 + row, 4, 0));
      placed = true;
      triplets.push(triplet(column, 16 + accents[mark]!, letter!.charCodeAt(0)));
    });
  }
  if (!triplets.length) return [];
  const end = triplet(63, 31, 7), lines: DataLine[] = [];
  triplets.push(end);
  for (let at = 0; at < triplets.length && lines.length < 15; at += 13)
    lines.push({ magazine, row: 26, bytes: Buffer.from([hamming[lines.length]!, ...Array.from({ length: 13 }, (_, index) => triplets[at + index] ?? end).flat()]) });
  return lines;
}

function header(page: number, text: string, language: string, subtitle = false, terminator = false): Buffer {
  const low = page % 10, high = Math.floor(page / 10) % 10;
  // C4 erase-page, C6 subtitle, C7 suppress header and C10 inhibit display.
  const info = [low, high, 0, 8, 0, subtitle ? 8 : 0, terminator ? 9 : subtitle ? 1 : 0, options[language] ?? 0];
  return Buffer.from([...info.map(n => hamming[n]!), ...characterData(text, 32, language)]);
}

interface DataLine { magazine: number; row: number; bytes: Buffer; isSubtitle?: boolean }
function pageLines(page: TeletextPage): DataLine[] {
  const magazine = Math.floor(page.number / 100) & 7;
  return [
    { magazine, row: 0, bytes: header(page.number, 'LUNDENBURG KIDS PREMIUM', 'de') },
    ...accentLines(magazine, page.rows.slice(0, 23).map((text, index) => ({ row: index + 1, text })), 'de'),
    ...page.rows.slice(0, 23).map((text, index) => ({ magazine, row: index + 1, bytes: Buffer.from(characterData(text, 40, 'de')) })),
    // A parallel-mode page closes on the next header of its own magazine.
    // Close it immediately so the last page in a magazine can display on tune.
    { magazine, row: 0, bytes: header(Math.floor(page.number / 100) * 100 + 99, '', 'de', false, true) },
  ];
}

/** Without a closing header: the next page of this magazine closes the one before. */
function subtitleLines(page: number, text: string, language: string): DataLine[] {
  const words = text.split(/\s+/).filter(Boolean).flatMap(word => word.match(/.{1,36}/gu) ?? []);
  const rows: string[] = [];
  let row = '';
  for (const word of words) {
    if (row && row.length + word.length + 1 > 36) { rows.push(row); row = ''; }
    row += row ? ' ' + word : word;
  }
  if (row) rows.push(row);
  const shown = rows.slice(0, 3).map((text, index, visible) =>
    ({ row: 24 - visible.length + index, text: ' '.repeat(Math.max(0, Math.floor((36 - text.length) / 2))) + '\x0b\x0b' + text + '\x0a\x0a' }));
  return [
    { magazine: 0, row: 0, bytes: header(page, '', language, true) },
    ...accentLines(0, shown, language),
    ...shown.map(({ row, text }) => ({ magazine: 0, row, bytes: Buffer.from(characterData(text, 40, language)) })),
  ].map(line => ({ ...line, isSubtitle: true }));
}
const closeSubtitles: DataLine = { magazine: 0, row: 0, bytes: header(899, '', 'de', false, true), isSubtitle: true };

function writePts(target: Buffer, offset: number, time: number): void {
  const pts = ((Math.round(time) % 2 ** 33) + 2 ** 33) % 2 ** 33;
  target[offset] = 0x21 | (Math.floor(pts / 2 ** 30) & 7) << 1;
  target[offset + 1] = Math.floor(pts / 2 ** 22) & 255;
  target[offset + 2] = (Math.floor(pts / 2 ** 15) & 127) * 2 + 1;
  target[offset + 3] = Math.floor(pts / 2 ** 7) & 255;
  target[offset + 4] = (pts & 127) * 2 + 1;
}

function teletextPacket(packet: Buffer, lines: DataLine[], pts: number, secondField: boolean): void {
  packet.fill(255);
  packet.set([0x47, 0x40 | (teletextPid >> 8), teletextPid & 255, 0x10,
    0, 0, 1, 0xbd, 0, 178, 0x84, 0x80, 0x24], 0);
  writePts(packet, 13, pts);
  packet[49] = 0x10; // EN 300 472 EBU data_identifier.
  for (let index = 0; index < 3; index++) {
    const offset = 50 + index * 46, line = lines[index];
    packet[offset] = line ? (line.isSubtitle ? 0x03 : 0x02) : 0xff;
    packet[offset + 1] = 0x2c;
    if (!line) continue;
    packet[offset + 2] = (secondField ? 0xc7 : 0xe7) + index;
    packet[offset + 3] = 0xe4;
    const address = line.magazine | line.row << 3;
    packet[offset + 4] = reverseByte(hamming[address & 15]!);
    packet[offset + 5] = reverseByte(hamming[address >> 4]!);
    line.bytes.forEach((value, i) => { packet[offset + 6 + i] = reverseByte(value); });
  }
}

const crcTable = Array.from({ length: 256 }, (_, value) => {
  let polynom = value << 24;
  for (let bit = 0; bit < 8; bit++) polynom = (polynom << 1) ^ (polynom < 0 ? 0x04c11db7 : 0);
  return polynom;
});
export function mpegSectionCrc(section: Buffer): number {
  let crc = -1;
  for (const byte of section) crc = (crc << 8) ^ crcTable[((crc >>> 24) ^ byte) & 255]!;
  return crc >>> 0;
}

/**
 * Gives a table with the teletext entry its version and checksum. A TV may ignore
 * a changed table that keeps the number it has already read. So the number follows
 * from the subtitle track's own, which differs per table and survives a restart.
 */
function numberTable(section: Buffer): void {
  const body = section.subarray(0, -4), version = body[5]! >> 1 & 31;
  body[5] = (body[5]! & 0xc1) | (version ? version ^ 16 : 1 + mpegSectionCrc(body) % 31) << 1;
  section.writeUInt32BE(mpegSectionCrc(body), section.length - 4);
}

const stream = Buffer.from([0x06, 0xe0 | (teletextPid >> 8), teletextPid & 255, 0xf0, 12,
  0x56, 10, 0x64, 0x65, 0x75, 0x09, 0x00, // deu, initial page 100
  0x64, 0x65, 0x75, 0x22, 0x00]); // deu, schedule page 200
// The subtitle pages aren't announced: TVs would list them a second time beside the DVB subtitles.

export function payloadAt(packet: Buffer): number {
  if (!(packet[3]! & 0x10)) return packetBytes;
  return packet[3]! & 0x20 ? 5 + packet[4]! : 4;
}

export function videoPts(packet: Buffer): number | undefined {
  const at = payloadAt(packet);
  if (!(packet[1]! & 0x40) || at + 14 > packetBytes || packet[at] !== 0 || packet[at + 1] !== 0 || packet[at + 2] !== 1 ||
      !(packet[at + 7]! & 0x80)) return;
  return (packet[at + 9]! >> 1 & 7) * 2 ** 30 + packet[at + 10]! * 2 ** 22 +
    (packet[at + 11]! >> 1) * 2 ** 15 + packet[at + 12]! * 128 + (packet[at + 13]! >> 1);
}

export class TeletextService {
  private pages: TeletextPage[] = [];
  private pageIndex = 0;
  private sinceIndex = 0;
  private guide: DataLine[] = [];

  constructor(private readonly serviceId: number) {}

  update(pages: TeletextPage[]): void { this.pages = pages; }

  private nextPage(): TeletextPage {
    const index = this.pages[0]!;
    if (this.sinceIndex >= pagesPerIndex) { this.sinceIndex = 0; return index; }
    const page = this.pages[this.pageIndex++ % this.pages.length]!;
    this.sinceIndex = page === index ? 0 : this.sinceIndex + 1;
    return page;
  }

  private guideLines(): DataLine[] {
    if (!this.guide.length && this.pages.length) this.guide = pageLines(this.nextPage());
    return this.guide.splice(0, 3);
  }

  private addDescriptor(packet: Buffer): boolean {
    const payload = payloadAt(packet);
    if (!(packet[1]! & 0x40) || payload >= packetBytes) return false;
    const start = payload + 1 + packet[payload]!;
    if (start + 16 > packetBytes || packet[start] !== 2 || packet.readUInt16BE(start + 3) !== this.serviceId) return false;
    const length = packet.readUInt16BE(start + 1) & 0x0fff, end = start + length + 3;
    if (length < 13 || end + stream.length > packetBytes || mpegSectionCrc(packet.subarray(start, end))) return false;
    packet.writeUInt16BE((packet.readUInt16BE(start + 1) & 0xf000) | length + stream.length, start + 1);
    stream.copy(packet, end - 4);
    numberTable(packet.subarray(start, end + stream.length));
    return true;
  }

  /** Replace only null packets. The existing pacer supplies the transport clock and counters. */
  forPiece(seekMs: number, captions: readonly TeletextSubtitles[] = []): (packet: Buffer, elapsedMs: number) => void {
    let signalled = false, anchor: { pts: number; elapsed: number } | undefined;
    let nextPacketAt = 0, secondField = false, subtitle: DataLine[] = [];
    const sources = subtitlePageLanguages.flatMap(language => captions.find(source => source.language === language) ?? [])
      .map(({ language, cues }) => ({ language, cues, next: 0, active: [] as TeletextCue[], text: '' }));
    // Every page is always there, so a TV can stay on it through programmes without that language.
    const pages = [...subtitlePageLanguages.map(language => ({ number: subtitlePages[language]!, language, source: sources.find(source => source.language === language) })),
      { number: automaticSubtitlePage, language: sources[0]?.language ?? 'de', source: sources[0] }].map(page => ({ ...page, sent: '', nextAt: -Infinity }));
    return (packet, elapsedMs) => {
      const pid = (packet[1]! & 0x1f) << 8 | packet[2]!;
      if (pid === pmtPid) { signalled = this.addDescriptor(packet); return; }
      if (!anchor && pid === videoPid) {
        const pts = videoPts(packet);
        if (pts !== undefined) anchor = { pts, elapsed: elapsedMs };
      }
      if (!signalled || !anchor || pid !== nullPid || elapsedMs < nextPacketAt) return;
      const offset = elapsedMs - anchor.elapsed;
      const sourceMs = seekMs + offset;
      for (const source of sources) {
        while (source.next < source.cues.length && source.cues[source.next]!.fromMs <= sourceMs) {
          const cue = source.cues[source.next++]!;
          if (cue.toMs > sourceMs) source.active.push(cue);
        }
        if (source.active.length) source.active = source.active.filter(cue => cue.toMs > sourceMs);
        source.text = source.active.map(cue => cue.text).join(' ');
      }
      if (!subtitle.length) {
        for (const page of pages) {
          const text = page.source?.text ?? '';
          if (text === page.sent && elapsedMs < page.nextAt) continue;
          subtitle.push(...subtitleLines(page.number, text, page.language));
          page.nextAt = elapsedMs + (text ? 720 : 1250);
          page.sent = text;
        }
        if (subtitle.length) subtitle.push(closeSubtitles);
      }
      const lines = subtitle.length ? subtitle.splice(0, 3) : this.guideLines();
      if (!lines.length) return;
      const at = Math.max(nextPacketAt, elapsedMs - packetLateMs);
      teletextPacket(packet, lines, anchor.pts + (at - anchor.elapsed) * 90, secondField);
      secondField = !secondField;
      nextPacketAt = at + packetEveryMs;
    };
  }
}
