import { Deferred } from './io.js';
import { setTimeout as wait } from 'node:timers/promises';

export type SubtitleProvider = 'source' | 'subdl' | 'opensubtitles';
export type SubtitleBudget = (kind: 'search' | 'download', provider?: SubtitleProvider) => boolean;
export const MAX_SUBTITLE_BYTES = 2 * 1024 * 1024;
const dayMs = 86_400_000;
const hostNextRequest = new Map<string, number>();

export class SubtitleHttpError extends Error {
  constructor(readonly status: number, readonly retryAt: number) {
    super(`Subtitle HTTP ${status}`);
  }
}

export function subtitleRetryAt(headers: Headers, now = Date.now()): number {
  const retry = headers.get('retry-after');
  const reset = Number(headers.get('x-ratelimit-reset'));
  const retryAfter = retry === null ? 0 : /^\d+$/.test(retry) ? now + Number(retry) * 1000 : Date.parse(retry);
  const resetAt = reset > 1e12 ? reset : reset > 1e9 ? reset * 1000 : reset > 0 ? now + reset * 1000 : 0;
  const value = Math.max(Number.isFinite(retryAfter) ? retryAfter : 0, resetAt);
  return value > now ? value : now + dayMs;
}

export async function fetchSubtitleText(url: string, guard: () => void, init: RequestInit = {}): Promise<string> {
  const parsed = new URL(url);
  if (parsed.protocol !== 'https:') throw new Error('Subtitle provider must use HTTPS');
  guard();
  const controller = new AbortController();
  const deadline = setTimeout(() => controller.abort(new Error('Subtitle request timed out')), 5000);
  const interval = setInterval(() => {
    try { guard(); } catch (error) { controller.abort(error); }
  }, 1000);
  try {
    // At most four requests per second to any one subtitle endpoint.
    const now = Date.now(), after = Math.max(now, hostNextRequest.get(parsed.hostname) ?? now);
    hostNextRequest.set(parsed.hostname, after + 250);
    if (after > now) await wait(after - now, undefined, { signal: controller.signal });
    const response = await fetch(url, { ...init, signal: controller.signal, redirect: init.redirect ?? 'error' });
    if (!response.ok || !response.body) {
      await response.body?.cancel();
      throw new SubtitleHttpError(response.status, subtitleRetryAt(response.headers));
    }
    const reader = response.body.getReader();
    const cancel = () => { void reader.cancel().catch(() => undefined); };
    controller.signal.addEventListener('abort', cancel, { once: true });
    try {
      const chunks: Uint8Array[] = [];
      let size = 0;
      for (;;) {
        controller.signal.throwIfAborted();
        const { done, value } = await reader.read();
        if (done) break;
        size += value.length;
        if (size > MAX_SUBTITLE_BYTES) throw new Error('Subtitle response too large');
        chunks.push(value);
      }
      controller.signal.throwIfAborted();
      guard();
      return new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks));
    } finally {
      controller.signal.removeEventListener('abort', cancel);
      await reader.cancel().catch(() => undefined);
    }
  } catch (error) {
    if (controller.signal.reason instanceof Deferred) throw controller.signal.reason;
    throw error;
  } finally {
    clearInterval(interval);
    clearTimeout(deadline);
  }
}
