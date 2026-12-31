/* Can this PDF run something when it opens? */

import { FROM_PDF, latin1, unpacker } from './bytes.js';

const BUDGET = 40 * 1024 * 1024;

/** PDF names can be spelled with codes: /J#61vaScript. */
const spellOut = (s) => s.replace(/#([0-9a-f]{2})/gi, (_, code) => String.fromCharCode(parseInt(code, 16)));
/** Finds these names in one go, however they are spelled. Rewriting a file of 100 MB first would take seconds. */
const spelled = (word) => [...word].map((letter) => `(?:${letter}|#${letter.charCodeAt(0).toString(16).replace(/[a-f]/, (x) => `[${x}${x.toUpperCase()}]`)})`).join('');
const ACTION = new RegExp(`/(?:${['JavaScript', 'JS', 'Launch'].map(spelled).join('|')})(?![A-Za-z0-9])`);
const hasAction = (s) => ACTION.test(s);

export function pdfCanRun(bytes) {
  const pdf = latin1(bytes);
  // Whoever hides an action by pretending it is inside a stream is still caught by the plain words.
  if (pdf.includes('/JavaScript') || pdf.includes('/Launch')) return true;

  // "/JS" is short enough to turn up by chance in packed pictures, so only the parts between the streams are read.
  const locked = pdf.slice(-4096).includes('/Encrypt');
  const unpack = unpacker(BUDGET);
  for (let at = 0; at < pdf.length;) {
    const start = pdf.indexOf('stream', at);
    const between = pdf.slice(at, start < 0 ? pdf.length : start);
    if (hasAction(between)) return true;
    if (start < 0) return false;

    const found = pdf.indexOf('endstream', start + 6);
    const end = found < 0 ? pdf.length : found;
    const head = between.includes('/') ? lastObject(between) : '';
    // Object streams are the one place inside a stream where actions can live.
    // With a password on it nobody can look inside, so that is let through.
    if (head.includes('/ObjStm') && !locked) {
      const from = start + 6 + /^\r?\n?/.exec(pdf.slice(start + 6, start + 8))[0].length;
      const plain = head.includes('/Filter') ? unpack(FROM_PDF, bytes.subarray(from, end)) : pdf.slice(from, end);
      if (plain === null || hasAction(plain)) return true;
    }
    at = end + 9;
  }
  return false;
}

/** The description of the stream that follows. */
function lastObject(between) {
  const near = spellOut(between.slice(-1000));
  return near.slice(near.lastIndexOf(' obj') + 1);
}
