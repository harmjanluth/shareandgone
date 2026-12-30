/* Does a live site serve exactly the code in this folder?  npm run check-live [-- https://…]

   This matters because the pages do the encrypting. It compares every page, script and other file, byte for byte, with
   what this source makes of it. It can't look inside the server; README.md says what that means. */

import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createPages } from '../server/pages.mjs';

const base = (process.argv[2] ?? 'https://shareandgone.com').replace(/\/$/, '');
const git = (...args) => execFileSync('git', args, { encoding: 'utf8' }).trim();
const get = (path) => fetch(base + path, { redirect: 'error', cache: 'no-store' });

const live = await (await get('/version.json')).json();
if (!live.version) throw new Error(`${base} doesn't say which version it is.`);
console.log(`${base} says it runs ${live.source}/commit/${live.version}`);
if (git('rev-parse', 'HEAD') !== live.version) throw new Error(`This folder holds another version. First: git checkout ${live.version}`);
if (git('status', '--porcelain')) throw new Error('This folder has changes of its own. Use a clean copy.');

const pages = createPages(live);
let different = 0;
const paths = await pages.paths();
for (const path of paths) {
  const res = await get(path);
  const same = res.ok && Buffer.from(await res.arrayBuffer()).equals(Buffer.from((await pages.get(path)).content));
  if (!same) { different++; console.log(`✖ ${path} is different`); }
}

// The one script from elsewhere. Browsers refuse it when it differs from the fingerprint in the pages, and then nothing is counted.
const [, script, , fingerprint] = /<script src="(https:[^"]+)"([^>]*)integrity="sha384-([^"]+)"/.exec((await pages.get('/')).content);
const now = createHash('sha384').update(await (await fetch(script)).bytes()).digest('base64');
console.log(now === fingerprint ? `✔ ${script} is the version these pages accept.` : `! ${script} was changed. Browsers refuse it, so nothing is counted until its new version is read and accepted.`);

console.log(different ? `${different} of ${paths.length} files are different.` : `✔ All ${paths.length} files are the same as the source.`);
process.exitCode = different ? 1 : 0;
