/* All encryption happens here, with the Web Crypto that browsers and Node.js have built in.

   One random token makes everything. It travels after the # in the link, a part that browsers never send to a server.
     token --SHA-256--> id     where the server keeps the item; says nothing about the token
     token --HKDF-----> key    AES-256-GCM, for the content and for its label

   So the server can find an item by its id, but can't make the key from it. */

const utf8 = new TextEncoder();
const IV_BYTES = 12;
const TAG_BYTES = 16;

/** How many bytes encrypting adds. */
export const OVERHEAD = IV_BYTES + TAG_BYTES;

export const isToken = (value) => /^[\w-]{22}$/.test(value ?? '');
export const isId = (value) => /^[0-9a-f]{40}$/.test(value ?? '');

export const toBase64Url = (bytes) => btoa(String.fromCharCode(...bytes)).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '');
export const fromBase64Url = (text) => Uint8Array.from(atob(text.replaceAll('-', '+').replaceAll('_', '/')), (c) => c.charCodeAt(0));

/** 128 random bits, as 22 letters that are safe in a link. */
export const newToken = () => toBase64Url(crypto.getRandomValues(new Uint8Array(16)));

export async function idOf(token) {
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', utf8.encode(`id:${token}`)));
  return Array.from(hash.subarray(0, 20), (b) => b.toString(16).padStart(2, '0')).join('');
}

async function keyOf(token) {
  const secret = await crypto.subtle.importKey('raw', utf8.encode(token), 'HKDF', false, ['deriveKey']);
  const how = { name: 'HKDF', hash: 'SHA-256', salt: new Uint8Array(), info: utf8.encode('shareandgone') };
  return crypto.subtle.deriveKey(how, secret, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}

/** `purpose` is bound to the result: a label can't be passed off as content, or the other way round. */
export async function seal(token, bytes, purpose) {
  const iv = crypto.getRandomValues(new Uint8Array(IV_BYTES));
  const locked = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: utf8.encode(purpose) }, await keyOf(token), bytes);
  const sealed = new Uint8Array(IV_BYTES + locked.byteLength);
  sealed.set(iv);
  sealed.set(new Uint8Array(locked), IV_BYTES);
  return sealed;
}

/** Throws when the token is wrong, or when even one byte was changed on the way. */
export async function open(token, sealed, purpose) {
  const how = { name: 'AES-GCM', iv: sealed.subarray(0, IV_BYTES), additionalData: utf8.encode(purpose) };
  return new Uint8Array(await crypto.subtle.decrypt(how, await keyOf(token), sealed.subarray(IV_BYTES)));
}
