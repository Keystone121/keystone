// The online store: Vercel Blob, private. Same five functions as the stores in store.mjs.
// Records and images are written once under their own hash; coin files are rewritten in place.
// @vercel/blob is loaded only here, so local use and the tests do not need it.
import { TYPES, typeOf } from "./store.mjs";

const safe = (key) => { if (!/^[a-z]+\/[A-Za-z0-9]+\.[a-z]+$/.test(key)) throw new Error("bad store key"); return key; };

export async function blobStore({ prefix = "pad/", sdk } = {}) {
  const { get, put, list } = sdk || (await import("@vercel/blob"));
  const s = {
    kind: "vercel-blob",
    async put(key, bytes, type) {
      await put(prefix + safe(key), Buffer.from(bytes), { access: "private", addRandomSuffix: false, allowOverwrite: true, contentType: type || typeOf(key) });
    },
    async get(key) {
      let r;
      try { r = await get(prefix + safe(key), { access: "private", useCache: false }); } catch (e) { if (/not.?found/i.test(String(e && (e.name + " " + e.message)))) return null; throw e; }
      if (!r || r.statusCode !== 200) return null;
      return { bytes: new Uint8Array(await new Response(r.stream).arrayBuffer()), type: typeOf(key) };
    },
    async list(pre) {
      const out = []; let cursor;
      do { const r = await list({ prefix: prefix + pre, limit: 1000, cursor }); for (const b of r.blobs) out.push(b.pathname.slice(prefix.length)); cursor = r.hasMore ? r.cursor : undefined; } while (cursor);
      return out.sort();
    },
  };
  return { ...s, putJson: (key, value) => s.put(key, new TextEncoder().encode(JSON.stringify(value)), TYPES.json), getJson: async (key) => { const r = await s.get(key); return r ? JSON.parse(new TextDecoder().decode(r.bytes)) : null; } };
}
