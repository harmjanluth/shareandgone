/* Everything that can go wrong and has a normal explanation, with the words people get to see. */

export const MAX_BYTES = 20 * 1024 * 1024;

export const PROBLEMS = {
  400: 'There is nothing to send yet. Type or paste something first.',
  404: 'This link is not complete.',
  410: 'This was already picked up, or it expired.',
  413: `That is too big. The limit is ${MAX_BYTES / 1024 / 1024} MB.`,
  415: 'That kind of file doesn’t work. Send text, an image, or a document such as PDF, Word or Excel.',
  429: 'That is a lot in one minute. Try again in a moment.',
  500: 'Something went wrong. Try again.',
  503: 'It is very busy right now. Try again in a moment.',
};

/** `status` is an HTTP status, also where no HTTP is involved, so browser and server speak the same language. */
export class Refused extends Error {
  constructor(status, message = PROBLEMS[status] ?? PROBLEMS[500]) {
    super(message);
    this.status = status;
  }
}
