/* What the pages share: finding elements, talking to the server, and the words for when that fails. */

import { idOf, isToken } from './shared/crypto.js';
import { Refused } from './shared/problems.js';

export const $ = (id) => document.getElementById(id);

export function title(text, lead) {
  $('title').textContent = text;
  $('lead').textContent = lead;
}

/** Shows a problem, or hides it when there is no text. */
export function problem(text = '') {
  $('problem').textContent = text;
  $('problem').hidden = !text;
}

export const wait = (ms) => new Promise((done) => setTimeout(done, ms));

/** Throws Refused when the server says no, and something else when there is no connection. */
export async function request(path, options) {
  const res = await fetch(path, { method: 'POST', ...options });
  if (!res.ok) throw new Refused(res.status, (await res.json().catch(() => ({}))).error);
  return res;
}

/** The token is the part after # in the address. It stays in this browser: the server only ever gets the id made from it. */
export const token = () => location.hash.slice(1);

export async function ask(path, data, options) {
  if (!isToken(token())) throw new Refused(404);
  return request(path, {
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ id: await idOf(token()), ...data }),
    signal: AbortSignal.timeout(10_000), // a dead connection must end in a message, not in endless waiting
    ...options,
  });
}
