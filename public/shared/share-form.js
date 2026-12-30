/* What Android's share menu hands over is a form with title, text, url and file. This picks the one thing that was meant. */

const LINK = /^https?:\/\/\S+$/i;

export async function contentOfShare(form) {
  const field = (name) => String(form.get(name) ?? '').trim();
  const words = (text) => ({ bytes: new TextEncoder().encode(text), name: '' });

  // A shared link is just that link, also when the app adds a title or a preview picture.
  const text = field('text');
  const link = field('url') || (LINK.test(text) ? text : '');
  if (link) return words(link);

  const file = form.getAll('file').find((f) => typeof f !== 'string' && f.size > 0);
  if (file) return { bytes: new Uint8Array(await file.arrayBuffer()), name: file.name };
  return words(text || field('title'));
}
