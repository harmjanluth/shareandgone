import test from 'node:test';
import assert from 'node:assert/strict';
import { fromBase64Url, idOf, isId, isToken, newToken, open, seal, toBase64Url } from '../public/shared/crypto.js';
import { pack, readLabel, unpack } from '../public/shared/parcel.js';
import { MAX_BYTES } from '../public/shared/problems.js';
import { PNG, PROGRAM } from './helpers.mjs';

const bytes = (s) => new TextEncoder().encode(s);
const pdf = bytes('%PDF-1.7\nhello');

test('what the server gets says nothing about the content, the name or the link', async () => {
  const { token, id, label, sealed } = await pack(pdf, 'Geheim plan.pdf');
  assert.ok(isToken(token) && isId(id));
  for (const seen of [id, label, Buffer.from(fromBase64Url(label)).toString('latin1'), Buffer.from(sealed).toString('latin1')]) {
    for (const secret of [token, 'Geheim', 'PDF', 'file']) assert.ok(!seen.includes(secret), secret);
  }
});

test('the receiver gets exactly what was sent', async () => {
  const { token, label, sealed } = await pack(pdf, 'Offerte €50.pdf');
  const read = await readLabel(token, label);
  assert.deepEqual(read, { kind: 'file', size: pdf.length, name: 'Offerte €50.pdf' });
  const got = await unpack(token, sealed, read);
  assert.deepEqual(got.bytes, pdf);
  assert.deepEqual([got.type, got.name], ['application/octet-stream', 'Offerte €50.pdf']);
});

test('another key, one changed byte, or a label in place of content: nothing opens', async () => {
  const { token, label, sealed } = await pack(pdf);
  await assert.rejects(open(newToken(), sealed, 'content'));
  await assert.rejects(open(token, fromBase64Url(label), 'content'));
  sealed[20] ^= 1;
  await assert.rejects(open(token, sealed, 'content'));
});

test('the sender hears it before anything is sent', async () => {
  await assert.rejects(pack(PROGRAM, 'invoice.pdf'), { status: 415 });
  await assert.rejects(pack(bytes(' \n ')), { status: 400 });
  await assert.rejects(pack(new Uint8Array(MAX_BYTES + 1).fill(65)), { status: 413 });
});

test('a sender who skips the check is still stopped at the receiver', async () => {
  const token = newToken();
  await assert.rejects(unpack(token, await seal(token, PROGRAM, 'content'), { kind: 'file', name: 'invoice.pdf' }), { status: 415 });
  // A label that lies about the kind, or about the name.
  await assert.rejects(unpack(token, await seal(token, pdf, 'content'), { kind: 'text' }), { status: 415 });
  assert.equal((await unpack(token, await seal(token, PNG, 'content'), { kind: 'image', name: '../run.exe' })).name, 'run.png');
});

/* If one of these changes, links that people already have stop working. */
test('the recipe is fixed', async () => {
  const token = 'AAAAAAAAAAAAAAAAAAAAAA';
  assert.equal(await idOf(token), '35b29f47e7fecb359194ed98b339cb2493bf7a8e');
  assert.equal(new TextDecoder().decode(await open(token, fromBase64Url('VNXIx1SStl74cCfpsGnbwTZekwVG3sFyedVzN4AThHiE'), 'content')), 'hello');
  assert.deepEqual(fromBase64Url(toBase64Url(PNG)), new Uint8Array(PNG));
});
