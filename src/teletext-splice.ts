import type { SpliceRange } from './playout-splice.js';
import type { TeletextSubtitles, TeletextCue } from './teletext-subtitles.js';

/** Map physical-clock teletext to one continuous encoder piece.
 * Output remains anchored at the first physical seek so forPiece can use its
 * usual source-clock offset. A cue crossing a deleted interval is clipped to
 * each retained piece and cannot leak into a later, unrelated caption.
 */
export function spliceTeletextSubtitles(captions: TeletextSubtitles | undefined, ranges: readonly SpliceRange[]): TeletextSubtitles | undefined {
  if (!captions || !ranges.length) return captions;
  const first = ranges[0]!.fromMs;
  let elapsed = 0;
  const cues: TeletextCue[] = [];
  for (const range of ranges) {
    if (!Number.isSafeInteger(range.fromMs) || !Number.isSafeInteger(range.toMs) || range.toMs <= range.fromMs)
      throw new Error('Invalid teletext source range');
    for (const cue of captions.cues) {
      const start = Math.max(cue.fromMs, range.fromMs), end = Math.min(cue.toMs, range.toMs);
      if (end > start) cues.push({ fromMs: first + elapsed + start - range.fromMs, toMs: first + elapsed + end - range.fromMs, text: cue.text });
    }
    elapsed += range.toMs - range.fromMs;
  }
  cues.sort((a, b) => a.fromMs - b.fromMs || a.toMs - b.toMs);
  return { language: captions.language, cues };
}
