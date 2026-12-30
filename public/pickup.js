/* The receiver's page: looks what is waiting, picks it up on the one tap, decrypts and checks it, and has it deleted. */

import { $, ask, problem, title, token, wait } from './api.js';
import { count } from './count.js';
import { newToken } from './shared/crypto.js';
import { readLabel, unpack } from './shared/parcel.js';
import { Refused } from './shared/problems.js';

// Says "it's me again" when a dropped connection means asking twice.
const nonce = newToken();
let label, kind, name, blob, fetching, deleted;

const TYPES = { pdf: 'application/pdf', csv: 'text/csv', heic: 'image/heic', tif: 'image/tiff', tiff: 'image/tiff' };
const VERB = () => (kind === 'file' ? 'Download' : 'Copy');
const size = (n) => (n < 1e6 ? `${Math.max(1, Math.round(n / 1000))} KB` : `${(n / 1e6).toFixed(1)} MB`);

function gone() {
  title('Already gone', 'It was picked up, or its time was over. Ask the sender to send it again.');
  problem();
  $('copy').hidden = true;
  $('again').hidden = false;
}

// Loading this page only looks. The one pickup is used by the tap on Copy.
async function look() {
  try {
    const info = await (await ask('/api/info')).json();
    if (info.state !== 'ready') return gone();
    label = await readLabel(token(), info.label);
    ({ kind, name } = label);
    if (kind === 'file') {
      title('A file for you', `${name} (${size(label.size)}). You can download it once. Then it’s deleted from the server. Only open files from someone you know.`);
    } else title(kind === 'image' ? 'An image for you' : 'Some text for you', 'You can copy it once. Then it’s deleted from the server.');
    $('copy').textContent = VERB();
    $('copy').hidden = false;
  } catch (e) {
    if (e.status === 404 || e.name === 'OperationError') { // the second: this token doesn't open it
      $('again').hidden = false;
      return title('This link is not complete', 'Scan the code again, or ask the sender for the whole link.');
    }
    title('No connection', 'Trying again…');
    setTimeout(look, 2000);
  }
}

/** Tries the same thing again when the connection fails, but not when the server says no. */
async function insist(times, work) {
  for (let attempt = 1; ; attempt++) {
    try { return await work(); }
    catch (e) {
      if ((e instanceof Refused && e.status < 500) || attempt === times) throw e;
      await wait(attempt * 700);
    }
  }
}

async function take() {
  // The same nonce may ask again for a short while, so a dropped connection doesn't lose the content.
  const sealed = await insist(4, async () => {
    const res = await ask('/api/take', { nonce }, { signal: AbortSignal.timeout(90_000) });
    return new Uint8Array(await res.arrayBuffer());
  });
  // Everything is here: now it can go. If this never arrives, the server deletes it by itself a few minutes later.
  deleted = insist(3, () => ask('/api/done', {}, { keepalive: true })).then(() => true, () => false);
  const got = await unpack(token(), sealed, label);
  name = got.name;
  blob = new Blob([got.bytes], { type: got.type });
  await show();
  count('item_picked_up');
}

function failed(e) {
  if (e.status === 410) return gone();
  if (e.status === 415 || e.name === 'OperationError') {
    // It got past the sender's browser, but not past this one. It is not shown and not saved.
    title('This isn’t safe to open', 'What was sent is not what it says it is, or can run something. It was not saved, and it’s being deleted.');
    problem();
    $('copy').hidden = true;
    $('again').hidden = false;
    return;
  }
  fetching = undefined;
  $('copy').disabled = false;
  $('copy').textContent = VERB();
  problem(e instanceof Refused ? e.message : `No connection. Check your internet and tap ${VERB()} again.`);
}

async function show() {
  if (kind === 'file') {
    $('save-link').href = URL.createObjectURL(blob);
    $('save-link').download = name;
    // Browsers inside other apps often ignore downloads without a word. The phone's own share sheet still works there.
    const shared = new File([blob], name, { type: TYPES[name.split('.').pop()] ?? blob.type });
    if (navigator.maxTouchPoints && navigator.canShare?.({ files: [shared] })) {
      $('share-file').onclick = () => navigator.share({ files: [shared] }).catch(() => {});
      $('other').hidden = false;
    }
  } else if (kind === 'image') {
    const img = new Image();
    img.alt = 'The image you received';
    img.src = URL.createObjectURL(blob);
    $('got').replaceChildren(img);
    $('save-link').href = img.src;
    $('save-link').download = name;
    $('save').hidden = false;
  } else {
    const pre = document.createElement('pre');
    pre.textContent = await blob.text();
    $('got').replaceChildren(pre);
  }
  $('got').hidden = kind === 'file';
  $('again').hidden = false;
}

// Browsers only take PNG on the clipboard, so other images are redrawn first.
async function png() {
  if (blob.type === 'image/png') return blob;
  const url = URL.createObjectURL(blob);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    const canvas = document.createElement('canvas');
    // iPhones refuse a canvas above about 16 million pixels.
    const scale = Math.min(1, Math.sqrt(16e6 / (img.naturalWidth * img.naturalHeight)));
    canvas.width = Math.floor(img.naturalWidth * scale);
    canvas.height = Math.floor(img.naturalHeight * scale);
    canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
    return await new Promise((ok, no) => canvas.toBlob((b) => (b ? ok(b) : no(new Error('no image'))), 'image/png'));
  } finally { URL.revokeObjectURL(url); }
}

/** Tells how it went. What we say about the server follows what the server confirmed. */
function finish(tell) {
  tell('Deleting it from the server…');
  deleted.then((sure) => tell(sure ? 'It’s deleted from the server.' : 'The server deletes it within a few minutes.'));
  $('title').focus({ preventScroll: true });
}

// Files never open on this page. They are saved under their own name, and the button keeps working as long as the page is open.
async function download() {
  problem();
  $('copy').disabled = true;
  $('copy').textContent = 'Downloading…';
  fetching ??= take();
  try { await fetching; } catch (e) { return failed(e); }
  $('save-link').click();
  $('copy').disabled = false;
  $('copy').textContent = 'Save again';
  finish((server) => title('Here it is', `Look for ${name} in your downloads. Not there? Tap Save again before you close this page: nobody can pick it up again. ${server}`));
}

$('copy').onclick = async () => {
  if (kind === 'file') return download();
  problem();
  $('copy').disabled = true;
  $('copy').textContent = 'Copying…';
  fetching ??= take();
  const got = fetching;
  // Safari only allows this inside the tap itself, so the clipboard gets a promise and the content follows.
  const type = kind === 'image' ? 'image/png' : 'text/plain';
  const content = got.then(async () => (kind === 'image' ? png() : new Blob([await blob.text()], { type })));
  content.catch(() => {});
  let copied;
  try { copied = navigator.clipboard.write([new ClipboardItem({ [type]: content })]).then(() => true, () => false); }
  catch { copied = Promise.resolve(false); }

  try { await got; } catch (e) { return failed(e); }
  let ok = await copied;
  if (!ok && kind === 'text') ok = await navigator.clipboard?.writeText(await blob.text()).then(() => true, () => false) ?? false;
  $('copy').disabled = false;
  $('copy').textContent = ok ? 'Copy again' : 'Copy';
  finish((server) => (ok
    ? title('Copied', `Paste it where you want. ${server}`)
    : title('Here it is', `Tap Copy once more, or ${kind === 'image' ? 'save the image' : 'select the text'}. Don’t close this page yet: nobody can pick it up again. ${server}`)));
};

addEventListener('hashchange', () => location.reload());
look();
