/* The pages and files that visitors get. scripts/check-live.mjs uses this same code to compare a live site with the source. */

import { readFile, readdir } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import { EXTENSIONS, MIME_TYPES } from '../public/shared/kinds/types.js';
import { MAX_SIZE, Refused } from '../public/shared/problems.js';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const PUBLIC = join(ROOT, 'public');
const VIEWS = join(ROOT, 'views');

const VIEW_OF = { '/': 'home', '/s': 'sent', '/p': 'pickup' };
export const isPage = (path) => Object.hasOwn(VIEW_OF, path);

const TYPES = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css', '.js': 'text/javascript', '.svg': 'image/svg+xml', '.png': 'image/png',
  '.woff2': 'font/woff2', '.webmanifest': 'application/manifest+json', '.shortcut': 'application/x-apple-shortcut',
  '.txt': 'text/plain; charset=utf-8', '.xml': 'application/xml',
};
const TEMPLATED = ['.html', '.webmanifest', '.txt', '.xml'];

/** site: { name, origin, version, source } */
export function createPages(site) {
  const words = {
    NAME: site.name,
    ORIGIN: site.origin,
    MAX_SIZE,
    EXTENSIONS: EXTENSIONS.join(','),
    ANDROID_ACCEPTS: JSON.stringify([...MIME_TYPES, ...EXTENSIONS]),
    VERSION: site.version && site.source
      ? `<a href="${site.source}/commit/${site.version}">Version ${site.version.slice(0, 7)}</a>. <a href="${site.source}#check-it-yourself">Check it yourself</a>.`
      : '',
  };
  /** {{WORD}} becomes a value from above, {{> file}} a piece from views/parts. */
  async function fill(template) {
    for (const [tag, part] of template.matchAll(/\{\{> ([a-z]+)\}\}/g)) {
      const piece = await readFile(join(VIEWS, 'parts', `${part}.html`), 'utf8');
      template = template.replaceAll(tag, () => piece.trimEnd());
    }
    return template.replace(/\{\{([A-Z_]+)\}\}/g, (tag, word) => words[word] ?? tag);
  }

  async function view(name) {
    return { type: TYPES['.html'], content: await fill(await readFile(join(VIEWS, `${name}.html`), 'utf8')), cache: 'no-store' };
  }

  return {
    missing: () => view('missing'),

    async get(path) {
      if (isPage(path)) return view(VIEW_OF[path]);
      const file = normalize(path).replace(/^[/\\]+/, '');
      const ext = extname(file);
      if (!TYPES[ext] || file.includes('..')) throw new Refused(404);
      const content = await readFile(join(PUBLIC, file)).catch(() => { throw new Refused(404); });
      return {
        type: TYPES[ext],
        content: TEMPLATED.includes(ext) ? await fill(content.toString()) : content,
        cache: file.startsWith('fonts/') ? 'public, max-age=31536000, immutable' : 'public, max-age=300',
        ...(ext === '.shortcut' && { download: `${site.name.replace(/[^\w .-]/g, '')}.shortcut` }),
      };
    },

    /** Every address that serves something, for the live check. */
    async paths() {
      const files = await readdir(PUBLIC, { recursive: true, withFileTypes: true });
      return [...Object.keys(VIEW_OF), ...files
        .filter((f) => f.isFile() && TYPES[extname(f.name)])
        .map((f) => join(f.parentPath, f.name).slice(PUBLIC.length))];
    },
  };
}
