import fs from 'node:fs';
import path from 'node:path';
import { parse } from 'yaml';
import { AiError } from './errors.js';
export interface ClaudeConfig { enabled: boolean; model: string; binary: string; configDirectory: string; timeoutSeconds: number }
export interface AiConfig { provider: 'chatgpt'; model: string; credentialsDirectory: string; claude: ClaudeConfig }
export function aiConfig(projectRoot: string): AiConfig {
  const file = path.join(projectRoot, 'config/ai.yaml');
  const saved = fs.existsSync(file) ? parse(fs.readFileSync(file, 'utf8')) : {};
  if (saved?.provider && saved.provider !== 'chatgpt') throw new AiError('configuration');
  const directory = process.env.LKP_AI_CREDENTIALS_DIR ?? saved?.credentialsDirectory ?? 'runtime/ai';
  const model = process.env.LKP_AI_MODEL ?? saved?.model ?? 'auto-small';
  if (typeof directory !== 'string' || typeof model !== 'string') throw new AiError('configuration');
  const credentialsDirectory = path.resolve(projectRoot, directory);
  return { provider: 'chatgpt', model, credentialsDirectory, claude: claudeConfig(projectRoot, credentialsDirectory, saved?.claude) };
}
/** Curation's second provider. Only Haiku is admitted, matching the small-model rule for OpenAI. */
function claudeConfig(projectRoot: string, credentialsDirectory: string, saved: Partial<ClaudeConfig> | undefined): ClaudeConfig {
  const enabled = saved?.enabled ?? false, model = saved?.model ?? 'claude-haiku-5-5', timeoutSeconds = saved?.timeoutSeconds ?? 180;
  const binary = process.env.LKP_CLAUDE_BINARY ?? saved?.binary ?? 'claude';
  const directory = process.env.LKP_CLAUDE_CONFIG_DIR ?? saved?.configDirectory ?? path.join(credentialsDirectory, 'claude');
  if (typeof enabled !== 'boolean' || typeof model !== 'string' || !/^claude-haiku-[\w-]+$/.test(model) || typeof binary !== 'string' ||
    typeof directory !== 'string' || !Number.isFinite(timeoutSeconds) || timeoutSeconds <= 0) throw new AiError('configuration');
  return { enabled, model, binary, configDirectory: path.resolve(projectRoot, directory), timeoutSeconds };
}
