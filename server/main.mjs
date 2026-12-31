/* Starts the server. Settings come from the environment; README.md lists them. */

import { createApp } from './app.mjs';
import { bucketStore, memoryStore } from './store.mjs';

const { PORT = 8080, APP_NAME, BUCKET, BASE_URL, TTL_MINUTES = 60, VERSION, SOURCE, HTTP2, K_SERVICE } = process.env;
if (K_SERVICE && !BUCKET) throw new Error('BUCKET is required on Cloud Run');

const store = BUCKET ? await bucketStore(BUCKET) : memoryStore();
const app = createApp({
  store, name: APP_NAME, baseUrl: BASE_URL?.replace(/\/$/, ''), ttlMs: TTL_MINUTES * 60_000,
  http2: HTTP2 === '1', version: VERSION || undefined, source: SOURCE || undefined,
});
app.listen(PORT, () => console.log(`Listening on ${PORT}, ${BUCKET ? `bucket ${BUCKET}` : 'memory only'}`));

// Once a minute locally; on Cloud Run, Cloud Scheduler calls /api/sweep instead.
if (!BUCKET) setInterval(() => store.sweep(Date.now()), 60_000).unref();
process.on('SIGTERM', () => app.close(() => process.exit(0)));
