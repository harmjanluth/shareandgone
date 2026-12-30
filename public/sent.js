/* The sender's page: shows the QR code, and says when it was picked up. */

import { $, ask, title, token } from './api.js';
import { count } from './count.js';
import qrcode from './vendor/qrcode.js';

const link = `${location.origin}/p#${token()}`;
const opened = Date.now();
// Everything that is sent ends up here, from the site and from both Share menus. Reloading or coming back is not sending again.
let counted = performance.getEntriesByType('navigation')[0]?.type !== 'navigate';
let over = false, taken = false, expires = 0, skew = 0, timer;

function end(head, lead) {
  over = true;
  clearTimeout(timer);
  title(head, lead);
  $('ready').hidden = true;
  $('again').hidden = false;
}

async function look() {
  clearTimeout(timer);
  if (over) return;
  try {
    const info = await (await ask('/api/info')).json();
    if (over) return;
    if (info.state === 'taken') {
      // Handed over, and about to be deleted. Only say "gone" once the server has really let go of it.
      taken = true;
      title('Picked up', 'It’s being deleted from the server now.');
      $('ready').hidden = true;
      $('again').hidden = false;
    } else if (info.state === 'ready') {
      if (!counted) count('item_sent');
      counted = true;
      expires = info.expires;
      skew = info.now - Date.now();
      const minutes = Math.max(1, Math.round((expires - info.now) / 60000));
      title('Scan to pick it up', `It works once, then it’s deleted. Also deleted in ${minutes} ${minutes === 1 ? 'minute' : 'minutes'} if nobody comes.`);
      $('ready').hidden = false;
    } else if (!taken && expires && Date.now() + skew >= expires) {
      return end('Nobody came', 'Time’s up, so it’s deleted. Still needed? Send it again.');
    } else if (expires || taken) {
      return end('Picked up. Gone.', 'It’s deleted from the server. Only the person who picked it up has it now.');
    } else {
      return end('Already gone', 'It was picked up, or its time was over.');
    }
  } catch (e) {
    if (e.status === 404) return end('This link is not complete', 'Send it again to get a new one.');
    // Keep the code on screen and look again: the other phone may well be online.
    if (!taken) $('ready').hidden = false;
    if (!taken) title('Scan to pick it up', 'No connection, so this page can’t see if it was picked up. The code still works.');
  }
  if (!document.hidden) timer = setTimeout(look, Date.now() - opened < 120_000 ? 3000 : 10_000);
}

const qr = qrcode(0, 'M');
qr.addData(link);
qr.make();
$('qr').innerHTML = qr.createSvgTag({ cellSize: 4, margin: 16, scalable: true });

if (navigator.share) {
  $('share').hidden = false;
  $('share').onclick = () => navigator.share({ url: link }).catch(() => {});
}
$('copy').onclick = async () => {
  try {
    await navigator.clipboard.writeText(link);
    $('copy').textContent = 'Copied';
    setTimeout(() => { $('copy').textContent = 'Copy link'; }, 2000);
  } catch { window.prompt('Copy this link', link); }
};
$('cancel').onclick = async () => {
  $('cancel').disabled = true;
  try { await ask('/api/done'); end('Deleted', 'Nobody can pick it up any more.'); count('item_deleted'); }
  catch { $('cancel').disabled = false; $('cancel').textContent = 'That didn’t work. Try again'; }
};

document.addEventListener('visibilitychange', () => { if (!document.hidden) look(); });
addEventListener('hashchange', () => location.reload());
look();
