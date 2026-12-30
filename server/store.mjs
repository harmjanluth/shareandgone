// Two stores with the same four calls. Memory is for local work and tests, the bucket is for the real thing.
//   put(id, bytes, info)      info: { label, size, expires } (bytes and label arrive here encrypted)
//   info(id)                  the info, plus { claim, claimedAt } once someone picked it up; null when gone
//   claim(id, nonce, now)     the bytes for exactly one nonce; null for everyone else
//   remove(id), sweep(now)

// A pickup can be repeated by the same browser for this long, in case its connection dropped half way.
export const RETRY_MS = 2 * 60 * 1000;

export const isDead = (info, now) =>
  info.claim ? now > info.claimedAt + RETRY_MS : now > info.expires;

export function memoryStore() {
  const items = new Map();
  return {
    async put(id, bytes, info) { if (!items.has(id)) items.set(id, { bytes, info: { ...info } }); },
    async info(id) { return items.has(id) ? { ...items.get(id).info } : null; },
    async claim(id, nonce, now) {
      const item = items.get(id);
      if (!item || isDead(item.info, now)) return null;
      if (!item.info.claim) Object.assign(item.info, { claim: nonce, claimedAt: now });
      return item.info.claim === nonce ? { bytes: item.bytes, info: { ...item.info } } : null;
    },
    async remove(id) { items.delete(id); },
    async sweep(now) {
      let n = 0;
      for (const [id, item] of items) if (isDead(item.info, now)) { items.delete(id); n++; }
      return n;
    },
    size: () => items.size,
  };
}

/** `options` go to Google's library; only the tests need them. */
export async function bucketStore(name, options) {
  const { Storage } = await import('@google-cloud/storage');
  const bucket = new Storage({ retryOptions: { autoRetry: true, maxRetries: 4 }, ...options }).bucket(name);
  const missing = (e) => { if (e.code === 404) return null; throw e; };
  const parse = (m) => {
    const c = m.metadata ?? {};
    return { label: c.label, size: Number(c.size), expires: Number(c.expires), claim: c.claim || undefined, claimedAt: Number(c.claimedAt) || undefined };
  };
  const read = async (id) => {
    const got = await bucket.file(id).getMetadata().catch(missing);
    return got && { raw: got[0], info: parse(got[0]) };
  };
  return {
    async put(id, bytes, info) {
      await bucket.file(id).save(bytes, {
        resumable: false,
        contentType: 'application/octet-stream',
        preconditionOpts: { ifGenerationMatch: 0 },
        metadata: { cacheControl: 'no-store', metadata: { label: info.label, size: String(info.size), expires: String(info.expires) } },
      }).catch((e) => {
        // The id is random, so "already there" can only be our own first try, whose answer got lost on the way.
        if (e.code !== 412) throw e;
      });
    },
    async info(id) { return (await read(id))?.info ?? null; },
    async claim(id, nonce, now) {
      // The bucket itself decides who is first: the write only succeeds if nobody changed the object since we read it.
      for (let attempt = 0; attempt < 3; attempt++) {
        const found = await read(id);
        if (!found || isDead(found.info, now)) return null;
        if (!found.info.claim) {
          try {
            await bucket.file(id).setMetadata(
              { metadata: { claim: nonce, claimedAt: String(now) } },
              { ifMetagenerationMatch: found.raw.metageneration },
            );
          } catch (e) {
            if (e.code === 412) continue; // someone was faster, or our own retry already landed: look again
            return missing(e);
          }
        } else if (found.info.claim !== nonce) return null;
        const got = await bucket.file(id).download().catch(missing);
        return got && { bytes: got[0], info: found.info };
      }
      return null;
    },
    async remove(id) { await bucket.file(id).delete({ ignoreNotFound: true }); },
    async sweep(now) {
      const [files] = await bucket.getFiles();
      const dead = files.filter((f) => isDead(parse(f.metadata), now));
      let removed = 0, failed;
      for (let i = 0; i < dead.length; i += 25) {
        for (const r of await Promise.allSettled(dead.slice(i, i + 25).map((f) => f.delete({ ignoreNotFound: true })))) {
          if (r.status === 'fulfilled') removed++; else failed = r.reason;
        }
      }
      if (failed) throw failed; // after trying them all, so one bad file can't keep the rest alive
      return removed;
    },
  };
}
