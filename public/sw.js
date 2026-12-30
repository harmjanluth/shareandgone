/* The service worker does one thing: it catches what Android's share menu sends to this site, so that it is encrypted on
   the phone and never reaches the server readable. Everything else goes to the network as usual; nothing is cached. */

import { sendParcel } from './send.js';
import { Refused } from './shared/problems.js';
import { contentOfShare } from './shared/share-form.js';

async function share(request) {
  try {
    const { bytes, name } = await contentOfShare(await request.formData());
    return await sendParcel(bytes, name);
  } catch (e) {
    return `/?problem=${e instanceof Refused ? e.status : 500}`;
  }
}

addEventListener('install', () => skipWaiting());
addEventListener('activate', (event) => event.waitUntil(clients.claim()));
addEventListener('fetch', (event) => {
  const { method, url } = event.request;
  if (method !== 'POST' || new URL(url).pathname !== '/share') return;
  event.respondWith(share(event.request).then((to) => Response.redirect(to, 303)));
});
