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

// A transfer may take minutes, but one that stands still for this long is dead.
const STALLED_MS = 60_000;

/** Calls `stop` when `alive` isn't called for a while. */
function watch(stop) {
  let timer;
  const over = () => clearTimeout(timer);
  const alive = () => { over(); timer = setTimeout(stop, STALLED_MS); };
  alive();
  return { alive, over };
}

/** Like request, for something large: `progress` hears how much is through, from 0 to 1. Fetch can't tell that about sending. */
export function upload(path, { headers, body, progress }) {
  return new Promise((ok, no) => {
    const sending = new XMLHttpRequest();
    const failed = () => { over(); no(new Error('no connection')); };
    const { alive, over } = watch(() => sending.abort());
    sending.open('POST', path);
    for (const [name, value] of Object.entries(headers)) sending.setRequestHeader(name, value);
    sending.upload.onprogress = (e) => { alive(); progress(e.loaded / e.total); };
    sending.onerror = sending.onabort = failed;
    sending.onload = () => {
      over();
      if (sending.status === 200) return ok();
      let error;
      try { ({ error } = JSON.parse(sending.responseText)); } catch { /* then the usual words for this status */ }
      no(new Refused(sending.status, error));
    };
    sending.send(new Blob([body])); // as a blob it can wait outside the memory of the page
  });
}

/** The bytes of an answer. `ask` gets a signal to pass on, and `progress` hears how much has arrived, from 0 to 1. */
export async function download(ask, progress) {
  const stop = new AbortController();
  const { alive, over } = watch(() => stop.abort());
  try {
    const res = await ask(stop.signal);
    const size = Number(res.headers.get('Content-Length')); // 0 when a server in between left it out: then without progress
    const parts = [];
    let got = 0;
    for (const reader = res.body.getReader(); ;) {
      const { done, value } = await reader.read();
      if (done) break;
      parts.push(value);
      got += value.length;
      alive();
      if (size) progress(got / size);
    }
    if (size && got !== size) throw new Error('cut off');
    return new Uint8Array(await new Blob(parts).arrayBuffer());
  } finally { over(); }
}

/** Makes a button its own progress bar: it fills from left to right. `part` runs from 0 to 1; without it the button is normal again. */
export function fill(button, words, part) {
  const filling = part !== undefined;
  button.classList.toggle('filling', filling);
  button.style.setProperty('--part', `${(part ?? 0) * 100}%`);
  // When all of it is through there is still something to do: storing it, or decrypting and checking it.
  button.textContent = !filling ? words : part < 1 ? `${words} ${Math.floor(part * 100)}%` : 'Almost there…';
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
