import test from 'node:test';
import assert from 'node:assert/strict';
import { download } from '../public/api.js';

const answer = (headers) => async () => new Response(new Blob(['hello ', 'world']).stream(), { headers });
const text = (bytes) => new TextDecoder().decode(bytes);

test('a download says how far it is, manages without a length, and notices when it is cut off', async () => {
  const seen = [];
  assert.equal(text(await download(answer({ 'Content-Length': '11' }), (part) => seen.push(part))), 'hello world');
  assert.equal(seen.at(-1), 1);
  assert.equal(text(await download(answer({}), () => assert.fail('nothing to say'))), 'hello world');
  await assert.rejects(download(answer({ 'Content-Length': '12' }), () => {}), /cut off/);
});
