export interface SpliceRange { fromMs: number; toMs: number }

/** Join independently sought inputs without decoding the removed intervals. */
export function spliceSoughtFilters(ranges: readonly SpliceRange[], videoInputs: readonly number[], audioInputs: readonly number[]): string[] {
  if (!ranges.length || ranges.length !== videoInputs.length || ranges.length !== audioInputs.length) throw new Error('Invalid splice inputs');
  const filters: string[] = [], combined: string[] = [];
  let end = 0;
  for (const [i, range] of ranges.entries()) {
    if (!Number.isSafeInteger(range.fromMs) || !Number.isSafeInteger(range.toMs) || range.fromMs < end || range.toMs <= range.fromMs)
      throw new Error('Invalid splice range');
    end = range.toMs;
    const duration = (range.toMs - range.fromMs) / 1000;
    filters.push(`[${videoInputs[i]}:v:0]trim=duration=${duration},setpts=PTS-STARTPTS[stV${i}]`);
    filters.push(`[${audioInputs[i]}:a:0]atrim=duration=${duration},asetpts=PTS-STARTPTS[stA${i}]`);
    combined.push(`[stV${i}][stA${i}]`);
  }
  filters.push(`${combined.join('')}concat=n=${ranges.length}:v=1:a=1[spliceVideo][spliceAudio]`);
  return filters;
}

/**
 * Join source-clock ranges inside one encoder so the output is a single video
 * and audio timeline. All input timestamps are relative to the input seek.
 */
export function spliceFilters(ranges: readonly SpliceRange[], seekMs: number, audioInput: string): string[] {
  if (!ranges.length || !Number.isSafeInteger(seekMs) || seekMs < 0) throw new Error('Invalid splice');
  let end = seekMs;
  for (const range of ranges) {
    if (!Number.isSafeInteger(range.fromMs) || !Number.isSafeInteger(range.toMs) || range.fromMs < end || range.toMs <= range.fromMs)
      throw new Error('Invalid splice range');
    end = range.toMs;
  }
  const count = ranges.length;
  const filters = count > 1 ? [
    `[0:v:0]split=${count}${ranges.map((_, i) => `[sv${i}]`).join('')}`,
    `[${audioInput}]asplit=${count}${ranges.map((_, i) => `[sa${i}]`).join('')}`,
  ] : [];
  const combined: string[] = [];
  for (const [i, range] of ranges.entries()) {
    const from = (range.fromMs - seekMs) / 1000, to = (range.toMs - seekMs) / 1000;
    const v = count === 1 ? '[0:v:0]' : `[sv${i}]`;
    const a = count === 1 ? `[${audioInput}]` : `[sa${i}]`;
    filters.push(`${v}trim=start=${from}:end=${to},setpts=PTS-STARTPTS[stV${i}]`);
    filters.push(`${a}atrim=start=${from}:end=${to},asetpts=PTS-STARTPTS[stA${i}]`);
    combined.push(`[stV${i}][stA${i}]`);
  }
  filters.push(`${combined.join('')}concat=n=${count}:v=1:a=1[spliceVideo][spliceAudio]`);
  return filters;
}
