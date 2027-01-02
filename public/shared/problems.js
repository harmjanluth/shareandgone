/* Everything that can go wrong and has a normal explanation, with the words people get to see. */

const MAX_MB = 100; // a phone still encrypts this in a few seconds, and it keeps the bill small
export const MAX_BYTES = MAX_MB * 1024 * 1024;
export const MAX_SIZE = `${MAX_MB} MB`;

export const PROBLEMS = {
  400: 'There is nothing to send yet. Type or paste something first.',
  404: 'This link is not complete.',
  410: 'This was already picked up, or it expired.',
  413: `That is too big. The limit is ${MAX_SIZE}.`,
  415: 'That kind of file doesn’t work. Send text, an image, a short video, a document such as PDF, Word or Excel, a zip file or an Android app (APK).',
  429: 'That is a lot in a short time. Try again later.',
  500: 'Something went wrong. Try again.',
  502: `It didn’t arrive. It may be too big: the limit is ${MAX_SIZE}. If not, try again.`, // from the iPhone shortcut
  503: 'It is very busy right now. Try again in a moment.',
  507: 'So much was sent today that the site is full. Try again tomorrow.',
  509: 'The site has reached its limit for this month. Text and small files may still work. The rest is back on the 1st.',
};

/** `status` is an HTTP status, also where no HTTP is involved, so browser and server speak the same language. */
export class Refused extends Error {
  constructor(status, message = PROBLEMS[status] ?? PROBLEMS[500]) {
    super(message);
    this.status = status;
  }
}
