import { createHash, randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { LkpDatabase } from '../../database.js';
import { prepareLoudness } from '../../loudness.js';
import { generatedShowRoot } from '../../media-storage.js';
import type { AppConfig, ScheduleEntry } from '../../types.js';
import { matchesTrailerPlacement, minimumNoticeMs, minimumTrailerSpacingMs, trailerSlot, type TrailerPlacement, type TrailerPlan } from './plan.js';

const validId = /^[a-f0-9]{24}$/;
const validHash = /^[a-f0-9]{64}$/;
const maxManifestBytes = 512 * 1_024;
export const trailerLookaheadGuardMs = 15 * 60_000;
export const trailerRoot = (config: AppConfig) => path.join(generatedShowRoot(config, 'intermissions'), 'trailers');
export const trailerPreviewDirectory = (config: AppConfig, id: string) => {
  if (!validId.test(id)) throw new Error('Invalid trailer ID');
  return path.join(trailerRoot(config), 'review', id);
};
const assetPath = (root: string, id: string, sha256: string) => path.join(root, 'approved', `${id}-${sha256}.mp4`);
const approvalPath = (root: string, id: string) => path.join(root, 'approved', `${id}.json`);

interface ApprovedAsset {
  id: string;
  sha256: string;
  bytes: number;
  modifiedMs: number;
}
interface PublishedPlacement {
  placement: TrailerPlacement;
  asset: ApprovedAsset;
}
function readPublished(file: string, stat: fs.Stats): PublishedPlacement[] {
  if (!stat.isFile() || stat.size > maxManifestBytes) throw new Error('Invalid trailer manifest file');
  const manifest = JSON.parse(fs.readFileSync(file, 'utf8')) as { version: number; slots: PublishedPlacement[] };
  if (manifest.version !== 1 || !Array.isArray(manifest.slots)) throw new Error('Invalid trailer manifest');
  return manifest.slots;
}

export async function masterDigest(file: string): Promise<string> {
  const hash = createHash('sha256');
  for await (const chunk of fs.createReadStream(file)) hash.update(chunk);
  return hash.digest('hex');
}

export function writeJsonAtomic(file: string, contents: unknown): void {
  const temp = `${file}.${randomUUID()}.partial`;
  try {
    fs.writeFileSync(temp, JSON.stringify(contents, null, 2) + '\n', { flag: 'wx' });
    fs.renameSync(temp, file);
  } finally { fs.rmSync(temp, { force: true }); }
}

function assetMatches(root: string, asset: ApprovedAsset): boolean {
  if (!validId.test(asset?.id) || !validHash.test(asset.sha256)) return false;
  try {
    const stat = fs.statSync(assetPath(root, asset.id, asset.sha256));
    return stat.isFile() && stat.size === asset.bytes && stat.mtimeMs === asset.modifiedMs;
  } catch { return false; }
}

export function readApprovals(config: AppConfig): Map<string, ApprovedAsset> {
  const root = trailerRoot(config), directory = path.join(root, 'approved');
  const approvals = new Map<string, ApprovedAsset>();
  if (!fs.existsSync(directory)) return approvals;
  for (const file of fs.readdirSync(directory).filter(name => /^[a-f0-9]{24}\.json$/.test(name))) {
    try {
      const asset = JSON.parse(fs.readFileSync(path.join(directory, file), 'utf8')) as ApprovedAsset;
      if (`${asset.id}.json` === file && assetMatches(root, asset)) approvals.set(asset.id, asset);
    } catch { /* broken/replaced masters require review again */ }
  }
  return approvals;
}

export async function approveTrailer(config: AppConfig, id: string, expectedDigest: string, guard: () => void): Promise<string> {
  if (!validHash.test(expectedDigest)) throw new Error('Supply the SHA-256 printed for the reviewed master');
  const review = trailerPreviewDirectory(config, id), file = path.join(review, 'trailer.mp4');
  const record = JSON.parse(fs.readFileSync(path.join(review, 'review.json'), 'utf8')) as { id: string; sha256: string; preview?: boolean };
  if (record.id !== id || record.preview !== false || record.sha256 !== expectedDigest) {
    throw new Error('The review record does not match the reviewed master');
  }
  const root = trailerRoot(config);
  fs.mkdirSync(path.join(root, 'approved'), { recursive: true });
  const output = assetPath(root, id, expectedDigest);
  const temporary = `${output}.${randomUUID()}.partial`;
  try {
    fs.copyFileSync(file, temporary, fs.constants.COPYFILE_EXCL);
    if (await masterDigest(temporary) !== expectedDigest) throw new Error('The reviewed video has changed');
    if (!fs.existsSync(output)) fs.renameSync(temporary, output);
    else if (await masterDigest(output) !== expectedDigest) throw new Error('Published master was altered; use a new reviewed render');
    const loudness = await prepareLoudness(output, config, { guard });
    if (loudness.kind !== 'normalized') throw new Error('The trailer has no audible narration to normalize');
    const stat = fs.statSync(output);
    writeJsonAtomic(approvalPath(root, id), { id, sha256: expectedDigest, bytes: stat.size, modifiedMs: stat.mtimeMs } satisfies ApprovedAsset);
    return output;
  } finally { fs.rmSync(temporary, { force: true }); }
}

/** Whether both the break and the announced programme are still where the booking says. */
function scheduledAsBooked(config: AppConfig, db: Pick<LkpDatabase, 'currentAt'>, { placement }: PublishedPlacement): boolean {
  const slot = db.currentAt(placement.slotStartMs), target = db.currentAt(placement.targetStartMs);
  return Boolean(slot && target && matchesTrailerPlacement(slot, target, placement, config.channel.timezone));
}

export function publishTrailers(config: AppConfig, db: Pick<LkpDatabase, 'currentAt'>, plan: TrailerPlan, now = Date.now()): number {
  const approvals = readApprovals(config);
  const root = trailerRoot(config), output = path.join(root, 'published.json');
  const stillScheduled = (published: PublishedPlacement) => scheduledAsBooked(config, db, published);
  let slots: PublishedPlacement[] = [];
  try {
    // Keep an imminent or already running trailer when refreshing a later
    // schedule window. Its original approval and advertised airing still apply.
    slots = readPublished(output, fs.statSync(output)).filter(slot => slot.placement.slotEndMs > now &&
      slot.placement.slotStartMs < now + trailerLookaheadGuardMs && slot.asset.id === slot.placement.trailer.id &&
      approvals.get(slot.asset.id)?.sha256 === slot.asset.sha256 && assetMatches(root, slot.asset) && stillScheduled(slot));
  } catch { /* no valid previous publication */ }
  for (const placement of plan.placements) {
    const asset = approvals.get(placement.trailer.id);
    if (!asset || placement.slotStartMs <= now) continue;
    if (slots.some(current => Math.abs(current.placement.slotStartMs - placement.slotStartMs) < minimumTrailerSpacingMs ||
        current.placement.trailer.showId === placement.trailer.showId && current.placement.trailer.language === placement.trailer.language)) continue;
    const candidate = { placement, asset };
    if (stillScheduled(candidate)) slots.push(candidate);
  }
  if (slots.length || fs.existsSync(output)) writeJsonAtomic(output, { version: 1, slots });
  return slots.length;
}

/** From each trailer that will really air to the end of the start it announces, for schedule updates to leave alone. */
export function bookedTrailerTimes(config: AppConfig, db: Pick<LkpDatabase, 'currentAt'>, now = Date.now()): Array<{ fromMs: number; toMs: number }> {
  try {
    const file = path.join(trailerRoot(config), 'published.json');
    return readPublished(file, fs.statSync(file)).filter(slot => slot.placement.slotEndMs > now && scheduledAsBooked(config, db, slot))
      .map(({ placement }) => ({ fromMs: placement.slotStartMs, toMs: placement.targetStartMs + 1 }));
  } catch { return []; }
}

/**
 * Substitution never reserves air time. Revalidate the actual schedule at each
 * encoder preparation and handoff, even if a previously generated plan said yes.
 */
export function liveTrailers(config: AppConfig, db: Pick<LkpDatabase, 'currentAt'>, canAir = (_target: ScheduleEntry) => true) {
  const root = trailerRoot(config), file = path.join(root, 'published.json');
  let version = '', slots = new Map<string, PublishedPlacement>();
  return (entry: ScheduleEntry, nowMs: number): ScheduleEntry => {
    if (!config.intermissions?.enabled || !trailerSlot(entry) || nowMs >= entry.endsAtMs) return entry;
    try {
      const stat = fs.statSync(file);
      const currentVersion = `${stat.ino}:${stat.size}:${stat.mtimeMs}`;
      if (currentVersion !== version) {
        slots = new Map(readPublished(file, stat).map(slot => [slot.placement.slotId, slot]));
        version = currentVersion;
      }
      const published = slots.get(entry.id);
      if (!published || published.asset.id !== published.placement.trailer.id || !assetMatches(root, published.asset)) return entry;
      const target = db.currentAt(published.placement.targetStartMs);
      if (!target || target.startsAtMs < nowMs + minimumNoticeMs || !canAir(target) ||
          !matchesTrailerPlacement(entry, target, published.placement, config.channel.timezone)) return entry;
      const { playoutPlan: _original, ...base } = entry;
      return { ...base, mediaPath: assetPath(root, published.asset.id, published.asset.sha256),
        episodeTitle: published.placement.trailer.title, description: published.placement.trailer.line,
        audioLanguage: published.placement.trailer.language, subtitleLanguages: [],
        presentation: { profile: 'lkp', kind: 'ident', block: 'trailer' } };
    } catch { return entry; }
  };
}
