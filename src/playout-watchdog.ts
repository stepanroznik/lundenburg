import { spawn } from 'node:child_process';

/** Raised when the outputs stop accepting transport; only a full restart helps. */
export class OutputStallError extends Error {
  override name = 'OutputStallError';
}

/** Raised when an encoder stops producing transport; playout recovers in-process. */
export class EncoderStallError extends Error {
  override name = 'EncoderStallError';
}

// Records when paced transport last left the playout process. Deliberate waits
// (before the first scheduled item, or until a profile boundary) count as healthy.
export class OutputHeartbeat {
  lastOutputMs = 0;
  flowingSinceMs = 0;
  private waits = 0;

  constructor(private readonly now: () => number = Date.now) {}

  beat(): void {
    const now = this.now();
    if (!this.lastOutputMs || now - this.lastOutputMs > 5000) this.flowingSinceMs = now;
    this.lastOutputMs = now;
  }

  async idle<T>(wait: Promise<T>): Promise<T> {
    this.waits += 1;
    try { return await wait; } finally { this.waits -= 1; this.beat(); }
  }

  get started(): boolean { return this.lastOutputMs > 0; }

  healthy(stallMs: number, now = this.now()): boolean {
    return this.waits > 0 || (this.started && now - this.lastOutputMs < stallMs);
  }

  /** Continuous output duration, or zero when output is not flowing now. */
  flowingForMs(now = this.now()): number {
    return this.started && now - this.lastOutputMs < 2000 ? now - this.flowingSinceMs : 0;
  }
}

export interface SystemdWatchdogOptions {
  timeoutMs: number;
  stallMs: number;
  env?: NodeJS.ProcessEnv;
  notify?: (assignments: string[]) => void;
  log?: (level: string, message: string, fields?: Record<string, unknown>) => void;
}

function systemdNotify(assignments: string[], onError: (error: Error) => void): void {
  // Requires NotifyAccess=all: the message comes from this child process.
  const child = spawn('systemd-notify', assignments, { stdio: 'ignore' });
  child.once('error', onError);
}

// The unit sets no WatchdogSec, so startup work (schedule extension, doctor)
// can never trip it. The watchdog is armed with WATCHDOG_USEC once transport
// first flows, and is fed only while output keeps flowing. If playout wedges,
// systemd stops the service and Restart=on-failure starts it again.
export function startSystemdWatchdog(heartbeat: OutputHeartbeat, options: SystemdWatchdogOptions): () => void {
  const env = options.env ?? process.env;
  if (!env.NOTIFY_SOCKET || options.timeoutMs <= 0) return () => {};
  let failed = false;
  const notify = options.notify ?? ((assignments: string[]) => systemdNotify(assignments, error => {
    if (failed) return;
    failed = true;
    options.log?.('warn', 'systemd watchdog unavailable', { error: error.message });
  }));
  let armed = false;
  const timer = setInterval(() => {
    if (failed || !heartbeat.healthy(options.stallMs)) return;
    if (!armed) {
      armed = true;
      notify([`WATCHDOG_USEC=${Math.round(options.timeoutMs * 1000)}`, 'WATCHDOG=1']);
      options.log?.('info', 'systemd watchdog armed', { timeoutMs: options.timeoutMs });
    } else notify(['WATCHDOG=1']);
  }, Math.max(1000, Math.floor(options.timeoutMs / 4)));
  timer.unref();
  return () => clearInterval(timer);
}
