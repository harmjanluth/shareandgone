/* Modern documents are zip files. Their list of contents tells which kind; a zip that is no document is refused. */

import { FROM_ZIP, latin1, u16, u32, unpacker } from './bytes.js';
import { ACTIVE, file } from './types.js';

const BUDGET = 20 * 1024 * 1024;
const RUNS = /vbaProject|macrosheets[/\\]|activeX[/\\]|oleObject/i;

export function checkZip(bytes, oneOf) {
  const entries = zipEntries(bytes);
  if (!entries) return null;
  const names = entries.map((e) => e.name);
  const hasFolder = (folder) => names.some((n) => n.startsWith(folder));

  if (names.some((n) => RUNS.test(n))) return ACTIVE;
  if (names.includes('[Content_Types].xml')) return microsoft(entries, hasFolder);
  if (names[0] === 'mimetype') return openDocument(entries[0], names);
  if (hasFolder('Index/') || names.includes('Index.zip')) return oneOf(['pages', 'numbers', 'key']);
  return null;
}

function microsoft(entries, hasFolder) {
  const ext = hasFolder('word/') ? 'docx' : hasFolder('xl/') ? 'xlsx' : hasFolder('ppt/') ? 'pptx' : null;
  if (!ext) return null;
  // The names can be made up, so also read what the document itself says it is linked to.
  const unpack = unpacker(BUDGET);
  for (const entry of entries) {
    if (entry.name !== '[Content_Types].xml' && !/\.rels$/i.test(entry.name)) continue;
    const xml = entry.packed ? unpack(FROM_ZIP, entry.bytes) : latin1(entry.bytes);
    if (xml === null) return null;
    if (xmlCanRun(xml)) return ACTIVE;
  }
  return file(ext);
}

function openDocument(first, names) {
  const what = /^application\/vnd\.oasis\.opendocument\.(text|spreadsheet|presentation)$/.exec(first.packed ? '' : latin1(first.bytes).trim())?.[1];
  if (!what) return null;
  // Macros in these live in Basic/ or Scripts/.
  if (names.some((n) => /^(Basic\/|Scripts\/|Object )/i.test(n))) return ACTIVE;
  return file({ text: 'odt', spreadsheet: 'ods', presentation: 'odp' }[what]);
}

function xmlCanRun(xml) {
  if (xml.includes('\0')) return true; // another encoding, which no Office program writes: someone is hiding something
  const plain = xml.replace(/&#(?:x([0-9a-f]{1,6})|([0-9]{1,7}));/gi, (_, hex, decimal) => String.fromCharCode(hex ? parseInt(hex, 16) : decimal));
  if (/vbaProject|macroEnabled|macrosheet|activeX/i.test(plain)) return true;
  return plain.split('<').filter((tag) => /Relationship\s/.test(tag.slice(0, 80))).some((link) => {
    if (/relationships\/(oleObject|control)["']/i.test(link)) return true;
    // A template or frame that is fetched from elsewhere when the document opens. One on the writer's own disk is normal.
    return /relationships\/(attachedTemplate|frame|subDocument)["']/i.test(link)
      && /Target\s*=\s*["']\s*(https?:|ftp:|\\\\|file:[/\\]{2}(?![/\\]))/i.test(link);
  });
}

/** The files in a zip, or null when it can be read in more than one way: two programs could then see two different documents. */
function zipEntries(bytes) {
  const LIST_END = 'PK\x05\x06', LIST_ITEM = 0x02014b50, FILE = 0x04034b50;
  const end = latin1(bytes).lastIndexOf(LIST_END);
  if (end < 0 || end + 22 > bytes.length || end + 22 + u16(bytes, end + 20) !== bytes.length) return null;

  const entries = [], seen = new Set();
  let at = u32(bytes, end + 16);
  for (let left = u16(bytes, end + 10); left > 0; left--) {
    if (at + 46 > end || u32(bytes, at) !== LIST_ITEM) return null;
    const locked = u16(bytes, at + 8) & 1, method = u16(bytes, at + 10), size = u32(bytes, at + 20);
    const nameLength = u16(bytes, at + 28), start = u32(bytes, at + 42);
    const name = new TextDecoder().decode(bytes.subarray(at + 46, at + 46 + nameLength));
    if (locked || seen.has(name.toLowerCase()) || (method !== 0 && method !== 8)) return null;
    seen.add(name.toLowerCase());

    if (start + 30 > bytes.length || u32(bytes, start) !== FILE) return null;
    const data = start + 30 + u16(bytes, start + 26) + u16(bytes, start + 28);
    entries.push({ name, packed: method === 8, bytes: bytes.subarray(data, data + size) });
    at += 46 + nameLength + u16(bytes, at + 30) + u16(bytes, at + 32);
  }
  return at === end ? entries : null;
}
