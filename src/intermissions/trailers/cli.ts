import fs from 'node:fs';
import path from 'node:path';
import { Command, InvalidArgumentError } from 'commander';
import { DateTime } from 'luxon';
import { loadConfig } from '../../config.js';
import { LkpDatabase } from '../../database.js';
import { playoutGuard } from '../../media-conform.js';
import { assertMediaStorage } from '../../media-storage.js';
import { loadWeatherConfig } from '../../weather/config.js';
import { acquireWeatherLock } from '../../weather/lock.js';
import { findAnnouncements, readSeen } from './announcements.js';
import { planTrailers } from './plan.js';
import { approveTrailer, publishTrailers, readApprovals, takenPlacements, trailerLookaheadGuardMs, trailerPreviewDirectory, trailerRoot, writeJsonAtomic } from './publication.js';
import { trailerHasSpeech } from './speech.js';

const app = new Command().name('trailers').description('Prepare and review schedule-matched LKP intermissions');
process.env.OMP_THREAD_LIMIT ??= '1';

const positiveInt = (value: string): number => {
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed <= 0 || parsed > 14) throw new InvalidArgumentError('Enter an integer from 1 to 14');
  return parsed;
};

function context(days: number) {
  const config = loadConfig();
  const db = new LkpDatabase(config.storage.database, { readonly: true });
  try {
    const now = Date.now(), soon = now + trailerLookaheadGuardMs;
    const end = DateTime.fromMillis(now, { zone: config.channel.timezone }).plus({ days }).toMillis();
    const catalogue = db.listMedia();
    const approvals = readApprovals(config);
    const entries = db.listSchedule(soon, end);
    const seenFile = path.join(trailerRoot(config), 'seen.json');
    // Disabled media count as known, so re-enabling a show does not announce it.
    const { seen, announcements } = findAnnouncements(readSeen(seenFile), entries, db.listMedia(false), now);
    const plan = planTrailers(entries, catalogue, config.channel.timezone, soon, new Set(approvals.keys()), announcements,
      takenPlacements(config, db, now));
    return { config, db, plan, catalogue, approvals, seen, seenFile };
  } catch (error) { db.close(); throw error; }
}

function withPlan<T>(command: (ctx: ReturnType<typeof context>) => T | Promise<T>, days: number) {
  return (async () => {
    const ctx = context(days);
    try { return await command(ctx); }
    finally { ctx.db.close(); }
  })();
}

function writeReport(ctx: ReturnType<typeof context>, result: { rendered?: number; deferred?: Array<{ id: string; reason: string }>; published?: number } = {}) {
  const { config, plan, approvals } = ctx;
  const weather = loadWeatherConfig();
  const placements = plan.placements.map(placement => ({
    ...placement, status: approvals.has(placement.trailer.id) ? 'approved' :
      fs.existsSync(path.join(trailerPreviewDirectory(config, placement.trailer.id), 'review.json')) ? 'review' :
      trailerHasSpeech(placement.trailer, weather) ? 'render' : 'needs-voice',
  }));
  console.log(JSON.stringify({ placements, unplaced: plan.unplaced, ...result }, null, 2));
}

async function mutate<T>(config: ReturnType<typeof loadConfig>, command: () => Promise<T> | T): Promise<T> {
  assertMediaStorage(config);
  const root = trailerRoot(config);
  fs.mkdirSync(root, { recursive: true });
  const unlock = acquireWeatherLock(path.join(root, '.lock'));
  try { return await command(); }
  finally { unlock(); }
}

app.command('plan').description('Read the schedule and report proposed trailer placements')
  .option('--days <n>', 'schedule lookahead', positiveInt, 7)
  .action((options: { days: number }) => withPlan(writeReport, options.days));

app.command('render').description('Stage a proposed trailer and visual review stills')
  .argument('<id>', 'trailer ID from plan')
  .option('--days <n>', 'schedule lookahead', positiveInt, 7)
  .option('--audio <mode>', 'cache, or explicitly authorized ElevenLabs tts', 'cache')
  .action((id: string, options: { days: number; audio: string }) => withPlan(async ctx => {
    const spec = ctx.plan.placements.find(slot => slot.trailer.id === id)?.trailer;
    if (!spec) throw new Error('No current proposed trailer matches that ID');
    const mode = options.audio;
    if (mode !== 'cache' && mode !== 'tts') throw new Error('Audio mode must be cache or tts');
    await mutate(ctx.config, async () => {
      const { renderTrailer } = await import('./render.js');
      console.log(JSON.stringify(await renderTrailer(ctx.config, spec, ctx.catalogue, playoutGuard(ctx.config, ctx.db), mode), null, 2));
    });
  }, options.days));

app.command('approve').description('Register the exact visually and aurally reviewed master')
  .argument('<id>', 'reviewed trailer ID')
  .requiredOption('--sha256 <digest>', 'digest printed by render')
  .action(async (id: string, options: { sha256: string }) => {
    const config = loadConfig(), db = new LkpDatabase(config.storage.database, { readonly: true });
    try {
      const output = await mutate(config, () => approveTrailer(config, id, options.sha256, playoutGuard(config, db)));
      console.log(output);
    } finally { db.close(); }
  });

app.command('refresh').description('Refresh placements and optionally stage missing masters using cached speech')
  .option('--days <n>', 'schedule lookahead', positiveInt, 7)
  .option('--render-limit <n>', 'maximum cache-only render attempts', positiveInt)
  .option('--publish', 'activate matching reviewed trailers in otherwise unchanged intermission slots')
  .action((options: { days: number; renderLimit?: number; publish?: boolean }) => withPlan(async ctx => {
    let rendered = 0, published: number | undefined;
    const deferred: Array<{ id: string; reason: string }> = [];
    if (options.renderLimit || options.publish) await mutate(ctx.config, async () => {
      const guard = playoutGuard(ctx.config, ctx.db);
      writeJsonAtomic(ctx.seenFile, ctx.seen);
      if (options.publish) {
        guard();
        published = publishTrailers(ctx.config, ctx.db, ctx.plan);
      }
      if (options.renderLimit) {
        const { renderTrailer } = await import('./render.js');
        const weather = loadWeatherConfig();
        const pending = ctx.plan.placements.filter(slot => !ctx.approvals.has(slot.trailer.id) &&
          !fs.existsSync(trailerPreviewDirectory(ctx.config, slot.trailer.id)));
        let attempted = 0;
        for (const { trailer } of pending) {
          if (!trailerHasSpeech(trailer, weather)) {
            deferred.push({ id: trailer.id, reason: 'Uncached narration; no ElevenLabs request made' });
            continue;
          }
          if (attempted >= options.renderLimit) break;
          attempted++;
          try { await renderTrailer(ctx.config, trailer, ctx.catalogue, guard, 'cache'); rendered++; }
          catch (error) { deferred.push({ id: trailer.id, reason: error instanceof Error ? error.message : String(error) }); }
        }
      }
    });
    writeReport(ctx, { rendered, deferred, ...(published === undefined ? {} : { published }) });
  }, options.days));

try { await app.parseAsync(); }
catch (error) { console.error(error instanceof Error ? error.message : String(error)); process.exitCode = 1; }
