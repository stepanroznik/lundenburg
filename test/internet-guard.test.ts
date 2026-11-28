import assert from 'node:assert/strict';
import { once } from 'node:events';
import http from 'node:http';
import { test } from 'node:test';
import { guardRequestHandler } from '../src/internet-guard.js';

test('a failing request returns 500 without stopping the web player or logging its URL', async t => {
  const reports: Record<string, unknown>[] = [];
  const server = http.createServer(guardRequestHandler((request, response) => {
    if (request.url === '/sync') throw new Error('database unavailable');
    if (request.url === '/async') return Promise.reject(new Error('read failed'));
    if (request.url?.startsWith('/cast/')) {
      response.writeHead(200, { 'Content-Type': 'text/plain' });
      response.write('partial');
      throw new Error('stream broke');
    }
    response.end('ok');
  }, entry => reports.push(entry)));
  server.listen(0, '127.0.0.1'); await once(server, 'listening');
  t.after(() => { server.closeAllConnections(); server.close(); });
  const origin = `http://127.0.0.1:${(server.address() as { port: number }).port}`;

  const sync = await fetch(origin + '/sync');
  assert.equal(sync.status, 500); assert.equal(sync.headers.get('cache-control'), 'no-store');
  assert.equal(await sync.text(), 'Temporary server error');
  assert.equal((await fetch(origin + '/async')).status, 500);
  // Once headers are sent, the only safe signal is a truncated response.
  await assert.rejects(fetch(origin + '/cast/secret-token/stream.m3u8').then(response => response.text()));
  assert.equal(await (await fetch(origin + '/healthy')).text(), 'ok');
  assert.deepEqual(reports.map(entry => entry.error), ['Error: database unavailable', 'Error: read failed', 'Error: stream broke']);
  assert.ok(!JSON.stringify(reports).includes('secret-token'));
});
