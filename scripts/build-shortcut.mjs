/* Builds and signs the iPhone shortcut:  npm run shortcut -- https://example.com "Share and gone"

   Signing needs a Mac that is signed in to iCloud; Apple's own `shortcuts` command does it. A signed file is different
   every time, so the result is kept in git, next to this source.

   Shortcuts can't encrypt. So links and texts are put behind the # of our own page, which encrypts them in the browser.
   Photos, videos and files don't fit there: they go to /api/drop, and the server encrypts them. */

import { execFileSync } from 'node:child_process';
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DOCUMENTS, IMAGES, ORIGINALS, PICTURES, VIDEOS } from '../public/shared/kinds/types.js';

const OUT = fileURLToPath(new URL('../public/send.shortcut', import.meta.url));
const LONGEST_IN_ADDRESS = 20_000; // characters; browsers take more, but not all of them take much more
const LINK = '^\\s*https?://\\S+\\s*$';
/* From 105 MB, which is just over the limit of the site, so that nobody waits for that upload. Shortcuts writes a size as "45.3 MB", with a comma
   or "Mo" in some languages. A size written in another way doesn't match, and then the answer of the server decides. */
const TOO_BIG = '^\\s*((10[5-9]|1[1-9]\\d|[2-9]\\d\\d|\\d{4,})([.,]\\d+)?\\s*M[Bo]|\\d+([.,]\\d+)?\\s*[GT][Bo])\\s*$';
const isOneOf = (extensions) => `^\\.?(${extensions.join('|')})$`;

/* ------------------------------------------- writing in Apple's file format */

const steps = [];
let ids = 0;
const newId = () => `00000000-0000-4000-8000-${String(++ids).padStart(12, '0')}`;

const variable = (value) => ({ Value: value, WFSerializationType: 'WFTextTokenAttachment' });
const INPUT = variable({ Type: 'ExtensionInput' });

/** Adds a step. The answer stands for its result, which Apple finds by id and by name. */
function step(action, settings = {}, resultName = '') {
  const id = newId();
  steps.push({ WFWorkflowActionIdentifier: `is.workflow.actions.${action}`, WFWorkflowActionParameters: { UUID: id, ...settings } });
  return variable({ Type: 'ActionOutput', OutputUUID: id, OutputName: resultName });
}

/** Text with results in it: words`Hello ${name}`. In Apple's format each result is one odd character, listed by its place. */
function words(texts, ...results) {
  let string = texts[0];
  const attachmentsByRange = {};
  results.forEach((result, i) => {
    attachmentsByRange[`{${string.length}, 1}`] = result.Value;
    string += `\uFFFC${texts[i + 1]}`;
  });
  return { Value: { string, attachmentsByRange }, WFSerializationType: 'WFTextTokenString' };
}

const HAS_ANY_VALUE = 100;
/** Does `then` only when there is a result. */
function when(result, then) {
  const group = { GroupingIdentifier: newId() };
  step('conditional', { ...group, WFControlFlowMode: 0, WFCondition: HAS_ANY_VALUE, WFInput: { Type: 'Variable', Variable: result } });
  then();
  step('conditional', { ...group, WFControlFlowMode: 2 });
}

const matches = (pattern, value) => step('text.match', { WFMatchTextPattern: pattern, WFMatchTextCaseSensitive: false, text: words`${value}` }, 'Matches');
const itemOf = (which) => step('getitemfromlist', { WFInput: INPUT, WFItemSpecifier: which }, 'Item from List');
const detail = (item, what) => step('properties.files', { WFInput: item, WFContentItemPropertyName: what }, what);
const textOf = (item) => step('detect.text', { WFInput: item }, 'Text');
const encoded = (value) => step('urlencode', { WFEncodeMode: 'Encode', WFInput: words`${value}` }, 'URL Encoded Text');
const compose = (value) => step('gettext', { WFTextActionText: value }, 'Text');

/* --------------------------------------------------------- what the shortcut does */

function openAndStop(address) {
  step('openurl', { WFInput: address });
  step('exit');
}

/** Opens our page with the text behind the #, the part of an address that browsers keep to themselves. */
function sendInAddress(base, value) {
  openAndStop(compose(words([`${base}/#send=`, ''], encoded(value))));
}

/** Uploads, and opens the address the server answers with. The name goes in a header, because addresses end up in logs. */
function upload(base, content, name) {
  step('setvariable', { WFVariableName: 'Content', WFInput: content });
  const header = name && { WFItemType: 0, WFKey: words`X-Name`, WFValue: words`${encoded(name)}` };
  const answer = step('downloadurl', {
    WFURL: `${base}/api/drop`, WFHTTPMethod: 'POST', WFHTTPBodyType: 'File',
    WFRequestVariable: variable({ Type: 'Variable', VariableName: 'Content' }),
    ...(header && { ShowHeaders: true, WFHTTPHeaders: { Value: { WFDictionaryFieldValueItems: [header] }, WFSerializationType: 'WFDictionaryFieldValue' } }),
  }, 'Contents of URL');
  // When Google itself refuses it, there is no address in the answer. Opening that gives a riddle about an empty URL.
  when(matches(LINK, answer), () => openAndStop(answer));
  openAndStop(`${base}/?problem=502`);
}

/* Never ask Shortcuts for "images" to find out whether something is one: it draws a picture of any text, and of the page
   behind any link. So pictures, videos and documents are recognised by their file extension, and everything else stays text. */
function writeSteps(base) {
  // Links first. Apps may put a title before the link or a picture after it, so look at both ends.
  for (const end of ['First Item', 'Last Item']) {
    const text = textOf(itemOf(end));
    when(matches(LINK, text), () => sendInAddress(base, text));
  }

  const item = itemOf('First Item');
  const extension = detail(item, 'File Extension');

  when(matches(isOneOf([...DOCUMENTS, ...ORIGINALS, ...VIDEOS]), extension), () => {
    when(matches(TOO_BIG, detail(item, 'File Size')), () => openAndStop(`${base}/?problem=413`));
    upload(base, item, compose(words`${detail(item, 'Name')}.${extension}`));
  });

  // iPhone photos are HEIC, which most other browsers can't show. This also drops the location.
  // jfif is another name for jpeg, and pvt is what a Live Photo calls itself.
  when(matches(isOneOf([...IMAGES, ...PICTURES, 'jfif', 'pvt']), extension), () => {
    upload(base, step('image.convert', { WFInput: item, WFImageFormat: 'JPEG', WFImagePreserveMetadata: false }, 'Converted Image'));
  });

  // Any other file goes as it is, and the site says whether it takes it. Shared text counts as txt or rtf.
  const text = textOf(INPUT);
  when(matches('^\\s*file://', text), () => upload(base, item));
  when(matches('^\\.?(?!(txt|text|rtf|rtfd|html?)$)\\w+$', extension), () => upload(base, item));

  when(matches(`(?s).{${LONGEST_IN_ADDRESS + 1}}`, text), () => upload(base, text));
  sendInAddress(base, text);
}

export function buildShortcut(base, name) {
  steps.length = 0;
  ids = 0;
  writeSteps(base);
  return {
    WFWorkflowName: name,
    WFWorkflowActions: [...steps],
    WFWorkflowClientVersion: '2607.0.2',
    WFWorkflowMinimumClientVersion: 900,
    WFWorkflowMinimumClientVersionString: '900',
    WFWorkflowIcon: { WFWorkflowIconStartColor: 3980825855, WFWorkflowIconGlyphNumber: 59511 },
    WFWorkflowTypes: ['ActionExtension'], // the Share menu
    // The order decides. A browser shares one thing that is both a link and a preview picture, and the first match here wins.
    // No web pages: Safari would hand over the text of the page instead of its address.
    WFWorkflowInputContentItemClasses: ['URL', 'PDF', 'String', 'RichText', 'Image', 'AVAsset', 'GenericFile'].map((type) => `WF${type}ContentItem`),
    WFWorkflowOutputContentItemClasses: [],
    WFWorkflowHasShortcutInputVariables: true,
    WFWorkflowNoInputBehavior: { Name: 'WFWorkflowNoInputBehaviorGetClipboard', Parameters: {} }, // tapped by itself: use the clipboard
    WFWorkflowImportQuestions: [],
  };
}

function sign(workflow, out) {
  const dir = mkdtempSync(join(tmpdir(), 'shortcut-'));
  try {
    const json = join(dir, 'plain.json'), plain = join(dir, `${workflow.WFWorkflowName}.shortcut`);
    writeFileSync(json, JSON.stringify(workflow));
    execFileSync('plutil', ['-convert', 'binary1', '-o', plain, json]);
    // Apple signs it on its own servers, and those now and then fail for a moment.
    for (let attempt = 1; ; attempt++) {
      try { return execFileSync('shortcuts', ['sign', '--mode', 'anyone', '--input', plain, '--output', out], { stdio: ['ignore', 'inherit', 'pipe'] }); }
      catch (e) {
        if (attempt === 5) throw new Error(`Apple did not sign the shortcut: ${e.stderr ?? e.message}`);
        execFileSync('sleep', [String(attempt * 5)]);
      }
    }
  } finally { rmSync(dir, { recursive: true }); }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [base, name = 'Share and gone'] = process.argv.slice(2);
  if (!/^https?:\/\/[^/]+$/.test(base ?? '')) throw new Error('Give the address of the site, without a slash at the end.');
  sign(buildShortcut(base, name), OUT);
  chmodSync(OUT, 0o644); // the server runs as another user, and must be able to read it
  console.log(`Signed: ${OUT}`);
}
