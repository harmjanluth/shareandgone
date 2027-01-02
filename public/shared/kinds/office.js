/* Modern documents and Android apps are zip files too. Their list of contents tells which kind.
   A plain zip or an app can hold anything, and that is not looked into: the receiver is told so (../../offer.js). */

import { FROM_ZIP, latin1, u16, u32, unpacker } from './bytes.js';
import { ACTIVE, ARCHIVES, file } from './types.js';

const BUDGET = 20 * 1024 * 1024;
/** What only a document has at the top of its list. */
const DOCUMENT = /^(\[Content_Types\]\.xml$|mimetype$|Index\/|Index\.zip$)/i;
const RUNS = /vbaProject|macrosheets[/\\]|activeX[/\\]|oleObject/i;

/** `said` is the extension in the name, if there is one. */
export function checkZip(bytes, oneOf, said) {
  const entries = zipEntries(bytes);
  if (!entries) return null;
  const likeDocument = entries.some((e) => DOCUMENT.test(e.name));
  const answer = likeDocument && entries.every((e) => e.clear) ? checkDocument(entries, oneOf) : null;
  if (answer) return answer;
  // Only what is called zip or apk, or has no name, as from the iPhone shortcut. So a broken or odd document stays refused.
  const mayBeArchive = said ? ARCHIVES.includes(said) : !likeDocument;
  return mayBeArchive ? archive(entries.map((e) => e.name)) : null;
}

function archive(names) {
  const isApp = names.includes('AndroidManifest.xml') && names.some((n) => /^(classes\.dex|resources\.arsc|lib\/.+|META-INF\/.+)$/.test(n));
  return file(isApp ? 'apk' : 'zip');
}

function checkDocument(entries, oneOf) {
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

/** The files in a zip, or null when the list is broken. One is not `clear` when it is locked, packed in an unusual way, or there
    twice: two programs could then see two different documents. In a plain zip or an app that is normal. */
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
    const clear = !locked && !seen.has(name.toLowerCase()) && (method === 0 || method === 8);
    seen.add(name.toLowerCase());

    if (start + 30 > bytes.length || u32(bytes, start) !== FILE) return null;
    const data = start + 30 + u16(bytes, start + 26) + u16(bytes, start + 28);
    entries.push({ name, clear, packed: method === 8, bytes: bytes.subarray(data, data + size) });
    at += 46 + nameLength + u16(bytes, at + 30) + u16(bytes, at + 32);
  }
  return at === end ? entries : null;
}
