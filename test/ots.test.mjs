import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import * as ots from "../lib/ots.mjs";

const enc = (s) => new TextEncoder().encode(s);
const node = (b) => new Uint8Array(createHash("sha256").update(b).digest());
const cat = (...a) => Uint8Array.from(a.flatMap((x) => [...x]));
const varbytes = (b) => cat([b.length], b);
const PENDING = ots.unhex("83dfe30d2ef90c8e"), BITCOIN = ots.unhex("0588960d73d71901");
// What a calendar answers to /digest: append a nonce, hash, then a promise.
const calendarAnswer = (uri, nonce) => cat([0xf0], varbytes(nonce), [0x08, 0x00], PENDING, varbytes(varbytes(enc(uri))));
// What it answers later to /timestamp/<commitment>: more hashing, then a Bitcoin block height.
const upgradeAnswer = (pre, height) => cat([0xf1], varbytes(pre), [0x08, 0x08, 0x00], BITCOIN, varbytes(height));
const respond = (bytes, ok = true) => ({ ok, arrayBuffer: async () => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.length), text: async () => new TextDecoder().decode(bytes), json: async () => JSON.parse(new TextDecoder().decode(bytes)) });

test("sha256 matches Node on every padding edge", () => {
  for (const n of [0, 1, 3, 55, 56, 57, 63, 64, 65, 119, 120, 1000]) {
    const m = enc("a".repeat(n));
    assert.equal(ots.hex(ots.sha256(m)), ots.hex(node(m)), "length " + n);
  }
});

test("stamp merges the calendars that answered and skips the others", async () => {
  const digest = node(enc("record"));
  const fetcher = async (url) => {
    if (url.startsWith("https://a.example")) return respond(calendarAnswer("https://a.example", Uint8Array.from([1, 2, 3, 4])));
    if (url.startsWith("https://b.example")) return respond(calendarAnswer("https://b.example", Uint8Array.from([9, 9])));
    throw new Error("down");
  };
  const s = await ots.stamp(digest, { calendars: ["https://a.example", "https://b.example", "https://c.example"], fetcher });
  assert.deepEqual(s.calendars.sort(), ["https://a.example", "https://b.example"]);
  const i = ots.info(s.file);
  assert.equal(i.digest, ots.hex(digest));
  assert.equal(i.pending.length, 2);
  assert.equal(i.bitcoin.length, 0);
  assert.equal(i.pending.find((p) => p.uri === "https://a.example").commitment, ots.hex(node(cat(digest, [1, 2, 3, 4]))));
  const again = ots.parse(s.file);
  assert.equal(ots.hex(ots.serialize(again.digest, again.tree)), ots.hex(s.file), "write(read(x)) = x");
});

test("stamp returns null when no calendar answers", async () => {
  assert.equal(await ots.stamp(node(enc("x")), { calendars: ["https://a.example"], fetcher: async () => respond(new Uint8Array(0), false) }), null);
  await assert.rejects(() => ots.stamp(new Uint8Array(31)), /32-byte/);
});

async function anchored(height = 979337) {
  const digest = node(enc("record")), nonce = Uint8Array.from([7, 7, 7]), pre = Uint8Array.from([5, 5]);
  const commitment = node(cat(digest, nonce)), root = node(node(cat(pre, commitment)));
  const s = await ots.stamp(digest, { calendars: ["https://a.example"], fetcher: async () => respond(calendarAnswer("https://a.example", nonce)) });
  let asked = null;
  const hv = []; let v = height; do { let x = v % 128; v = Math.floor(v / 128); if (v) x |= 0x80; hv.push(x); } while (v);
  const up = await ots.upgrade(s.file, { fetcher: async (url) => { asked = url; return respond(upgradeAnswer(pre, hv)); } });
  return { digest, root, up, asked, commitment, height, pending: s.file };
}
const explorer = (height, rootHex) => async (url) => url.endsWith("/block-height/" + height) ? respond(enc("00".repeat(31) + "aa")) : respond(enc(JSON.stringify({ merkle_root: rootHex, timestamp: 1796766274 })));

test("upgrade asks the calendar for its commitment and adds the Bitcoin attestation", async () => {
  const a = await anchored();
  assert.equal(a.asked, "https://a.example/timestamp/" + ots.hex(a.commitment));
  assert.equal(a.up.changed, true);
  const i = ots.info(a.up.file);
  assert.deepEqual(i.bitcoin, [{ height: 979337, root: ots.hex(a.root.slice().reverse()) }]);
  assert.equal(i.pending.length, 1, "the promise is kept next to the proof");
});

test("upgrade leaves the proof alone while the calendar has nothing", async () => {
  const a = await anchored();
  const up = await ots.upgrade(a.pending, { fetcher: async () => respond(new Uint8Array(0), false) });
  assert.equal(up.changed, false);
  assert.equal(ots.hex(up.file), ots.hex(a.pending));
});

test("verify: anchored when the proof leads to the block's Merkle root", async () => {
  const a = await anchored();
  const v = await ots.verify(a.up.file, ots.hex(a.digest), { explorers: ["https://e.example"], fetcher: explorer(a.height, ots.hex(a.root.slice().reverse())) });
  assert.equal(v.ok, true); assert.equal(v.state, "anchored"); assert.equal(v.height, 979337); assert.equal(v.time, 1796766274);
});

test("verify: refuses another hash, another root, a pending proof and garbage", async () => {
  const a = await anchored(), good = explorer(a.height, ots.hex(a.root.slice().reverse()));
  assert.equal((await ots.verify(a.up.file, "11".repeat(32), { explorers: ["https://e.example"], fetcher: good })).state, "mismatch");
  assert.equal((await ots.verify(a.up.file, ots.hex(a.digest), { explorers: ["https://e.example"], fetcher: explorer(a.height, "22".repeat(32)) })).state, "invalid");
  assert.equal((await ots.verify(a.pending, ots.hex(a.digest))).state, "pending");
  assert.equal((await ots.verify(Uint8Array.from([1, 2, 3]), ots.hex(a.digest))).state, "invalid");
  assert.equal((await ots.verify(a.up.file, ots.hex(a.digest), { explorers: ["https://e.example"], fetcher: async () => respond(new Uint8Array(0), false) })).state, "unreachable");
  const flipped = a.up.file.slice(); flipped[40] ^= 1; // one bit of the hash inside the file
  assert.notEqual((await ots.verify(flipped, ots.hex(a.digest), { explorers: ["https://e.example"], fetcher: good })).state, "anchored");
});

test("a truncated or padded proof is rejected", async () => {
  const a = await anchored();
  assert.throws(() => ots.parse(a.up.file.slice(0, a.up.file.length - 3)));
  assert.throws(() => ots.parse(cat(a.up.file, [0])), /after the proof/);
});
