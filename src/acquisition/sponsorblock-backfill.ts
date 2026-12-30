import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { parse, stringify } from 'yaml';
import type { LkpDatabase } from '../database.js';
import type { ProbeResult } from '../media.js';
import type { AppConfig, MediaItem, ScheduleEntry } from '../types.js';
import { assertMediaStorage } from '../media-storage.js';
import { rebuildFutureSchedule, safeRebuildBoundary } from '../schedule.js';
import { writeEpgAtomic } from '../epg.js';
import { readPlayoutStatus } from '../playout-status.js';
import { prepareLoudness } from '../loudness.js';
import { AcquisitionStore, leaseRenewalMayWait } from './store.js';
import type { AcquisitionConfig } from './model.js';
import { BroadcastGuard, Deferred, execute, reserve, sameSignature, signature, terminateChildren } from './io.js';
import { checkSponsorBlock, removedDuration, SponsorBlockUnavailable, youtubeSourceId, type SponsorBlockResult } from './sponsorblock.js';
import { prepareSponsorTrim, recordSponsorBlock, sponsorBlockResult } from './sponsorblock-media.js';
import { workerPhase } from './supervisor.js';
import { weatherRendering } from '../weather/rendering.js';

type FileSignature = ReturnType<typeof signature>;
type State = 'clear' | 'needs-cut' | 'installed' | 'missing' | 'review' | 'retry' | 'deferred' | 'processing';
interface Finding {
  id: string;
  showId: string;
  sourceId?: string;
  state: State;
  detail?: string;
  retryAtMs?: number;
  deferrals?: number;
  signature?: FileSignature;
  result?: SponsorBlockResult;
}
interface Report { version: 1; updatedAt: number; findings: Record<string, Finding> }
interface Manifest { item: MediaItem; candidate: { source: string; sourceId: string; sourceUrl: string; durationMs: number; size: number }; mediaSignature?: FileSignature }
interface Prepared {
  previous: MediaItem;
  next: MediaItem;
  dir: string;
  files: Record<string, FileSignature>;
}
interface ReadyTrim {
  previous: MediaItem;
  adjusted: MediaItem;
  files: Record<string, FileSignature>;
  output: Record<string, FileSignature>;
}
interface Modification { path: string; backup: string; old: FileSignature; next?: FileSignature; prepared?: string }
interface Journal { version: 1; operation: string; assets: string[]; files: Modification[] }

const reportPath = (app: AppConfig) => path.join(app.storage.runtimeDirectory, 'sponsorblock', 'report.json');
const archiveRoot = (app: AppConfig) => path.join(app.media.root, '.generated', 'lkp-sponsorblock', 'originals');

function syncPath(file: string): void {
  const descriptor = fs.openSync(file, 'r');
  try { fs.fsyncSync(descriptor); } finally { fs.closeSync(descriptor); }
}

function atomicJson(file: string, value: unknown): void {
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  const partial = `${file}.${process.pid}.partial`;
  fs.writeFileSync(partial, JSON.stringify(value, null, 2), { mode: 0o600 });
  syncPath(partial);
  fs.renameSync(partial, file);
  syncPath(path.dirname(file));
}

function readReport(app: AppConfig): Report {
  const file = reportPath(app);
  if (!fs.existsSync(file)) return { version: 1, updatedAt: 0, findings: {} };
  const report: Report = JSON.parse(fs.readFileSync(file, 'utf8'));
  if (report.version !== 1 || !report.findings) throw new Error('Invalid SponsorBlock report');
  return report;
}

function source(item: MediaItem) {
  return item.technical.acquisition as { source?: string; sourceId?: string; sourceUrl?: string } | undefined;
}

function catalogueYoutube(db: LkpDatabase): MediaItem[] {
  return db.listMedia(false).filter(item => source(item)?.source === 'youtube');
}

function saveReport(app: AppConfig, report: Report): void {
  report.updatedAt = Date.now();
  atomicJson(reportPath(app), report);
}

export async function auditSponsorBlock(app: AppConfig, db: LkpDatabase, limit: number, stopped: () => boolean): Promise<Report> {
  assertMediaStorage(app);
  const report = readReport(app);
  let queries = 0, changed = 0;
  for (const item of catalogueYoutube(db)) {
    if (stopped()) break;
    const acquisition = source(item);
    const sourceId = acquisition?.sourceId;
    const found: Finding = { id: item.id, showId: item.showId, ...(sourceId ? { sourceId } : {}), state: 'review' };
    if (!fs.existsSync(item.mediaPath)) Object.assign(found, { state: 'missing', detail: 'Source media is absent' });
    else if (!sourceId || youtubeSourceId(acquisition?.sourceUrl) !== sourceId)
      found.detail = 'Catalogue lacks a verified YouTube video identity';
    else {
      const current = signature(item.mediaPath);
      found.signature = current;
      const saved = sponsorBlockResult(item);
      const previous = report.findings[item.id];
      if (saved?.sourceId === sourceId)
        Object.assign(found, { state: saved.cuts.length ? 'installed' : 'clear', result: saved });
      else if (previous?.sourceId === sourceId && previous.signature && sameSignature(previous.signature, current) &&
          previous.result?.sourceDurationMs === item.durationMs && ['clear', 'needs-cut'].includes(previous.state)) continue;
      else {
        if (queries >= limit) continue;
        queries++;
        if (queries > 1) await delay(500);
        try {
          const result = await checkSponsorBlock(sourceId, item.durationMs);
          Object.assign(found, { state: result.cuts.length ? 'needs-cut' : 'clear', result });
        } catch (error) {
          if (error instanceof SponsorBlockUnavailable) {
            Object.assign(found, { state: 'retry', detail: error.message });
            report.findings[item.id] = found;
            saveReport(app, report);
            // An outage or rate limit applies to the whole service, so stop the batch.
            break;
          }
          found.detail = 'Segment ranges do not match the stored edition';
        }
      }
    }
    report.findings[item.id] = found;
    if (++changed % 10 === 0) saveReport(app, report);
  }
  saveReport(app, report);
  return report;
}

function canonicalManifest(item: MediaItem, app: AppConfig): Manifest {
  const parent = path.dirname(item.mediaPath), relative = path.relative(app.media.root, parent).split(path.sep);
  if (relative.length !== 3 || relative[0] !== item.showId || relative[1] !== 'acquired' || !relative[2] ||
      !/^episode\.(mp4|mkv|mov)$/.test(path.basename(item.mediaPath)))
    throw new Error('SponsorBlock asset needs a managed acquisition directory');
  const manifest: Manifest = JSON.parse(fs.readFileSync(path.join(parent, 'ingest.json'), 'utf8'));
  if (manifest.item.id !== item.id || manifest.item.mediaPath !== item.mediaPath || manifest.candidate.source !== 'youtube' ||
      manifest.candidate.sourceId !== source(item)?.sourceId ||
      youtubeSourceId(manifest.candidate.sourceUrl) !== manifest.candidate.sourceId ||
      (manifest.mediaSignature && !sameSignature(manifest.mediaSignature, signature(item.mediaPath))))
    throw new Error('SponsorBlock acquisition manifest failed identity validation');
  return manifest;
}

function validateLocalSidecar(track: string, original: string): void {
  if (path.dirname(track) !== path.dirname(original) || !/^episode(?:\.[a-z]{2,3})?\.(srt|ass)$/i.test(path.basename(track)))
    throw new Error('SponsorBlock caption is outside the managed asset');
}

async function prepare(
  item: MediaItem, result: SponsorBlockResult, app: AppConfig, policy: AcquisitionConfig, check: () => void,
): Promise<Prepared> {
  const manifest = canonicalManifest(item, app);
  const parent = path.dirname(item.mediaPath);
  const dir = path.join(app.media.root, '.acquisition', 'staging', `sponsorblock-${path.basename(parent)}`);
  const yaml = path.join(parent, 'episode.yaml'), manifestFile = path.join(parent, 'ingest.json');
  const tracks = item.subtitles.map(track => {
    if (track.path) validateLocalSidecar(track.path, item.mediaPath);
    return track;
  });
  const tracked = new Set(tracks.map(track => track.path));
  // Retain captions that exist on disk even if the broadcaster does not select their language.
  const unindexed: string[] = [];
  for (const name of fs.readdirSync(parent)) {
    if (!/^episode(?:\.[a-z]{2,3})?\.(srt|ass)$/i.test(name)) continue;
    const file = path.join(parent, name);
    if (!tracked.has(file)) {
      unindexed.push(file);
      tracks.push({ language: 'und', kind: 'sidecar', path: file, codec: path.extname(name).slice(1) });
    }
  }
  const files = Object.fromEntries([item.mediaPath, ...tracks.flatMap(track => track.path ? [track.path] : []), yaml, manifestFile]
    .map(file => [file, signature(file)]));
  const readyFile = path.join(dir, 'ready.json');
  let ready: ReadyTrim | undefined;
  if (fs.existsSync(readyFile)) {
    try {
      const saved = JSON.parse(fs.readFileSync(readyFile, 'utf8')) as ReadyTrim;
      const timeline = sponsorBlockResult(saved.adjusted);
      if (JSON.stringify(saved.previous) === JSON.stringify(item) &&
          JSON.stringify(saved.files) === JSON.stringify(files) && timeline?.sourceId === result.sourceId &&
          timeline.sourceDurationMs === result.sourceDurationMs && JSON.stringify(timeline.cuts) === JSON.stringify(result.cuts) &&
          Object.entries(saved.output).every(([name, stat]) => path.basename(name) === name &&
            sameSignature(signature(path.join(dir, name)), stat))) ready = saved;
    } catch { /* An incomplete staging directory is reconstructed from the protected source. */ }
  }
  if (!ready) {
    if (fs.existsSync(dir)) fs.rmSync(dir, { recursive: true });
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    const probe: ProbeResult = JSON.parse(await execute(app.media.ffprobe, [
      '-v', 'error', '-show_streams', '-show_format', '-show_chapters', '-of', 'json', item.mediaPath,
    ], check, 30_000));
    if (Math.round(Number(probe.format.duration) * 1000) !== result.sourceDurationMs)
      throw new Error('SponsorBlock source duration changed after audit');
    const adjusted = await prepareSponsorTrim({ item: { ...item, subtitles: tracks }, probe, result, directory: dir,
      ffprobe: app.media.ffprobe, reserveBytes: policy.reserveBytes, stallSeconds: policy.downloadStallSeconds, guard: check });
    const output = Object.fromEntries(fs.readdirSync(dir).map(name => [name, signature(path.join(dir, name))]));
    ready = { previous: item, adjusted, files, output };
    atomicJson(readyFile, ready);
  }
  let next = recordSponsorBlock(ready.adjusted, result);
  const stagedFile = next.mediaPath;
  const loudness = await prepareLoudness(stagedFile, app, {
    playoutPath: item.mediaPath, reserveBytes: policy.reserveBytes, guard: check,
  });
  const mapPath = (file: string) => path.join(parent, path.basename(file));
  next = {
    ...next,
    mediaPath: item.mediaPath,
    subtitles: next.subtitles.filter(track => track.path === undefined || !unindexed.includes(mapPath(track.path)))
      .map(track => track.path ? { ...track, path: mapPath(track.path) } : track),
    technical: { ...next.technical, loudness, format: { ...next.technical.format as object, filename: item.mediaPath } },
  };
  const metadata = parse(fs.readFileSync(yaml, 'utf8'));
  fs.writeFileSync(path.join(dir, 'episode.yaml'), stringify({
    ...metadata, acquisition: next.technical.acquisition, markers: next.editorialMarkers, breakpoints: next.breakpoints,
  }), { mode: fs.statSync(yaml).mode & 0o777 });
  atomicJson(path.join(dir, 'ingest.json'), {
    ...manifest, item: next, mediaSignature: signature(stagedFile),
    candidate: { ...manifest.candidate, durationMs: next.durationMs, size: signature(stagedFile).size },
  });
  return { previous: item, next, dir, files };
}

function fileWithin(file: string, root: string): boolean {
  const relative = path.relative(root, file);
  return Boolean(relative && !relative.startsWith('..') && !path.isAbsolute(relative));
}

function recoverOperation(db: LkpDatabase, app: AppConfig, dir: string, guard: (path: string) => void): void {
  const journalFile = path.join(dir, 'swap.json');
  if (!fs.existsSync(journalFile)) return;
  const journal = JSON.parse(fs.readFileSync(journalFile, 'utf8')) as Journal;
  const catalogue = new Map(catalogueYoutube(db).map(item => [item.id, item]));
  const parents = new Set(journal.assets.flatMap(id => {
    const item = catalogue.get(id);
    return item ? [path.dirname(item.mediaPath)] : [];
  }));
  if (journal.version !== 1 || journal.operation !== path.basename(dir) || !journal.assets.length ||
      journal.assets.some(id => !catalogue.has(id)) || journal.files.some(file =>
        !parents.has(path.dirname(file.path)) || !fileWithin(file.path, app.media.root) ||
        !fileWithin(file.backup, dir) || !sameSignature(signature(file.backup), file.old)))
    throw new Error('Invalid SponsorBlock rollback journal or backup');
  const installed = journal.assets.filter(id => sponsorBlockResult(catalogue.get(id)!)?.operation === journal.operation);
  if (installed.length && installed.length !== journal.assets.length) throw new Error('SponsorBlock transaction is inconsistent');
  if (!installed.length) {
    for (const id of journal.assets) guard(catalogue.get(id)!.mediaPath);
    for (const file of journal.files) {
      const current = fs.existsSync(file.path) ? signature(file.path) : undefined;
      if (current && sameSignature(current, file.old)) continue;
      if ((current && (!file.next || !sameSignature(current, file.next))) || (!current && file.next))
        throw new Error('SponsorBlock rollback found a changed live file');
      const staging = path.join(app.media.root, '.acquisition', 'staging', `sponsorblock-${path.basename(path.dirname(file.path))}`);
      if (file.prepared === path.join(staging, path.basename(file.path)) && current && !fs.existsSync(file.prepared) && fs.existsSync(staging))
        fs.linkSync(file.path, file.prepared);
      const partial = `${file.path}.sponsorblock-rollback.partial`;
      fs.rmSync(partial, { force: true });
      fs.linkSync(file.backup, partial);
      fs.renameSync(partial, file.path);
      syncPath(path.dirname(file.path));
    }
  }
  fs.renameSync(journalFile, path.join(dir, installed.length ? 'installed.json' : 'rolled-back.json'));
  syncPath(dir);
}

export function recoverSponsorBlockBackfill(db: LkpDatabase, app: AppConfig, guard: (path: string) => void): void {
  const root = archiveRoot(app);
  if (!fs.existsSync(root)) return;
  for (const entry of fs.readdirSync(root, { withFileTypes: true }))
    if (entry.isDirectory()) recoverOperation(db, app, path.join(root, entry.name), guard);
}

export function interruptedSponsorBlockBackfill(app: AppConfig): boolean {
  const root = archiveRoot(app);
  return fs.existsSync(root) && fs.readdirSync(root, { withFileTypes: true })
    .some(entry => entry.isDirectory() && fs.existsSync(path.join(root, entry.name, 'swap.json')));
}

function references(entry: ScheduleEntry, ids: Set<string>, paths: Set<string>): boolean {
  return ids.has(entry.mediaId) || paths.has(entry.mediaPath) ||
    Boolean(entry.playoutPlan?.segments.some((part) => paths.has(part.mediaPath)));
}

async function publish(
  db: LkpDatabase, app: AppConfig, policy: AcquisitionConfig, store: AcquisitionStore, prepared: Prepared[],
  check: (file?: string) => void, operation: string, dir: string,
): Promise<void> {
  const now = Date.now(), replacements = new Map(prepared.map(entry => [entry.next.id, entry.next]));
  const ids = new Set(replacements.keys()), paths = new Set(prepared.map(entry => entry.next.mediaPath));
  const bounds = db.scheduleBounds();
  const affected = bounds ? db.listSchedule(now, bounds.lastMs + 1).filter(entry => references(entry, ids, paths)) : [];
  const status = readPlayoutStatus(path.join(app.storage.runtimeDirectory, 'playout-status.json'));
  const protectedIds = [status?.current?.scheduleEntryId, status?.next?.scheduleEntryId].filter((id): id is string => Boolean(id));
  const scheduledEnd = db.db.prepare('SELECT ends_at_ms FROM schedule_entries WHERE id=?');
  const protectedEnd = protectedIds.reduce((max, id) => {
    const row = scheduledEnd.get(id) as { ends_at_ms: number } | undefined;
    return Math.max(max, row?.ends_at_ms ?? 0);
  }, 0);
  const earliest = Math.max(now + policy.scheduleGuardSeconds * 1000, protectedEnd);
  const boundary = affected.length ? safeRebuildBoundary(db, earliest) : undefined;
  if (affected.length && (!boundary || boundary.startsAtMs > affected[0]!.startsAtMs))
    throw new Deferred('A protected airing prevents SponsorBlock replanning');
  check();
  reserve(app.media.root, 0, policy.reserveBytes);
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const backupPath = path.join(dir, 'catalogue-before.sqlite');
  let lastHeartbeat = now;
  const publishHeartbeat = () => {
    if (Date.now() - lastHeartbeat >= 5000) {
      lastHeartbeat = Date.now();
      workerPhase('publishing');
    }
  };
  await db.db.backup(backupPath, { progress: () => { publishHeartbeat(); return 100; } });
  fs.chmodSync(backupPath, 0o600);
  syncPath(backupPath);
  const files = prepared.flatMap(entry => {
    const backupDir = path.join(dir, entry.next.id);
    fs.mkdirSync(backupDir, { mode: 0o700 });
    return Object.entries(entry.files).map(([file, old]): Modification => {
      if (!sameSignature(signature(file), old)) throw new Deferred('Source changed before SponsorBlock backup');
      const backup = path.join(backupDir, path.basename(file));
      fs.linkSync(file, backup);
      const rendered = path.join(entry.dir, path.basename(file));
      if (!fs.existsSync(rendered)) return { path: file, backup, old };
      syncPath(rendered);
      return { path: file, backup, old, next: signature(rendered), prepared: rendered };
    });
  });
  for (const entry of prepared) syncPath(path.join(dir, entry.next.id));
  const journal: Journal = { version: 1, operation, assets: [...ids], files };
  const install = () => {
    check();
    for (const entry of prepared) check(entry.next.mediaPath);
    const fresh = new Map(catalogueYoutube(db).filter(item => ids.has(item.id)).map(item => [item.id, item]));
    if (prepared.some(entry => JSON.stringify(fresh.get(entry.previous.id)) !== JSON.stringify(entry.previous)) ||
        files.some(file => !sameSignature(signature(file.path), file.old) ||
          (file.prepared !== undefined && !sameSignature(signature(file.prepared), file.next!))))
      throw new Deferred('Catalogue or files changed before SponsorBlock install');
    atomicJson(path.join(dir, 'swap.json'), journal);
    for (const file of files) {
      if (file.prepared) fs.renameSync(file.prepared, file.path);
      else fs.unlinkSync(file.path);
    }
    for (const parent of new Set(files.map(file => path.dirname(file.path)))) syncPath(parent);
    db.upsertMedia([...replacements.values()]);
    for (const item of replacements.values()) {
      const stat = signature(item.mediaPath);
      db.db.prepare('UPDATE acquisition_files SET size=?,mtime=? WHERE path=?').run(stat.size, stat.mtime, item.mediaPath);
      db.db.prepare('DELETE FROM acquisition_probe_cache WHERE path=?').run(item.mediaPath);
      store.event(item.id, 'sponsorblock-installed', 'Validated shortened asset and committed new schedule lengths');
    }
  };
  try {
    if (boundary) {
      rebuildFutureSchedule(db, app, earliest, { check, onProgress: () => { check(); publishHeartbeat(); },
        untilMs: affected.at(-1)!.endsAtMs, replacement: {
          media: replacements,
          affects: entry => references(entry, ids, paths),
          validateUnchanged: entries => {
            if (entries.some(entry => entry.endsAtMs > Date.now() && references(entry, ids, paths)))
              throw new Deferred('An unchanged future airing still uses the original SponsorBlock timeline');
          },
          install,
        },
      });
    } else {
      db.db.transaction(() => {
        const current = db.scheduleBounds();
        if (current && db.listSchedule(Date.now(), current.lastMs + 1).some(entry => references(entry, ids, paths)))
          throw new Deferred('Schedule changed before SponsorBlock installation');
        install();
      }).immediate();
    }
  } catch (error) {
    // At this point any SQLite changes were rolled back. Restore files while the
    // asset still has a protected-window clearance from the attempted install.
    recoverOperation(db, app, dir, file => check(file));
    throw error;
  }
  recoverOperation(db, app, dir, file => check(file));
  for (const entry of prepared) fs.rmSync(entry.dir, { recursive: true, force: true });
  if (boundary) writeEpgAtomic(db.listSchedule(now - 86400000, now + app.schedule.epgDays * 86400000), app);
}

export async function applySponsorBlock(
  app: AppConfig, db: LkpDatabase, policy: AcquisitionConfig, limit: number, stopped: () => boolean, id?: string, leaseWaitMs = 0,
): Promise<Report> {
  assertMediaStorage(app);
  if (weatherRendering()) return readReport(app); // The next timer run continues.
  const store = new AcquisitionStore(db);
  const owner = `${process.pid}:sponsorblock`;
  const lease = 120_000;
  const waitUntil = Date.now() + leaseWaitMs;
  let acquired = !stopped() && store.acquire(owner, lease);
  while (!acquired && !stopped() && Date.now() < waitUntil) {
    await delay(2000);
    acquired = !stopped() && store.acquire(owner, lease);
  }
  let report: Report;
  try { report = readReport(app); }
  catch (error) {
    if (acquired) store.release(owner);
    throw error;
  }
  if (!acquired) {
    if (leaseWaitMs || stopped()) return report;
    const now = Date.now();
    for (const item of catalogueYoutube(db).filter(item => id === undefined || item.id === id)) {
      const finding = report.findings[item.id];
      if (finding?.state !== 'needs-cut' && finding?.state !== 'deferred') continue;
      finding.state = 'deferred';
      finding.detail = 'Acquisition lease is held by another live job';
      finding.deferrals = (finding.deferrals ?? 0) + 1;
      finding.retryAtMs = now + Math.min(60 * 60_000, 30_000 * 2 ** Math.min(finding.deferrals - 1, 7));
    }
    saveReport(app, report);
    return report;
  }
  let deadline = Date.now() + lease, lost = false;
  const heartbeat = setInterval(() => {
    try { store.renew(owner, lease); deadline = Date.now() + lease; }
    catch (error) { if (!leaseRenewalMayWait(error, deadline)) { lost = true; terminateChildren(); } }
  }, 15_000);
  const guard = new BroadcastGuard(app, db, policy, Infinity);
  const check = (file?: string) => {
    if (lost || stopped()) throw new Deferred('SponsorBlock maintenance was interrupted');
    guard.check(file);
  };
  const operation = randomUUID();
  const prepared: Prepared[] = [];
  let attempted = 0;
  try {
    workerPhase('recovering');
    recoverSponsorBlockBackfill(db, app, check);
    for (const finding of Object.values(report.findings)) {
      if (finding.state !== 'processing') continue;
      finding.state = 'deferred';
      finding.detail = 'Previous SponsorBlock attempt ended before completion';
      finding.deferrals = (finding.deferrals ?? 0) + 1;
      finding.retryAtMs = Date.now() + Math.min(60 * 60_000, 30_000 * 2 ** Math.min(finding.deferrals - 1, 7));
    }
    for (const item of catalogueYoutube(db).filter(item => id === undefined || item.id === id).sort((a, b) => a.durationMs - b.durationMs)) {
      if (stopped() || weatherRendering() || attempted >= limit) break;
      const finding = report.findings[item.id];
      if ((finding?.state !== 'needs-cut' && finding?.state !== 'deferred') ||
          (finding.state === 'deferred' && (finding.retryAtMs ?? 0) > Date.now()) ||
          !finding.result?.cuts.length || !finding.signature) continue;
      attempted++;
      const installed = sponsorBlockResult(item);
      if (installed?.cuts.length) {
        Object.assign(finding, { state: 'installed', result: installed, signature: signature(item.mediaPath) });
        delete finding.detail;
        continue;
      }
      finding.state = 'processing';
      saveReport(app, report);
      try {
        workerPhase('encoding');
        check(item.mediaPath);
        if (!sameSignature(signature(item.mediaPath), finding.signature) || item.durationMs !== finding.result.sourceDurationMs)
          throw new Error('Source changed since the audit');
        const result = { ...finding.result, operation };
        if (removedDuration(result.cuts) <= 0) throw new Error('Empty SponsorBlock timeline edit');
        prepared.push(await prepare(item, result, app, policy, () => {
          // Only the encoding waits: a started installation or its rollback must finish.
          if (weatherRendering()) throw new Deferred('A weather edition is being made');
          check(item.mediaPath);
        }));
      } catch (error) {
        if (error instanceof Deferred) {
          finding.state = 'deferred';
          finding.detail = 'Waiting for playout, acquisition or storage protection';
          finding.deferrals = (finding.deferrals ?? 0) + 1;
          finding.retryAtMs = Date.now() + Math.min(60 * 60_000, 30_000 * 2 ** Math.min(finding.deferrals - 1, 7));
        } else { finding.state = 'review'; finding.detail = 'Asset preparation or edition validation failed'; }
      }
      saveReport(app, report);
    }
    if (prepared.length) {
      workerPhase('publishing');
      const dir = path.join(archiveRoot(app), operation);
      try {
        await publish(db, app, policy, store, prepared, check, operation, dir);
        for (const entry of prepared) {
          const finding = report.findings[entry.next.id]!;
          Object.assign(finding, { state: 'installed', result: sponsorBlockResult(entry.next), signature: signature(entry.next.mediaPath) });
          delete finding.detail;
          delete finding.retryAtMs;
        }
      } catch (error) {
        if (!(error instanceof Deferred)) throw error;
        for (const entry of prepared) {
          const finding = report.findings[entry.next.id]!;
          finding.state = 'deferred';
          finding.detail = 'Waiting for playout, acquisition or storage protection';
          finding.deferrals = (finding.deferrals ?? 0) + 1;
          finding.retryAtMs = Date.now() + Math.min(60 * 60_000, 30_000 * 2 ** Math.min(finding.deferrals - 1, 7));
        }
      }
      saveReport(app, report);
    }
    workerPhase('finishing');
    return report;
  } finally {
    clearInterval(heartbeat);
    store.release(owner);
  }
}

export function sponsorBlockSummary(app: AppConfig, db: LkpDatabase) {
  const items = catalogueYoutube(db);
  const { findings, updatedAt } = readReport(app);
  const counts: Partial<Record<State | 'unchecked', number>> = {};
  for (const item of items) {
    const state = findings[item.id]?.state ?? 'unchecked';
    counts[state] = (counts[state] ?? 0) + 1;
  }
  return { total: items.length, updatedAt, counts, report: reportPath(app) };
}
