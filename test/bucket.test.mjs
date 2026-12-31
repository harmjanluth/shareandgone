// Runs the real Google library against a small imitation of the bucket that enforces its preconditions.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { CRC32C } from '@google-cloud/storage';
import { PassThroughClient } from 'google-auth-library';

test('bucket: one winner, retry by the winner, sweep', async (t) => {
  const objects = new Map();
  let generation = 0;
  const fake = createServer(async (req, res) => {
    const parts = []; for await (const p of req) parts.push(p);
    const raw = Buffer.concat(parts), url = new URL(req.url, 'http://x');
    const reply = (code, data) => { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(data === undefined ? '' : JSON.stringify(data)); };
    const fail = (code) => reply(code, { error: { code, message: String(code) } });
    if (url.pathname.startsWith('/upload/')) {
      const text = raw.toString('latin1'), edge = text.slice(0, text.indexOf('\r\n'));
      const [, meta, media] = text.split(edge);
      const info = JSON.parse(meta.slice(meta.indexOf('\r\n\r\n')));
      const name = info.name ?? url.searchParams.get('name');
      if (url.searchParams.get('ifGenerationMatch') !== (objects.get(name)?.o.generation ?? '0')) return fail(412);
      const start = media.indexOf('\r\n\r\n') + 4;
      const o = { name, bucket: 'b', generation: String(++generation), metageneration: '1', metadata: info.metadata };
      const bytes = Buffer.from(media.slice(start, media.lastIndexOf('\r\n')), 'latin1');
      const crc = new CRC32C();
      crc.update(bytes);
      o.crc32c = crc.toString();
      objects.set(name, { o, bytes });
      return reply(200, o);
    }
    const name = decodeURIComponent(url.pathname.split('/o/')[1] ?? '');
    if (!name) return reply(200, { items: [...objects.values()].map((x) => x.o) });
    const it = objects.get(name);
    if (!it) return fail(404);
    if (req.method === 'DELETE') { objects.delete(name); return reply(204); }
    if (req.method === 'PATCH') {
      if (url.searchParams.get('ifMetagenerationMatch') !== it.o.metageneration) return fail(412);
      Object.assign(it.o.metadata, JSON.parse(raw).metadata);
      it.o.metageneration = String(Number(it.o.metageneration) + 1);
      return reply(200, it.o);
    }
    if (url.searchParams.get('alt') === 'media') { res.writeHead(200, { 'Content-Length': it.bytes.length, 'x-goog-hash': `crc32c=${it.o.crc32c}` }); return res.end(it.bytes); }
    reply(200, it.o);
  });
  await new Promise((r) => fake.listen(0, '127.0.0.1', r));
  t.after(() => { fake.closeAllConnections(); fake.close(); });
  process.env.STORAGE_EMULATOR_HOST = `http://127.0.0.1:${fake.address().port}`;
  const { bucketStore } = await import('../server/store.mjs');
  const store = await bucketStore('b', { projectId: 'p', authClient: new PassThroughClient() });
  const bytes = Buffer.from([0, 255, 13, 10, 7]);
  await store.put('x', bytes, { label: 'L', size: 5, expires: 1000 });
  assert.deepEqual(await store.info('x'), { label: 'L', size: 5, expires: 1000, claim: undefined, claimedAt: undefined, tries: 0 });
  const all = await Promise.all(Array.from({ length: 20 }, (_, i) => store.claim('x', `n${i}`, 500)));
  assert.equal(all.filter(Boolean).length, 1);
  assert.deepEqual(all.find(Boolean).bytes, bytes);
  const winner = `n${all.findIndex(Boolean)}`;
  assert.deepEqual((await store.claim('x', winner, 600)).bytes, bytes);
  assert.equal((await store.info('x')).claim, winner);
  assert.equal(await store.sweep(600), 0);
  assert.equal(await store.sweep(500 + 300_001), 1);
  assert.equal(await store.info('x'), null);
  assert.equal(await store.claim('x', 'late', 700), null);
  // The total of a day is shared by all servers, and goes away by itself.
  const totals = await Promise.all([1, 2, 3].map((n) => store.addUp('7', n, 2000)));
  assert.equal(Math.max(...totals), 6);
  // Every time as a new object, or the bucket's own rule deletes the total of a month after a day.
  const before = objects.get('total-7').o.generation;
  assert.equal(await store.addUp('7', 4, 2000), 10);
  assert.notEqual(objects.get('total-7').o.generation, before);
  assert.equal(await store.sweep(2001), 1);
  await store.put('y', bytes, { label: 'L', size: 5, expires: 9000 });
  await store.claim('y', 'n', 800);
  await store.remove('y');
  assert.equal(objects.size, 0, 'nothing is left in the bucket after a pickup');
});
