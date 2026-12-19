import { rotationClipAt } from './intermissions/rotation.js';
import { createHash } from 'node:crypto';
import type {
  AdAsset, AdvertisingConfig, Breakpoint, CreditsPolicy, EditorialMarker, MediaItem,
  PlayoutPlan, PlayoutSegment,
} from './types.js';
import type { RotationClip } from './intermissions/rotation.js';
import { adAvailableAt } from './advertising/availability.js';
import { sourceTimeline, type TimelineCut } from './sponsor-timeline.js';

export interface BreakSignal {
  atMs: number;
  manual?: boolean;
  known?: boolean;
  strongChapter?: boolean;
  embeddedChapter?: boolean;
  black?: boolean;
  sceneChange?: boolean;
  silence?: boolean;
  dialogueGap?: boolean;
  dialogue?: boolean;
  subtitleCrosses?: boolean;
  continuousAction?: boolean;
}

export interface AdBumper {
  character: 'knurpsi' | 'sisi' | 'schalinka' | 'haluschka';
  mediaPath: string;
  durationMs: number;
}

const characters: AdBumper['character'][] = ['knurpsi', 'sisi', 'schalinka', 'haluschka'];

function unit(seed: string, ...parts: Array<string | number>): number {
  return createHash('sha256').update([seed, ...parts].join('\0')).digest().readUInt32BE(0) / 0x1_0000_0000;
}

export function scoreBreakSignal(signal: BreakSignal): Breakpoint {
  const reasons: string[] = [];
  let score = 0;
  const add = (enabled: boolean | undefined, points: number, reason: string): void => {
    if (enabled) { score += points; reasons.push(reason); }
  };
  add(signal.manual, 100, 'manual override');
  add(signal.known, 50, 'known break marker');
  add(signal.strongChapter, 20, 'strong chapter boundary');
  add(signal.embeddedChapter, 12, 'embedded chapter');
  add(signal.black, 15, 'fade or black interval');
  add(signal.sceneChange, 10, 'major scene transition');
  add(signal.silence, 8, 'silence');
  add(signal.dialogueGap, 5, 'dialogue/subtitle gap');
  add(signal.dialogue, -30, 'active dialogue');
  add(signal.subtitleCrosses, -25, 'subtitle crosses cut');
  add(signal.continuousAction, -15, 'continuous action or music');
  return {
    atMs: signal.atMs,
    score,
    confidence: Math.max(0, Math.min(1, (score + 30) / 100)),
    reason: reasons,
    source: signal.manual ? 'manual' : signal.known ? 'known' : (signal.strongChapter || signal.embeddedChapter) ? 'chapter' : 'local',
    enabled: true,
  };
}

export function desiredBreakCount(editorialDurationMs: number, minimumMinutes = 35): number {
  const minutes = editorialDurationMs / 60_000;
  if (minutes <= minimumMinutes) return 0;
  if (minutes <= 65) return 1;
  if (minutes <= 105) return 2;
  if (minutes <= 145) return 3;
  return Math.max(4, Math.round(minutes / 40));
}

export function chooseBreakpoints(
  candidates: Breakpoint[], editorialDurationMs: number, options: { minimumMinutes?: number; windowMinutes?: number; minimumScore?: number } = {},
): Breakpoint[] {
  const count = desiredBreakCount(editorialDurationMs, options.minimumMinutes);
  if (!count) return [];
  const windowMs = (options.windowMinutes ?? 5) * 60_000;
  const minimumScore = options.minimumScore ?? 12;
  const enabled = candidates.filter((candidate) => candidate.enabled && candidate.atMs > 5 * 60_000 && candidate.atMs < editorialDurationMs - 5 * 60_000);
  const selected: Breakpoint[] = [];
  for (let index = 1; index <= count; index += 1) {
    const target = editorialDurationMs * index / (count + 1);
    const best = enabled
      .filter((candidate) => Math.abs(candidate.atMs - target) <= windowMs && selected.every((prior) => Math.abs(prior.atMs - candidate.atMs) >= 10 * 60_000))
      .map((candidate) => ({ candidate, rank: candidate.score - Math.abs(candidate.atMs - target) / windowMs * 10 }))
      .filter(({ candidate }) => candidate.score >= minimumScore)
      .sort((a, b) => b.rank - a.rank || a.candidate.atMs - b.candidate.atMs)[0]?.candidate;
    if (best) selected.push(best);
  }
  return selected.sort((a, b) => a.atMs - b.atMs);
}

interface SourceRange { type: 'content' | 'credits'; fromMs: number; toMs: number }

function trustedCreditIntervals(markers: EditorialMarker[], durationMs: number): Array<{ start: number; end: number }> {
  const post = markers.filter(m => m.kind === 'post-credits' && m.confidence >= .7)
    .map(m => ({start:m.startMs,end:m.endMs ?? durationMs}));
  const intervals = markers.filter(m => m.kind === 'credits' && m.confidence >= .7)
    .flatMap(m => {
      let ranges = [{start:Math.max(0,m.startMs),end:Math.min(durationMs,m.endMs ?? durationMs)}];
      for (const scene of post) ranges = ranges.flatMap(r => {
        if (scene.end <= r.start || scene.start >= r.end) return [r];
        return [{start:r.start,end:Math.min(r.end,scene.start)},{start:Math.max(r.start,scene.end),end:r.end}].filter(p => p.end > p.start);
      });
      return ranges;
    }).filter(r => Number.isFinite(r.start) && Number.isFinite(r.end) && r.end > r.start)
    .sort((a,b) => a.start-b.start);
  const merged: Array<{start:number;end:number}> = [];
  for (const interval of intervals) {
    const previous = merged.at(-1);
    if (previous && interval.start <= previous.end) previous.end = Math.max(previous.end,interval.end);
    else merged.push({...interval});
  }
  return merged;
}

export function editorialEnd(markers: EditorialMarker[], durationMs: number): number {
  // Effective programme runtime excludes all credits, while retaining every post-credit scene.
  return durationMs - trustedCreditIntervals(markers,durationMs).reduce((sum,r) => sum+r.end-r.start,0);
}

export function creditAwareRanges(durationMs: number, markers: EditorialMarker[], policy: CreditsPolicy, keepMs = 15_000): SourceRange[] {
  if (policy === 'full') return [{ type: 'content', fromMs: 0, toMs: durationMs }];
  const credits = trustedCreditIntervals(markers,durationMs);
  if (!credits.length) return [{ type: 'content', fromMs: 0, toMs: durationMs }];
  const ranges: SourceRange[] = [];
  let cursor = 0;
  for (const credit of credits) {
    if (credit.start > cursor) ranges.push({ type: 'content', fromMs: cursor, toMs: credit.start });
    const length = credit.end - credit.start;
    const shown = policy === 'shorten' && length > keepMs * 2 ? keepMs : policy === 'skip' ? 0 : length;
    if (shown > 0) ranges.push({ type: 'credits', fromMs: credit.start, toMs: credit.start + shown });
    cursor = Math.max(cursor, credit.end);
  }
  if (cursor < durationMs) ranges.push({ type: 'content', fromMs: cursor, toMs: durationMs });
  return ranges;
}

function segment(range: SourceRange, mediaPath: string, fromMs = range.fromMs, toMs = range.toMs, cuts?: readonly TimelineCut[]): PlayoutSegment {
  return { type: range.type, mediaPath, fromMs, toMs, durationMs: toMs - fromMs, ...(cuts ? { spliceSource: true, spliceCuts: cuts.map(cut=>({...cut})) } : {}) };
}

/** v1 provenance describes an already-trimmed file; expose its joins only. */
function legacySponsorBreaks(media: MediaItem): Breakpoint[] {
  const sponsor=(media.technical.acquisition as {sponsorBlock?:{timelineMode?:string;sourceDurationMs?:number;cuts?:TimelineCut[]}}|undefined)?.sponsorBlock;
  if(!sponsor || sponsor.timelineMode!==undefined || !Number.isSafeInteger(sponsor.sourceDurationMs) || !Array.isArray(sponsor.cuts))return [];
  let removed=0,lastEnd=0;
  const points:Breakpoint[]=[];
  for(const cut of sponsor.cuts){
    if(!Number.isSafeInteger(cut.startMs) || !Number.isSafeInteger(cut.endMs) || cut.startMs<lastEnd || cut.endMs<=cut.startMs || cut.endMs>sponsor.sourceDurationMs!)return [];
    const atMs=cut.startMs-removed;
    if(atMs>0 && atMs<media.durationMs)points.push(scoreBreakSignal({atMs,known:true}));
    removed+=cut.endMs-cut.startMs;lastEnd=cut.endMs;
  }
  return Math.abs(sponsor.sourceDurationMs!-removed-media.durationMs)<=2000 ? points : [];
}

export function deterministicCharacter(eventId: string, breakIndex: number, seed: string): AdBumper['character'] {
  return characters[Math.floor(unit(seed, eventId, breakIndex, 'character') * characters.length)]!;
}

export function chooseAds(ads: AdAsset[], eventId: string, breakIndex: number, seed: string, previousAdId?: string, maxSeconds = 60, atMs = Date.now()): AdAsset[] {
  let choices = ads.filter((ad) => ad.enabled && adAvailableAt(ad, atMs)).sort((a, b) => a.id.localeCompare(b.id));
  if (choices.length > 1 && previousAdId) choices = choices.filter((ad) => ad.id !== previousAdId);
  if (!choices.length) return [];
  const first = choices[Math.floor(unit(seed, eventId, breakIndex, 'ad-0') * choices.length)]!;
  const selected = [first];
  const secondChoices = choices.filter((ad) => ad.id !== first.id && first.durationMs + ad.durationMs <= maxSeconds * 1000 && adAvailableAt(ad, atMs + first.durationMs));
  if (first.durationMs < 30_000 && secondChoices.length) selected.push(secondChoices[Math.floor(unit(seed, eventId, breakIndex, 'ad-1') * secondChoices.length)]!);
  return selected;
}

function chooseIntermission(clips: RotationClip[], eventId: string, breakIndex: number, seed: string, atMs: number): RotationClip | undefined {
  const eligible = clips.filter((clip) => rotationClipAt(clip,atMs)).sort((a, b) => a.id.localeCompare(b.id));
  if (!eligible.length) return undefined;
  return eligible[Math.floor(unit(seed, eventId, breakIndex, 'intermission') * eligible.length)];
}

export function buildPlayoutPlan(input: {
  eventId: string; eventStartMs: number; media: MediaItem; advertising?: AdvertisingConfig; ads?: AdAsset[];
  bumpers?: AdBumper[]; intermissions?: RotationClip[]; seed: string; programmeOrdinal: number;
}): PlayoutPlan {
  const { eventId, eventStartMs, media, advertising, seed, programmeOrdinal } = input;
  const markers = media.editorialMarkers ?? [];
  const policy = media.creditsPolicy ?? 'shorten';
  const creditRanges = creditAwareRanges(media.durationMs, markers, policy);
  const retained = sourceTimeline(media);
  const cuts = retained ? ((media.technical.acquisition as { sponsorBlock: { cuts: TimelineCut[] } }).sponsorBlock.cuts).map(cut=>({...cut})) : undefined;
  const ranges = retained ? creditRanges.flatMap(range => retained.flatMap(part => {
    const fromMs = Math.max(range.fromMs, part.fromMs), toMs = Math.min(range.toMs, part.toMs);
    return toMs > fromMs ? [{ type: range.type, fromMs, toMs }] : [];
  })) : creditRanges;
  const normalEnd = media.effectiveEditorialDurationMs ?? editorialEnd(markers, media.durationMs);
  const eligible = Boolean(advertising?.enabled) && programmeOrdinal % (advertising?.programmeInterval ?? 2) === 1;
  const sponsorBreaks = retained ? retained.slice(0,-1).flatMap((range,index) => range.toMs < retained[index+1]!.fromMs ? [scoreBreakSignal({atMs:range.toMs,known:true})] : []) : legacySponsorBreaks(media);
  let breaks = eligible ? chooseBreakpoints([...(media.breakpoints ?? []),...sponsorBreaks], normalEnd, {
    ...(advertising ? { minimumMinutes: advertising.minEditorialMinutes } : {}),
    ...(advertising ? { windowMinutes: advertising.searchWindowMinutes } : {}),
    ...(advertising ? { minimumScore: 0 } : {}),
  }) : [];
  const warnings: string[] = [];
  const desired = eligible ? desiredBreakCount(normalEnd, advertising?.minEditorialMinutes) : 0;
  if (breaks.length < desired) {
    for (let index = 1; index <= desired && breaks.length < desired; index += 1) {
      const atMs = Math.round(normalEnd * index / (desired + 1));
      if (breaks.some(point => Math.abs(point.atMs - atMs) < 5 * 60_000)) continue;
      breaks.push({ atMs, score: 0, confidence: 0, reason: ['timed fallback pending editorial review'], source: 'local', enabled: true });
    }
    breaks.sort((a,b)=>a.atMs-b.atMs);
    warnings.push('Using timed fallback because preferred editorial markers are missing');
  }
  const result: PlayoutSegment[] = [];
  let previousAdId: string | undefined;
  let breakIndex = 0;
  const insertBreak = () => {
    const character = deterministicCharacter(eventId, breakIndex, seed);
    const bumper = input.bumpers?.find((candidate) => candidate.character === character);
    const adStartMs = eventStartMs + result.reduce((sum, part) => sum + part.durationMs, 0) + (bumper?.durationMs ?? 0);
    const ads = chooseAds(input.ads ?? [], eventId, breakIndex, seed, previousAdId, advertising?.targetSeconds.max, adStartMs);
    if (ads.length && bumper) {
      result.push({ type: 'ad-ident', mediaPath: bumper.mediaPath, durationMs: bumper.durationMs, character });
      for (const ad of ads) result.push({ type: 'ad', mediaPath: ad.mediaPath, durationMs: ad.durationMs, adId: ad.id, tags: [...ad.tags] });
      previousAdId = ads.at(-1)?.id;
      const intermission = chooseIntermission(input.intermissions ?? [], eventId, breakIndex, seed, eventStartMs + result.reduce((sum,part)=>sum+part.durationMs,0));
      if (intermission) result.push({ type: 'intermission', mediaPath: intermission.mediaPath, durationMs: intermission.durationMs, intermissionId: intermission.id, ...(intermission.availability?{availability:intermission.availability}:{}) });
    } else if (ads.length) warnings.push(`Break ${breakIndex + 1}: WERBUNG bumper unavailable; advertisements omitted`);
    breakIndex += 1;
  };
  for (const [rangeIndex,range] of ranges.entries()) {
    const inside = breaks.filter((point) => point.atMs > range.fromMs && point.atMs < range.toMs);
    let cursor = range.fromMs;
    for (const point of inside) {
      result.push(segment(range, media.mediaPath, cursor, point.atMs, cuts));
      insertBreak();
      cursor = point.atMs;
    }
    if (cursor < range.toMs) result.push(segment(range, media.mediaPath, cursor, range.toMs, cuts));
    const next=ranges[rangeIndex+1];
    const actualJoin=next && retained?.some((part,index)=>part.toMs===range.toMs && retained[index+1]?.fromMs===next.fromMs && part.toMs<next.fromMs);
    if(actualJoin && breaks.some(point=>point.atMs===range.toMs))insertBreak();
  }
  const segments = result.filter((part) => part.durationMs > 0);
  return { version: 1, programmeEventId: eventId, sourceDurationMs: media.durationMs, durationMs: segments.reduce((sum, part) => sum + part.durationMs, 0), segments, warnings };
}

export function locatePlayoutPosition(plan: PlayoutPlan, elapsedMs: number): { segmentIndex: number; offsetMs: number; segment: PlayoutSegment } | undefined {
  let cursor = 0;
  for (let index = 0; index < plan.segments.length; index += 1) {
    const segment = plan.segments[index]!;
    if (elapsedMs < cursor + segment.durationMs) return { segmentIndex: index, offsetMs: Math.max(0, elapsedMs - cursor), segment };
    cursor += segment.durationMs;
  }
  return undefined;
}
