import assert from 'node:assert/strict';
import { performance } from 'node:perf_hooks';
import { finished } from 'node:stream/promises';
import { test } from 'node:test';
import { PassThrough, Writable } from 'node:stream';
import { catchUpRate, DetachedOutput, maxPaddingMs, TransportPacer } from '../src/transport.js';

test('a wall clock correction cannot burst or stall paced transport', async t => {
  const start = Date.now(), monotonic = performance.now();
  let correction = 0;
  t.mock.method(Date, 'now', () => start + performance.now() - monotonic + correction);
  const bytes = 188 * 64 * 6;
  const packets = Buffer.alloc(bytes, 0xff);
  for (let offset = 0; offset < bytes; offset += 188) {
    packets[offset] = 0x47; packets[offset + 1] = 0x1f; packets[offset + 2] = 0xff; packets[offset + 3] = 0x10;
  }
  const pacer = new TransportPacer(bytes * 8000 / 200, start);
  const arrivals: number[] = [];
  pacer.on('data', () => { arrivals.push(performance.now()); correction = 10000; });
  pacer.end(packets);
  await finished(pacer);
  const elapsed = performance.now() - monotonic;
  assert.ok(elapsed >= 180 && elapsed < 1000, `200ms transport took ${elapsed}ms`);
  assert.equal(arrivals.length, 6);
  for (let index = 1; index < arrivals.length; index++) assert.ok(arrivals[index]! - arrivals[index - 1]! >= 15);
});

test('after a pause the pacer catches up, but only a little faster than real time', async () => {
  const bytes = 188 * 64 * 20, packets = Buffer.alloc(bytes, 0xff);
  for (let offset = 0; offset < bytes; offset += 188) { packets[offset] = 0x47; packets[offset + 1] = 0x1f; packets[offset + 3] = 0x10; }
  // 600 ms of transport that is 10 s late.
  const begun = performance.now(), pacer = new TransportPacer(bytes * 8000 / 600, Date.now() - 10_000);
  pacer.resume(); pacer.end(packets);
  await finished(pacer);
  const elapsed = performance.now() - begun;
  assert.ok(elapsed > 530 / catchUpRate && elapsed < 600, `600 ms took ${Math.round(elapsed)} ms`);
});

test('a stuck internet relay loses transport but never holds the other output up', async () => {
  let release: () => void = () => {};
  const received: number[] = [], events: boolean[] = [];
  const relay = new Writable({ highWaterMark: 10, write(chunk: Buffer, _encoding, callback) { received.push(chunk[0]!); if (received.length === 1) release = callback; else callback(); } });
  const output = new DetachedOutput(relay, skipping => events.push(skipping), 1000), source = new PassThrough();
  source.pipe(output);
  for (let index = 0; index < 100; index++) { source.write(Buffer.alloc(100, index)); await new Promise(setImmediate); }
  assert.equal(source.writableLength, 0, 'everything was taken');
  assert.ok(relay.writableLength <= 1100, `${relay.writableLength} bytes wait`);
  release(); await new Promise(setImmediate);
  source.write(Buffer.alloc(100, 200)); source.end();
  await finished(relay);
  assert.deepEqual(events, [true, false]);
  assert.deepEqual([received[0], received.at(-1)], [0, 200]);
});

test('a busy event loop does not keep the pacer from catching up', async () => {
  const bytes = 188 * 64 * 100, packets = Buffer.alloc(bytes, 0xff);
  for (let offset = 0; offset < bytes; offset += 188) { packets[offset] = 0x47; packets[offset + 1] = 0x1f; packets[offset + 3] = 0x10; }
  // Two seconds of transport that is late, while other work takes 15 ms of every 25.
  const busy = setInterval(() => { const until = performance.now() + 15; while (performance.now() < until) { /* other work */ } }, 25);
  try {
    const begun = performance.now(), pacer = new TransportPacer(bytes * 8000 / 2000, Date.now() - 10_000);
    pacer.resume(); pacer.end(packets);
    await finished(pacer);
    const rate = 2000 / (performance.now() - begun);
    assert.ok(rate > 1.1 && rate < 1.45, `caught up at ${rate.toFixed(2)} times real time`);
  } finally { clearInterval(busy); }
});

test('a piece that ends just before its planned end is filled up with empty packets, and nothing else is', async () => {
  const bitrate = 4_976_471, packetMs = 188 * 8000 / bitrate, sentMs = 200;
  const packets = Buffer.alloc(Math.round(sentMs / packetMs) * 188, 0xff);
  for (let offset = 0; offset < packets.length; offset += 188) { packets[offset] = 0x47; packets[offset + 1] = 0x01; packets[offset + 3] = 0x10 | (offset / 188 & 15); }
  const run = async (missingMs?: number) => {
    const start = Date.now(), pacer = new TransportPacer(bitrate, start), out: Buffer[] = [];
    if (missingMs !== undefined) pacer.plannedEndMs = start + sentMs + missingMs;
    pacer.on('data', (chunk: Buffer) => out.push(Buffer.from(chunk)));
    pacer.end(Buffer.from(packets));
    await finished(pacer);
    assert.ok(Date.now() >= Math.floor(pacer.endsAtMs) - 1, 'the added time is waited for');
    const sent = Buffer.concat(out), added = sent.subarray(packets.length);
    for (let offset = 0; offset < added.length; offset += 188) assert.deepEqual([...added.subarray(offset, offset + 4)], [0x47, 0x1f, 0xff, 0x10]);
    return { addedMs: added.length / 188 * packetMs, endsAtMs: pacer.endsAtMs - start };
  };
  const short = await run(40);
  assert.ok(Math.abs(short.endsAtMs - (sentMs + 40)) <= packetMs, `ended after ${short.endsAtMs} ms`);
  const early = await run(800);
  assert.ok(early.addedMs <= maxPaddingMs && early.addedMs > maxPaddingMs - packetMs, 'an earlier lead goes away in small steps');
  assert.equal((await run(-500)).addedMs, 0, 'a late piece is not made longer');
  assert.equal((await run()).addedMs, 0);
});
