import test from 'node:test';
import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import { EXTENSIONS } from '../public/shared/kinds/types.js';
import { buildShortcut } from '../scripts/build-shortcut.mjs';
import { createPages } from '../server/pages.mjs';
import { start } from './helpers.mjs';

const read = (path) => readFile(new URL(`../${path}`, import.meta.url), 'utf8');

test('everything loads, no template is left open, nothing outside public is served', async (t) => {
  const { base } = await start(t);
  const get = (path) => fetch(base + path);
  for (const path of await createPages({ name: 'x', origin: '' }).paths()) {
    const res = await get(path);
    assert.equal(res.status, 200, path);
    if (/html|manifest|xml/.test(res.headers.get('content-type'))) assert.doesNotMatch(await res.text(), /\{\{/, path);
  }
  for (const path of ['/server/app.mjs', '/..%2fpackage.json', '/%2e%2e/package.json', '/views/home.html', '/index.htm']) assert.equal((await get(path)).status, 404, path);
});

test('pages on another address lead to the main one, the rest keeps working there', async (t) => {
  const { base, look, send } = await start(t, { baseUrl: 'https://main.example' });
  for (const path of ['/', '/p']) {
    const res = await fetch(base + path, { redirect: 'manual' });
    assert.equal(res.status, 303);
    assert.equal(res.headers.get('location'), 'https://main.example' + path);
  }
  assert.equal((await look(await send('x'))).state, 'ready');
});

test('search engines get full addresses, and only the homepage', async (t) => {
  const { base } = await start(t, { baseUrl: 'https://main.example' });
  assert.match(await (await fetch(base + '/robots.txt')).text(), /Sitemap: https:\/\/main\.example\/sitemap\.xml/);
  assert.match(await (await fetch(base + '/sitemap.xml')).text(), /<loc>https:\/\/main\.example\/<\/loc>/);
});

test('the homepage explains how to set it up on both phones', async (t) => {
  const { base } = await start(t);
  const page = await (await fetch(base + '/')).text();
  for (const part of ['Quick start for iPhone', 'Quick start for Android', 'href="#phones"', 'href="/send.shortcut"']) assert.ok(page.includes(part), part);
});

test('the file picker and the Android share menu accept the same list', async (t) => {
  const { base } = await start(t);
  const page = await (await fetch(base + '/')).text();
  const manifest = await (await fetch(base + '/site.webmanifest')).json();
  const accepts = manifest.share_target.params.files[0].accept;
  for (const ext of EXTENSIONS) assert.ok(page.includes(ext) && accepts.includes(ext), ext);
});

test('the site tells which version it is, only when it knows', async (t) => {
  const source = 'https://github.com/a/b', version = 'abcdef1234567890';
  const known = await start(t, { version, source }), unknown = await start(t);
  assert.deepEqual(await (await fetch(known.base + '/version.json')).json(), { version, source, name: 'Share and gone', origin: '' });
  assert.ok((await (await fetch(known.base + '/')).text()).includes(`${source}/commit/${version}">Version abcdef1</a>`));
  assert.ok(!(await (await fetch(unknown.base + '/')).text()).includes('Version'));
});

test('the iPhone shortcut never makes a picture of a link or a text, and never uploads a link', () => {
  const { WFWorkflowActions: steps, WFWorkflowInputContentItemClasses: order } = buildShortcut('https://x.example', 'X');
  const names = steps.map((s) => s.WFWorkflowActionIdentifier.replace('is.workflow.actions.', ''));
  assert.ok(!names.includes('detect.images')); // draws text, and fetches the pictures of a page
  assert.equal(order[0], 'WFURLContentItem'); // a link with a preview picture is a link
  assert.ok(order.indexOf('WFStringContentItem') < order.indexOf('WFImageContentItem'));
  assert.ok(names.indexOf('openurl') < names.indexOf('downloadurl'));
  assert.ok(JSON.stringify(steps).includes('https://x.example/#send='));
});

test('the iPhone shortcut never opens an answer that is no address, and says when something is too big', () => {
  const { WFWorkflowActions: steps } = buildShortcut('https://x.example', 'X');
  const names = steps.map((s) => s.WFWorkflowActionIdentifier.replace('is.workflow.actions.', ''));
  names.forEach((name, i) => { if (name === 'downloadurl') assert.deepEqual(names.slice(i + 1, i + 8), ['text.match', 'conditional', 'openurl', 'exit', 'conditional', 'openurl', 'exit']); });
  for (const problem of [413, 502]) assert.ok(JSON.stringify(steps).includes(`https://x.example/?problem=${problem}`));
  const tooBig = new RegExp(steps.map((s) => s.WFWorkflowActionParameters.WFMatchTextPattern).find((p) => p?.includes('M[Bo]')), 'i');
  for (const size of ['105 MB', '145,3 MB', '220.5 Mo', '1,2 GB', '1 GB']) assert.match(size, tooBig);
  for (const size of ['104,9 MB', '99 MB', '3 MB', '940 KB', '3,45 MB', '']) assert.doesNotMatch(size, tooBig);
});

test('borrowed code is exactly what its makers published', async () => {
  assert.equal(await read('public/vendor/fflate.js'), await read('node_modules/fflate/esm/browser.js'));
  assert.equal(await read('public/vendor/qrcode.js'), await read('node_modules/qrcode-generator/dist/qrcode.mjs'));
});

test('the one script from elsewhere is pinned, and may only be loaded and only send to its own address', async (t) => {
  const { base } = await start(t);
  for (const path of ['/', '/s', '/p']) {
    const res = await fetch(base + path), page = await res.text();
    const outside = page.match(/<script[^>]+src="https?:[^>]+>/g);
    assert.equal(outside.length, 1, path);
    assert.match(outside[0], /integrity="sha384-[\w+/]{64}" crossorigin="anonymous"/);
    assert.match(res.headers.get('content-security-policy'), /script-src 'self' https:\/\/tomtally\.com\/tomtally\.js; connect-src 'self' https:\/\/tomtally\.com\/mark;/);
  }
  // Only visits, sent and picked up are counted.
  const code = await Promise.all([...(await readdir(new URL('../public', import.meta.url))).filter((f) => f.endsWith('.js')).map((f) => `public/${f}`), ...['home', 'sent', 'pickup'].map((v) => `views/${v}.html`)].map(read));
  assert.deepEqual(code.join('').match(/\bcount\('[^)]*\)|data-tally/g), ["count('item_picked_up')", "count('item_sent')"]);
  assert.match(await read('views/parts/counting.html'), /data-pageviews data-live="false" integrity/);
  // The address of a page that doesn't exist can be a broken pickup link, so nothing is counted there.
  assert.doesNotMatch(await (await fetch(base + '/p%23token')).text(), /tomtally/);
});
