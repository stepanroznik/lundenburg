import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Database from 'better-sqlite3';
import { ClaudeCli, claudeEnvironment, claudeError, type CliRunner } from '../src/ai/claude.js';
import { aiConfig } from '../src/ai/config.js';
import { AiError, type AiErrorKind } from '../src/ai/errors.js';
import { providerStatus } from '../src/ai/status.js';
import { randomWithFallback, type NachtBackend, type NachtClassification, type NachtProviderId } from '../src/acquisition/nacht-classification.js';

const result: NachtClassification = { eligible: true, standalone: true, category: 'history', timeOfNight: 'late', intensity: 'moderate', topics: [],
  evergreen: true, series: null, episode: null, recommendedAge: 12, confidence: 1, reason: 'Documentary', descriptionDe: 'Ein Dokumentarfilm.' };
const signedIn = JSON.stringify({ loggedIn: true, authMethod: 'claude.ai' });
function fixture(reply: object | string, code = 0, auth = signedIn) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'lkp-claude-test-'));
  const db = new Database(':memory:');
  const config = { enabled: true, model: 'claude-haiku-5-5', binary: 'fixture-claude', configDirectory: path.join(root, 'claude'), timeoutSeconds: 5 };
  const calls: { args: string[]; input: string; env: NodeJS.ProcessEnv; cwd: string }[] = [];
  const run: CliRunner = async (_binary, args, options) => {
    calls.push({ args, ...options });
    return args[0] === 'auth' ? { code: 0, stdout: auth } : { code, stdout: typeof reply === 'string' ? reply : JSON.stringify(reply) };
  };
  return { root, db, config, calls, run, close: () => { db.close(); fs.rmSync(root, { recursive: true, force: true }); } };
}
const request = { instructions: 'Assess', input: '{"originalTitle":"A"}', schema: { type: 'object' } };
const kind = (expected: AiErrorKind) => (error: unknown) => error instanceof AiError && error.kind === expected;

test('Claude runs headless without tools, with the upload only on stdin', async () => {
  const f = fixture({ is_error: false, structured_output: result });
  try {
    const cli = new ClaudeCli(f.db, f.config, f.run);
    assert.deepEqual(await cli.structured(request), result);
    await cli.structured(request);
    assert.equal(f.calls.filter(c => c.args[0] === 'auth').length, 1);
    const call = f.calls[1]!;
    assert.equal(call.input, request.input);
    assert.ok(!call.args.join(' ').includes('originalTitle'));
    assert.equal(call.args[call.args.indexOf('--tools') + 1], '');
    assert.equal(call.args[call.args.indexOf('--model') + 1], 'claude-haiku-5-5');
    assert.equal(call.env.CLAUDE_CONFIG_DIR, f.config.configDirectory);
    assert.ok(!fs.existsSync(call.cwd));
  } finally { f.close(); }
});

test('API keys and billing switches never reach the CLI', () => {
  const env = claudeEnvironment({ enabled: true, model: 'claude-haiku-5-5', binary: 'claude', configDirectory: '/x', timeoutSeconds: 1 },
    { PATH: '/bin', ANTHROPIC_API_KEY: 'k', ANTHROPIC_AUTH_TOKEN: 't', CLAUDE_CODE_USE_BEDROCK: '1', OPENAI_API_KEY: 'o' });
  assert.deepEqual(Object.keys(env).sort(), ['CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC', 'CLAUDE_CONFIG_DIR', 'DISABLE_AUTOUPDATER', 'PATH']);
});

test('CLI failures map to provider error kinds', () => {
  const of = (response: object) => claudeError({ is_error: true, ...response }).kind;
  assert.equal(of({ result: "You've hit your 5-hour limit · resets 11pm", api_error_status: 429, api_error: 'usage_limit_reached' }), 'allowance');
  assert.equal(of({ result: "You've hit your weekly limit · resets Monday" }), 'allowance');
  assert.equal(of({ result: 'Not logged in · Please run /login', api_error: 'no_credential' }), 'authentication');
  assert.equal(of({ result: 'API Error', api_error_status: 429 }), 'rate-limit');
  assert.equal(of({ result: 'API Error', api_error_status: 529 }), 'service');
  assert.equal(of({ result: 'API Error', api_error_status: 400 }), 'configuration');
});

test('an exhausted Claude allowance pauses further calls across restarts', async () => {
  const f = fixture({ is_error: true, api_error_status: 429, api_error: 'usage_limit_reached', result: 'limit' }, 1);
  try {
    await assert.rejects(new ClaudeCli(f.db, f.config, f.run).structured(request), kind('allowance'));
    const count = f.calls.length;
    await assert.rejects(new ClaudeCli(f.db, f.config, f.run).structured(request), kind('allowance'));
    assert.equal(f.calls.length, count);
  } finally { f.close(); }
});

test('a pay-per-use sign-in is refused and bad output is not retried elsewhere', async () => {
  const api = fixture({}, 0, JSON.stringify({ loggedIn: true, authMethod: 'api_key' }));
  const bad = fixture('{"is_error":false,"result":"text only"}');
  try {
    await assert.rejects(new ClaudeCli(api.db, api.config, api.run).structured(request), kind('authentication'));
    assert.equal(api.calls.length, 1);
    await assert.rejects(new ClaudeCli(bad.db, bad.config, bad.run).structured(request), kind('output'));
  } finally { api.close(); bad.close(); }
});

test('providers are picked at random and fall back only when the other can help', async () => {
  const used: string[] = [];
  const backend = (provider: NachtBackend['provider'], failure?: AiErrorKind): NachtBackend => ({ provider, model: `${provider}-model`,
    decide: async () => { used.push(provider); if (failure) throw new AiError(failure); return result; } });
  let winner: NachtProviderId | undefined;
  const decide = (backends: NachtBackend[], random: number) => randomWithFallback(backends, () => random).decide('x', id => { winner = id; });
  await decide([backend('chatgpt'), backend('claude')], 0.1); assert.equal(winner?.provider, 'chatgpt');
  await decide([backend('chatgpt'), backend('claude')], 0.9); assert.equal(winner?.provider, 'claude');
  for (const failure of ['allowance', 'rate-limit', 'service', 'authentication'] as const) {
    used.length = 0;
    await decide([backend('chatgpt'), backend('claude', failure)], 0.9);
    assert.deepEqual(used, ['claude', 'chatgpt']); assert.equal(winner?.provider, 'chatgpt');
    await decide([backend('chatgpt', failure), backend('claude')], 0); assert.equal(winner?.provider, 'claude');
  }
  for (const failure of ['configuration', 'output'] as const) {
    used.length = 0;
    await assert.rejects(decide([backend('chatgpt', failure), backend('claude')], 0), kind(failure));
    assert.deepEqual(used, ['chatgpt']);
  }
  await assert.rejects(decide([backend('chatgpt', 'allowance'), backend('claude', 'service')], 0), kind('service'));
});

test('status reports each provider without calling a model', async () => {
  const f = fixture({});
  try {
    fs.mkdirSync(path.join(f.root, 'config'));
    fs.writeFileSync(path.join(f.root, 'config/ai.yaml'), 'provider: chatgpt\nclaude:\n  enabled: true\n');
    assert.equal(aiConfig(f.root).claude.model, 'claude-haiku-5-5');
    assert.deepEqual(await providerStatus(f.root, f.db, f.run), [
      { provider: 'chatgpt', available: false, detail: 'not signed in' }, { provider: 'claude', available: true, detail: 'ready' }]);
    assert.ok(f.calls.every(c => c.args[0] === 'auth'));
    fs.writeFileSync(path.join(f.root, 'config/ai.yaml'), 'claude:\n  enabled: true\n  model: claude-opus-5-6\n');
    assert.throws(() => aiConfig(f.root), kind('configuration'));
  } finally { f.close(); }
});
