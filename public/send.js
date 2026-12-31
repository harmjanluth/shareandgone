/* Checks, encrypts and stores one thing. Used by the home page, and by the service worker for Android's share menu. */

import { request, upload } from './api.js';
import { pack } from './shared/parcel.js';

/** Gives the address of the page with the QR code. Throws Refused when it can't be sent. `progress` is for a page that shows it. */
export async function sendParcel(bytes, name, progress) {
  const { token, id, label, sealed } = await pack(bytes, name);
  const parcel = { headers: { 'Content-Type': 'application/octet-stream', 'X-Id': id, 'X-Label': label }, body: sealed };
  if (progress) await upload('/api/put', { ...parcel, progress });
  else await request('/api/put', { ...parcel, signal: AbortSignal.timeout(840_000) });
  return `/s#${token}`;
}
