import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as realOts from "../lib/ots.mjs";
import { createApp, units } from "../lib/app.mjs";
import { memoryStore, fileStore } from "../lib/store.mjs";
import { PNG } from "./record.test.mjs";

const CREATOR = "5tzFkiKscXHK5ZXCGbXZxdw7gTjjD1mBwuoFbhUvuAi9";
const ALPHA = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
let n = 0;
const key = () => { n++; let s = "Mint"; for (let i = 0; i < 37; i++) s += ALPHA[(n * 7 + i * 13) % 58]; return s + "BTC"; };

// Stand-ins for Solana, Bitcoin and the calendars. They record what the app asked of them.
function world({ broadcast = false } = {}) {
  const w = { pools: {}, sent: [], simOk: true, calendarsUp: true, inBlock: false, metaUri: {}, clock: 1796766000000, built: [], tip: { height: 979337, hash: "00".repeat(32), time: 1796766274 }, explorersUp: true, blockAt: {} };
  const chain = {
    shareBps: 0, ownPlatform: false,
    newMint: () => { const k = key(); return { publicKey: { toBase58: () => k } }; },
    poolOf: (m) => "Pool" + m.slice(4),
    strip: (p) => p,
    pool: async (m) => w.pools[m] || null,
    pools: async (ms) => Object.fromEntries(ms.filter((m) => w.pools[m]).map((m) => [m, w.pools[m]])),
    buildLaunch: async (a) => { w.built.push(a); const m = a.mintKey ? a.mintKey.publicKey.toBase58() : a.mint; return { tx: { kind: "launch" }, mint: m, poolId: "Pool" + m.slice(4), mintSigned: !!a.mintKey, firstBuy: a.buyLamports === "0" ? null : { inSol: Number(a.buyLamports) / 1e9, outTokens: 1000, minTokens: 970 } }; },
    buildTrade: async (a) => { if (!w.pools[a.mint]) throw Object.assign(new Error("This coin has no LaunchLab pool."), { code: "no-pool" }); return { tx: { kind: a.side }, quote: await chain.quote(a) }; },
    quote: async ({ mint, side, amount }) => {
      const p = w.pools[mint]; if (!p) throw Object.assign(new Error("This coin has no LaunchLab pool."), { code: "no-pool" });
      if (p.status !== "curve") throw Object.assign(new Error("graduated"), { code: "graduated", pool: p });
      return side === "buy" ? { side, mint, in: amount, inSol: Number(amount) / 1e9, out: "1", outTokens: Number(amount) / 1e9 / p.priceSol, fees: {}, feeRate: 0.01, priceSol: p.priceSol, pool: p }
        : { side, mint, in: amount, inTokens: Number(amount) / 1e6, out: "1", outSol: (Number(amount) / 1e6) * p.priceSol, fees: {}, feeRate: 0.01, priceSol: p.priceSol, pool: p };
    },
    simulate: async () => (w.simOk ? { ok: true, err: null, why: null, units: 1, balanceSol: 5, costSol: 0.02, logs: [] } : { ok: false, err: {}, why: "This wallet has no SOL on Solana mainnet.", units: 0, balanceSol: 0, costSol: null, logs: [] }),
    encode: (tx) => Buffer.from(JSON.stringify(tx)).toString("base64"),
    send: async (b64) => { if (b64 === "unsigned") throw Object.assign(new Error("The transaction is not fully signed."), { code: "unsigned" }); w.sent.push(b64); return "Sig" + "1".repeat(80); },
    status: async () => ({ found: true, state: "confirmed", err: null, slot: 1 }),
    wallet: async (owner) => ({ owner, lamports: "5", sol: 5e-9, tokens: "0", tokensUi: 0 }),
    metadataUri: async (m) => (w.metaUri[m] ? { uri: w.metaUri[m], account: "Meta" } : null),
    health: async () => ({ slot: 1, platform: { id: "P", name: "Raydium", feeRate: 7500, creatorFeeRate: 500, own: false } }),
  };
  const ots = {
    ...realOts,
    stamp: async (d) => (w.calendarsUp ? { file: Uint8Array.from([1, ...d]), calendars: ["https://a.example"] } : null),
    upgrade: async (f) => (w.inBlock ? { file: Uint8Array.from([2, ...f.slice(1)]), changed: true } : { file: f, changed: false }),
    header: async (height) => (w.explorersUp ? { height, hash: w.blockAt[height] || "00".repeat(32), merkleRoot: "ab".repeat(32), time: 1796766274, source: "https://explorer.example" } : null),
    verify: async (f, h) => (f[0] === 2 && realOts.hex(f.slice(1)) === h ? { ok: true, state: "anchored", digest: h, height: 979400, blockHash: "00".repeat(32), merkleRoot: "ab".repeat(32), time: 1796770000 } : { ok: false, state: "pending", digest: h }),
  };
  const btc = { now: async () => ({ tip: w.tip, blocks: [{ height: 979337, hash: "00".repeat(32), time: 1796766274, txs: 10 }], blocksSource: "test", fee: { next: 2 }, btcUsd: 50000, solUsd: 50, priceSources: {}, satsPerSol: 100000 }) };
  const ray = {
    board: async () => [{ mint: "X", capUsd: 100 }], byMints: async () => w.index || {}, trades: async () => [{ sig: "s", owner: "o", time: 1796766100, side: "buy", tokens: 10, sol: 0.5 }], candles: async () => w.candles || [],
    amm: async (id) => (w.amm ? { id, ...w.amm } : null), ammCandles: async () => w.ammCandles || null, ammTrades: async () => w.ammTrades || null,
  };
  const cfg = { publicUrl: "https://pad.example", broadcast, maxDevBuySol: 20, anchorEveryMs: 240000 };
  const store = memoryStore();
  const app = createApp({ cfg, store, chain, btc, ray, ots, now: () => w.clock });
  const call = async (method, path, x = {}) => { const r = await app.handle({ method, path, query: x.query || {}, body: x.body || {}, ip: x.ip || "1.1.1.1" }); return { ...r, json: r.type.startsWith("application/json") ? JSON.parse(typeof r.body === "string" ? r.body : new TextDecoder().decode(r.body)) : null }; };
  return { w, app, call, store, chain };
}
const body = (x = {}) => ({ creator: CREATOR, name: "Stone Coin", symbol: "prf", description: "d", image: PNG, devBuySol: "0.25", mint: key(), ...x });
const curve = (o = {}) => ({ status: "curve", supply: 1e9, priceSol: 0.00000003, capSol: 30, raisedSol: 1, targetSol: 85, progress: 1 / 85, sold: 1e6, platformId: "P", poolId: "Pool", creator: CREATOR, ...o });

test("units: decimal text to base units, without float arithmetic", () => {
  assert.equal(units("0.25", 9), "250000000");
  assert.equal(units("1", 6), "1000000");
  assert.equal(units("0.1234567899", 6), "123456", "extra decimals are cut, never rounded up");
  for (const bad of ["", "abc", "-1", "1e9", "1,5", " ", "0x10"]) assert.throws(() => units(bad, 9), /not a number/);
});

test("launch: builds, simulates, stores the record and its image, stamps, returns a transaction", async () => {
  const { call, store, w } = world();
  const r = await call("POST", "/v1/launch", { body: body() });
  assert.equal(r.status, 200);
  const j = r.json;
  assert.equal(j.record.symbol, "PRF"); assert.equal(j.record.record.mint, j.mint); assert.equal(j.record.record.creator, CREATOR);
  assert.equal(j.uri, "https://pad.example/m/" + j.hash + ".json");
  assert.equal(w.built[0].uri, j.uri, "the address written on Solana is the record's own hash");
  assert.equal(w.built[0].buyLamports, "250000000");
  assert.equal(j.anchor.state, "pending"); assert.equal(j.broadcast, false); assert.ok(j.tx.length > 4);
  const rec = await store.get("rec/" + j.hash + ".json");
  assert.equal(createHash("sha256").update(rec.bytes).digest("hex"), j.hash);
  const served = await call("GET", "/m/" + j.hash + ".json");
  assert.equal(createHash("sha256").update(served.body).digest("hex"), j.hash, "what is served is what was hashed");
  assert.match(served.cache, /immutable/);
  const img = await call("GET", "/i/" + j.record.record.image_sha256 + ".png");
  assert.equal(img.status, 200); assert.equal(img.type, "image/png");
});

test("launch: the browser can bring the coin's address and keep its key", async () => {
  const { call, w } = world(); const mine = key();
  const j = (await call("POST", "/v1/launch", { body: body({ mint: mine }) })).json;
  assert.equal(j.mint, mine); assert.equal(j.mintSigned, false); assert.equal(j.record.record.mint, mine);
  assert.equal(w.built[0].mint, mine); assert.equal(w.built[0].mintKey, undefined, "no key is made on the server");
  const none = await call("POST", "/v1/launch", { body: body({ mint: undefined }), ip: "4.4.4.4" });
  assert.equal(none.status, 400); assert.equal(none.json.error.field, "mint", "the server never makes a coin's key");
  const plain = await call("POST", "/v1/launch", { body: body({ mint: mine.slice(0, -3) + "xyz" }), ip: "4.4.4.4" });
  assert.equal(plain.status, 400); assert.match(plain.json.error.message, /ends in BTC/);
  assert.equal((await call("POST", "/v1/launch", { body: body({ mint: mine }), ip: "3.3.3.3" })).status, 409, "an address is used once");
  assert.equal((await call("POST", "/v1/launch", { body: body({ mint: "bad" }), ip: "3.3.3.3" })).json.error.field, "mint");
});

test("launch: a failed simulation stores nothing", async () => {
  const { call, store, w } = world(); w.simOk = false;
  const r = await call("POST", "/v1/launch", { body: body() });
  assert.equal(r.status, 422); assert.equal(r.json.error.code, "simulation-failed"); assert.match(r.json.error.message, /no SOL/);
  assert.deepEqual(await store.list("coin/"), []); assert.deepEqual(await store.list("rec/"), []); assert.deepEqual(await store.list("img/"), []);
});

test("launch: bad input is refused with the field at fault", async () => {
  const { call } = world();
  for (const [x, field] of [[{ name: "" }, "name"], [{ symbol: "WAYTOOLONGXX" }, "symbol"], [{ image: "x" }, "image"], [{ website: "http://a.b" }, "website"], [{ creator: "nope" }, "creator"], [{ devBuySol: "21" }, "devBuySol"]]) {
    const r = await call("POST", "/v1/launch", { body: body(x) });
    assert.equal(r.status, 400, field); assert.equal(r.json.error.field, field);
  }
  assert.equal((await call("POST", "/v1/launch", { body: body({ devBuySol: "abc" }), ip: "2.2.2.2" })).json.error.code, "bad-amount");
});

test("a draft is not listed; it is once its pool exists on Solana", async () => {
  const { call, w } = world();
  const j = (await call("POST", "/v1/launch", { body: body() })).json;
  assert.equal((await call("GET", "/v1/coins")).json.total, 0);
  assert.equal((await call("GET", "/v1/coins/" + j.mint)).json.draft, true);
  w.pools[j.mint] = curve(); w.clock += 10000;
  const list = (await call("GET", "/v1/coins")).json;
  assert.equal(list.total, 1);
  const c = list.coins[0];
  assert.equal(c.mint, j.mint); assert.equal(c.launched, w.clock);
  assert.equal(Math.round(c.market.satsPerMillion), 3000, "0.00000003 SOL x 1,000,000 x 100,000 sats per SOL");
  assert.equal(c.market.satsPerCoin, 0.00000003 * 100000); assert.deepEqual(c.born, { height: 979337, hash: "00".repeat(32), time: 1796766274 });
  assert.equal(c.market.capBtc, 0.03); assert.equal(c.market.capUsd, 1500);
});

test("anchor: pending, then in a Bitcoin block once the calendar confirms", async () => {
  const { call, w } = world();
  const j = (await call("POST", "/v1/launch", { body: body() })).json;
  w.pools[j.mint] = curve();
  assert.equal((await call("GET", "/v1/coins/" + j.mint)).json.anchor.state, "pending");
  w.inBlock = true;
  assert.equal((await call("GET", "/v1/coins/" + j.mint)).json.anchor.state, "pending", "not asked again before the interval");
  w.clock += 5 * 60000;
  const a = (await call("GET", "/v1/coins/" + j.mint)).json.anchor;
  assert.equal(a.state, "anchored"); assert.equal(a.height, 979400); assert.equal(a.blockTime, 1796770000);
  const act = (await call("GET", "/v1/activity")).json.rows.map((r) => r.kind);
  assert.ok(act.includes("anchor") && act.includes("launch") && act.includes("block") && act.includes("buy"));
});

test("anchor: if no calendar answers at launch, the stamp is retried later", async () => {
  const { call, w } = world(); w.calendarsUp = false;
  const j = (await call("POST", "/v1/launch", { body: body() })).json;
  assert.equal(j.anchor.state, "queued");
  w.pools[j.mint] = curve(); w.calendarsUp = true; w.clock += 5 * 60000;
  assert.equal((await call("GET", "/v1/coins/" + j.mint)).json.anchor.state, "pending");
  assert.equal((await call("GET", "/v1/coins/" + j.mint + "/proof.ots")).status, 200);
});

test("verify: record, Solana and Bitcoin are checked separately", async () => {
  const { call, w } = world();
  const j = (await call("POST", "/v1/launch", { body: body() })).json;
  let v = (await call("GET", "/v1/coins/" + j.mint + "/verify")).json;
  assert.equal(v.record.ok, true); assert.equal(v.solana.ok, false); assert.equal(v.bitcoin.state, "pending");
  w.pools[j.mint] = curve(); w.metaUri[j.mint] = j.uri; w.inBlock = true; w.clock += 5 * 60000;
  await call("GET", "/v1/coins/" + j.mint);
  v = (await call("GET", "/v1/coins/" + j.mint + "/verify")).json;
  assert.equal(v.solana.ok, true); assert.equal(v.bitcoin.ok, true); assert.equal(v.bitcoin.height, 979400);
  w.metaUri[j.mint] = "https://elsewhere.example/m/" + "0".repeat(64) + ".json";
  assert.equal((await call("GET", "/v1/coins/" + j.mint + "/verify")).json.solana.ok, false, "another address on Solana is a failed check");
});

test("send: refused without a public address, relayed with one, and the signature is kept", async () => {
  const local = world();
  const r = await local.call("POST", "/v1/send", { body: { tx: "AAAA" } });
  assert.equal(r.status, 403); assert.equal(r.json.error.code, "local-only"); assert.equal(local.w.sent.length, 0);
  const on = world({ broadcast: true });
  const j = (await on.call("POST", "/v1/launch", { body: body() })).json;
  assert.equal(j.broadcast, true);
  const s = await on.call("POST", "/v1/send", { body: { tx: j.tx, mint: j.mint } });
  assert.equal(s.status, 200); assert.equal(on.w.sent.length, 1);
  on.w.pools[j.mint] = curve();
  assert.equal((await on.call("GET", "/v1/coins/" + j.mint)).json.signature, s.json.signature);
  assert.equal((await on.call("POST", "/v1/send", { body: { tx: "unsigned" } })).status, 400);
  assert.equal((await on.call("POST", "/v1/send", { body: {} })).status, 400);
});

test("quote and trade: priced in sats, refused off the curve", async () => {
  const { call, w } = world(); const m = key();
  w.pools[m] = curve();
  const q = (await call("GET", "/v1/quote", { query: { mint: m, side: "buy", amount: "0.5" } })).json;
  assert.equal(q.inSol, 0.5); assert.equal(q.sats, 50000); assert.equal(Math.round(q.satsPerMillion), 3000);
  const t = await call("POST", "/v1/trade", { body: { owner: CREATOR, mint: m, side: "sell", amount: "1000" } });
  assert.equal(t.status, 200); assert.equal(t.json.quote.inTokens, 1000); assert.equal(t.json.slippageBps, 300); assert.ok(t.json.tx);
  w.pools[m] = curve({ status: "graduated" });
  const g = await call("GET", "/v1/quote", { query: { mint: m, side: "buy", amount: "0.5" } });
  assert.equal(g.status, 409); assert.equal(g.json.error.code, "graduated");
  assert.equal((await call("GET", "/v1/quote", { query: { mint: key(), side: "buy", amount: "1" } })).status, 400);
  assert.equal((await call("POST", "/v1/trade", { body: { owner: "x", mint: m, side: "buy", amount: "1" } })).status, 400);
});

test("a LaunchLab coin from elsewhere can be read, without a proof", async () => {
  const { call, w } = world(); const m = key();
  w.pools[m] = curve();
  const c = (await call("GET", "/v1/coins/" + m)).json;
  assert.equal(c.here, false); assert.equal(c.anchor, null); assert.equal(c.market.status, "curve");
  assert.equal((await call("GET", "/v1/coins/" + m + "/verify")).status, 404);
  assert.equal((await call("GET", "/v1/coins/" + key())).status, 404);
});

test("limits, unknown routes and health", async () => {
  const { call } = world();
  for (let i = 0; i < 6; i++) assert.equal((await call("POST", "/v1/launch", { body: body(), ip: "9.9.9.9" })).status, 200);
  assert.equal((await call("POST", "/v1/launch", { body: body(), ip: "9.9.9.9" })).status, 429);
  assert.equal((await call("GET", "/v1/nothing")).status, 404);
  assert.equal((await call("GET", "/m/../../etc.json")).status, 404);
  assert.equal((await call("GET", "/i/" + "a".repeat(64) + ".exe")).status, 404);
  const h = (await call("GET", "/v1/health")).json;
  assert.equal(h.product, "Keystone"); assert.equal(h.launchpad.broadcast, false); assert.equal(h.bitcoin.tip.height, 979337); assert.ok(h.notLive.length >= 2);
});

test("folder store: write, read, list, and refuse odd names", async () => {
  const dir = await mkdtemp(join(tmpdir(), "pad-")), s = fileStore(dir);
  try {
    await s.putJson("coin/Abc123.json", { a: 1 }); await s.put("img/" + "a".repeat(64) + ".png", Uint8Array.from([1, 2, 3]));
    assert.deepEqual(await s.getJson("coin/Abc123.json"), { a: 1 });
    assert.deepEqual(await s.list("coin/"), ["coin/Abc123.json"]);
    assert.equal(await s.get("coin/Missing.json"), null); assert.deepEqual(await s.list("rec/"), []);
    await assert.rejects(() => s.put("../x.json", new Uint8Array(1)), /bad store key/);
    await assert.rejects(() => s.get("coin/../../x.json"), /bad store key/);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test("birth block: the record names the latest Bitcoin block, and the check compares it with Bitcoin", async () => {
  const { call, w } = world();
  const j = (await call("POST", "/v1/launch", { body: body() })).json;
  assert.deepEqual(j.record.record.bitcoin_block, { height: 979337, hash: "00".repeat(32) }); assert.equal(j.born.height, 979337);
  const check = async () => (await call("GET", "/v1/coins/" + j.mint + "/verify")).json.born;
  assert.deepEqual([(await check()).ok, (await check()).state], [true, "found"]);
  w.blockAt[979337] = "11".repeat(32);
  assert.deepEqual([(await check()).ok, (await check()).state], [false, "mismatch"], "a hash Bitcoin does not have at that height fails");
  w.explorersUp = false;
  assert.equal((await check()).state, "unreachable");
  w.tip = null;
  const r = await call("POST", "/v1/launch", { body: body(), ip: "5.5.5.5" });
  assert.equal(r.status, 503); assert.equal(r.json.error.code, "bitcoin-away", "no birth block, no launch");
  const h = (await call("GET", "/v1/health")).json;
  assert.equal(h.rules.supply, 21000000); assert.equal(h.rules.addressSuffix, "BTC");
});

test("live price: the curve's on the curve, the Raydium pool's after it, with one history", async () => {
  const { call, w } = world(); const m = key();
  w.pools[m] = curve();
  const p = (await call("GET", "/v1/coins/" + m + "/price")).json;
  assert.equal(p.status, "curve"); assert.equal(p.priceSol, 0.00000003); assert.equal(Math.round(p.satsPerCoin * 1e6), 3000); assert.match(p.source, /curve/);
  assert.equal((await call("GET", "/v1/coins/" + key() + "/price")).status, 404);
  // Off the curve: the pool the coin moved to gives the price, the candles and the trades.
  w.pools[m] = curve({ status: "graduated", priceSol: 0.0000004 });
  w.index = { [m]: { ammId: "Amm1" } }; w.amm = { priceSol: 0.0000001, solReserve: 50, tokenReserve: 5e8, volumeUsdDay: 9 };
  w.candles = [{ t: 100, o: 1, h: 2, l: 1, c: 2 }, { t: 400, o: 2, h: 4, l: 2, c: 4 }];
  w.ammCandles = [{ t: 400, o: 4, h: 5, l: 3, c: 3 }, { t: 700, o: 3, h: 3, l: 1, c: 1 }];
  w.ammTrades = [{ sig: "p", owner: "o", time: 1796766200, side: "sell", tokens: 5, sol: 0.1 }];
  const g = (await call("GET", "/v1/coins/" + m + "/price")).json;
  assert.equal(g.status, "graduated"); assert.equal(g.priceSol, 0.0000001); assert.equal(g.source, "raydium pool");
  const c = (await call("GET", "/v1/coins/" + m)).json;
  assert.equal(c.market.priceSol, 0.0000001); assert.equal(c.market.capSol, 100); assert.equal(c.market.pool.id, "Amm1");
  const k = (await call("GET", "/v1/coins/" + m + "/candles")).json.candles;
  assert.deepEqual(k, [{ t: 100, o: 1, h: 2, l: 1, c: 2 }, { t: 400, o: 2, h: 5, l: 2, c: 3 }, { t: 700, o: 3, h: 3, l: 1, c: 1 }]);
  const tr = (await call("GET", "/v1/coins/" + m + "/trades")).json.trades;
  assert.equal(tr[0].sig, "p"); assert.equal(tr[0].sats, 10000); assert.equal(tr[1].sig, "s");
  // The pool's index is away: the coin is still read, at the last price of its curve.
  w.amm = null;
  assert.equal((await call("GET", "/v1/coins/" + m + "/price")).json.priceSol, 0.0000004);
});
