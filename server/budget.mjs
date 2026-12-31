/* Keeps the bill under a fixed amount a month. The server counts what it costs itself, because the figures of Google come hours later.
   Free allowances are not subtracted, so the real bill is lower. What an item costs is counted when it is sent, pickup included,
   and sending stops well before the rest: so what is accepted can still be picked up. */

import { Refused } from '../public/shared/problems.js';

/* Prices of Google in dollars, December 2026: https://cloud.google.com/run/pricing and https://cloud.google.com/vpc/pricing */
const PER_BYTE = 0.12 / 1024 ** 3; // traffic to the internet
const PER_MS = (0.000024 + 4 * 0.0000025) / 1000; // one processor and 4 GB of memory (see deploy.sh), while there is a request
const PER_REQUEST = 0.4 / 1e6;
const PER_ITEM = 0.00005; // about ten calls to the bucket
const LEAST_MS = 100; // Google rounds up to this

/* What stops when, in dollars a month. First large files, then sending, and in the end everything. $9 is less than €10, tax included. */
export const STOPS = { large: 5, send: 7, all: 9 };

const TELL = 0.01; // the servers tell each other what they spent per cent,
const LISTEN_MS = 5 * 60_000; // and at least this often when something is sent

export function createBudget({ store, now, stops = STOPS }) {
  let month = '', known = 0, mine = 0, asked = -Infinity; // the total of all servers, what this one hasn't told yet, and when it last did
  let busy = 0, since = 0;

  const add = (dollars) => { mine += dollars; };

  /** Exchanges totals with the other servers. */
  async function settle() {
    const date = new Date(now());
    const current = date.toISOString().slice(0, 7);
    if (current !== month) { if (month) mine = 0; month = current; known = 0; asked = -Infinity; }
    if (mine < TELL && now() - asked < LISTEN_MS) return;
    const telling = mine;
    mine = 0; // before waiting, or a second request tells it again
    asked = now();
    try {
      const total = await store.addUp(`cost-${month}`, telling, Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1));
      if (total === null) mine += telling; else known = Math.max(known, total);
    } catch (e) { mine += telling; throw e; }
  }

  return {
    settle,
    /** Refuses when the money for this is used up. `what` is a name from STOPS. */
    check(what) {
      if (known + mine >= stops[what]) throw new Refused(509, what === 'all' ? 'This site has used up its budget for this month. It’s back on the 1st.' : undefined);
    },
    item: (bytes) => add(bytes * PER_BYTE + PER_ITEM),
    traffic: (bytes) => add(bytes * PER_BYTE),
    /** Counts the time that at least one request is busy, which is what Google charges. Gives the function that ends it. */
    request() {
      add(PER_REQUEST);
      if (!busy++) since = now();
      return () => {
        const until = now();
        busy--;
        add((busy ? until - since : Math.max(until - since, LEAST_MS)) * PER_MS);
        since = until;
      };
    },
  };
}
