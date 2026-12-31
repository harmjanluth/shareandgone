/* Everything that can go wrong and has a normal explanation, with the words people get to see. */

const MAX_MB = 30; // Cloud Run takes no more than 32 MB at once, and encrypting adds a little
export const MAX_BYTES = MAX_MB * 1024 * 1024;
export const MAX_SIZE = `${MAX_MB} MB`;

export const PROBLEMS = {
  400: 'There is nothing to send yet. Type or paste something first.',
  404: 'This link is not complete.',
  410: 'This was already picked up, or it expired.',
  413: `That is too big. The limit is ${MAX_SIZE}.`,
  415: 'That kind of file doesn’t work. Send text, an image, a short video, or a document such as PDF, Word or Excel.',
  429: 'That is a lot in one minute. Try again in a moment.',
  500: 'Something went wrong. Try again.',
  502: `It didn’t arrive. It may be too big: the limit is ${MAX_SIZE}. If not, try again.`, // from the iPhone shortcut
  503: 'It is very busy right now. Try again in a moment.',
};

/** `status` is an HTTP status, also where no HTTP is involved, so browser and server speak the same language. */
export class Refused extends Error {
  constructor(status, message = PROBLEMS[status] ?? PROBLEMS[500]) {
    super(message);
    this.status = status;
  }
}
