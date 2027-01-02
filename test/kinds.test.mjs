import test from 'node:test';
import assert from 'node:assert/strict';
import { deflateRawSync, deflateSync } from 'node:zlib';
import { cleanName, identify } from '../public/shared/kinds/index.js';
import { MAX_BYTES } from '../public/shared/problems.js';

/* ------------------------------------------------------------ made up files */

const bin = (s) => Buffer.from(s, 'latin1');

/** A zip with these files in it, not packed. */
function zip(files) {
  const local = [], central = [];
  let at = 0;
  for (const [name, content = 'x'] of Object.entries(files)) {
    const n = Buffer.from(name), c = Buffer.from(content), h = Buffer.alloc(30), d = Buffer.alloc(46);
    h.writeUInt32LE(0x04034b50); h.writeUInt32LE(c.length, 18); h.writeUInt32LE(c.length, 22); h.writeUInt16LE(n.length, 26);
    d.writeUInt32LE(0x02014b50); d.writeUInt32LE(c.length, 20); d.writeUInt32LE(c.length, 24); d.writeUInt16LE(n.length, 28); d.writeUInt32LE(at, 42);
    local.push(h, n, c); central.push(d, n);
    at += 30 + n.length + c.length;
  }
  const dir = Buffer.concat(central), end = Buffer.alloc(22), count = Object.keys(files).length;
  end.writeUInt32LE(0x06054b50); end.writeUInt16LE(count, 8); end.writeUInt16LE(count, 10); end.writeUInt32LE(dir.length, 12); end.writeUInt32LE(at, 16);
  return Buffer.concat([...local, dir, end]);
}

/** The same, with every entry packed the way Office does it. */
const packed = (files) => {
  const raw = Object.fromEntries(Object.entries(files).map(([n, c]) => [n, deflateRawSync(c)]));
  const z = zip(raw);
  for (let at = z.indexOf('PK\x01\x02'); at >= 0; at = z.indexOf('PK\x01\x02', at + 4)) z.writeUInt16LE(8, at + 10);
  return z;
};
const word = (more) => packed({ '[Content_Types].xml': '<Types/>', 'word/document.xml': 'x', ...more });
const rel = (type, target) => ({ 'word/_rels/settings.xml.rels': `<Relationships><Relationship Id="a" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/${type}" Target="${target}" TargetMode="External"/></Relationships>` });

const docx = zip({ '[Content_Types].xml': 'x', 'word/document.xml': 'x' });
const app = zip({ 'AndroidManifest.xml': 'x', 'classes.dex': 'x' });
const ext = (b, name) => identify(b, name)?.ext;
const refused = (b, name) => assert.ok(identify(b, name)?.refused);

/* ------------------------------------------------------------------- tests */

test('documents and images are recognised by what is inside', () => {
  assert.equal(ext(docx, 'whatever.exe'), 'docx');
  assert.equal(ext(zip({ '[Content_Types].xml': 'x', 'xl/workbook.xml': 'x' })), 'xlsx');
  assert.equal(ext(zip({ '[Content_Types].xml': 'x', 'ppt/presentation.xml': 'x' })), 'pptx');
  assert.equal(ext(zip({ mimetype: 'application/vnd.oasis.opendocument.spreadsheet', 'content.xml': 'x' })), 'ods');
  assert.equal(ext(zip({ 'Index/Document.iwa': 'x' }), 'a.pages'), 'pages');
  assert.equal(ext(bin('%PDF-1.7\n\xff\0')), 'pdf');
  assert.equal(ext(bin('\0\0\0\x18ftypheic\0\0\0\0mif1heic')), 'heic');
  assert.equal(identify(bin('\0\0\0\x1cftypavif\0\0\0\0mif1avif')).kind, 'image');
  assert.equal(ext(bin('II*\0abc'), 'photo.nef'), 'nef');
  assert.equal(ext(Buffer.from('a;b\n1;2'), 'x.csv'), 'csv');
  assert.equal(ext(bin('caf\xe9;1'), 'x.csv'), 'csv');
  assert.equal(identify(Buffer.from('BMW is a car, not a picture at all'), '').kind, 'text');
});

test('videos are taken, sound and films that few devices play are not', () => {
  const film = (brand) => bin(`\0\0\0\x14ftyp${brand}\0\0\0\0${brand}`);
  assert.equal(ext(film('qt  '), 'IMG_1.MOV'), 'mov');
  assert.equal(ext(film('mp42'), 'a.exe'), 'mp4');
  assert.equal(ext(film('M4V '), 'a.m4v'), 'm4v');
  assert.equal(ext(bin('\x1aE\xdf\xa3\x9fB\x82\x84webm\0')), 'webm');
  assert.equal(identify(film('isom')).type, 'video/mp4');
  for (const other of [film('M4A '), film('evil'), bin('\x1aE\xdf\xa3\xa3B\x82\x88matroska\0')]) assert.equal(identify(other, 'a.mp4'), null);
});

test('nothing that can run gets through, whatever it is called', () => {
  for (const name of ['', 'a.exe', 'a.pdf', 'a.docx', 'a.jpg', 'a.csv']) {
    for (const b of [bin('MZ\x90\0\x03\xff'), bin('\x7fELF\x02\x01\0\xff'), bin('\xcf\xfa\xed\xfe\x07\0'), bin('Rar!\x1a\x07\0'), bin('7z\xbc\xaf\x27\x1c\0'),
      bin('PK\x03\x04 broken')]) assert.equal(identify(b, name), null, name);
    // Without a name these are a zip and an app; under the name of something else they are refused.
    if (name) for (const b of [zip({ 'run.exe': 'MZ' }), app]) assert.equal(identify(b, name), null, name);
    assert.ok(identify(zip({ '[Content_Types].xml': 'x', 'word/document.xml': 'x', 'word/vbaProject.bin': 'x' }), name).refused);
    assert.ok(identify(zip({ '[Content_Types].xml': 'x', 'word/document.xml': 'x', 'word/embeddings/oleObject1.bin': 'x' }), name).refused);
    assert.ok(identify(bin('\xd0\xcf\x11\xe0\xa1\xb1\x1a\xe1\0\0'), name).refused);
    assert.ok(identify(bin('%PDF-1.4 << /S /JavaScript /JS (app.alert(1)) >>'), name).refused);
  }
  // Scripts and pages that are text stay text: shown, never run and never saved as something that runs.
  for (const [name, code] of [['a.html', '<script>alert(1)</script>'], ['a.svg', '<svg onload="alert(1)"/>'], ['a.bat', 'del *'], ['a.sh', '#!/bin/sh\nls'], ['a.pdf', 'no pdf']]) {
    assert.deepEqual(identify(Buffer.from(code), name), { kind: 'text', ext: 'txt', type: 'text/plain' });
  }
});

test('zip files and Android apps are taken, and named after what they are', () => {
  const plain = zip({ 'map/a.txt': 'x', 'map/run.exe': 'MZ' });
  for (const name of ['a.zip', 'A.ZIP', 'a.apk', '']) assert.deepEqual(identify(plain, name), { kind: 'file', ext: 'zip', type: 'application/zip' }, name);
  for (const name of ['a.apk', 'a.zip', '']) assert.deepEqual(identify(app, name), { kind: 'file', ext: 'apk', type: 'application/vnd.android.package-archive' }, name);
  assert.equal(ext(zip({ 'AndroidManifest.xml': 'x', 'src/Main.java': 'x' }), 'source.zip'), 'zip');
  for (const name of ['a.jar', 'a.docx', 'a.exe']) assert.equal(identify(plain, name), null, name);

  // Small apps often have names that differ only in capitals, and a zip can have a password.
  assert.equal(ext(zip({ 'AndroidManifest.xml': 'x', 'classes.dex': 'x', 'res/aB.xml': 'x', 'res/Ab.xml': 'x' }), 'a.apk'), 'apk');
  const locked = Buffer.from(plain);
  for (let at = locked.indexOf('PK\x01\x02'); at >= 0; at = locked.indexOf('PK\x01\x02', at + 4)) locked.writeUInt16LE(1, at + 8);
  assert.equal(ext(locked, 'a.zip'), 'zip');

  // A document stays a document, also when it is called zip.
  assert.equal(ext(docx, 'a.zip'), 'docx');
  refused(zip({ '[Content_Types].xml': 'x', 'word/document.xml': 'x', 'word/vbaProject.bin': 'x' }), 'a.zip');
});

test('names are made safe and tell the truth', () => {
  assert.equal(cleanName('Offerte juni.docx', 'docx'), 'Offerte juni.docx');
  assert.equal(cleanName('../../etc/a.exe', 'pdf'), 'a.pdf');
  assert.equal(cleanName('C:\\x\\fac\u202Efdp.exe', 'pdf'), 'facfdp.pdf');
  assert.equal(cleanName('.png', 'png'), 'file.png');
  assert.equal(cleanName('', 'pdf'), 'file.pdf');
  assert.equal([...cleanName('é'.repeat(400) + '.pdf', 'pdf')].length, 104);
});

test('documents that fetch or start something are refused, normal ones are not', () => {
  assert.equal(ext(word({})), 'docx');
  assert.equal(ext(word(rel('hyperlink', 'https://example.com'))), 'docx');
  assert.equal(ext(word(rel('attachedTemplate', 'file:///C:\\Users\\a\\Normal.dotm'))), 'docx');
  for (const to of ['https://evil.example/t.dotm', '\\\\evil\\t.dotm', 'file://evil/t.dotm', '&#104;ttps://evil.example/t.dotm']) refused(word(rel('attachedTemplate', to)));
  refused(word(rel('oleObject', 'https://evil.example/x')));
  refused(packed({ '[Content_Types].xml': '<Override ContentType="application/vnd.ms-office.vbaProject"/>', 'word/document.xml': 'x', 'word/other.bin': 'x' }));
  refused(word({ 'word/_rels/x.rels': Buffer.from('<a/>', 'utf16le') }));

  const pdf = (s) => bin(`%PDF-1.7\n${s}\n%%EOF`);
  const hidden = (s) => Buffer.concat([bin('%PDF-1.7\n1 0 obj << /Type /ObjStm /Filter /FlateDecode >>\nstream\n'), deflateSync(s), bin('\nendstream\nendobj')]);
  assert.equal(ext(hidden('<< /Type /Page >>')), 'pdf');
  assert.equal(ext(pdf('1 0 obj << /Length 9 >>\nstream\n/JS packed\nendstream')), 'pdf');
  refused(hidden('<< /S /JavaScript /JS (x) >>'));
  refused(pdf('<< /S /J#61vaScript /J#53 (x) >>'));
  refused(pdf('<< /S /Launch /F (cmd.exe) >>'));
  refused(pdf('<< /S /#4A#53 (x) >>'));
  refused(pdf('<< /S /#6aS /#4aS (x) >>'));
  assert.equal(ext(pdf('<< /S /#6aS /JSON >>')), 'pdf');

  assert.equal(ext(Buffer.from('a|b\n-5|3!\n'), 'x.csv'), 'csv');
  refused(Buffer.from("a;=cmd|' /C calc'!A1"), 'x.csv');
});

test('a small file that unpacks to gigabytes is stopped', () => {
  const bomb = Buffer.alloc(60 * 1024 * 1024, 32);
  assert.equal(identify(word({ 'word/_rels/a.rels': bomb })), null);
});

test('a zip that can be read in two ways is refused', () => {
  assert.equal(identify(Buffer.concat([docx, bin('extra')])), null);
  const twice = zip({ '[Content_Types].xml': 'x', 'word/document.xml': 'x', 'word/Document.xml': 'y' });
  assert.equal(identify(twice), null);
});

test('damaged files never crash the check', () => {
  let seed = 7;
  const random = (n) => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed % n; };
  const good = [docx, word(rel('hyperlink', 'x')), bin('%PDF-1.7 1 0 obj << /Type /ObjStm /Filter /FlateDecode >> stream\nxx endstream'), bin('\0\0\0\x18ftypheic\0\0\0\0mif1heic'), bin('BM\x20\0\0\0\0\0\0\0'), bin('II*\0'), zip({ mimetype: 'application/vnd.oasis.opendocument.text' })];
  for (const b of good) {
    for (let n = 0; n <= b.length; n++) identify(b.subarray(0, n), 'a.pdf');
    for (let i = 0; i < 500; i++) { const c = Buffer.from(b); for (let k = 0; k < 3; k++) c[random(c.length)] = random(256); identify(c, 'a.docx'); }
  }
});

test('the largest awkward files are checked quickly', () => {
  const fill = (start, s) => { const b = Buffer.alloc(MAX_BYTES, s); b.write(start, 0, 'latin1'); return b; };
  for (const [name, b] of [['x.pdf', fill('%PDF-1.7\n', 'stream endstream ')], ['x.pdf', fill('%PDF-1.7\n', '#61 obj ')], ['x.pdf', fill('%PDF-1.7\n', '/#61 ')], ['x.csv', fill('a', '=a')], ['x.csv', fill('a', '=a|')], ['x.docx', fill('PK\x03\x04', 'PK\x05\x06')], ['x.txt', fill('a', '{')]]) {
    const from = performance.now();
    identify(b, name);
    const took = performance.now() - from;
    assert.ok(took < 4000, `${name} took ${took | 0} ms`);
  }
});
