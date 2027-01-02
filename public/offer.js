/* How each kind of thing is best handed over on the device that picks it up. This only decides; pickup.js does it.

     text                         copy; a link can also be opened, and a text file also saved under its own name
     png jpg webp avif bmp        show and copy; also save
     gif                          show and save, because a copy would be one still picture
     heic heif tif tiff jxl ico   save; also show and copy when this browser can draw it (Safari draws most of them)
     mp4 m4v mov webm             save; also play when this browser can, and on phones the share sheet puts it between the photos
     pdf                          save; also open, when this browser has a PDF viewer
     ics vcf                      save; on an iPhone in Safari open instead, straight into Calendar or Contacts
     zip apk                      save, with a word of warning before the pickup
     everything else              save: only its own app can do something with it */

import { ANIMATED, PICTURES, VIDEOS } from './shared/kinds/types.js';

const APPLE_ONLY = 'It opens on an iPhone, iPad or Mac, or at icloud.com.';
const HEIC = 'It’s a HEIC photo. iPhones, iPads and Macs open it; other devices may need an extra app.';
const ADVICE = {
  ics: 'Open it to add it to your calendar.', vcf: 'Open it to add it to your contacts.',
  apk: 'Open it on an Android phone to install it.',
  pages: APPLE_ONLY, numbers: APPLE_ONLY, key: APPLE_ONLY, heic: HEIC, heif: HEIC,
};
const CARE = {
  zip: 'We can’t see what’s inside a zip file. Only open it if you know who sent it.',
  apk: 'This is an Android app. Only install it if you know who sent it.',
};
const ADD = { ics: 'Add to your calendar', vcf: 'Add to your contacts' };

const extensionOf = (name = '') => name.split('.').pop();

/** What a device can do that matters here. Browsers on an iPhone that are not Safari can't hand things to Calendar. */
export const deviceOf = ({ userAgent, platform, maxTouchPoints, pdfViewerEnabled }) => {
  const ios = /iPhone|iPad|iPod/.test(userAgent) || (platform === 'MacIntel' && maxTouchPoints > 1); // iPads say they are a Mac
  return { ios, adds: ios && /Version\/\S+ .*Safari\//.test(userAgent), pdf: Boolean(pdfViewerEnabled) };
};

/** Gives { main, verb, draw, play, open, care, advice }:
      main    what the big button does: 'copy', 'save' or 'open'
      verb    what it says before the pickup
      draw    try to show it as a picture
      play    try to show it as a video
      open    the words for opening it in a new tab, if that is of use
      care    the warning before the pickup
      advice  what to do with the saved file */
export function offerFor({ kind, name }, device) {
  const ext = extensionOf(name);
  if (kind === 'text') return { main: 'copy', verb: 'Copy' };
  if (kind === 'image' && !ANIMATED.includes(ext)) return { main: 'copy', verb: 'Copy', draw: true };
  if (ADD[ext] && device.adds) return { main: 'open', verb: 'Get it', open: ADD[ext] };
  const play = VIDEOS.includes(ext);
  return {
    main: 'save',
    verb: 'Download',
    draw: kind === 'image' || PICTURES.includes(ext),
    play,
    open: ext === 'pdf' && device.pdf ? 'Open the PDF' : undefined,
    care: CARE[ext] ?? 'Only open files from someone you know.',
    advice: play && device.ios ? 'To put it in your photos, tap Save or share.' : ADVICE[ext],
  };
}

/** The address, when a text is nothing but one link. Only web links: others could start something. */
export function linkIn(text) {
  const link = text.trim();
  return /^https?:\/\/\S+$/i.test(link) && URL.canParse(link) ? link : undefined;
}
