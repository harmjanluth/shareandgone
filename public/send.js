/* Checks, encrypts and stores one thing. Used by the home page, and by the service worker for Android's share menu. */

import { request } from './api.js';
import { pack } from './shared/parcel.js';

/** Gives the address of the page with the QR code. Throws Refused when it can't be sent. */
export async function sendParcel(bytes, name) {
  const { token, id, label, sealed } = await pack(bytes, name);
  await request('/api/put', {
    headers: { 'Content-Type': 'application/octet-stream', 'X-Id': id, 'X-Label': label },
    body: sealed,
    signal: AbortSignal.timeout(280_000),
  });
  return `/s#${token}`;
}
