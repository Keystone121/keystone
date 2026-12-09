// Where records, images and coin files are kept. Three interchangeable stores with the same five functions:
// memory (tests), a folder (local), Vercel Blob (online, see store-blob.mjs).
//   put(key, bytes, type)   get(key) -> { bytes, type } | null   list(prefix) -> [key]
//   putJson(key, value)     getJson(key) -> value | null
// Keys look like "rec/<hash>.json", "img/<hash>.png", "coin/<mint>.json". Records and images are written once and
// never changed (their name is their hash); only coin files are rewritten.
import { mkdir, readFile, writeFile, readdir, rename } from "node:fs/promises";
import { join, dirname } from "node:path";

export const TYPES = { json: "application/json; charset=utf-8", png: "image/png", jpg: "image/jpeg", webp: "image/webp", gif: "image/gif", ots: "application/vnd.opentimestamps.ots" };
export const typeOf = (key) => TYPES[key.split(".").pop()] || "application/octet-stream";
const safe = (key) => { if (!/^[a-z]+\/[A-Za-z0-9]+\.[a-z]+$/.test(key)) throw new Error("bad store key"); return key; };
const withJson = (s) => ({
  ...s,
  putJson: (key, value) => s.put(key, new TextEncoder().encode(JSON.stringify(value)), TYPES.json),
  getJson: async (key) => { const r = await s.get(key); return r ? JSON.parse(new TextDecoder().decode(r.bytes)) : null; },
});

export function memoryStore() {
  const m = new Map();
  return withJson({
    kind: "memory",
    async put(key, bytes, type) { m.set(safe(key), { bytes: Uint8Array.from(bytes), type: type || typeOf(key) }); },
    async get(key) { return m.get(safe(key)) || null; },
    async list(prefix) { return [...m.keys()].filter((k) => k.startsWith(prefix)).sort(); },
  });
}

export function fileStore(dir) {
  const path = (key) => join(dir, ...safe(key).split("/"));
  return withJson({
    kind: "folder",
    async put(key, bytes) {
      const p = path(key); await mkdir(dirname(p), { recursive: true });
      const tmp = p + "." + process.pid + "." + Date.now() + ".tmp";
      await writeFile(tmp, bytes); await rename(tmp, p); // a reader never sees half a file
    },
    async get(key) { try { return { bytes: new Uint8Array(await readFile(path(key))), type: typeOf(key) }; } catch (e) { if (e.code === "ENOENT") return null; throw e; } },
    async list(prefix) {
      const folder = prefix.split("/")[0];
      try { return (await readdir(join(dir, folder))).filter((f) => !f.endsWith(".tmp")).map((f) => folder + "/" + f).filter((k) => k.startsWith(prefix)).sort(); }
      catch (e) { if (e.code === "ENOENT") return []; throw e; }
    },
  });
}
