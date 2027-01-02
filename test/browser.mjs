/* The whole road in a real Chrome.
     npm run test:browser               starts its own local server
     npm run test:browser -- https://…  checks a live site */

import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { zipSync } from 'fflate';
import { chromium } from 'playwright-core';
import { idOf, newToken, seal, toBase64Url } from '../public/shared/crypto.js';
import { MAX_BYTES } from '../public/shared/problems.js';
import { createApp } from '../server/app.mjs';
import { memoryStore } from '../server/store.mjs';

let base = process.argv[2]?.replace(/\/$/, ''), app;
if (!base) {
  app = createApp({ store: memoryStore() });
  app.listen(0, '127.0.0.1');
  await once(app, 'listening');
  base = `http://localhost:${app.address().port}`;
}
const browser = await chromium.launch({ channel: 'chrome' });
const errors = [];
async function person(options) {
  const context = await browser.newContext({ permissions: ['clipboard-read', 'clipboard-write'], ...options });
  await context.addInitScript(() => Object.defineProperty(navigator, 'globalPrivacyControl', { value: true })); // tests aren't visitors
  const page = await context.newPage();
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error' && !/status of 4|ERR_|Failed to fetch/.test(m.text())) errors.push(m.text()); });
  return page;
}
const phone = { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true };
const titled = (page, text) => page.waitForFunction((t) => document.querySelector('#title')?.textContent === t, text, { timeout: 20_000 });
const pickup = (page) => page.url().replace('/s#', '/p#');
const sendText = async (page, text) => { await page.goto(base); await page.fill('#text', text); await page.click('button[type=submit]'); await page.waitForURL(/\/s#/); await page.waitForSelector('#ready:not([hidden])'); return pickup(page); };
const sendFile = async (page, name, buffer) => { await page.goto(base); await page.setInputFiles('#file', { name, mimeType: '', buffer }); };
/** Sends a file and opens the link on the phone. */
const arrives = async (name, buffer, head) => { await sendFile(sender, name, buffer); await sender.waitForURL(/\/s#/); await receiver.goto('about:blank'); await receiver.goto(pickup(sender)); await titled(receiver, head); };
/** What is saved after a tap on this button. */
const saved = async (button) => {
  const [got] = await Promise.all([receiver.waitForEvent('download'), receiver.click(button)]);
  const parts = []; for await (const part of await got.createReadStream()) parts.push(part);
  return { name: got.suggestedFilename(), bytes: Buffer.concat(parts) };
};
const picture = async (type, width, height) => {
  const url = await sender.evaluate(([t, w, h]) => { const c = Object.assign(document.createElement('canvas'), { width: w, height: h }); c.getContext('2d').fillRect(0, 0, w, h); return c.toDataURL(t); }, [type, width, height]);
  return Buffer.from(url.split(',')[1], 'base64');
};
/** A short film, recorded in the browser itself. */
const video = async () => Buffer.from(await sender.evaluate(async () => {
  const canvas = Object.assign(document.createElement('canvas'), { width: 64, height: 48 }), pen = canvas.getContext('2d');
  const recorder = new MediaRecorder(canvas.captureStream(20), { mimeType: 'video/webm' }), parts = [];
  recorder.ondataavailable = (e) => parts.push(e.data);
  recorder.start();
  for (let i = 0; i < 10; i++) { pen.fillRect(i, i, 9, 9); await new Promise((r) => { setTimeout(r, 50); }); }
  await new Promise((r) => { recorder.onstop = r; recorder.stop(); });
  return [...new Uint8Array(await new Blob(parts).arrayBuffer())];
}));
const step = async (name, work) => { await work(); console.log('✔', name); };

const sender = await person(), receiver = await person(phone), late = await person(phone);
try {
  await step('text arrives on the clipboard, once', async () => {
    const link = await sendText(sender, 'Hoi 👋 <b>x</b>');
    await receiver.goto(link); await late.goto(link);
    await titled(receiver, 'Some text for you'); await titled(late, 'Some text for you');
    await receiver.click('#copy'); await titled(receiver, 'Copied');
    assert.equal(await receiver.evaluate(() => navigator.clipboard.readText()), 'Hoi 👋 <b>x</b>');
    await late.click('#copy'); await titled(late, 'Already gone');
    await titled(sender, 'Picked up. Gone.');
  });
  await step('a pdf is downloaded unchanged, under its own name', async () => {
    const pdf = Buffer.from('%PDF-1.7\nhello\n%%EOF');
    await sendFile(sender, 'Offerte €50.pdf', pdf); await sender.waitForURL(/\/s#/);
    await receiver.goto('about:blank'); await receiver.goto(pickup(sender)); await titled(receiver, 'A file for you');
    const [got] = await Promise.all([receiver.waitForEvent('download'), receiver.click('#copy')]);
    assert.equal(got.suggestedFilename(), 'Offerte €50.pdf');
    const parts = []; for await (const p of await got.createReadStream()) parts.push(p);
    assert.deepEqual(Buffer.concat(parts), pdf);
  });
  await step('a zip and an app are saved as they were sent, with a warning first', async () => {
    const zip = (names) => Buffer.from(zipSync(Object.fromEntries(names.map((n) => [n, Buffer.from('x')]))));
    for (const [name, files, care] of [['foto’s.zip', ['a.txt'], /inside a zip file/], ['app.apk', ['AndroidManifest.xml', 'classes.dex'], /Android app/]]) {
      const bytes = zip(files);
      await arrives(name, bytes, 'A file for you');
      assert.match(await receiver.textContent('#lead'), care);
      if (process.env.SHOTS) await receiver.screenshot({ path: join(process.env.SHOTS, `${name.slice(-3)}.png`) });
      assert.deepEqual(await saved('#copy'), { name, bytes });
    }
  });
  await step('a picture is shown whole and on one screen, copied, and saved as it was sent', async () => {
    const photo = await picture('image/webp', 600, 1200);
    await arrives('Zomer.webp', photo, 'An image for you');
    await receiver.click('#copy'); await titled(receiver, 'Copied');
    const seen = await receiver.locator('#got img').boundingBox();
    assert.ok(Math.abs(seen.width / seen.height - 0.5) < 0.01, 'not cut or stretched');
    assert.ok(seen.y + seen.height <= phone.viewport.height, 'not below the edge of the screen');
    assert.deepEqual(await receiver.evaluate(async () => (await navigator.clipboard.read())[0].types), ['image/png']);
    assert.deepEqual(await saved('#save'), { name: 'Zomer.webp', bytes: photo });
  });
  await step('a gif is saved, because a copy would not move', async () => {
    const gif = Buffer.from('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7', 'base64');
    await arrives('dans.gif', gif, 'An image for you');
    assert.deepEqual(await saved('#copy'), { name: 'dans.gif', bytes: gif });
    await receiver.waitForSelector('#got img');
    assert.ok(await receiver.isHidden('#copy-image'));
  });
  await step('a video plays on the page and is saved as it was sent', async () => {
    const film = await video();
    await arrives('feest.webm', film, 'A video for you');
    assert.deepEqual(await saved('#copy'), { name: 'feest.webm', bytes: film });
    await receiver.waitForFunction(() => document.querySelector('#got video')?.videoWidth === 64);
    assert.ok(await receiver.isVisible('#got video'));
    // One that this browser can't play is only saved.
    await arrives('kapot.mov', Buffer.from('\0\0\0\x14ftypqt  \0\0\0\0qt  ', 'latin1'), 'A video for you');
    assert.equal((await saved('#copy')).name, 'kapot.mov');
    await receiver.waitForSelector('#got', { state: 'hidden' });
  });
  await step('a link can be opened, a text file keeps its name', async () => {
    const link = await sendText(sender, 'https://example.com/a?b=c');
    await receiver.goto('about:blank'); await receiver.goto(link); await titled(receiver, 'Some text for you'); await receiver.click('#copy'); await titled(receiver, 'Copied');
    assert.equal(await receiver.getAttribute('#open', 'href'), 'https://example.com/a?b=c');
    assert.ok(await receiver.isVisible('#open') && await receiver.isHidden('#save'));
    await arrives('notes.md', Buffer.from('# Hi'), 'Some text for you');
    await receiver.click('#copy'); await titled(receiver, 'Copied');
    assert.ok(await receiver.isHidden('#open'));
    assert.deepEqual(await saved('#save'), { name: 'notes.md', bytes: Buffer.from('# Hi') });
  });
  await step('on an iPhone a calendar file goes to Calendar on the second tap', async () => {
    const iphone = await person({ ...phone, userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Mobile/15E148 Safari/604.1' });
    await sendFile(sender, 'feest.ics', Buffer.from('BEGIN:VCALENDAR\r\nEND:VCALENDAR')); await sender.waitForURL(/\/s#/);
    await iphone.goto(pickup(sender)); await titled(iphone, 'A file for you');
    await iphone.click('#copy'); await titled(iphone, 'Here it is');
    assert.equal(await iphone.textContent('#copy'), 'Add to your calendar');
    assert.match(await iphone.getAttribute('#open', 'href'), /^blob:/);
    const [tab] = await Promise.all([iphone.context().waitForEvent('page'), iphone.click('#copy')]);
    await tab.close();
    assert.ok(await iphone.isVisible('#save'));
  });
  // Keeps everything a button said: on a fast computer it is over before anyone can look.
  const remember = (page, button) => page.$eval(button, (el) => {
    sessionStorage.said = '';
    new MutationObserver(() => { sessionStorage.said += `${el.textContent}|`; }).observe(el, { childList: true });
  });
  const remembered = (page) => page.evaluate(() => sessionStorage.said);
  await step('the largest file makes it, both ways', async () => {
    const big = Buffer.alloc(MAX_BYTES, randomBytes(65_536));
    big.write('\0\0\0\x18ftypheic\0\0\0\0mif1heic', 0, 'latin1');
    const folder = await mkdtemp(join(tmpdir(), 'large-')), path = join(folder, 'large.heic'); // too large to hand over any other way
    await writeFile(path, big);
    await sender.goto(base); await remember(sender, '#paste'); await sender.setInputFiles('#file', path);
    await sender.waitForURL(/\/s#/, { timeout: 120_000 });
    assert.match(await remembered(sender), /Sending… \d+%|Almost there…/); // on a fast computer the first news is that all of it is through
    await receiver.goto('about:blank'); await receiver.goto(pickup(sender)); await titled(receiver, 'A file for you');
    await remember(receiver, '#copy');
    const [got] = await Promise.all([receiver.waitForEvent('download', { timeout: 120_000 }), receiver.click('#copy')]);
    let size = 0; for await (const p of await got.createReadStream()) size += p.length;
    assert.equal(size, MAX_BYTES);
    assert.match(await remembered(receiver), /Downloading… \d+%.*Almost there….*Save again/);
    await rm(folder, { recursive: true });
  });
  await step('a program that is called pdf is refused, with a reason', async () => {
    await sendFile(sender, 'invoice.pdf', Buffer.from('MZ\x90\0\x03\xff', 'latin1'));
    await sender.waitForSelector('#problem:not([hidden])');
    assert.match(await sender.textContent('#problem'), /doesn’t work/);
  });
  await step('a page sent as text is shown as text and does not run', async () => {
    await sendFile(sender, 'x.svg', Buffer.from('<svg onload="document.title=1"><script>document.title=1</script></svg>')); await sender.waitForURL(/\/s#/);
    await receiver.goto('about:blank'); await receiver.goto(pickup(sender)); await titled(receiver, 'Some text for you'); await receiver.click('#copy'); await titled(receiver, 'Copied');
    assert.match(await receiver.textContent('#got pre'), /^<svg onload/);
    assert.notEqual(await receiver.title(), '1');
  });
  await step('a connection that drops during pickup loses nothing', async () => {
    const link = await sendText(sender, 'still here');
    await receiver.goto('about:blank'); await receiver.goto(link); await titled(receiver, 'Some text for you');
    let drops = 0;
    // The server hands it over, but the answer never reaches the phone.
    await receiver.route('**/api/take', async (route) => { if (drops++ < 2) { await route.fetch(); await route.abort(); } else await route.continue(); });
    await receiver.click('#copy');
    await receiver.waitForFunction(() => /Copied|Here it is/.test(document.querySelector('#title').textContent), null, { timeout: 20_000 });
    assert.equal(await receiver.textContent('#got pre'), 'still here');
    await receiver.unroute('**/api/take');
  });
  await step('taking it back', async () => {
    const link = await sendText(sender, 'oops');
    await sender.click('#cancel'); await sender.waitForSelector('#again:not([hidden])');
    await late.goto('about:blank'); await late.goto(link); await titled(late, 'Already gone');
  });
  await step('the server never sees the text, the name or the link', async () => {
    const seen = [];
    const listen = (request) => seen.push(request.url(), JSON.stringify(request.headers()), request.postDataBuffer()?.toString('latin1') ?? '');
    sender.on('request', listen);
    await sendFile(sender, 'Geheim plan.pdf', Buffer.from('%PDF-1.7\nvery secret')); await sender.waitForURL(/\/s#/);
    await sender.waitForSelector('#ready:not([hidden])');
    sender.off('request', listen);
    const token = sender.url().split('#')[1];
    assert.ok(seen.some((s) => s.endsWith('/api/put')));
    for (const secret of [token, 'very secret', 'Geheim']) assert.ok(!seen.some((s) => s.includes(secret)), secret);
  });
  await step('a link from the iPhone shortcut goes on its way by itself', async () => {
    const shared = 'https://example.com/a?b=c&d=é#e';
    await sender.goto('about:blank'); await sender.goto(`${base}/#send=${encodeURIComponent(shared)}`); await sender.waitForURL(/\/s#/);
    await receiver.goto('about:blank'); await receiver.goto(pickup(sender)); await titled(receiver, 'Some text for you');
    await receiver.click('#copy'); await titled(receiver, 'Copied');
    assert.equal(await receiver.evaluate(() => navigator.clipboard.readText()), shared);
  });
  await step('the Android share menu is encrypted on the phone', async () => {
    const page = await person(phone);
    await page.goto(base);
    await page.evaluate(async () => { await navigator.serviceWorker.ready; if (!navigator.serviceWorker.controller) await new Promise((r) => { navigator.serviceWorker.oncontrollerchange = r; }); });
    const reached = [];
    page.context().on('request', (r) => { if (r.serviceWorker()) reached.push(new URL(r.url()).pathname); });
    await page.evaluate(() => {
      const form = Object.assign(document.createElement('form'), { method: 'POST', action: '/share', enctype: 'multipart/form-data' });
      form.append(Object.assign(document.createElement('input'), { name: 'text', value: 'from Android' }));
      document.body.append(form); form.submit();
    });
    await page.waitForURL(/\/s#/);
    assert.deepEqual(reached, ['/api/put']);
    await receiver.goto('about:blank'); await receiver.goto(pickup(page)); await titled(receiver, 'Some text for you');
    await receiver.click('#copy'); await titled(receiver, 'Copied');
    assert.equal(await receiver.textContent('#got pre'), 'from Android');
  });
  await step('a sender who skips the check is stopped by the receiver’s browser', async () => {
    const token = newToken(), label = { kind: 'file', size: 6, name: 'invoice.pdf' };
    const headers = { 'x-id': await idOf(token), 'x-label': toBase64Url(await seal(token, Buffer.from(JSON.stringify(label)), 'label')) };
    assert.equal((await fetch(base + '/api/put', { method: 'POST', headers, body: await seal(token, Buffer.from('MZ\x90\0\x03\xff', 'latin1'), 'content') })).status, 200);
    await receiver.goto('about:blank'); await receiver.goto(`${base}/p#${token}`); await titled(receiver, 'A file for you');
    await receiver.click('#copy'); await titled(receiver, 'This isn’t safe to open');
    assert.equal(await receiver.getAttribute('#save', 'href'), null);
  });
  await step('an incomplete link says so', async () => { await late.goto('about:blank'); await late.goto(base + '/p#abc'); await titled(late, 'This link is not complete'); });
  assert.deepEqual(errors, []);
} finally { await browser.close(); app?.closeAllConnections(); app?.close(); }
