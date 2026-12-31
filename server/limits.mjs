/* Keeps one visitor, or a crowd, from using up everything. */

import { Refused } from '../public/shared/problems.js';

/** An address to count by. One IPv6 customer owns a whole /64, so the last half says nothing about who it is. */
export function whoIs(ip) {
  if (!ip.includes(':') || ip.includes('.')) return ip.replace(/^::ffff:/i, '');
  const [left, right] = ip.split('::').map((s) => (s ? s.split(':') : []));
  const all = right ? [...left, ...Array(Math.max(0, 8 - left.length - right.length)).fill('0'), ...right] : left;
  return all.slice(0, 4).map((h) => h.toLowerCase().replace(/^0+(?=.)/, '')).join(':');
}

/** Counts per visitor in every period of `ms`, in memory only: requests, or anything else by giving an `amount`. */
export function counter(now, ms) {
  const counts = new Map();
  let current = 0;
  return (req, what, max, amount = 1) => {
    const period = Math.floor(now() / ms);
    if (period !== current) { counts.clear(); current = period; }
    // Google's front end appends the address it saw itself, so the last one can't be made up by the sender.
    const forwarded = (req.headers['x-forwarded-for'] ?? '').split(',').at(-1).trim();
    const key = `${what} ${whoIs(forwarded || req.socket.remoteAddress || '')}`;
    const count = (counts.get(key) ?? 0) + amount;
    counts.set(key, count);
    if (count > max) throw new Refused(429);
  };
}

/** Items are held in memory while they pass through. Above this total the server says "busy" instead of falling over. */
export function roomFor(maxBytes) {
  let used = 0;
  return async (bytes, work) => {
    if (used + bytes > maxBytes) throw new Refused(503);
    used += bytes;
    try { return await work(); } finally { used -= bytes; }
  };
}
