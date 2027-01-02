/* What is it, and is it safe enough? The bytes decide. The name only chooses between types that look the same inside,
   such as a tiff and a raw photo.

     text   shown and copied
     image  shown and copied
     file   downloaded; ../../offer.js says which ones the receiver can also see or open

   Everything else is refused: programs, other archives than zip, Office files from before 2007, and documents that can run something.
   Code, HTML and SVG arrive as plain text, so nothing here can start by itself. Zip files and Android apps are taken without
   looking at what is in them, always end in .zip or .apk, and the receiver is told to be careful.

   This runs in the sender's browser, again in the receiver's browser, and on the server for what the iPhone shortcut sends. */

import { latin1, u32 } from './bytes.js';
import { checkZip } from './office.js';
import { pdfCanRun } from './pdf.js';
import { ACTIVE, OLD_OFFICE, TEXTS, file, image, text } from './types.js';

export { cleanName } from './name.js';

// A cell like =cmd|' /C calc'!A1 asks a spreadsheet program to start something.
const DDE = /[=+@-]\s{0,9}[a-z][\w.\\: ]{0,60}\|[^!|\n]{0,200}!/i;

/** Gives { kind, ext, type }, or { refused: why }, or null for something unknown. */
export function identify(bytes, name = '') {
  const said = /\.([a-z0-9]{1,8})$/i.exec(name)?.[1].toLowerCase();
  /** The type the name gives, if it is one of these; else the usual one. */
  const oneOf = (list, usual) => (list.includes(said) ? file(said) : usual ? file(usual) : null);

  for (const look of [picture, video, document]) {
    const answer = look(bytes, oneOf, said);
    if (answer !== undefined) return answer; // undefined: not one of mine; null: one of mine, but not a kind we take
  }
  return words(bytes, said, oneOf);
}

function picture(bytes, oneOf) {
  const starts = (mark, at = 0) => latin1(bytes, at, at + mark.length) === mark;

  if (starts('\x89PNG\r\n\x1a\n')) return image('png');
  if (starts('\xff\xd8\xff')) return image('jpg');
  if (starts('GIF87a') || starts('GIF89a')) return image('gif');
  if (starts('RIFF') && starts('WEBP', 8)) return image('webp');
  // "BM" is also how a text can start, so the size inside must be right too.
  if (starts('BM') && bytes.length > 26 && u32(bytes, 2) === bytes.length && u32(bytes, 6) === 0) return image('bmp');
  if (starts('ftyp', 4)) {
    const brands = latin1(bytes, 8, Math.min((bytes[2] << 8) | bytes[3], 256));
    if (/avif|avis/.test(brands)) return image('avif');
    return /hei[cxms]|hev[cxms]|mif1|msf1/.test(brands) ? oneOf(['heic', 'heif'], 'heic') : undefined;
  }
  if (starts('II*\0') || starts('MM\0*')) return oneOf(['tif', 'tiff', 'dng', 'cr2', 'nef', 'arw'], 'tiff');
  if (starts('8BPS')) return file('psd');
  if (starts('\0\0\0\x0cJXL \r\n\x87\n')) return file('jxl');
  if (starts('\xff\x0a')) return oneOf(['jxl']);
  if (starts('\0\0\x01\0')) return oneOf(['ico']);
  return undefined;
}

function video(bytes, oneOf) {
  if (latin1(bytes, 4, 8) === 'ftyp') {
    const brand = latin1(bytes, 8, 12);
    if (brand === 'qt  ') return file('mov');
    return /^(iso[m2-9]|mp4[12]|avc1|M4V |MSNV|dash)$/.test(brand) ? oneOf(['mp4', 'm4v'], 'mp4') : null; // the rest is sound, or rare
  }
  // Matroska files start the same way, but few devices play those.
  if (latin1(bytes, 0, 4) === '\x1aE\xdf\xa3') return latin1(bytes, 4, 64).includes('webm') ? file('webm') : null;
  return undefined;
}

function document(bytes, oneOf, said) {
  const start = latin1(bytes, 0, 32);
  if (/^\s*%PDF-/.test(start)) return pdfCanRun(bytes) ? ACTIVE : file('pdf');
  if (start.startsWith('\xd0\xcf\x11\xe0\xa1\xb1\x1a\xe1')) return OLD_OFFICE;
  if (start.startsWith('PK\x03\x04')) return checkZip(bytes, oneOf, said);
  return undefined;
}

function words(bytes, said, oneOf) {
  if (bytes.includes(0)) return null;
  // Excel often saves these in an older encoding, so they need not be UTF-8.
  if (said === 'csv' || said === 'tsv') return DDE.test(latin1(bytes)) ? ACTIVE : file(said);
  try { new TextDecoder('utf-8', { fatal: true }).decode(bytes); } catch { return null; }
  return oneOf(['ics', 'vcf']) ?? text(TEXTS.includes(said) ? said : 'txt');
}
