/* A parcel is one thing to send, checked and encrypted, together with its label.
   The label says what is inside ({ kind, name, size }) and is encrypted as well: a file name can say as much as the file. */

import { fromBase64Url, idOf, newToken, open, seal, toBase64Url } from './crypto.js';
import { cleanName, identify } from './kinds/index.js';
import { MAX_BYTES, Refused } from './problems.js';

const isBlank = (bytes) => !new TextDecoder().decode(bytes.subarray(0, 4096)).trim();

function check(bytes, name) {
  const what = identify(bytes, name);
  if (!what || what.refused) throw new Refused(415, what?.refused);
  return what;
}

/** Sender: checks and encrypts. Only `id`, `label` and `sealed` may go to the server; `token` goes in the link. */
export async function pack(bytes, givenName = '') {
  if (isBlank(bytes)) throw new Refused(400);
  if (bytes.length > MAX_BYTES) throw new Refused(413);
  const { kind, ext } = check(bytes, givenName);
  const token = newToken();
  const label = { kind, size: bytes.length, ...((kind !== 'text' || givenName) && { name: cleanName(givenName, ext) }) };
  return {
    token,
    id: await idOf(token),
    label: toBase64Url(await seal(token, new TextEncoder().encode(JSON.stringify(label)), 'label')),
    sealed: await seal(token, bytes, 'content'),
  };
}

export async function readLabel(token, label) {
  return JSON.parse(new TextDecoder().decode(await open(token, fromBase64Url(label), 'label')));
}

/** Receiver: decrypts, and checks again. The server can't look inside, and a sender could have skipped the first check. */
export async function unpack(token, sealed, label) {
  const bytes = await open(token, sealed, 'content');
  const { kind, type, ext } = check(bytes, label.name);
  if (kind !== label.kind) throw new Refused(415);
  return { bytes, type, name: cleanName(label.name ?? '', ext) };
}
