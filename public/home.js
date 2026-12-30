/* The home page: paste, type, choose or drop something, and it is on its way. */

import { $, problem } from './api.js';
import { count } from './count.js';
import { sendParcel } from './send.js';
import { MAX_BYTES, PROBLEMS, Refused } from './shared/problems.js';

let busy = false;

function complain(text) {
  problem(text);
  $('problem').scrollIntoView({ block: 'center' });
}

function working(on) {
  busy = on;
  $('status').textContent = on ? 'Sending…' : '';
  $('paste').textContent = on ? 'Sending…' : 'Paste and send';
}

async function sendIt(blob, name = blob.name ?? '') {
  if (busy) return;
  problem();
  if (blob.size > MAX_BYTES) { // before reading it all
    count('send_failed', { reason: 413 });
    return complain(PROBLEMS[413]);
  }
  working(true);
  try {
    location.href = await sendParcel(new Uint8Array(await blob.arrayBuffer()), name);
  } catch (e) {
    if (e.status === 400) $('text').focus();
    count('send_failed', { reason: e instanceof Refused ? e.status : 'connection' });
    complain(e instanceof Refused ? e.message : 'No connection. Check your internet and try again.');
  } finally { working(false); }
}
const sendText = (text) => sendIt(new Blob([text]));

$('paste').onclick = async () => {
  try {
    if (navigator.clipboard?.read) {
      for (const item of await navigator.clipboard.read()) {
        // Text first: a copied link or a piece of a document can come with a picture of itself.
        const plain = item.types.includes('text/plain') && await item.getType('text/plain');
        if (plain?.size) return sendIt(plain);
        const image = item.types.find((t) => /^image\/(png|jpeg|gif|webp)$/.test(t));
        if (image) return sendIt(await item.getType(image));
      }
      return complain('There is no text or image on your clipboard. Copy something first, then try again.');
    }
    return sendText(await navigator.clipboard.readText());
  } catch {
    // Not allowed, or an older browser: pasting by hand always works.
    $('text').focus();
    complain('Your browser didn’t share the clipboard. Paste in the box below, then tap Send text.');
  }
};

$('form').onsubmit = (e) => { e.preventDefault(); sendText($('text').value); };
$('text').onkeydown = (e) => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) $('form').requestSubmit(); };
$('choose').onclick = () => $('file').click();
$('file').onchange = () => { if ($('file').files[0]) sendIt($('file').files[0]); $('file').value = ''; };

// iPhones turn HEIC photos into JPEG, which everyone can open, but only if we don't ask for HEIC. Elsewhere it may be chosen as it is.
const ios = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
if (ios) $('file').accept = $('file').accept.replace(/,\.hei[cf]/g, '');

// An image or file pasted or dropped anywhere on the page goes straight away. Text goes in the box first when you are typing there.
document.addEventListener('paste', (e) => {
  const file = e.clipboardData?.files[0];
  const text = e.clipboardData?.getData('text/plain');
  // Word and Excel put a picture next to the text they copy: the text is what was meant.
  if (file && !text) { e.preventDefault(); sendIt(file); }
  else if (text && document.activeElement !== $('text')) { e.preventDefault(); sendText(text); }
});
document.addEventListener('dragover', (e) => { e.preventDefault(); document.body.classList.add('dropping'); });
document.addEventListener('dragleave', (e) => { if (!e.relatedTarget) document.body.classList.remove('dropping'); });
document.addEventListener('drop', (e) => {
  e.preventDefault();
  document.body.classList.remove('dropping');
  const file = e.dataTransfer.files[0];
  if (file) sendIt(file); else sendText(e.dataTransfer.getData('text/plain'));
});

// Show the phone's own instructions only; on a computer show both.
if (ios) $('android').hidden = true;
if (/Android/.test(navigator.userAgent)) $('iphone').hidden = true;
let prompt;
addEventListener('beforeinstallprompt', (e) => {
  if (!/Android/.test(navigator.userAgent)) return;
  e.preventDefault();
  prompt = e;
  $('install').hidden = false;
  $('install-how').hidden = true;
});
$('install').firstElementChild.onclick = async () => { await prompt?.prompt(); };
addEventListener('appinstalled', () => count('app_installed'));
if (matchMedia('(display-mode: standalone)').matches) $('phones').hidden = $('quick').hidden = true;

// Encrypts what Android's share menu sends, on the phone itself. Without it the server does that.
navigator.serviceWorker?.register('/sw.js', { type: 'module' }).catch(() => {});

// A share menu that failed sends people here, with the reason.
const code = new URLSearchParams(location.search).get('problem');
if (code) {
  const known = Object.hasOwn(PROBLEMS, code) ? code : 500;
  count('send_failed', { reason: Number(known) });
  complain(PROBLEMS[known]);
  history.replaceState(null, '', '/');
}

// The iPhone shortcut opens this page with a link or text after the #. That part stays in this browser, so it is encrypted here.
function sendFromAddress() {
  const given = /^#send=(.+)$/s.exec(location.hash)?.[1];
  if (!given) return;
  history.replaceState(null, '', '/');
  try { sendText(decodeURIComponent(given)); } catch { complain(PROBLEMS[500]); }
}
addEventListener('hashchange', sendFromAddress);
sendFromAddress();
