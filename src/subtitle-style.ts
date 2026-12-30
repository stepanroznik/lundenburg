/**
 * One look for all captions, whatever file they came from.
 *
 * SRT, mov_text and ASS each bring their own font, size and canvas, so the same
 * renderer drew them in different sizes. ASS files may also animate text or
 * place signs all over the picture, which changes the DVB page many times a
 * second and is more than some TVs can take. Keep only what a caption needs:
 * words, line breaks, italics, times, and whether it belongs at the top.
 */
/** Shipped with the repository, so that captions never depend on installed fonts. */
export const captionFont = { directory: 'assets/subtitles/fonts', file: 'LKPSubtitles.ttf' };
// Baloo 2 SemiBold at 112 has lower-case letters as tall as Arial at 72, which is 47 of
// 1080 lines after the renderer's scale of 0.65.
const fontSize = 112;
const letterSpacing = 2; // keeps the outlines of neighbouring letters apart
const minimumMs = 200;
const maximumTogether = 2;

const header = `[Script Info]
ScriptType: v4.00+
PlayResX: 1920
PlayResY: 1080
WrapStyle: 0
ScaledBorderAndShadow: yes

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: Default,LKP Subtitles,${fontSize},&H00FFFFFF,&H00FFFFFF,&H00000000,&H00000000,0,0,0,0,100,100,${letterSpacing},0,1,4,0,2,96,96,54,1
Style: Top,LKP Subtitles,${fontSize},&H00FFFFFF,&H00FFFFFF,&H00000000,&H00000000,0,0,0,0,100,100,${letterSpacing},0,1,4,0,8,96,96,54,1

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
`;

/** Part of every prepared file's identity: a new look must not reuse old files. */
export const captionStyle = header;

interface Cue { from: number; to: number; top: boolean; positioned: boolean; text: string }

const fields = (value: string): string[] => value.split(',').map(part => part.trim().toLowerCase());
function milliseconds(value: string): number {
  const match = /^\s*(\d+):(\d+):(\d+)[.:](\d{1,3})\s*$/.exec(value);
  return match ? (Number(match[1]) * 3600 + Number(match[2]) * 60 + Number(match[3])) * 1000 + Number(match[4]!.padEnd(3, '0')) : NaN;
}
function timestamp(value: number): string {
  const cs = Math.round(value / 10), pad = (n: number) => String(n).padStart(2, '0');
  return `${Math.floor(cs / 360000)}:${pad(Math.floor(cs / 6000) % 60)}:${pad(Math.floor(cs / 100) % 60)}.${pad(cs % 100)}`;
}

/** Words, line breaks and italics only; empty when nothing readable is left. */
function plainText(source: string, italicStyle: boolean): string {
  let italic = false;
  const text = (italicStyle ? '{\\i1}' : '').concat(source).replace(/\{([^}]*)\}/g, (_block, tags: string) => {
    const last = [...tags.matchAll(/\\i([01])(?!\d)/g)].at(-1)?.[1];
    if (last === undefined || (last === '1') === italic) return '';
    italic = last === '1';
    return `{\\i${last}}`;
  });
  const lines = text.replace(/\\[nh]/g, ' ').split('\\N').map(line => line.replace(/\s+/g, ' ').trim())
    .filter(line => line.replace(/\{[^}]*\}/g, '').trim());
  return lines.join('\\N');
}

export function normalizeAss(source: string): string {
  let section = '', format: string[] = [], height = 288;
  const styles = new Map<string, { alignment: number; italic: boolean }>();
  const found: Cue[] = [];
  let legacy = false;
  for (const line of source.replace(/^\uFEFF/, '').split(/\r?\n/)) {
    const heading = /^\[(.+)\]\s*$/.exec(line);
    if (heading) { section = heading[1]!.toLowerCase(); format = []; legacy = section === 'v4 styles'; continue; }
    const colon = line.indexOf(':');
    if (colon < 0) continue;
    const key = line.slice(0, colon).trim().toLowerCase(), value = line.slice(colon + 1).trimStart();
    if (key === 'playresy' && Number(value) > 0) height = Number(value);
    if (key === 'format') { format = fields(value); continue; }
    if (key === 'style') {
      const parts = value.split(','), get = (name: string) => parts[format.indexOf(name)]?.trim() ?? '';
      let alignment = Number(get('alignment')) || 2;
      if (legacy) alignment = legacyAlignment(alignment);
      styles.set(get('name').replace(/^\*/, ''), { alignment, italic: Number(get('italic')) !== 0 });
    }
    if (key !== 'dialogue' || section !== 'events' || !format.length) continue;
    const parts = value.split(','), get = (name: string) => parts[format.indexOf(name)] ?? '';
    const raw = parts.slice(format.length - 1).join(',');
    if (/\\p[1-9]/.test(raw)) continue; // a drawing, not words
    const from = milliseconds(get('start')), to = milliseconds(get('end'));
    if (!(to > from)) continue;
    const style = styles.get(get('style').trim().replace(/^\*/, '')) ?? styles.get('Default');
    const text = plainText(raw, style?.italic ?? false);
    if (!text) continue;
    const an = /\\an([1-9])/.exec(raw)?.[1], a = /\\a(\d+)/.exec(raw)?.[1];
    const alignment = an ? Number(an) : a ? legacyAlignment(Number(a)) : style?.alignment ?? 2;
    const position = /\\(?:pos|move)\(\s*[-\d.]+\s*,\s*([-\d.]+)/.exec(raw)?.[1];
    found.push({ from, to, text, positioned: position !== undefined, top: position !== undefined ? Number(position) < height / 2 : alignment >= 7 });
  }
  // Layers and frame-by-frame effects repeat the same words: make them one cue.
  found.sort((x, y) => x.from - y.from || x.to - y.to);
  const latest = new Map<string, Cue>(), merged: Cue[] = [];
  for (const cue of found) {
    const id = `${cue.top}|${cue.text}`, previous = latest.get(id);
    if (previous && cue.from <= previous.to + 50) {
      previous.to = Math.max(previous.to, cue.to);
      previous.positioned &&= cue.positioned;
    } else { latest.set(id, cue); merged.push(cue); }
  }
  // Dialogue first, so that signs can never push it off the screen.
  const kept: Cue[] = [];
  const readable = merged.filter(cue => cue.to - cue.from >= minimumMs);
  for (const cue of [...readable.filter(c => !c.positioned), ...readable.filter(c => c.positioned)]) {
    const together = kept.filter(other => other.from < cue.to && cue.from < other.to).length;
    if (together < maximumTogether) kept.push(cue);
  }
  kept.sort((x, y) => x.from - y.from);
  return header + kept.map(cue => `Dialogue: 0,${timestamp(cue.from)},${timestamp(cue.to)},${cue.top ? 'Top' : 'Default'},,0,0,0,,${cue.text}\n`).join('');
}

/** SSA numbers: 1-3 bottom, 5-7 top, 9-11 middle. */
function legacyAlignment(value: number): number { return value >= 9 ? value - 5 : value >= 5 ? value + 2 : value; }

/**
 * Some broadcasters put a line holding only spaces between the two lines of a
 * caption. FFmpeg ends the caption there and loses the second line. Returns the
 * text without such lines, or undefined when there are none.
 */
export function repairSrt(source: string): string | undefined {
  const lines = source.split(/\r\n?|\n/), timing = /^\s*\d+:\d\d:\d\d[,.]\d+\s*-->/;
  let repaired = false;
  const kept = lines.filter((line, index) => {
    if (line.trim()) return true;
    let next = index + 1;
    while (next < lines.length && !lines[next]!.trim()) next++;
    if (next >= lines.length || timing.test(lines[next]!) || (/^\s*\d+\s*$/.test(lines[next]!) && timing.test(lines[next + 1] ?? ''))) return true;
    repaired ||= line !== ''; // FFmpeg copes with a truly empty line
    return false;
  });
  return repaired ? kept.join('\n') : undefined;
}
