/* The web server: pages, and a small API that keeps encrypted items until they are picked up.

     POST /api/put    a browser stores what it encrypted itself
     POST /api/drop   the iPhone shortcut, which can't encrypt, hands over a photo or file; it is encrypted here
     POST /share      Android's share menu, only when the service worker isn't there yet to do this on the phone
     POST /api/info   is it still there? Looking never uses the pickup
     POST /api/take   the one pickup
     POST /api/done   delete it: the receiver has everything, or the sender takes it back
     POST /api/sweep  delete what is over */

import { createServer } from 'node:http';
import { createServer as createHttp2Server } from 'node:http2';
import { isId, isToken, OVERHEAD } from '../public/shared/crypto.js';
import { pack } from '../public/shared/parcel.js';
import { MAX_BYTES, PROBLEMS, Refused } from '../public/shared/problems.js';
import { contentOfShare } from '../public/shared/share-form.js';
import { createBudget } from './budget.mjs';
import { counter, roomFor } from './limits.mjs';
import { createPages, isPage } from './pages.mjs';
import { isDead } from './store.mjs';

const JSON_TYPE = 'application/json';
const BYTES_TYPE = 'application/octet-stream';

/* How much may pass through at the same time. Measured: an item that is only stored takes about 3 times its size in memory,
   one that is also checked and encrypted here about 6 times. So the second counts double, and all of it fits in 4 GB. */
const MAX_BUSY_BYTES = 850 * 1024 * 1024;
const PACKING = 2;

/* These keep one visitor from using up what is there for everyone, and one day from using up the month (see budget.mjs).
   Small items don't count for the day. */
const GB = 1024 ** 3;
const DAY = 24 * 60 * 60 * 1000;
const SMALL = 1024 * 1024;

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
  bytesPerHour = GB, bytesPerDay = 10 * GB, stops, http2 = false,
}) {
  const pages = createPages({ name, origin: baseUrl ?? '', version, source });
  const limit = counter(now, 60_000);
  const limitPerHour = counter(now, 60 * 60_000);
  const budget = createBudget({ store, now, stops });
  const withRoom = roomFor(maxBusyBytes);
  const origin = (req) => baseUrl || `http://${hostOf(req)}`;

  /* ---------------------------------------------------------------- sending */

  /** Reads what is sent, within the limits for size, number and memory, and gives it to `work`. */
  async function receive(req, max, work, weight = 1) {
    limit(req, 'send', sendsPerMinute);
    const length = Number(req.headers['content-length']);
    await budget.settle();
    budget.check(length <= SMALL ? 'send' : 'large'); // before it all comes in
    // Without a length it could be anything, so count the maximum.
    return withRoom(weight * (length >= 0 ? Math.min(length, max) : max), async () => {
      const body = await bodyOf(req, max);
      limitPerHour(req, 'bytes', bytesPerHour, body.length);
      return work(body);
    });
  }

  async function keep({ id, label, sealed }) {
    const expires = now() + ttlMs;
    if (sealed.length > SMALL) {
      const day = Math.floor(now() / DAY);
      if (await store.addUp(`bytes-${day}`, sealed.length, (day + 1) * DAY) > bytesPerDay) throw new Refused(507);
    }
    budget.item(sealed.length);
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
    // The first time was paid for when it was sent.
    if (waiting.claim === nonce) { budget.check('all'); budget.item(waiting.size); }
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
    await budget.settle().catch(logError); // does nothing most of the time, and a page doesn't have to fail for it
    if (pathname !== '/api/take' && pathname !== '/api/sweep') budget.check('all');
    const route = ROUTES[`${req.method} ${pathname}`];
    if (route) return route(req, res);
    if (req.method !== 'GET' && req.method !== 'HEAD') throw new Refused(404, 'Not found.');
    // One address for everyone: www and the old address lead to the main one. Browsers carry the part after # along.
    if (isPage(pathname) && baseUrl && hostOf(req) !== new URL(baseUrl).host) return redirect(res, baseUrl + pathname + search);

    const page = await pages.get(pathname);
    if (page.download) res.setHeader('Content-Disposition', `attachment; filename="${page.download}"`);
    if (pathname === '/s' || pathname === '/p') res.setHeader('X-Robots-Tag', 'noindex');
    send(res, 200, page.content, page.type, page.cache);
  }

  async function explain(e, req, res) {
    if (req.destroyed && !req.complete) return hangUp(res); // the visitor hung up: nobody to answer, nothing wrong here
    if (!(e instanceof Refused)) logError(e);
    // Browsers only read an answer once their upload is through, so let the rest run past, unkept. But not forever.
    if (!req.complete) {
      let left = 2 * maxBytes;
      req.on('data', (part) => { left -= part.length; if (left < 0) hangUp(res); });
      req.resume();
    }
    if (res.headersSent) return hangUp(res);
    const { status, message } = e instanceof Refused ? e : { status: 500, message: PROBLEMS[500] };
    // Someone who mistypes an address sees a page, not a line of code.
    if (status === 404 && req.method === 'GET' && /text\/html/.test(req.headers.accept ?? '')) {
      const page = await pages.missing();
      return send(res, 404, page.content, page.type);
    }
    if (status === 509 && req.method === 'GET') return send(res, 509, message, 'text/plain; charset=utf-8'); // instead of a page, which costs more
    json(res, { error: message }, status);
  }

  async function answer(req, res) {
    const over = budget.request();
    res.once('close', () => {
      over();
      if (req.url !== '/api/take') budget.traffic(Number(res.getHeader('Content-Length')) || 0); // items are counted when sent
    });
    for (const [header, value] of Object.entries(SECURITY_HEADERS)) res.setHeader(header, value);
    if (baseUrl?.startsWith('https:')) res.setHeader('Strict-Transport-Security', 'max-age=31536000');
    try { await handle(req, res); }
    catch (e) { await explain(e, req, res); }
  }

  /* Over HTTP/1 Cloud Run takes no more than 32 MB at once, over HTTP/2 there is no such limit. Google's front end then speaks
     HTTP/2 with this server, whatever the visitor uses. Browsers can't do that without https, so locally it stays HTTP/1. */
  if (http2) {
    const server = createHttp2Server({ settings: { initialWindowSize: 1024 * 1024 }, maxSessionMemory: 1024 }, answer); // the last in MB, for all visitors on one connection
    server.on('session', (session) => session.setLocalWindowSize(16 * 1024 * 1024)); // or large uploads wait for permission all the time
    return server;
  }
  const server = createServer(answer);
  server.requestTimeout = 880_000; // a slow phone may take minutes for a large file; Cloud Run itself stops at 900 seconds
  server.headersTimeout = 20_000;
  return server;
}

/* ------------------------------------------------------------------ helpers */

const hostOf = (req) => req.headers.host ?? req.authority; // the second is its name in HTTP/2

/** Ends the connection, or in HTTP/2 only this one request on it. */
const hangUp = (res) => (res.stream ?? res).destroy();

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
