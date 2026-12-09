import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { validate, readImage, build, LIMITS } from "../lib/record.mjs";

export const PNG = "data:image/png;base64," + Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), Buffer.alloc(80, 7)]).toString("base64");

test("validate cleans and upper-cases, and keeps only https links", () => {
  const f = validate({ name: "  Stone​  Coin ", symbol: "prf1", description: "a\nb", x: "https://x.com/p", telegram: "", website: "https://example.org" });
  assert.deepEqual(f, { name: "Stone Coin", symbol: "PRF1", description: "a b", x: "https://x.com/p", telegram: "", website: "https://example.org/" });
  assert.throws(() => validate({ name: "", symbol: "A" }), (e) => e.field === "name");
  assert.throws(() => validate({ name: "x".repeat(33), symbol: "A" }), (e) => e.field === "name");
  assert.throws(() => validate({ name: "A", symbol: "TOOLONGTICKER" }), (e) => e.field === "symbol");
  assert.throws(() => validate({ name: "A", symbol: "A B" }), (e) => e.field === "symbol");
  assert.throws(() => validate({ name: "A", symbol: "A", website: "http://example.org" }), (e) => e.field === "website");
  assert.throws(() => validate({ name: "A", symbol: "A", website: "javascript:alert(1)" }), (e) => e.field === "website");
  assert.throws(() => validate({ name: "A", symbol: "A", x: "https://evil.example/x.com" }), (e) => e.field === "x");
  assert.throws(() => validate({ name: "A", symbol: "A", description: "d".repeat(LIMITS.description + 1) }), (e) => e.field === "description");
});

test("an image must be what it says, and not too large", () => {
  const i = readImage(PNG);
  assert.equal(i.ext, "png"); assert.match(i.sha, /^[0-9a-f]{64}$/); assert.equal(i.key, "img/" + i.sha + ".png");
  assert.throws(() => readImage(PNG.replace("image/png", "image/jpeg")), (e) => e.field === "image");
  assert.throws(() => readImage("data:image/svg+xml;base64,AAAA"), (e) => e.field === "image");
  assert.throws(() => readImage("data:image/png;base64," + Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), Buffer.alloc(LIMITS.image)]).toString("base64")), /over/);
  assert.throws(() => readImage("nope"), (e) => e.field === "image");
});

test("the record's name is the hash of its exact bytes", () => {
  const fields = validate({ name: "Stone Coin", symbol: "PRF", description: "d", x: "https://x.com/p" }), image = readImage(PNG);
  const args = { fields, image, mint: "Mint1111111111111111111111111111111111111111", creator: "Crea1111111111111111111111111111111111111111", base: "https://pad.example", created: "2026-12-08T00:00:00.000Z", born: { height: 979337, hash: "00".repeat(32), time: 1796766274 } };
  const a = build(args), b = build(args);
  assert.equal(a.hash, createHash("sha256").update(a.bytes).digest("hex"));
  assert.equal(a.hash, b.hash, "same inputs, same bytes");
  assert.equal(a.uri, "https://pad.example/m/" + a.hash + ".json");
  assert.equal(a.record.record.mint, args.mint); assert.equal(a.record.record.image_sha256, image.sha); assert.equal(a.record.record.supply, "21000000", "bitcoin's supply");
  assert.deepEqual(a.record.record.bitcoin_block, { height: 979337, hash: "00".repeat(32) }, "the birth block is part of the hashed bytes");
  assert.notEqual(build({ ...args, born: { height: 979338, hash: "11".repeat(32) } }).hash, a.hash);
  assert.equal(a.record.image, "https://pad.example/i/" + image.sha + ".png");
  assert.notEqual(build({ ...args, mint: "Mint2222222222222222222222222222222222222222" }).hash, a.hash);
  assert.deepEqual(JSON.parse(new TextDecoder().decode(a.bytes)), a.record);
});
