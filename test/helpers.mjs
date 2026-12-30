/* Shared by the tests: a server on a free port, and what a browser does with it. */

import { createApp } from '../server/app.mjs';
import { memoryStore } from '../server/store.mjs';
import { idOf, newToken } from '../public/shared/crypto.js';
import { pack, readLabel, unpack } from '../public/shared/parcel.js';

export const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==', 'base64');
export const PROGRAM = Buffer.from('MZ\x90\0\x03\xff', 'latin1');

export async function start(t, options = {}) {
  const clock = { now: 1_800_000_000_000 };
  const store = memoryStore();
  const app = createApp({ store, now: () => clock.now, ...options });
  await new Promise((r) => app.listen(0, '127.0.0.1', r));
  t.after(() => app.close());
  const base = `http://127.0.0.1:${app.address().port}`;

  const post = (path, body, headers) => fetch(base + path, { method: 'POST', body, headers, redirect: 'manual' });
  const ask = async (path, token, more) => post(path, JSON.stringify({ id: await idOf(token), ...more }));
  const put = ({ id, label, sealed }) => post('/api/put', sealed, { 'x-id': id, 'x-label': label });
  /** Sends like the website does. */
  const send = async (content, name) => { const parcel = await pack(Buffer.from(content), name); await put(parcel); return parcel.token; };
  const look = async (token) => (await ask('/api/info', token)).json();
  const take = (token, nonce = newToken()) => ask('/api/take', token, { nonce });
  /** Picks up like the website does. */
  const receive = async (token) => {
    const label = await readLabel(token, (await look(token)).label);
    const got = await unpack(token, new Uint8Array(await (await take(token)).arrayBuffer()), label);
    return { ...got, label, text: Buffer.from(got.bytes).toString() };
  };
  return { base, store, clock, post, ask, put, send, look, take, receive };
}
