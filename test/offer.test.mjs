import test from 'node:test';
import assert from 'node:assert/strict';
import { deviceOf, linkIn, offerFor } from '../public/offer.js';
import { EXTENSIONS, IMAGES, TEXTS } from '../public/shared/kinds/types.js';

const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko)';
const safari = deviceOf({ userAgent: `${IPHONE} Version/26.0 Mobile/15E148 Safari/604.1`, pdfViewerEnabled: true });
const chromeOnIphone = deviceOf({ userAgent: `${IPHONE} CriOS/150.0.0.0 Mobile/15E148 Safari/604.1`, pdfViewerEnabled: true });
const insideAnApp = deviceOf({ userAgent: `${IPHONE} Mobile/15E148`, pdfViewerEnabled: true });
const android = deviceOf({ userAgent: 'Mozilla/5.0 (Linux; Android 16) Chrome/150.0.0.0 Mobile Safari/537.36', pdfViewerEnabled: false });

const kindOf = (ext) => (TEXTS.includes(ext) ? 'text' : IMAGES.includes(ext) ? 'image' : 'file');
const offer = (ext, device = android) => offerFor({ kind: kindOf(ext), name: `a.${ext}` }, device);

test('every type that can be sent has a way to be picked up', () => {
  const copied = EXTENSIONS.map((e) => e.slice(1)).filter((ext) => offer(ext).main === 'copy');
  assert.deepEqual(copied, ['png', 'jpg', 'jpeg', 'webp', 'avif', 'bmp', 'txt', 'md', 'json']);
  for (const ext of EXTENSIONS) assert.ok(offer(ext.slice(1)).verb, ext);
  assert.equal(offerFor({ kind: 'text' }, android).main, 'copy'); // typed text has no name
});

test('only Safari on an iPhone or iPad hands things to Calendar and Contacts', () => {
  for (const ext of ['ics', 'vcf']) {
    assert.equal(offer(ext, safari).main, 'open');
    for (const other of [chromeOnIphone, insideAnApp, android]) assert.equal(offer(ext, other).main, 'save');
  }
  const ipad = deviceOf({ userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Safari/605.1.15', platform: 'MacIntel', maxTouchPoints: 5 });
  assert.equal(offer('ics', ipad).main, 'open');
});

test('a pdf can be opened where the browser has a viewer', () => {
  assert.ok(offer('pdf', safari).open);
  assert.ok(!offer('pdf', android).open);
});

test('only a text that is one web link can be opened', () => {
  assert.equal(linkIn(' https://example.com/a\n'), 'https://example.com/a');
  for (const text of ['see https://example.com', 'javascript:alert(1)', 'https://', 'https://a.nl https://b.nl', 'data:text/html,x']) assert.equal(linkIn(text), undefined, text);
});

test('zip files and apps are saved, each with its own warning', () => {
  assert.match(offer('zip').care, /inside a zip/);
  assert.match(offer('apk').care, /Android app/);
  for (const ext of ['zip', 'apk']) assert.equal(offer(ext).main, 'save');
  assert.match(offer('pdf').care, /someone you know/);
});

test('a video is played and saved, and an iPhone tells how to get it between the photos', () => {
  assert.ok(offer('mov', android).play && offer('mov', android).main === 'save');
  assert.match(offer('mov', safari).advice, /photos/);
  assert.ok(!offer('pdf', safari).play);
});
