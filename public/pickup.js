/* The receiver's page: looks what is waiting, picks it up on the one tap, decrypts and checks it, and has it deleted. */

import { $, ask, download, fill, problem, title, token, wait } from './api.js';
import { count } from './count.js';
import { deviceOf, linkIn, offerFor } from './offer.js';
import { newToken } from './shared/crypto.js';
import { UNKNOWN_TYPE } from './shared/kinds/types.js';
import { readLabel, unpack } from './shared/parcel.js';
import { Refused } from './shared/problems.js';

// Says "it's me again" when a dropped connection means asking twice.
const nonce = newToken();
const device = deviceOf(navigator);
// `url` is the content for this browser. `drawn` is it as a picture, when this browser can draw it.
let label, about, offer, name, blob, url, drawn, fetching, deleted;

const size = (n) => (n < 1e6 ? `${Math.max(1, Math.round(n / 1000))} KB` : `${(n / 1e6).toFixed(1)} MB`);

function gone() {
  title('Already gone', 'It was picked up, or its time was over. Ask the sender to send it again.');
  problem();
  $('copy').hidden = true;
  $('again').hidden = false;
}

// Loading this page only looks. The one pickup is used by the tap on the big button.
async function look() {
  try {
    const info = await (await ask('/api/info')).json();
    if (info.state !== 'ready') return gone();
    label = await readLabel(token(), info.label);
    offer = offerFor(label, device);
    if (label.kind === 'text') title('Some text for you', 'You can copy it once. Then it’s deleted from the server.');
    else if (offer.main === 'copy') title('An image for you', 'You can copy or save it once. Then it’s deleted from the server.');
    else title(label.kind === 'image' ? 'An image for you' : offer.play ? 'A video for you' : 'A file for you', `${label.name} (${size(label.size)}). You can pick it up once. Then it’s deleted from the server. Only open files from someone you know.`);
    about = $('lead').textContent;
    $('copy').textContent = offer.verb;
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
  const progress = (part) => {
    fill($('copy'), MAIN[offer.main].busy, part);
    if (label.name) $('lead').textContent = `${size(part * label.size)} of ${size(label.size)}. Keep this page open.`;
  };
  const sealed = await insist(4, () => download((signal) => ask('/api/take', { nonce }, { signal }), progress));
  // Everything is here: now it can go. If this never arrives, the server deletes it by itself a few minutes later.
  deleted = insist(3, () => ask('/api/done', {}, { keepalive: true })).then(() => true, () => false);
  const got = await unpack(token(), sealed, label);
  name = got.name;
  blob = new Blob([got.bytes], { type: got.type });
  url = URL.createObjectURL(blob);
  offer = offerFor({ kind: label.kind, name }, device); // the label came from the sender, this name was checked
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
  fill($('copy'), offer.verb);
  $('lead').textContent = about; // instead of how far it was
  problem(e instanceof Refused ? e.message : `No connection. Check your internet and tap ${offer.verb} again.`);
}

/** Puts the content on the page, with every other way to use it on this device. */
async function show() {
  if (label.kind === 'text') {
    const pre = document.createElement('pre');
    pre.textContent = await blob.text();
    $('got').replaceChildren(pre);
    const link = linkIn(pre.textContent);
    if (link) offerOpen('Open the link', link);
  } else if (offer.draw) {
    drawn = await draw();
    if (drawn) $('got').replaceChildren(drawn);
  } else if (offer.play) {
    $('got').replaceChildren(player());
  }
  $('got').hidden = !$('got').hasChildNodes();
  if (offer.open) offerOpen(offer.open, url);
  if (label.name) offerSave();
  $('copy-image').hidden = !drawn || label.kind === 'image'; // for an image it is the big button; a moving one can't be copied
  $('more').hidden = [...$('more').children].every((way) => way.hidden);
  $('again').hidden = false;
}

function offerOpen(words, href) {
  $('open').textContent = words;
  $('open').href = href;
  $('open').hidden = offer.main === 'open'; // then the big button does it
}

function offerSave() {
  // iPhones open what they know instead of saving it, so there it goes without its type.
  $('save').href = device.ios ? URL.createObjectURL(new Blob([blob], { type: UNKNOWN_TYPE })) : url;
  $('save').download = name;
  $('save').hidden = offer.main === 'save';
  // The share sheet can save a photo between the other photos. It also works inside other apps, which often ignore downloads.
  const shared = { files: [new File([blob], name, { type: blob.type })] };
  if (!navigator.maxTouchPoints || !navigator.canShare?.(shared)) return;
  $('share').hidden = false;
  $('share').onclick = () => navigator.share(shared).catch((e) => {
    if (e.name === 'AbortError') return; // closed without choosing
    // A browser can say yes above and still refuse a type it doesn't take, such as Word in Chrome.
    $('share').hidden = true;
    problem('Your browser can’t share this kind of file. Save it instead.');
  });
}

/** The content as a picture, or nothing when this browser can't draw it. */
async function draw() {
  const img = new Image();
  img.alt = 'The image you received';
  img.src = url;
  return img.decode().then(() => img, () => undefined);
}

/** A player, which goes away again when this browser can't play the video. Then it is only saved. */
function player() {
  const video = document.createElement('video');
  Object.assign(video, { controls: true, playsInline: true, preload: 'metadata', src: url });
  const hide = () => { $('got').hidden = true; };
  video.onerror = hide;
  video.onloadedmetadata = () => { if (!video.videoWidth) hide(); }; // it only knows the sound
  return video;
}

// Browsers only take PNG on the clipboard, so other images are redrawn first.
async function png() {
  if (blob.type === 'image/png') return blob;
  if (!drawn) throw new Error('no image');
  const canvas = document.createElement('canvas');
  // iPhones refuse a canvas above about 16 million pixels.
  const scale = Math.min(1, Math.sqrt(16e6 / (drawn.naturalWidth * drawn.naturalHeight)));
  canvas.width = Math.floor(drawn.naturalWidth * scale);
  canvas.height = Math.floor(drawn.naturalHeight * scale);
  canvas.getContext('2d').drawImage(drawn, 0, 0, canvas.width, canvas.height);
  return new Promise((ok, no) => canvas.toBlob((b) => (b ? ok(b) : no(new Error('no image'))), 'image/png'));
}

/** Copies once `got` is there. Call it inside the tap itself: Safari allows nothing later, so the clipboard gets a promise. */
async function copy(got) {
  const isText = label.kind === 'text';
  const type = isText ? 'text/plain' : 'image/png';
  const content = got.then(async () => (isText ? new Blob([await blob.text()], { type }) : png()));
  content.catch(() => {});
  let copied;
  try { copied = navigator.clipboard.write([new ClipboardItem({ [type]: content })]).then(() => true, () => false); }
  catch { copied = Promise.resolve(false); }

  await got;
  if (await copied) return true;
  return isText && (await navigator.clipboard?.writeText(await blob.text()).then(() => true, () => false) ?? false);
}

/** Tells how it went. What we say about the server follows what the server confirmed. */
function finish(tell) {
  tell('Deleting it from the server…');
  deleted.then((sure) => tell(sure ? 'It’s deleted from the server.' : 'The server deletes it within a few minutes.'));
  $('title').focus({ preventScroll: true });
}

/* What the big button does: `busy` is what it says meanwhile, `work` gives what it says next and how it went. */
const MAIN = {
  copy: {
    busy: 'Copying…',
    async work(got) {
      const ok = await copy(got);
      const lead = ok ? 'Paste it where you want.'
        : `Tap Copy once more, or ${label.kind === 'image' ? 'save the image' : 'select the text'}. Don’t close this page yet: nobody can pick it up again.`;
      return { next: ok ? 'Copy again' : 'Copy', head: ok ? 'Copied' : 'Here it is', lead };
    },
  },
  // Saved under its own name. The button keeps working as long as the page is open.
  save: {
    busy: 'Downloading…',
    async work(got) {
      await got;
      $('save').click();
      const advice = offer.advice && !drawn ? `${offer.advice} ` : '';
      return { next: 'Save again', head: 'Here it is', lead: `Look for ${name} in your downloads. ${advice}Not there? Tap Save again before you close this page: nobody can pick it up again.` };
    },
  },
  // Browsers only open something new right after a tap, and the pickup took too long for that. So this asks for a second tap.
  open: {
    busy: 'Getting it…',
    async work(got) {
      const before = Boolean(blob);
      await got;
      if (before) $('open').click();
      return { next: offer.open, head: 'Here it is', lead: `Tap ${offer.open}, or save the file. Don’t close this page before that: nobody can pick it up again.` };
    },
  },
};

$('copy').onclick = async () => {
  const { busy, work } = MAIN[offer.main];
  problem();
  $('copy').disabled = true;
  $('copy').textContent = busy;
  fetching ??= take();
  let done;
  try { done = await work(fetching); } catch (e) { return failed(e); }
  $('copy').disabled = false;
  fill($('copy'), done.next);
  finish((server) => title(done.head, `${done.lead} ${server}`));
};

$('copy-image').onclick = async () => {
  $('copy-image').textContent = await copy(fetching) ? 'Copied' : 'That didn’t work. Try again';
};

addEventListener('hashchange', () => location.reload());
look();
