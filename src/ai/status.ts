import type Database from 'better-sqlite3';
import { aiConfig } from './config.js';
import { CredentialStore } from './storage.js';
import { claudeStatus, type CliRunner } from './claude.js';

export interface ProviderStatus { provider: 'chatgpt' | 'claude'; available: boolean; detail: string }
/** Read-only and local: no inference, no token refresh, no database writes. */
export async function providerStatus(projectRoot: string, db?: Database.Database, run?: CliRunner): Promise<ProviderStatus[]> {
  const config = aiConfig(projectRoot);
  const paused = (prefix: string): string | undefined => {
    try {
      const read = (key: string) => (db?.prepare('SELECT value FROM ai_state WHERE key=?').get(prefix + key) as { value: string } | undefined)?.value;
      const until = Number(read('next-at') ?? 0);
      return until > Date.now() ? `paused (${read('pause-kind') ?? 'service'}) until ${new Date(until).toISOString()}` : undefined;
    } catch { return undefined; } // No request has created the table yet.
  };
  const entry = (provider: ProviderStatus['provider'], problem: string | undefined): ProviderStatus =>
    ({ provider, available: !problem, detail: problem ?? 'ready' });
  let chatgpt: string | undefined;
  try {
    const saved = new CredentialStore(config.credentialsDirectory).read();
    const account = saved?.active ? saved.accounts[saved.active] : undefined;
    chatgpt = account?.accessToken && account.scopes.includes('chatgpt.tokens.use.direct') ? paused('') : 'not signed in';
  } catch { chatgpt = 'credentials unreadable'; }
  let claude: string | undefined = 'disabled';
  if (config.claude.enabled) {
    const status = await claudeStatus(config.claude, run);
    claude = !status.installed ? 'Claude Code not installed' : !status.signedIn ? 'not signed in'
      : !status.subscription ? 'not signed in with a Claude subscription' : paused('claude-');
  }
  return [entry('chatgpt', chatgpt), entry('claude', claude)];
}
