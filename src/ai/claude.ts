import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type Database from 'better-sqlite3';
import { AiError, type AiErrorKind } from './errors.js';
import { secureDirectory } from './storage.js';
import type { ClaudeConfig } from './config.js';

export interface CliResult { code: number | null; stdout: string }
export type CliRunner = (binary: string, args: string[], options: { input: string; env: NodeJS.ProcessEnv; cwd: string; timeoutMs: number }) => Promise<CliResult>;

export const runCli: CliRunner = (binary, args, { input, env, cwd, timeoutMs }) => new Promise((resolve, reject) => {
  const child = spawn(binary, args, { env, cwd, stdio: ['pipe', 'pipe', 'ignore'] });
  let stdout = '', failure: AiError | undefined;
  const stop = () => { failure = new AiError('service'); child.kill('SIGKILL'); };
  const timer = setTimeout(stop, timeoutMs);
  child.stdout.setEncoding('utf8').on('data', (chunk: string) => { stdout += chunk; if (stdout.length > 2_000_000) stop(); });
  // A missing CLI means "not installed yet": the other provider should take over.
  child.on('error', error => { clearTimeout(timer); reject(new AiError((error as NodeJS.ErrnoException).code === 'ENOENT' ? 'authentication' : 'service')); });
  child.on('close', code => { clearTimeout(timer); if (failure) reject(failure); else resolve({ code, stdout }); });
  child.stdin.on('error', () => {});
  child.stdin.end(input);
});

/** An allow-list, so that no API key or cloud-provider switch can turn subscription use into pay-per-use billing. */
export function claudeEnvironment(config: ClaudeConfig, source: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {};
  for (const name of ['PATH', 'HOME', 'USER', 'LOGNAME', 'LANG', 'LC_ALL', 'TERM', 'TZ', 'HTTP_PROXY', 'HTTPS_PROXY', 'NO_PROXY', 'NODE_EXTRA_CA_CERTS'])
    if (source[name] !== undefined) env[name] = source[name];
  // The acquisition service mounts the home directory read-only; token refresh needs a writable place.
  return { ...env, CLAUDE_CONFIG_DIR: config.configDirectory, DISABLE_AUTOUPDATER: '1', CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1' };
}

/** The native installer's location is not on the systemd service's PATH. */
export function claudeBinary(config: ClaudeConfig): string {
  const native = path.join(os.homedir(), '.local/bin/claude');
  return config.binary === 'claude' && fs.existsSync(native) ? native : config.binary;
}

export interface ClaudeStatus { installed: boolean; signedIn: boolean; subscription: boolean }
export async function claudeStatus(config: ClaudeConfig, run: CliRunner = runCli): Promise<ClaudeStatus> {
  try {
    const result = await run(claudeBinary(config), ['auth', 'status', '--json'],
      { input: '', env: claudeEnvironment(config), cwd: os.tmpdir(), timeoutMs: 30_000 });
    const value = JSON.parse(result.stdout) as { loggedIn?: boolean; authMethod?: string };
    const signedIn = value.loggedIn === true;
    return { installed: true, signedIn, subscription: signedIn && value.authMethod === 'claude.ai' };
  } catch (error) {
    return { installed: !(error instanceof AiError && error.kind === 'authentication'), signedIn: false, subscription: false };
  }
}

interface CliResponse { is_error?: boolean; result?: unknown; structured_output?: unknown; api_error_status?: number | null; api_error?: string }
/** Categorise without ever propagating the CLI's text, which may quote the input. */
export function claudeError(response: CliResponse): AiError {
  const text = typeof response.result === 'string' ? response.result : '';
  const status = Number(response.api_error_status) || 0;
  let kind: AiErrorKind = 'service';
  if (response.api_error === 'usage_limit_reached' || /hit your [^.·\n]*limit|usage limit|out of (?:extra )?usage|usage credits|credit balance/i.test(text)) kind = 'allowance';
  else if (status === 401 || status === 403 || response.api_error === 'no_credential' || /not logged in|\/login|authentication/i.test(text)) kind = 'authentication';
  else if (status === 429) kind = 'rate-limit';
  else if (status >= 400 && status < 500) kind = 'configuration';
  return new AiError(kind, status);
}

const pauses: Partial<Record<AiErrorKind, number>> = { allowance: 30 * 60_000, 'rate-limit': 5 * 60_000, service: 5 * 60_000 };

/** Headless Claude Code on the owner's subscription. Offline jobs only, like AiService. */
export class ClaudeCli {
  private verified = false;
  constructor(private db: Database.Database, readonly config: ClaudeConfig, private run: CliRunner = runCli) {
    db.exec('CREATE TABLE IF NOT EXISTS ai_state (key TEXT PRIMARY KEY, value TEXT NOT NULL)');
  }
  private state(key: string): string | undefined {
    return (this.db.prepare('SELECT value FROM ai_state WHERE key=?').get(key) as { value: string } | undefined)?.value;
  }
  private set(key: string, value: string): void { this.db.prepare('INSERT OR REPLACE INTO ai_state VALUES(?,?)').run(key, value); }

  async structured(request: { instructions: string; input: string; schema: Record<string, unknown> }): Promise<unknown> {
    if (!this.config.enabled) throw new AiError('authentication');
    const paused = Number(this.state('claude-next-at') ?? 0);
    if (paused > Date.now()) throw new AiError((this.state('claude-pause-kind') ?? 'service') as AiErrorKind, 0, paused - Date.now());
    try { return await this.call(request); }
    catch (error) {
      const failure = error instanceof AiError ? error : new AiError('service');
      const pause = pauses[failure.kind];
      if (pause) { this.set('claude-pause-kind', failure.kind); this.set('claude-next-at', String(Date.now() + pause)); }
      throw failure;
    }
  }

  private async call(request: { instructions: string; input: string; schema: Record<string, unknown> }): Promise<unknown> {
    try { secureDirectory(this.config.configDirectory); } catch { throw new AiError('configuration'); }
    if (!this.verified) {
      // A Console/API-key sign-in would bill per request.
      if (!(await claudeStatus(this.config, this.run)).subscription) throw new AiError('authentication');
      this.verified = true;
    }
    // An empty working directory keeps repository files and instructions out of the request.
    const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'lkp-claude-'));
    try {
      const { code, stdout } = await this.run(claudeBinary(this.config), ['-p', '--model', this.config.model,
        '--output-format', 'json', '--json-schema', JSON.stringify(request.schema), '--system-prompt', request.instructions,
        '--tools', '', '--strict-mcp-config', '--safe-mode', '--no-session-persistence', '--permission-prompts', 'none'],
      { input: request.input, env: claudeEnvironment(this.config), cwd, timeoutMs: this.config.timeoutSeconds * 1000 });
      let response: CliResponse;
      try { response = JSON.parse(stdout) as CliResponse; } catch { throw new AiError('service'); }
      if (response.is_error || code !== 0) throw claudeError(response);
      if (response.structured_output === undefined) throw new AiError('output');
      return response.structured_output;
    } finally { fs.rmSync(cwd, { recursive: true, force: true }); }
  }
}
