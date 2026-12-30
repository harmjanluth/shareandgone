/** A name that is safe to save under on any computer, and that ends in what the file really is. */
export function cleanName(name, ext) {
  const base = name.normalize('NFC')
    .replace(/^.*[/\\]/s, '')
    .replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}<>:"|?*]/gu, '') // includes the invisible marks that make a name read backwards
    .replace(/\.[a-z0-9]{1,8}$/i, '')
    .replace(/^[.\s]+|[.\s]+$/g, '');
  return `${[...base].slice(0, 100).join('') || (ext === 'txt' ? 'text' : 'file')}.${ext}`;
}
