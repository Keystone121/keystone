// OpenTimestamps, without any dependency. The same file runs in Node and in the browser (the site imports it to
// check a proof on the visitor's machine).
//
// What it does: a 32-byte hash is sent to public calendar servers. Each calendar folds it into a Merkle tree whose
// root it writes into a Bitcoin transaction. The proof is the list of hash operations that leads from our hash to the
// Merkle root of a Bitcoin block. Anyone can replay those operations and compare the result with the block header.
// Until the calendar's transaction is in a block (a few hours), the proof only holds a "pending" promise.
//
// File format: https://github.com/opentimestamps/python-opentimestamps (timestamp.py, notary.py, op.py).

export const CALENDARS = [
  "https://alice.btc.calendar.opentimestamps.org",
  "https://bob.btc.calendar.opentimestamps.org",
  "https://finney.calendar.eternitywall.com",
];
const MAGIC = Uint8Array.from([0x00, 0x4f, 0x70, 0x65, 0x6e, 0x54, 0x69, 0x6d, 0x65, 0x73, 0x74, 0x61, 0x6d, 0x70, 0x73, 0x00, 0x00, 0x50, 0x72, 0x6f, 0x6f, 0x66, 0x00, 0xbf, 0x89, 0xe2, 0xe8, 0x84, 0xe8, 0x92, 0x94]);
const TAG_BITCOIN = "0588960d73d71901", TAG_PENDING = "83dfe30d2ef90c8e";
const OP_SHA256 = 0x08, OP_APPEND = 0xf0, OP_PREPEND = 0xf1;

/* ---------- bytes ---------- */
export const hex = (b) => Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
export const unhex = (s) => { if (!/^([0-9a-f]{2})*$/i.test(s)) throw new Error("bad hex"); const o = new Uint8Array(s.length / 2); for (let i = 0; i < o.length; i++) o[i] = parseInt(s.substr(i * 2, 2), 16); return o; };
const cat = (...a) => { const o = new Uint8Array(a.reduce((n, x) => n + x.length, 0)); let p = 0; for (const x of a) { o.set(x, p); p += x.length; } return o; };
const same = (a, b) => a.length === b.length && a.every((x, i) => x === b[i]);
export const b64 = (b) => { let s = ""; for (const x of b) s += String.fromCharCode(x); return btoa(s); };
export const unb64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

/* ---------- SHA-256, synchronous, so the proof can be replayed anywhere ---------- */
const K = new Uint32Array(64); {
  let n = 0; for (let c = 2; n < 64; c++) { let p = true; for (let d = 2; d * d <= c; d++) if (c % d === 0) { p = false; break; } if (p) K[n++] = (Math.cbrt(c) * 4294967296) >>> 0; }
}
export function sha256(m) {
  const H = Uint32Array.from([0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19]);
  const l = m.length, n = ((l + 9 + 63) >> 6) << 6, b = new Uint8Array(n); b.set(m); b[l] = 0x80;
  const dv = new DataView(b.buffer); dv.setUint32(n - 8, Math.floor(l / 536870912)); dv.setUint32(n - 4, (l << 3) >>> 0);
  const w = new Uint32Array(64), r = (x, k) => (x >>> k) | (x << (32 - k));
  for (let o = 0; o < n; o += 64) {
    for (let i = 0; i < 16; i++) w[i] = dv.getUint32(o + i * 4);
    for (let i = 16; i < 64; i++) { const a = w[i - 15], c = w[i - 2]; w[i] = (w[i - 16] + (r(a, 7) ^ r(a, 18) ^ (a >>> 3)) + w[i - 7] + (r(c, 17) ^ r(c, 19) ^ (c >>> 10))) >>> 0; }
    let [a, bb, c, d, e, f, g, h] = H;
    for (let i = 0; i < 64; i++) {
      const t1 = (h + (r(e, 6) ^ r(e, 11) ^ r(e, 25)) + ((e & f) ^ (~e & g)) + K[i] + w[i]) >>> 0;
      const t2 = ((r(a, 2) ^ r(a, 13) ^ r(a, 22)) + ((a & bb) ^ (a & c) ^ (bb & c))) >>> 0;
      h = g; g = f; f = e; e = (d + t1) >>> 0; d = c; c = bb; bb = a; a = (t1 + t2) >>> 0;
    }
    H[0] += a; H[1] += bb; H[2] += c; H[3] += d; H[4] += e; H[5] += f; H[6] += g; H[7] += h;
  }
  const o = new Uint8Array(32), ov = new DataView(o.buffer); for (let i = 0; i < 8; i++) ov.setUint32(i * 4, H[i]); return o;
}

/* ---------- reading and writing the proof ---------- */
class Reader {
  constructor(b) { this.b = b; this.p = 0; }
  byte() { if (this.p >= this.b.length) throw new Error("proof cut short"); return this.b[this.p++]; }
  bytes(n) { if (this.p + n > this.b.length) throw new Error("proof cut short"); const o = this.b.slice(this.p, this.p + n); this.p += n; return o; }
  varuint() { let v = 0, s = 0; for (;;) { const x = this.byte(); v += (x & 0x7f) * 2 ** s; if (!(x & 0x80)) return v; s += 7; if (s > 49) throw new Error("number too long"); } }
  varbytes(max = 8192) { const n = this.varuint(); if (n > max) throw new Error("field too long"); return this.bytes(n); }
  get done() { return this.p >= this.b.length; }
}
const varuint = (v) => { const o = []; do { let x = v % 128; v = Math.floor(v / 128); if (v) x |= 0x80; o.push(x); } while (v); return Uint8Array.from(o); };
const varbytes = (b) => cat(varuint(b.length), b);

function apply(tag, arg, msg) {
  if (tag === OP_SHA256) return sha256(msg);
  if (tag === OP_APPEND) return cat(msg, arg);
  if (tag === OP_PREPEND) return cat(arg, msg);
  throw new Error("operation 0x" + tag.toString(16) + " is not supported here");
}
// A timestamp is a tree: at each node, a message, the attestations made about it, and the operations that lead further.
function readNode(r, msg, depth = 0) {
  if (depth > 256) throw new Error("proof too deep");
  const node = { msg, att: [], ops: [] };
  const item = (tag) => {
    if (tag === 0x00) {
      const t = hex(r.bytes(8)), payload = r.varbytes();
      if (t === TAG_BITCOIN) node.att.push({ type: "bitcoin", height: new Reader(payload).varuint() });
      else if (t === TAG_PENDING) node.att.push({ type: "pending", uri: new TextDecoder().decode(new Reader(payload).varbytes()) });
      else node.att.push({ type: "unknown", tag: t, payload });
    } else {
      const arg = tag === OP_APPEND || tag === OP_PREPEND ? r.varbytes(4096) : null;
      node.ops.push({ tag, arg, next: readNode(r, apply(tag, arg, msg), depth + 1) });
    }
  };
  let tag = r.byte();
  while (tag === 0xff) { item(r.byte()); tag = r.byte(); }
  item(tag);
  return node;
}
function writeNode(node) {
  const items = [];
  for (const a of node.att) {
    if (a.type === "bitcoin") items.push(cat([0x00], unhex(TAG_BITCOIN), varbytes(varuint(a.height))));
    else if (a.type === "pending") items.push(cat([0x00], unhex(TAG_PENDING), varbytes(varbytes(new TextEncoder().encode(a.uri)))));
    else items.push(cat([0x00], unhex(a.tag), varbytes(a.payload)));
  }
  for (const o of node.ops) items.push(cat([o.tag], o.arg ? varbytes(o.arg) : [], writeNode(o.next)));
  if (!items.length) throw new Error("empty timestamp");
  return cat(...items.map((x, i) => (i < items.length - 1 ? cat([0xff], x) : x)));
}
function merge(into, from) {
  if (!same(into.msg, from.msg)) throw new Error("timestamps of different messages");
  for (const a of from.att) if (!into.att.some((b) => b.type === a.type && b.height === a.height && b.uri === a.uri && b.tag === a.tag)) into.att.push(a);
  for (const o of from.ops) {
    const mine = into.ops.find((p) => p.tag === o.tag && (p.arg ? o.arg && same(p.arg, o.arg) : !o.arg));
    if (mine) merge(mine.next, o.next); else into.ops.push(o);
  }
}
function walk(node, fn) { for (const a of node.att) fn(node, a); for (const o of node.ops) walk(o.next, fn); }

// The detached .ots file, readable by any OpenTimestamps client: magic, version 1, "sha256", the hash, the tree.
export function serialize(digest, tree) { return cat(MAGIC, [0x01, OP_SHA256], digest, writeNode(tree)); }
export function parse(file) {
  const r = new Reader(file);
  if (!same(r.bytes(MAGIC.length), MAGIC)) throw new Error("not an OpenTimestamps proof");
  if (r.varuint() !== 1) throw new Error("unknown proof version");
  if (r.byte() !== OP_SHA256) throw new Error("only sha256 proofs are handled");
  const digest = r.bytes(32), tree = readNode(r, digest);
  if (!r.done) throw new Error("bytes after the proof");
  return { digest, tree };
}
export function info(file) {
  const { digest, tree } = parse(file), bitcoin = [], pending = [];
  walk(tree, (n, a) => { if (a.type === "bitcoin") bitcoin.push({ height: a.height, root: hex(n.msg.slice().reverse()) }); if (a.type === "pending") pending.push({ uri: a.uri, commitment: hex(n.msg) }); });
  bitcoin.sort((a, b) => a.height - b.height);
  return { digest: hex(digest), bitcoin, pending };
}

/* ---------- talking to the calendars ---------- */
async function call(url, opt = {}, ms = 6000) {
  const c = new AbortController(), t = setTimeout(() => c.abort(), ms);
  try { return await fetch(url, { ...opt, signal: c.signal, headers: { Accept: "application/vnd.opentimestamps.v1", ...(opt.headers || {}) } }); }
  finally { clearTimeout(t); }
}
// Sends the hash to every calendar. Returns the .ots file (pending), or null if no calendar answered.
export async function stamp(digest, { calendars = CALENDARS, fetcher = call } = {}) {
  if (!(digest instanceof Uint8Array) || digest.length !== 32) throw new Error("a 32-byte hash is expected");
  const tree = { msg: digest, att: [], ops: [] }, accepted = [];
  await Promise.all(calendars.map(async (cal) => {
    try {
      const r = await fetcher(cal + "/digest", { method: "POST", body: digest, headers: { "Content-Type": "application/x-www-form-urlencoded" } });
      if (!r.ok) return;
      const b = new Uint8Array(await r.arrayBuffer());
      if (b.length > 10000) return;
      merge(tree, readNode(new Reader(b), digest)); accepted.push(cal);
    } catch { /* this calendar is skipped */ }
  }));
  return accepted.length ? { file: serialize(digest, tree), calendars: accepted } : null;
}
// Asks each calendar that made a promise whether its Bitcoin transaction is in a block. Returns the completed file.
export async function upgrade(file, { fetcher = call } = {}) {
  const { digest, tree } = parse(file), todo = [];
  walk(tree, (n, a) => { if (a.type === "pending") todo.push([n, a]); });
  let changed = false;
  await Promise.all(todo.map(async ([n, a]) => {
    let done = false; walk(n, (_, x) => { if (x.type === "bitcoin") done = true; });
    if (done || !/^https:\/\/[a-z0-9.-]+$/i.test(a.uri)) return;
    try {
      const r = await fetcher(a.uri + "/timestamp/" + hex(n.msg));
      if (!r.ok) return;
      const b = new Uint8Array(await r.arrayBuffer());
      if (b.length > 10000) return;
      const more = readNode(new Reader(b), n.msg);
      let btc = false; walk(more, (_, x) => { if (x.type === "bitcoin") btc = true; });
      if (btc) { merge(n, more); changed = true; }
    } catch { /* still pending, or the calendar is away */ }
  }));
  return { file: changed ? serialize(digest, tree) : file, changed };
}

/* ---------- Bitcoin block headers, from two public explorers ---------- */
export const EXPLORERS = ["https://mempool.space/api", "https://blockstream.info/api"];
export async function header(height, { explorers = EXPLORERS, fetcher = call } = {}) {
  for (const base of explorers) {
    try {
      const h = await fetcher(base + "/block-height/" + height, { headers: { Accept: "text/plain" } });
      if (!h.ok) continue;
      const hash = (await h.text()).trim();
      if (!/^[0-9a-f]{64}$/.test(hash)) continue;
      const b = await fetcher(base + "/block/" + hash, { headers: { Accept: "application/json" } });
      if (!b.ok) continue;
      const j = await b.json();
      return { height, hash, merkleRoot: j.merkle_root, time: j.timestamp, source: base };
    } catch { /* next explorer */ }
  }
  return null;
}
// Full check: replay the proof, then compare with the block header. `expect` is the hash the caller computed itself.
export async function verify(file, expect, opt = {}) {
  let i;
  try { i = info(file); } catch (e) { return { ok: false, state: "invalid", why: e.message }; }
  if (expect && i.digest !== (typeof expect === "string" ? expect.toLowerCase() : hex(expect))) return { ok: false, state: "mismatch", why: "the proof is about another hash", digest: i.digest };
  if (!i.bitcoin.length) return { ok: false, state: "pending", digest: i.digest, calendars: i.pending.map((p) => p.uri) };
  for (const a of i.bitcoin) {
    const h = await header(a.height, opt);
    if (!h) continue;
    if (h.merkleRoot === a.root) return { ok: true, state: "anchored", digest: i.digest, height: h.height, blockHash: h.hash, merkleRoot: h.merkleRoot, time: h.time, source: h.source };
    return { ok: false, state: "invalid", why: "the proof does not lead to the Merkle root of block " + a.height, digest: i.digest };
  }
  return { ok: false, state: "unreachable", why: "no Bitcoin explorer answered", digest: i.digest, height: i.bitcoin[0].height };
}
