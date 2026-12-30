import { Transform, Writable, type TransformCallback } from 'node:stream';
import { performance } from 'node:perf_hooks';
import { shiftTransportClocks } from './continuity.js';

/** After a pause, send at most this much faster than real time. An encoder at full speed takes the transmitter's CPU time. */
export const catchUpRate = 1.2;

/**
 * An encoder ends up to a few frames before the planned length. Unfilled, that
 * adds up over a day until playout is a second early and has to show a card.
 * Kept short, because a receiver needs a clock reference every 100 ms.
 */
export const maxPaddingMs = 60;
const nullPacket = Buffer.alloc(188, 0xff);
nullPacket.set([0x47, 0x1f, 0xff, 0x10]);

// Pace the constant-bitrate TS in every output mode, including HLS and previews.
// Small, complete-packet bursts bound both memory and the handoff's output gap.
export class TransportPacer extends Transform {
  private bytes = 0;
  private remainder = Buffer.alloc(0);
  private timer: NodeJS.Timeout | undefined;
  private nextEmitMs = performance.now();
  private readonly startsAtMonotonicMs: number;
  /** Where the schedule wants this piece to end. A piece that ends just before it is filled up with empty packets. */
  plannedEndMs?: number;

  constructor(private readonly bitrate: number, private readonly startsAtMs: number,
    private readonly continuity = new Map<number, number>(), private readonly timestampOffsetMs = 0,
    private readonly onEmit?: () => void, private readonly mux?: (packet: Buffer, elapsedMs: number) => void) {
    super({ highWaterMark: 188 * 64 });
    if (!Number.isFinite(bitrate) || bitrate <= 0) throw new Error('Invalid transport bitrate');
    // NTP or host clock corrections must never interrupt constant-rate output.
    this.startsAtMonotonicMs = performance.now() + startsAtMs - Date.now();
  }

  /** When everything sent so far is due, on the wall clock that this piece started with. */
  get endsAtMs(): number { return this.startsAtMs + this.bytes * 8000 / this.bitrate; }

  /** End here, although the encoder has not closed its output; it may have stopped inside a packet. */
  finish(): void { this.remainder = Buffer.alloc(0); this.end(); }

  override _transform(chunk: Buffer, _encoding: BufferEncoding, callback: TransformCallback): void {
    const data = this.remainder.length ? Buffer.concat([this.remainder, chunk]) : chunk;
    const length = data.length - data.length % 188;
    this.remainder = Buffer.from(data.subarray(length));
    let offset = 0;
    const next = (): void => {
      if (offset === length) { callback(); return; }
      const packets = data.subarray(offset, Math.min(length, offset + 188 * 64));
      const emit = (): void => {
        for (let index = 0; index < packets.length; index += 188) {
          if (packets[index] !== 0x47) { callback(new Error('Unaligned MPEG-TS output')); return; }
          const packet = packets.subarray(index, index + 188);
          shiftTransportClocks(packet, Math.round(this.timestampOffsetMs * 90));
          this.mux?.(packet, (this.bytes + index) * 8000 / this.bitrate);
          const pid = ((packets[index + 1]! & 0x1f) << 8) | packets[index + 2]!;
          if (pid === 0x1fff) continue;
          const header = packets[index + 3]!;
          const previous = this.continuity.get(pid);
          const counter = previous === undefined ? header & 0x0f : (previous + ((header & 0x10) ? 1 : 0)) & 0x0f;
          packets[index + 3] = (header & 0xf0) | counter;
          this.continuity.set(pid, counter);
        }
        this.bytes += packets.length;
        offset += packets.length;
        // Count from the planned time, not from a late timer: on a busy machine the
        // limit would otherwise fall below real time, and playout never catch up.
        this.nextEmitMs = Math.max(this.nextEmitMs, performance.now() - 250) + packets.length * 8000 / this.bitrate / catchUpRate;
        this.push(packets);
        this.onEmit?.();
        next();
      };
      const delayMs = Math.max(this.startsAtMonotonicMs + this.bytes * 8000 / this.bitrate, this.nextEmitMs) - performance.now();
      if (delayMs <= 0) emit();
      else this.timer = setTimeout(() => { this.timer = undefined; emit(); }, delayMs);
    };
    next();
  }

  override _flush(callback: TransformCallback): void {
    if (this.remainder.length) { callback(new Error('Incomplete MPEG-TS packet at EOF')); return; }
    const paddingMs = Math.min(maxPaddingMs, (this.plannedEndMs ?? -Infinity) - this.endsAtMs);
    const padding = Math.floor(paddingMs * this.bitrate / 8000 / 188);
    if (padding > 0) {
      this.bytes += padding * 188;
      this.push(Buffer.concat(Array<Buffer>(padding).fill(nullPacket)));
    }
    const tailMs = this.startsAtMonotonicMs + this.bytes * 8000 / this.bitrate - performance.now();
    if (tailMs <= 0) callback();
    else this.timer = setTimeout(() => { this.timer = undefined; callback(); }, tailMs);
  }

  override _destroy(error: Error | null, callback: (error: Error | null) => void): void {
    clearTimeout(this.timer);
    callback(error);
  }
}

/**
 * Feeds the internet relay without ever holding playout up. The outputs share
 * one encoder, so a relay stuck on a slow disk would otherwise stop TV as well.
 * Beyond the limit, the internet stream loses transport instead.
 */
export class DetachedOutput extends Writable {
  private skipping = false;
  constructor(private readonly target: Writable, private readonly onSkip: (skipping: boolean) => void = () => {}, private readonly limitBytes = 8 * 1024 ** 2) {
    super({ highWaterMark: 1024 ** 2 });
    target.on('error', error => this.destroy(error));
  }

  override _write(chunk: Buffer, _encoding: BufferEncoding, callback: (error?: Error | null) => void): void {
    const waiting = this.target.writableLength;
    if (this.skipping ? waiting < this.limitBytes / 8 : waiting >= this.limitBytes) this.onSkip(this.skipping = !this.skipping);
    if (!this.skipping) this.target.write(chunk);
    callback();
  }

  override _final(callback: (error?: Error | null) => void): void { this.target.end(); callback(); }
}
