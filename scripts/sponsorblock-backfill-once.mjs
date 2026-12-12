// Bounded production tick. The active immutable acquisition release owns all
// media, schedule, lease, and playout checks; this wrapper only invokes one item.
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const root = '/home/lundenburg/lundenburg';
const current = '/home/lundenburg/lkp-content/current';
if (process.cwd() !== root) throw new Error('Run from the maintained Pi checkout');
const release = fs.realpathSync(current);
const main = path.join(release, 'dist/src/acquisition/main.js');
if (!fs.existsSync(main)) throw new Error('Active acquisition release is incomplete');
const report = path.join(root, 'runtime/sponsorblock/report.json');
const stateFile = path.join(root, 'runtime/sponsorblock/runner.json');
fs.mkdirSync(path.dirname(stateFile), { recursive: true, mode: 0o700 });
const now = Date.now();
const status = { startedAt: new Date(now).toISOString(), release, limit: 1, state: 'running' };
const write = () => {
  const tmp = `${stateFile}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify({ ...status, updatedAt: new Date().toISOString() }, null, 2), { mode: 0o600 });
  fs.renameSync(tmp, stateFile);
};
write();
try {
  const { superviseBatch } = await import(pathToFileURL(path.join(release, 'dist/src/acquisition/supervisor.js')).href);
  const code = await superviseBatch(main, ['content', 'sponsorblock', '--apply', '--limit', '1', '--wait-for-lease'],
    path.join(root, 'runtime/sponsorblock/worker-status.json'), { phaseTimeoutsMs: { publishing: 15 * 60_000 } });
  status.state = code === 0 ? 'finished' : 'failed';
  status.exitCode = code;
  if (fs.existsSync(report)) {
    try {
      const saved = JSON.parse(fs.readFileSync(report, 'utf8'));
      status.reportUpdatedAt = saved.updatedAt;
      status.counts = Object.values(saved.findings ?? {}).reduce((counts, row) => {
        counts[row.state] = (counts[row.state] ?? 0) + 1; return counts;
      }, {});
      status.nextRetryAt = Object.values(saved.findings ?? {}).map(row => row.retryAtMs ?? 0).filter(at => at > Date.now()).sort((a, b) => a - b)[0] ?? null;
    } catch { status.reportReadable = false; }
  }
  status.finishedAt = new Date().toISOString(); write();
  if (code !== 0) process.exitCode = 1;
} catch (error) {
  status.state = 'failed';
  status.finishedAt = new Date().toISOString();
  write();
  throw error;
}
