/* The list of what can be sent. The file picker, Android's share menu, the iPhone shortcut and the checks all use this one. */

const MICROSOFT = 'application/vnd.openxmlformats-officedocument.';
const OPEN = 'application/vnd.oasis.opendocument.';

const byKind = {
  // Every current browser can draw these, so they are shown and copied.
  image: ['png', 'jpg', 'jpeg', 'gif', 'webp', 'avif', 'bmp'],
  // Pictures that only some browsers can draw, so they are downloaded, and shown where that works.
  picture: ['heic', 'heif', 'tif', 'tiff', 'ico', 'jxl'],
  // Straight from a camera or from Photoshop: of use only as they are.
  original: ['psd', 'dng', 'cr2', 'nef', 'arw'],
  video: ['mp4', 'm4v', 'mov', 'webm'],
  document: ['pdf', 'docx', 'xlsx', 'pptx', 'odt', 'ods', 'odp', 'pages', 'numbers', 'key', 'csv', 'tsv', 'ics', 'vcf'],
  // Can hold anything, so the receiver gets a warning with these.
  archive: ['zip', 'apk'],
  text: ['txt', 'md', 'json'],
};

export const { image: IMAGES, picture: PICTURES, original: ORIGINALS, video: VIDEOS, document: DOCUMENTS, archive: ARCHIVES, text: TEXTS } = byKind;

/** Pictures that can move. On a clipboard they would stop. */
export const ANIMATED = ['gif'];

/** The official type of a file, so that the receiver's device picks the right app. The rest has none that devices agree on. */
const MIME = {
  heic: 'image/heic', heif: 'image/heif', tif: 'image/tiff', tiff: 'image/tiff', ico: 'image/x-icon', jxl: 'image/jxl',
  mp4: 'video/mp4', m4v: 'video/mp4', mov: 'video/quicktime', webm: 'video/webm',
  pdf: 'application/pdf', csv: 'text/csv', tsv: 'text/tab-separated-values', ics: 'text/calendar', vcf: 'text/vcard',
  docx: `${MICROSOFT}wordprocessingml.document`, xlsx: `${MICROSOFT}spreadsheetml.sheet`, pptx: `${MICROSOFT}presentationml.presentation`,
  zip: 'application/zip', apk: 'application/vnd.android.package-archive',
  odt: `${OPEN}text`, ods: `${OPEN}spreadsheet`, odp: `${OPEN}presentation`,
};
export const UNKNOWN_TYPE = 'application/octet-stream';

/** File extensions with a dot, as file pickers want them. */
export const EXTENSIONS = Object.values(byKind).flat().map((ext) => `.${ext}`);

/** Android's share menu looks at these as well. */
export const MIME_TYPES = [
  'text/plain', 'image/*', 'text/x-vcard', 'application/x-zip-compressed',
  ...['mp4', 'mov', 'webm', 'pdf', 'csv', 'ics', 'vcf', 'docx', 'xlsx', 'pptx', 'odt', 'ods', 'odp', 'zip', 'apk'].map((ext) => MIME[ext]),
];

/** The answers of the checks. */
export const image = (ext) => ({ kind: 'image', ext, type: `image/${ext === 'jpg' ? 'jpeg' : ext}` });
export const file = (ext) => ({ kind: 'file', ext, type: MIME[ext] ?? UNKNOWN_TYPE });
export const text = (ext = 'txt') => ({ kind: 'text', ext, type: 'text/plain' });
export const refuse = (why) => ({ refused: why });

export const ACTIVE = refuse('This document has macros, scripts or embedded files in it. Those can carry viruses, so they don’t work here.');
export const OLD_OFFICE = refuse('Old Office files can carry viruses, so they don’t work here. Save it as docx, xlsx, pptx or PDF and try again.');
