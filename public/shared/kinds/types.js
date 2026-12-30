/* The list of what can be sent. The file picker, Android's share menu, the iPhone shortcut and the checks all use this one. */

const byKind = {
  // Every current browser can draw these, so they are shown and copied.
  image: ['png', 'jpg', 'jpeg', 'gif', 'webp', 'avif', 'bmp'],
  // Pictures that are only downloaded.
  picture: ['heic', 'heif', 'tif', 'tiff', 'ico', 'jxl'],
  // Straight from a camera or from Photoshop: of use only as they are.
  original: ['psd', 'dng', 'cr2', 'nef', 'arw'],
  document: ['pdf', 'docx', 'xlsx', 'pptx', 'odt', 'ods', 'odp', 'pages', 'numbers', 'key', 'csv', 'tsv', 'ics', 'vcf'],
  text: ['txt', 'md', 'json'],
};

export const { image: IMAGES, picture: PICTURES, original: ORIGINALS, document: DOCUMENTS, text: TEXTS } = byKind;

/** File extensions with a dot, as file pickers want them. */
export const EXTENSIONS = Object.values(byKind).flat().map((ext) => `.${ext}`);

/** Android's share menu looks at these as well. */
export const MIME_TYPES = [
  'text/plain', 'image/*', 'application/pdf', 'text/csv', 'text/calendar', 'text/vcard', 'text/x-vcard',
  ...['wordprocessingml.document', 'spreadsheetml.sheet', 'presentationml.presentation'].map((t) => `application/vnd.openxmlformats-officedocument.${t}`),
  ...['text', 'spreadsheet', 'presentation'].map((t) => `application/vnd.oasis.opendocument.${t}`),
];

/** The answers of the checks. */
export const image = (ext) => ({ kind: 'image', ext, type: `image/${ext === 'jpg' ? 'jpeg' : ext}` });
export const file = (ext) => ({ kind: 'file', ext, type: 'application/octet-stream' });
export const text = () => ({ kind: 'text', ext: 'txt', type: 'text/plain' });
export const refuse = (why) => ({ refused: why });

export const ACTIVE = refuse('This document has macros, scripts or embedded files in it. Those can carry viruses, so they don’t work here.');
export const OLD_OFFICE = refuse('Old Office files can carry viruses, so they don’t work here. Save it as docx, xlsx, pptx or PDF and try again.');
