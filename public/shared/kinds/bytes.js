/* Small helpers to read binary files. */

import { Inflate, Unzlib } from '../../vendor/fflate.js';

/** One character for each byte, so that text searches work on binary files. */
export function latin1(bytes, from = 0, to = bytes.length) {
  const parts = [];
  for (let at = Math.max(0, from); at < Math.min(to, bytes.length); at += 0x8000) {
    parts.push(String.fromCharCode.apply(null, bytes.subarray(at, Math.min(at + 0x8000, to))));
  }
  return parts.join('');
}

export const u16 = (bytes, at) => bytes[at] | (bytes[at + 1] << 8);
export const u32 = (bytes, at) => (u16(bytes, at) | (u16(bytes, at + 2) << 16)) >>> 0;

/** The two ways to pack: zip files leave out the header that PDF files have. */
export const FROM_ZIP = Inflate;
export const FROM_PDF = Unzlib;

/** Unpacks pieces, but never more than `budget` bytes in total: a small file can hide gigabytes. Null means refuse. */
export function unpacker(budget) {
  return (Format, packed) => {
    const parts = [];
    let size = 0;
    const stream = new Format((part) => { parts.push(part); size += part.length; });
    try {
      // In small steps, so a bomb is stopped soon after it passes the budget. A cut off ending is fine.
      for (let at = 0; at < packed.length && size <= budget; at += 0x4000) stream.push(packed.subarray(at, at + 0x4000), false);
    } catch { return null; }
    budget -= size;
    return budget < 0 ? null : parts.map((part) => latin1(part)).join('');
  };
}
