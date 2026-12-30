import type { LkpDatabase } from './database.js';
import type { PlaybackEvent } from './types.js';

const retryMs = 1000, lockWaitMs = 50, waitingLimit = 1000;

/**
 * The record of what aired. Other programs lock the database for up to minutes,
 * for example to replace the schedule. The broadcast must not wait for that and
 * never fail because of it: what cannot be written now is written in order later.
 */
export class PlaybackLog {
  private readonly waiting: Array<() => void> = [];
  private timer: NodeJS.Timeout | undefined;

  constructor(private readonly db: LkpDatabase, private readonly log: (level: string, message: string, fields?: Record<string, unknown>) => void) {}

  start(event: PlaybackEvent): void { this.add(() => this.db.startPlayback(event)); }

  finish(id: string, status: PlaybackEvent['status'], error?: string): void {
    const endedAtMs = Date.now();
    this.add(() => this.db.finishPlayback(id, status, error, endedAtMs));
  }

  get pending(): number { return this.waiting.length; }

  /** The last try, which may wait for the lock as long as any other program. */
  close(): void {
    clearTimeout(this.timer); this.timer = undefined;
    this.write(1500);
    if (this.waiting.length) this.log('warn', 'Playback log incomplete; the database stayed locked', { entries: this.waiting.length });
    this.waiting.length = 0;
  }

  private add(write: () => void): void {
    this.waiting.push(write);
    if (this.waiting.length > waitingLimit) this.waiting.shift();
    // Behind older entries, the timer writes this one too.
    if (!this.timer) this.attempt();
  }

  private attempt(): void {
    this.timer = undefined;
    const before = this.waiting.length;
    this.write(lockWaitMs);
    if (!this.waiting.length) return;
    if (before === 1) this.log('warn', 'Database is locked; the playback log follows later');
    this.timer = setTimeout(() => this.attempt(), retryMs);
    this.timer.unref();
  }

  private write(waitMs: number): void {
    const { db } = this.db;
    const timeout = Number(db.pragma('busy_timeout', { simple: true }));
    db.pragma(`busy_timeout = ${waitMs}`);
    try {
      while (this.waiting.length) {
        try { db.transaction(this.waiting[0]!).immediate(); }
        catch (error) {
          if (/^SQLITE_(BUSY|LOCKED)/.test(String((error as { code?: unknown }).code))) return;
          this.log('error', 'Playback log entry failed; the broadcast goes on without it', { error: String(error) });
        }
        this.waiting.shift();
      }
    } finally { db.pragma(`busy_timeout = ${timeout}`); }
  }
}
