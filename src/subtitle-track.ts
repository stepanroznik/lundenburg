import { mpegSectionCrc, nullPid, packetBytes, payloadAt, pmtPid, videoPid, videoPts } from './teletext.js';

/** Every language always has the same PID. */
export const subtitlePids: Record<string, number> = { cs: 0x120, de: 0x121, en: 0x122, sk: 0x123 };
/** The order in the program table: some TVs show the first track unless told otherwise. */
export const subtitleLanguages = ['cs', 'de', 'sk', 'en'];
const dvbCodes: Record<string, string> = { cs: 'ces', de: 'deu', en: 'eng', sk: 'slk' };
interface Track { language: string; pid: number; pages: number[] }
/** Prepared caption files repeat their page this often, also while nothing is said. */
const pageEveryMs = 250;
const acquisitionEvery = 4;
const subtitlingDescriptor = 0x59, languageDescriptor = 0x0a;

/** An empty DVB page of 1920x1080, byte for byte as the caption renderer writes it. State 2 starts a new epoch. */
function emptyPage(packet: Buffer, pid: number, pts: number, state: 0 | 1 | 2): void {
  const time = ((Math.round(pts) % 2 ** 33) + 2 ** 33) % 2 ** 33;
  const pes = [0, 0, 1, 0xbd, 0, 36, 0x84, 0x80, 5,
    0x21 | (Math.floor(time / 2 ** 30) & 7) << 1, Math.floor(time / 2 ** 22) & 255, (Math.floor(time / 2 ** 15) & 127) * 2 + 1,
    Math.floor(time / 2 ** 7) & 255, (time & 127) * 2 + 1,
    0x20, 0, 0x0f, 0x14, 0, 1, 0, 5, 0, 0x07, 0x7f, 0x04, 0x37, 0x0f, 0x10, 0, 1, 0, 2, 0x1e, 0x03 | state << 2, 0x0f, 0x80, 0, 1, 0, 0, 0xff];
  packet.fill(0xff);
  packet.set([0x47, 0x40 | pid >> 8, pid & 255, 0x30, packetBytes - 5 - pes.length, 0], 0);
  packet.set(pes, packetBytes - pes.length);
}

/**
 * Lists the caption languages of the current programme in the program table.
 * FFmpeg writes a table per piece, always as version 0. A TV that has read one
 * with that number may ignore the next, and then shows no subtitles until it is
 * restarted. So:
 * - every set of languages has its own version number, and
 * - a piece without captions keeps the languages of the piece before it, with
 *   empty pages. The TV never sees a table without subtitles.
 * Only null packets are used; the encoder isn't involved.
 */
export class SubtitleTracks {
  private tracks: Track[];

  /** The language to list until the first captions come, as a DVB code. */
  constructor(first: string) {
    const language = subtitleLanguages.find(language => dvbCodes[language] === first);
    if (!language) throw new Error(`No subtitle track for the language ${first}`);
    this.tracks = [{ language, pid: subtitlePids[language]!, pages: [0, 1, 0, 1] }];
  }

  /** Returns whether the encoder sends captions itself, or undefined if this is no complete table. */
  private steady(packet: Buffer): boolean | undefined {
    const payload = payloadAt(packet);
    if (!(packet[1]! & 0x40) || payload >= packetBytes) return;
    const start = payload + 1 + packet[payload]!;
    if (start + 16 > packetBytes || packet[start] !== 2) return;
    const end = start + 3 + (packet.readUInt16BE(start + 1) & 0x0fff);
    if (end > packetBytes || mpegSectionCrc(packet.subarray(start, end))) return;
    let at = start + 12 + (packet.readUInt16BE(start + 10) & 0x0fff);
    const parts = [Buffer.from(packet.subarray(start, at))], found: Track[] = [];
    while (at + 5 <= end - 4) {
      const next = at + 5 + (packet.readUInt16BE(at + 3) & 0x0fff), pid = packet.readUInt16BE(at + 1) & 0x1fff;
      const descriptors: Buffer[] = [];
      let pages: number[] | undefined;
      for (let d = at + 5; d + 2 <= next; d += 2 + packet[d + 1]!) {
        if (packet[d] === subtitlingDescriptor) pages = [...packet.subarray(d + 6, d + 10)];
        // The audio language differs between pieces too and would change the table.
        else if (packet[d] !== languageDescriptor) descriptors.push(Buffer.from(packet.subarray(d, d + 2 + packet[d + 1]!)));
      }
      const language = pages && subtitleLanguages.find(language => subtitlePids[language] === pid);
      if (pages && language) found.push({ language, pid, pages });
      else if (!pages) {
        const body = Buffer.concat(descriptors), head = Buffer.from(packet.subarray(at, at + 5));
        head.writeUInt16BE(0xf000 | body.length, 3);
        parts.push(head, body);
      }
      at = next;
    }
    const tracks = found.length ? subtitleLanguages.flatMap(language => found.find(track => track.language === language) ?? []) : this.tracks;
    for (const { language, pid, pages } of tracks) parts.push(Buffer.from([0x06, 0xe0 | pid >> 8, pid & 255, 0xf0, 10,
      subtitlingDescriptor, 8, ...Buffer.from(dvbCodes[language]!, 'latin1'), 0x14, ...pages]));
    const section = Buffer.concat([...parts, Buffer.alloc(4)]);
    if (start + section.length > packetBytes) return;
    this.tracks = tracks;
    section.writeUInt16BE((section.readUInt16BE(1) & 0xf000) | section.length - 3, 1);
    // One bit per language, never all zero, so two different sets never share a number, also after a restart.
    // The last bit tells apart tables that differ in anything else.
    section[5] = section[5]! & 0xc1;
    const set = tracks.reduce((bits, track) => bits | 1 << subtitleLanguages.indexOf(track.language), 0);
    section[5] |= (set << 1 | mpegSectionCrc(section.subarray(0, -4)) & 1) << 1;
    section.writeUInt32BE(mpegSectionCrc(section.subarray(0, -4)), section.length - 4);
    packet.fill(0xff, start);
    section.copy(packet, start);
    return found.length > 0;
  }

  forPiece(): (packet: Buffer, elapsedMs: number) => void {
    let captions: boolean | undefined, anchor: { pts: number; elapsed: number } | undefined;
    const pages = new Map<number, { sent: number; nextAt: number }>();
    return (packet, elapsedMs) => {
      const pid = (packet[1]! & 0x1f) << 8 | packet[2]!;
      if (pid === pmtPid) { captions = this.steady(packet) ?? captions; return; }
      if (!anchor && pid === videoPid) {
        const pts = videoPts(packet);
        if (pts !== undefined) anchor = { pts, elapsed: elapsedMs };
      }
      if (captions !== false || !anchor || pid !== nullPid) return;
      const due = this.tracks.find(track => elapsedMs >= (pages.get(track.pid)?.nextAt ?? 0));
      if (!due) return;
      const sent = pages.get(due.pid)?.sent ?? 0;
      emptyPage(packet, due.pid, anchor.pts + (elapsedMs - anchor.elapsed) * 90, sent === 0 ? 2 : sent % acquisitionEvery ? 0 : 1);
      pages.set(due.pid, { sent: sent + 1, nextAt: elapsedMs + pageEveryMs });
    };
  }
}
