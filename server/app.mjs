/* The web server: pages, and a small API that keeps encrypted items until they are picked up.

     POST /api/put    a browser stores what it encrypted itself
     POST /api/drop   the iPhone shortcut, which can't encrypt, hands over a photo or file; it is encrypted here
     POST /share      Android's share menu, only when the service worker isn't there yet to do this on the phone
     POST /api/info   is it still there? Looking never uses the pickup
     POST /api/take   the one pickup
     POST /api/done   delete it: the receiver has everything, or the sender takes it back
     POST /api/sweep  delete what is over */

import { createServer } from 'node:http';
import { isId, isToken, OVERHEAD } from '../public/shared/crypto.js';
import { pack } from '../public/shared/parcel.js';
import { MAX_BYTES, PROBLEMS, Refused } from '../public/shared/problems.js';
import { contentOfShare } from '../public/shared/share-form.js';
import { perMinute, roomFor } from './limits.mjs';
import { createPages, isPage } from './pages.mjs';
import { isDead } from './store.mjs';

const JSON_TYPE = 'application/json';
const BYTES_TYPE = 'application/octet-stream';

/* How much may pass through at the same time. Measured: an item that is only stored takes about 3 times its size in memory,
   one that is also checked and encrypted here about 6 times. So the second counts double, and all of it fits in 2 GB. */
const MAX_BUSY_BYTES = 400 * 1024 * 1024;
const PACKING = 2;

const FORM_ROOM = 64 * 1024; // what a form adds around the file in it

const SECURITY_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  // The two Tomtally addresses are for counting. The page only accepts the script it knows: see views/parts/counting.html.
  'Content-Security-Policy': "default-src 'self'; script-src 'self' https://tomtally.com/tomtally.js; connect-src 'self' https://tomtally.com/mark; img-src 'self' blob: data:; media-src blob:; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'",
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), payment=()',
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Cross-Origin-Resource-Policy': 'same-origin',
};

export function createApp({
  store, baseUrl, name = 'Share and gone', version, source, now = Date.now,
  ttlMs = 60 * 60 * 1000, maxBytes = MAX_BYTES, maxBusyBytes = MAX_BUSY_BYTES, sendsPerMinute = 30, looksPerMinute = 1200,
}) {
  const pages = createPages({ name, origin: baseUrl ?? '', version, source });
  const limit = perMinute(now);
  const withRoom = roomFor(maxBusyBytes);
  const origin = (req) => baseUrl || `http://${req.headers.host}`;

  /* ---------------------------------------------------------------- sending */

  /** Reads what is sent, within the limits for size, number and memory, and gives it to `work`. */
  function receive(req, max, work, weight = 1) {
    limit(req, 'send', sendsPerMinute);
    const length = Number(req.headers['content-length']);
    // Without a length it could be anything, so count the maximum.
    return withRoom(weight * (length >= 0 ? Math.min(length, max) : max), async () => work(await bodyOf(req, max)));
  }

  async function keep({ id, label, sealed }) {
    const expires = now() + ttlMs;
    await store.put(id, sealed, { label, size: sealed.length, expires });
    return expires;
  }

  /** For phones that can't encrypt by themselves. The token exists here only until the answer is sent. */
  async function packAndKeep(bytes, name) {
    const parcel = await pack(bytes, name);
    await keep(parcel);
    return `/s#${parcel.token}`;
  }

  /** Share menus open whatever address they get back: the QR page, or the page that explains what went wrong. */
  async function pageAfter(work) {
    try { return await work(); }
    catch (e) {
      if (!(e instanceof Refused) && e.code !== 'ECONNRESET') logError(e);
      return `/?problem=${e instanceof Refused ? e.status : 500}`;
    }
  }

  async function putSealed(req, res) {
    const { 'x-id': id, 'x-label': label } = req.headers;
    if (!isId(id) || !/^[\w-]{40,1200}$/.test(label ?? '')) throw new Refused(400);
    const expires = await receive(req, maxBytes + OVERHEAD, (body) => {
      if (body.length <= OVERHEAD) throw new Refused(400);
      return keep({ id, label, sealed: body });
    });
    json(res, { expires });
  }

  async function dropFromIphone(req, res) {
    const to = await pageAfter(() => receive(req, maxBytes, (body) => packAndKeep(body, nameFrom(req)), PACKING));
    send(res, 200, origin(req) + to, 'text/plain; charset=utf-8');
  }

  async function shareFromAndroid(req, res) {
    redirect(res, await pageAfter(() => receive(req, maxBytes + FORM_ROOM, async (body) => {
      const form = await new Response(body, { headers: { 'content-type': req.headers['content-type'] ?? '' } }).formData()
        .catch(() => { throw new Refused(400); });
      const { bytes, name } = await contentOfShare(form);
      return packAndKeep(bytes, name);
    }, PACKING)));
  }

  /* ------------------------------------------------------------- picking up */

  async function question(req) {
    limit(req, 'look', looksPerMinute); // far above what a full office behind one address needs; every look costs a read
    const body = await bodyOf(req, 4096);
    let data;
    try { data = JSON.parse(body.toString()); } catch { /* the check below says it */ }
    if (!isId(data?.id)) throw new Refused(404);
    return data;
  }

  async function info(req, res) {
    const { id } = await question(req);
    const item = await store.info(id);
    if (item?.claim) return json(res, { state: 'taken' });
    if (!item || isDead(item, now())) return json(res, { state: 'gone' });
    json(res, { state: 'ready', label: item.label, expires: item.expires, now: now() });
  }

  async function take(req, res) {
    const { id, nonce } = await question(req);
    if (!isToken(nonce)) throw new Refused(400, 'Reload the page and try again.');
    const waiting = await store.info(id);
    if (!waiting) throw new Refused(410);
    await withRoom(waiting.size, async () => {
      const got = await store.claim(id, nonce, now());
      if (!got) throw new Refused(410);
      send(res, 200, got.bytes, BYTES_TYPE);
      // Hold the room until the bytes have left, or the receiver has.
      if (!res.writableFinished && !res.destroyed) await new Promise((done) => res.once('close', done));
    });
  }

  async function done(req, res) {
    const { id } = await question(req);
    await store.remove(id);
    json(res, { ok: true });
  }

  /* Cloud Scheduler calls this. Anyone may: it only removes what is over already, and works at most twice a minute. */
  let lastSweep = -Infinity;
  async function sweep(req, res) {
    if (now() - lastSweep < 30_000) return json(res, { removed: 0 });
    lastSweep = now();
    json(res, { removed: await store.sweep(now()) });
  }

  /* --------------------------------------------------------------- answering */

  const ROUTES = {
    'POST /api/put': putSealed,
    'POST /api/drop': dropFromIphone,
    'POST /share': shareFromAndroid,
    'GET /share': (req, res) => redirect(res, '/'),
    'POST /api/info': info,
    'POST /api/take': take,
    'POST /api/done': done,
    'POST /api/sweep': sweep,
    'GET /version.json': (req, res) => json(res, { version: version ?? null, source: source ?? null, name, origin: baseUrl ?? '' }),
  };

  async function handle(req, res) {
    if (!URL.canParse(req.url, 'http://x')) throw new Refused(400, 'That address could not be read.');
    const { pathname, search } = new URL(req.url, 'http://x');
    const route = ROUTES[`${req.method} ${pathname}`];
    if (route) return route(req, res);
    if (req.method !== 'GET' && req.method !== 'HEAD') throw new Refused(404, 'Not found.');
    // One address for everyone: www and the old address lead to the main one. Browsers carry the part after # along.
    if (isPage(pathname) && baseUrl && req.headers.host !== new URL(baseUrl).host) return redirect(res, baseUrl + pathname + search);

    const page = await pages.get(pathname);
    if (page.download) res.setHeader('Content-Disposition', `attachment; filename="${page.download}"`);
    if (pathname === '/s' || pathname === '/p') res.setHeader('X-Robots-Tag', 'noindex');
    send(res, 200, page.content, page.type, page.cache);
  }

  async function explain(e, req, res) {
    if (req.destroyed && !req.complete) return res.destroy(); // the visitor hung up: nobody to answer, nothing wrong here
    if (!(e instanceof Refused)) logError(e);
    // Browsers only read an answer once their upload is through, so let the rest run past, unkept. Cloud Run stops it at 32 MB.
    if (!req.complete) req.resume();
    if (res.headersSent) return res.destroy();
    const { status, message } = e instanceof Refused ? e : { status: 500, message: PROBLEMS[500] };
    // Someone who mistypes an address sees a page, not a line of code.
    if (status === 404 && req.method === 'GET' && /text\/html/.test(req.headers.accept ?? '')) {
      const page = await pages.missing();
      return send(res, 404, page.content, page.type);
    }
    json(res, { error: message }, status);
  }

  const server = createServer(async (req, res) => {
    for (const [header, value] of Object.entries(SECURITY_HEADERS)) res.setHeader(header, value);
    if (baseUrl?.startsWith('https:')) res.setHeader('Strict-Transport-Security', 'max-age=31536000');
    try { await handle(req, res); }
    catch (e) { await explain(e, req, res); }
  });
  server.requestTimeout = 280_000; // a slow phone may take minutes for a large file; Cloud Run itself stops at 300 seconds
  server.headersTimeout = 20_000;
  return server;
}

/* ------------------------------------------------------------------ helpers */

async function bodyOf(req, max) {
  if (Number(req.headers['content-length']) > max) throw new Refused(413);
  const parts = [];
  let size = 0;
  for await (const part of req.iterator({ destroyOnReturn: false })) {
    size += part.length;
    if (size > max) throw new Refused(413);
    parts.push(part);
  }
  return Buffer.concat(parts);
}

/** The name travels in a header, percent-encoded, and not in the address: addresses end up in logs. */
function nameFrom(req) {
  const name = String(req.headers['x-name'] ?? '').slice(0, 2000);
  try { return decodeURIComponent(name); } catch { return name; }
}

function send(res, status, content, type, cache = 'no-store') {
  res.writeHead(status, { 'Content-Type': type, 'Content-Length': Buffer.byteLength(content), 'Cache-Control': cache });
  res.end(res.req.method === 'HEAD' ? undefined : content);
}
const json = (res, data, status = 200) => send(res, status, JSON.stringify(data), JSON_TYPE);

function redirect(res, to) {
  res.writeHead(303, { Location: to, 'Cache-Control': 'no-store' });
  res.end();
}

const logError = (e) => console.error(JSON.stringify({ severity: 'ERROR', message: String(e?.stack ?? e) }));
