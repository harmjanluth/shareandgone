import test from 'node:test';
import assert from 'node:assert/strict';
import { connect as connectHttp2 } from 'node:http2';
import { connect } from 'node:net';
import { newToken } from '../public/shared/crypto.js';
import { pack } from '../public/shared/parcel.js';
import { whoIs } from '../server/limits.mjs';
import { PNG, PROGRAM, start } from './helpers.mjs';

const status = async (answer) => (await answer).status;
/** Sends raw text over a socket, for requests that fetch refuses to make. */
const raw = (base, text) => new Promise((r) => { const s = connect(new URL(base).port, '127.0.0.1', () => { s.write(text); r(s); }); });

/* ---------------------------------------------------------- one pickup, then gone */

test('looking is free, one pickup, then gone', async (t) => {
  const { ask, look, receive, send, store, take } = await start(t);
  const token = await send('Hallo 👋');
  for (let i = 0; i < 5; i++) assert.equal((await look(token)).state, 'ready');
  assert.equal((await receive(token)).text, 'Hallo 👋');
  assert.equal(await status(take(token)), 410);
  await ask('/api/done', token);
  assert.equal(store.size(), 0);
  assert.equal((await look(token)).state, 'gone');
});

test('fifty people at once: exactly one gets it', async (t) => {
  const { send, take } = await start(t);
  const token = await send('secret');
  const all = await Promise.all(Array.from({ length: 50 }, () => status(take(token))));
  assert.equal(all.filter((s) => s === 200).length, 1);
  assert.equal(all.filter((s) => s === 410).length, 49);
});

test('a dropped connection can be retried by the same browser, for five minutes', async (t) => {
  const { clock, post, send, store, take } = await start(t);
  const token = await send('again'), nonce = newToken();
  assert.equal(await status(take(token, nonce)), 200);
  assert.equal(await status(take(token, nonce)), 200);
  clock.now += 301_000;
  assert.equal(await status(take(token, nonce)), 410);
  await post('/api/sweep');
  assert.equal(store.size(), 0);
});

test('unclaimed content expires after an hour and is swept', async (t) => {
  const { clock, look, post, send, store, take } = await start(t);
  const token = await send('late');
  clock.now += 3_600_001;
  assert.equal((await look(token)).state, 'gone');
  assert.equal(await status(take(token)), 410);
  assert.equal((await (await post('/api/sweep')).json()).removed, 1);
  assert.equal(store.size(), 0);
});

test('taking it back removes it at once', async (t) => {
  const { ask, send, store, take } = await start(t);
  const token = await send('oops');
  await ask('/api/done', token);
  assert.equal(store.size(), 0);
  assert.equal(await status(take(token)), 410);
});

test('nobody can replace what is waiting', async (t) => {
  const { put, receive } = await start(t);
  const first = await pack(Buffer.from('first')), second = await pack(Buffer.from('second'));
  await put(first);
  await put({ ...second, id: first.id });
  assert.equal((await receive(first.token)).text, 'first');
});

/* ------------------------------------------------- phones that can't encrypt themselves */

test('the iPhone shortcut gets a plain address back, and the file keeps its name', async (t) => {
  const { post, receive } = await start(t, { baseUrl: 'https://example.test' });
  const to = await (await post('/api/drop', PNG, { 'x-name': encodeURIComponent('Zomer €.png') })).text();
  assert.match(to, /^https:\/\/example\.test\/s#[\w-]{22}$/);
  const got = await receive(to.split('#')[1]);
  assert.deepEqual([got.label.kind, got.name, got.label.size], ['image', 'Zomer €.png', PNG.length]);
  assert.deepEqual(Buffer.from(got.bytes), PNG);
});

test('Android share without a service worker: text, link and image arrive', async (t) => {
  const { post, receive } = await start(t);
  const share = async (fields) => {
    const form = new FormData();
    for (const [k, v] of Object.entries(fields)) form.append(k, v, ...(v instanceof Blob ? ['a.png'] : []));
    const res = await post('/share', form);
    assert.equal(res.status, 303);
    return res.headers.get('location');
  };
  const arrives = async (fields) => receive((await share(fields)).split('#')[1]);
  const file = new Blob([PNG], { type: 'image/png' });

  assert.equal((await arrives({ title: 'T', text: 'Look', url: 'https://a.nl/' })).text, 'https://a.nl/');
  assert.equal((await arrives({ title: 'T', text: 'https://a.nl/b?c=d#e' })).text, 'https://a.nl/b?c=d#e');
  // Browsers may add a picture of the page: the link is what was shared.
  assert.equal((await arrives({ title: 'T', text: 'https://a.nl/', file })).text, 'https://a.nl/');
  assert.equal((await arrives({ title: 'T', text: 'See https://a.nl/ for more' })).text, 'See https://a.nl/ for more');
  assert.equal((await arrives({ text: '', file })).name, 'a.png');
  assert.equal(await share({ title: '', text: '' }), '/?problem=400');
});

test('when sending from a share menu fails, the phone lands on a page that says why', async (t) => {
  const { base, post } = await start(t);
  assert.match(await (await post('/api/drop', PROGRAM)).text(), /\/\?problem=415$/);
  assert.match(await (await post('/api/drop', '  \n ')).text(), /\/\?problem=400$/);
  const res = await fetch(base + '/nope', { headers: { accept: 'text/html' } });
  assert.equal(res.status, 404);
  assert.match(await res.text(), /This page doesn’t exist/);
});

/* ------------------------------------------------------------- limits and bad input */

test('refuses too much, too often, and what is no parcel', async (t) => {
  const { ask, post, put, take } = await start(t, { maxBytes: 1024 * 1024, sendsPerMinute: 5 });
  const parcel = await pack(Buffer.from('x'));
  assert.equal(await status(put({ ...parcel, id: '../../x' })), 400);
  assert.equal(await status(put({ ...parcel, label: 'x' })), 400);
  assert.equal(await status(put({ ...parcel, sealed: Buffer.alloc(1024 * 1024 + 29) })), 413);
  // Without a length up front, and far over the limit: still a readable answer.
  let left = 80;
  const stream = new ReadableStream({ pull(c) { c.enqueue(new Uint8Array(65536)); if (!--left) c.close(); } });
  assert.equal(await status(fetch((await post('/api/sweep')).url.replace('sweep', 'put'), { method: 'POST', body: stream, duplex: 'half', headers: { 'x-id': parcel.id, 'x-label': parcel.label } })), 413);
  assert.equal(await status(put({ ...parcel, sealed: Buffer.alloc(3) })), 400);
  assert.equal(await status(put(parcel)), 200);
  assert.equal(await status(put(parcel)), 200);
  assert.equal(await status(put(parcel)), 429);
  assert.equal(await status(post('/api/take', JSON.stringify({ id: '../../x', nonce: 'a' }))), 404);
  assert.equal(await status(post('/api/info', 'garbage')), 404);
  assert.equal(await status(take(parcel.token, 'a')), 400);
  assert.equal(await status(ask('/api/nope', parcel.token)), 404);
});

test('looking has a limit too, separate from sending', async (t) => {
  const { ask, put, send } = await start(t, { looksPerMinute: 3 });
  const token = await send('x');
  for (let i = 0; i < 3; i++) assert.equal(await status(ask('/api/info', token)), 200);
  assert.equal(await status(ask('/api/info', token)), 429);
  assert.equal(await status(put(await pack(Buffer.from('y')))), 200);
});

test('too much at once is refused, and there is room again afterwards', async (t) => {
  const { base, put, receive, send } = await start(t, { maxBytes: 1024 * 1024, maxBusyBytes: 2 * 1024 * 1024, sendsPerMinute: 1000 });
  // An upload that is encrypted here counts double, so one that stalls half way fills the room exactly.
  const stalled = await raw(base, 'POST /api/drop HTTP/1.1\r\nHost: x\r\nContent-Length: 1048576\r\n\r\nabc');
  await new Promise((r) => setTimeout(r, 50));
  assert.equal(await status(put(await pack(Buffer.alloc(1000 * 1000, 65)))), 503);
  // Whoever leaves half way doesn't keep a place occupied.
  stalled.destroy();
  await new Promise((r) => setTimeout(r, 50));
  assert.equal((await receive(await send('still works'))).text, 'still works');
});

test('visitors are counted by network, also on IPv6', () => {
  assert.equal(whoIs('::ffff:1.2.3.4'), '1.2.3.4');
  assert.equal(whoIs('2a02:0a44:1:2:aaaa:1:2:3'), whoIs('2A02:a44:1:2::9'));
  assert.notEqual(whoIs('2a02:a44:1:3::9'), whoIs('2a02:a44:1:2::9'));
});

test('broken requests give an answer, and the server stays up', async (t) => {
  const { base, post } = await start(t);
  const socket = await raw(base, 'GET http://[ HTTP/1.1\r\nHost: x\r\nConnection: close\r\n\r\n');
  assert.match(String(await new Promise((r) => socket.on('data', r))), /^HTTP\/1\.1 400/);

  const form = (body, type = 'multipart/form-data; boundary=x') => post('/share', body, { 'content-type': type });
  assert.equal((await form('nonsense')).headers.get('location'), '/?problem=400');
  assert.equal(await status(form('x', 'multipart/form-data')), 303);
  assert.equal(await status(post('/api/drop', 'x', { 'x-name': '%E0%A4%A' })), 200);
  const from = performance.now();
  await form('--x\r\nContent-Disposition: form-data; name="a"\r\n\r\nb\r\n'.repeat(100_000) + '--x--\r\n');
  assert.ok(performance.now() - from < 5000);
  assert.equal(await status(fetch(base + '/')), 200);
});

test('a dropped connection can be retried a few times, not endlessly', async (t) => {
  const { send, take } = await start(t);
  const token = await send('again'), nonce = newToken(), answers = [];
  for (let i = 0; i < 10; i++) answers.push(await status(take(token, nonce)));
  assert.deepEqual(answers, [...Array(8).fill(200), 410, 410]);
});

test('one visitor can’t fill the hour, and everyone together can’t fill more than the day', async (t) => {
  const large = Buffer.alloc(1.5 * 1024 * 1024, 65);
  const one = await start(t, { bytesPerHour: 4 * 1024 * 1024 });
  const put = async (site) => status(site.put(await pack(large)));
  assert.deepEqual([await put(one), await put(one), await put(one)], [200, 200, 429]);
  one.clock.now += 60 * 60_000;
  assert.equal(await put(one), 200);

  const all = await start(t, { bytesPerDay: 4 * 1024 * 1024 });
  assert.deepEqual([await put(all), await put(all), await put(all)], [200, 200, 507]);
  assert.match(await (await all.post('/api/drop', large)).text(), /problem=507$/);
  assert.equal(await status(all.put(await pack(Buffer.from('small')))), 200);
  all.clock.now += 24 * 60 * 60_000;
  assert.equal(await put(all), 200);
});

test('over HTTP/2, as on Cloud Run, everything works the same', async (t) => {
  const { base } = await start(t, { http2: true, baseUrl: 'https://main.example', maxBusyBytes: 2 * 1024 * 1024, maxBytes: 1024 * 1024 });
  const client = connectHttp2(base);
  t.after(() => client.destroy());
  const call = (method, path, body, headers) => new Promise((ok, no) => {
    const request = client.request({ ':method': method, ':path': path, ':authority': 'main.example', ...headers });
    const parts = [];
    let head;
    request.on('response', (h) => { head = h; }).on('data', (p) => parts.push(p)).on('error', no);
    request.on('end', () => ok({ status: head[':status'], headers: head, body: Buffer.concat(parts) }));
    request.end(body);
  });
  const parcel = await pack(Buffer.alloc(900_000, 65)), nonce = newToken();
  assert.equal((await call('POST', '/api/put', parcel.sealed, { 'x-id': parcel.id, 'x-label': parcel.label })).status, 200);
  const got = await call('POST', '/api/take', JSON.stringify({ id: parcel.id, nonce }));
  assert.deepEqual(got.body, Buffer.from(parcel.sealed));
  assert.equal(Number(got.headers['content-length']), parcel.sealed.length);
  assert.match(String((await call('POST', '/api/drop', PNG)).body), /^https:\/\/main\.example\/s#/);
  assert.match(String((await call('POST', '/api/drop', Buffer.alloc(1024 * 1024 + 1, 65))).body), /problem=413$/);
  assert.equal((await call('GET', '/')).status, 200);
  assert.equal((await call('GET', '/', undefined, { ':authority': 'www.main.example' })).headers.location, 'https://main.example/');

  // Whoever leaves half way doesn't keep a place occupied.
  for (let i = 0; i < 3; i++) {
    const stalled = client.request({ ':method': 'POST', ':path': '/api/drop', 'content-length': 1024 * 1024 });
    stalled.on('error', () => {});
    stalled.write('abc');
    await new Promise((r) => { setTimeout(r, 50); });
    if (!i) assert.equal((await call('POST', '/api/put', parcel.sealed, { 'x-id': parcel.id, 'x-label': parcel.label })).status, 503);
    stalled.destroy();
    await new Promise((r) => { setTimeout(r, 50); });
  }
  assert.match(String((await call('POST', '/api/drop', PNG)).body), /\/s#/);
});

test('the money for a month: large files stop first, then sending, and pickups go on', async (t) => {
  const large = Buffer.alloc(3 * 1024 * 1024, 65); // costs about 0.0004 dollar
  const { put, send, take, post, clock, base } = await start(t, { stops: { large: 0.0005, send: 0.0009, all: 0.0012 } });
  const drop = async (body) => (await post('/api/drop', body)).text();
  const first = await pack(large);
  assert.deepEqual([await status(put(first)), await status(put(await pack(large)))], [200, 200]);
  assert.equal(await status(put(await pack(large))), 509);
  assert.match(await drop(large), /problem=509$/);
  const small = await send('small still works');
  let sent = 0;
  while (/\/s#/.test(await drop('x'))) sent++;
  assert.ok(sent > 0 && sent < 20, `${sent} small ones`);
  assert.equal(await status(take(small)), 200);
  for (let i = 0; i < 500 && await status(fetch(base)) === 200; i++);
  assert.match(await (await fetch(base)).text(), /^This site has used up its budget/);
  const picked = await take(first.token);
  assert.equal(picked.status, 200, 'what was accepted can be picked up');
  await picked.arrayBuffer();
  await new Promise((r) => { setTimeout(r, 50); }); // or this answer seems to take a month
  clock.now = Date.UTC(new Date(clock.now).getUTCFullYear(), new Date(clock.now).getUTCMonth() + 1, 1, 1);
  assert.equal(await status(put(await pack(large))), 200, 'a new month');
});
