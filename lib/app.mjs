// The API. One function, handle(request) -> response, with no knowledge of the server around it.
// It is given its parts (store, chain, bitcoin, calendars, Raydium index) so tests can pass fakes.
import * as OTS from "./ots.mjs";
import { validate, readImage, build, SUPPLY, SUFFIX } from "./record.mjs";
import { TYPES, typeOf } from "./store.mjs";

export const PRODUCT = "Keystone";
const HOUR = 3600000;
const err = (status, code, message, extra) => Object.assign(new Error(message), { status, code, ...extra });
const json = (body, status = 200, cache = "no-store") => ({ status, type: TYPES.json, body: JSON.stringify(body), cache });

// "0.25" with 9 decimals -> "250000000". Text arithmetic: no rounding surprise on money.
export function units(v, decimals) {
  const s = String(v ?? "").trim();
  if (!/^\d{1,15}(\.\d{1,18})?$/.test(s)) throw err(400, "bad-amount", "The amount is not a number.");
  const [a, b = ""] = s.split(".");
  return BigInt(a + b.padEnd(decimals, "0").slice(0, decimals)).toString();
}

export function createApp({ cfg, store, chain, btc, ray, ots = OTS, now = () => Date.now() }) {
  const hits = new Map();
  function limit(ip, what, max, perMs = 60000) {
    const k = what + ":" + (ip || "?"), t = now(), a = (hits.get(k) || []).filter((x) => t - x < perMs);
    if (a.length >= max) throw err(429, "slow-down", "Too many requests. Wait a minute.");
    a.push(t); hits.set(k, a); if (hits.size > 5000) hits.clear();
  }
  const isKey = (s) => typeof s === "string" && /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(s);
  const isHash = (s) => typeof s === "string" && /^[0-9a-f]{64}$/.test(s);

  /* ---------- coin files ---------- */
  let listed = null, listedAt = 0;
  async function docs() {
    if (listed && now() - listedAt < 6000) return listed;
    const keys = await store.list("coin/"), out = [];
    for (let i = 0; i < keys.length; i += 20) out.push(...(await Promise.all(keys.slice(i, i + 20).map((k) => store.getJson(k)))));
    listed = out.filter(Boolean); listedAt = now(); return listed;
  }
  const save = async (doc) => { await store.putJson("coin/" + doc.mint + ".json", doc); listed = null; };
  const load = (mint) => store.getJson("coin/" + mint + ".json");

  // A coin counts as launched once its pool exists on Solana. Until then its file is only a draft.
  async function settle(doc, pools) {
    if (doc.confirmed) return doc;
    const p = pools ? pools[doc.mint] : await chain.pool(doc.mint);
    if (p) { doc.confirmed = now(); await save(doc); }
    return doc;
  }
  // The Bitcoin side of a coin: send its hash to the calendars, then ask them now and then whether it is in a block.
  async function anchor(doc, force = false) {
    const a = doc.anchor; if (a.state === "anchored") return doc;
    const due = force || !a.checkedAt || now() - a.checkedAt > cfg.anchorEveryMs;
    if (!due) return doc;
    a.checkedAt = now();
    try {
      if (!a.ots) {
        const s = await ots.stamp(ots.unhex(doc.hash));
        if (s) { a.ots = ots.b64(s.file); a.calendars = s.calendars; a.stampedAt = now(); a.state = "pending"; }
      } else {
        const up = await ots.upgrade(ots.unb64(a.ots));
        if (up.changed) {
          const v = await ots.verify(up.file, doc.hash);
          if (v.ok) Object.assign(a, { ots: ots.b64(up.file), state: "anchored", height: v.height, blockHash: v.blockHash, blockTime: v.time, merkleRoot: v.merkleRoot });
        }
      }
    } catch { /* tried again at the next read */ }
    await save(doc); return doc;
  }
  const anchorOut = (a) => ({ state: a.state, method: "opentimestamps", calendars: a.calendars || [], stampedAt: a.stampedAt || null, height: a.height || null, blockHash: a.blockHash || null, blockTime: a.blockTime || null });

  /* ---------- sats ---------- */
  const market = (p, m, a = null) => {
    if (!p) return null;
    const k = m && m.satsPerSol ? m.satsPerSol : null, usd = m && m.solUsd ? m.solUsd : null;
    // Off the curve the price is the one of the Raydium pool the coin moved to, when that pool was read.
    if (a && a.priceSol > 0) p = { ...p, priceSol: a.priceSol, capSol: a.priceSol * (p.supply || 0) };
    return {
      pool: a ? { id: a.id, solReserve: a.solReserve, tokenReserve: a.tokenReserve, volumeUsdDay: a.volumeUsdDay, source: "raydium pool" } : null,
      status: p.status, priceSol: p.priceSol, capSol: p.capSol, raisedSol: p.raisedSol, targetSol: p.targetSol, progress: p.progress, soldTokens: p.sold,
      satsPerMillion: k ? p.priceSol * 1e6 * k : null, capBtc: k ? (p.capSol * k) / 1e8 : null, raisedBtc: k ? (p.raisedSol * k) / 1e8 : null, targetBtc: k ? (p.targetSol * k) / 1e8 : null,
      supply: p.supply || null, satsPerCoin: k ? p.priceSol * k : null,
      capUsd: usd ? p.capSol * usd : null, platformId: p.platformId, poolId: p.poolId,
    };
  };
  // The Raydium pool of a coin that left its curve. Its address never changes, so it is looked up once.
  const ammIds = new Map(), left = new Map();
  const poolNow = async (mint) => { const h = left.get(mint); if (h) return h; const p = await chain.pool(mint).catch(() => null); if (p && p.status === "graduated") left.set(mint, p); return p; };
  async function amm(mint, p) {
    if (!p || p.status === "curve" || !ray.amm) return null;
    let id = ammIds.get(mint);
    if (!id) { const idx = await ray.byMints([mint]).catch(() => null), r = idx && idx[mint]; id = r && r.ammId; if (!id) return null; ammIds.set(mint, id); }
    return (await ray.amm(id).catch(() => null)) || { id, priceSol: 0 };
  }
  const coinOut = (doc, p, m, a = null) => ({
    mint: doc.mint, name: doc.name, symbol: doc.symbol, image: doc.image, description: doc.description || "", creator: doc.creator, created: doc.created,
    launched: doc.confirmed || null, signature: doc.sig || null, hash: doc.hash, uri: doc.uri, poolId: doc.poolId, links: doc.links || {},
    here: true, born: doc.born || null, anchor: anchorOut(doc.anchor), market: market(p && chain.strip(p), m, a),
  });

  /* ---------- routes ---------- */
  async function health() {
    const [m, all, h] = await Promise.all([btc.now(), docs(), chain.health().catch(() => null)]);
    const live = all.filter((d) => d.confirmed), anchored = live.filter((d) => d.anchor.state === "anchored").length;
    return json({
      product: PRODUCT,
      summary: "Launches and trades are built for Raydium LaunchLab and checked by simulation on Solana mainnet before the wallet signs. Every coin has 21 million units and an address ending in BTC; its record names the Bitcoin block it was born at and is timestamped into a later one with OpenTimestamps. " + live.length + " coin" + (live.length === 1 ? "" : "s") + " launched here, " + anchored + " anchored in a Bitcoin block.",
      solana: h ? { ok: true, slot: h.slot } : { ok: false },
      launchpad: { program: "LanMV9sAd7wArD4vJFi2qDdfnVhFxYSUg6eADduJ3uj", curve: "constant product, quoted in SOL, graduates at 85 SOL", platform: h ? h.platform : null, shareFeeBps: chain.shareBps, broadcast: cfg.broadcast, broadcastNote: cfg.broadcast ? "Signed transactions are relayed to Solana." : "This server builds and simulates transactions but does not send them: it has no public address for the coin's record." },
      rules: { supply: Number(SUPPLY), addressSuffix: SUFFIX, birthBlock: "the record carries the height and hash of the latest Bitcoin block at launch", seal: "OpenTimestamps, in a later Bitcoin block", prices: "sats" },
      bitcoin: { tip: m.tip, source: m.blocksSource, feeSatVb: m.fee ? m.fee.next : null },
      anchoring: { method: "OpenTimestamps", calendars: ots.CALENDARS, note: "A record's hash is in a Bitcoin block a few hours after launch. Until then the proof is a calendar's promise." },
      prices: { btcUsd: m.btcUsd, solUsd: m.solUsd, satsPerSol: m.satsPerSol, sources: m.priceSources },
      coins: { launched: live.length, anchored, pending: live.length - anchored },
      notLive: ["BTC payouts to holders", "A platform fee account of its own on LaunchLab" + (chain.ownPlatform ? " (done)" : ""), "Trading after graduation, from this site"].filter((x) => !x.endsWith("(done)")),
      time: now(),
    });
  }

  async function launch(body, ip) {
    limit(ip, "launch", 6);
    if (!isKey(body.creator)) throw err(400, "bad-creator", "Connect a Solana wallet first.", { field: "creator" });
    const fields = validate(body), image = readImage(body.image);
    const buy = body.devBuySol === undefined || body.devBuySol === "" ? "0" : units(body.devBuySol, 9);
    if (BigInt(buy) > BigInt(units(cfg.maxDevBuySol, 9))) throw err(400, "bad-buy", "The first buy is capped at " + cfg.maxDevBuySol + " SOL.", { field: "devBuySol" });
    // The caller makes the coin's key itself and sends only its address, which must end in BTC: a key is tried
    // again and again until its address does (about 195,000 tries). No key of a coin is ever made or seen here.
    if (!isKey(body.mint)) throw err(400, "bad-mint", "Send the coin's address: a new Solana key whose address ends in " + SUFFIX + ".", { field: "mint" });
    if (!body.mint.endsWith(SUFFIX)) throw err(400, "bad-mint", "The address of a coin launched here ends in " + SUFFIX + ". Make keys until one does.", { field: "mint" });
    if (await load(body.mint)) throw err(409, "mint-taken", "This coin address was already used here. Start again.");
    // The coin's birth block: the latest Bitcoin block right now. Without it there is no launch.
    const tip = (await btc.now()).tip;
    if (!tip || !isHash(tip.hash)) throw err(503, "bitcoin-away", "No Bitcoin explorer answered, so the coin cannot be given its birth block. Try again in a moment.");
    const born = { height: tip.height, hash: tip.hash, time: tip.time };
    const mintKey = null, mint = body.mint, created = new Date(now()).toISOString();
    const rec = build({ fields, image, mint, creator: body.creator, base: cfg.publicUrl, created, born });
    if (rec.uri.length > 200) throw err(500, "uri-too-long", "The record address does not fit in the coin's metadata.");
    const built = await chain.buildLaunch({ creator: body.creator, name: fields.name, symbol: fields.symbol, uri: rec.uri, buyLamports: buy, slippageBps: 300, ...(mintKey ? { mintKey } : { mint }) });
    const sim = await chain.simulate(built.tx, body.creator);
    if (!sim.ok) throw err(422, "simulation-failed", sim.why, { simulation: sim });
    await store.put(image.key, image.bytes, TYPES[image.ext]);
    await store.put(rec.key, rec.bytes, TYPES.json);
    const doc = {
      v: 1, mint, hash: rec.hash, uri: rec.uri, poolId: built.poolId, creator: body.creator, name: fields.name, symbol: fields.symbol, description: fields.description,
      image: rec.record.image, links: { x: fields.x, telegram: fields.telegram, website: fields.website }, created: now(), sig: null, confirmed: null, born,
      anchor: { state: "queued", ots: null, calendars: [], stampedAt: null, checkedAt: null },
    };
    await save(doc); await anchor(doc, true);
    return json({ mint, poolId: built.poolId, hash: rec.hash, uri: rec.uri, record: rec.record, tx: chain.encode(built.tx), firstBuy: built.firstBuy, simulation: sim, born, anchor: anchorOut(doc.anchor), broadcast: cfg.broadcast, supply: SUPPLY, mintSigned: !!mintKey });
  }

  async function trade(body, ip) {
    limit(ip, "trade", 40);
    if (!isKey(body.owner)) throw err(400, "bad-owner", "Connect a Solana wallet first.");
    if (!isKey(body.mint)) throw err(400, "bad-mint", "Unknown coin.");
    const side = body.side === "sell" ? "sell" : "buy", amount = units(body.amount, side === "buy" ? 9 : 6);
    const bps = Math.min(5000, Math.max(10, Number(body.slippageBps) || 300));
    const built = await chain.buildTrade({ owner: body.owner, mint: body.mint, side, amount, slippageBps: bps }).catch(toHttp);
    const sim = await chain.simulate(built.tx, body.owner);
    if (!sim.ok) throw err(422, "simulation-failed", sim.why, { simulation: sim });
    return json({ tx: chain.encode(built.tx), quote: await priced(built.quote), simulation: sim, slippageBps: bps, broadcast: cfg.broadcast });
  }
  const toHttp = (e) => { throw e.code ? err(e.code === "graduated" ? 409 : 400, e.code, e.message, e.pool ? { pool: e.pool } : {}) : e; };
  async function priced(q) {
    const m = await btc.now(), k = m.satsPerSol;
    const { pool, ...rest } = q, sol = q.side === "buy" ? q.inSol : q.outSol, tokens = q.side === "buy" ? q.outTokens : q.inTokens;
    return { ...rest, sats: k ? sol * k : null, satsPerMillion: k && tokens ? (sol / tokens) * 1e6 * k : null, satsPerCoin: k && tokens ? (sol / tokens) * k : null, usd: m.solUsd ? sol * m.solUsd : null, market: market(pool, m) };
  }
  async function quote(q, ip) {
    limit(ip, "quote", 120);
    if (!isKey(q.mint)) throw err(400, "bad-mint", "Unknown coin.");
    const side = q.side === "sell" ? "sell" : "buy";
    return json(await priced(await chain.quote({ mint: q.mint, side, amount: units(q.amount, side === "buy" ? 9 : 6) }).catch(toHttp)));
  }

  async function send(body, ip) {
    limit(ip, "send", 30);
    if (!cfg.broadcast) throw err(403, "local-only", "This server does not send transactions. Nothing was broadcast.");
    if (typeof body.tx !== "string" || body.tx.length > 4000) throw err(400, "bad-tx", "No transaction to send.");
    let signature;
    try { signature = await chain.send(body.tx); } catch (e) { throw err(e.code === "unsigned" ? 400 : 502, e.code || "send-failed", e.code ? e.message : "Solana did not accept the transaction: " + String(e.message || e).slice(0, 200)); }
    if (isKey(body.mint)) { const doc = await load(body.mint); if (doc && !doc.sig) { doc.sig = signature; await save(doc); } }
    return json({ signature });
  }

  async function coins(q) {
    const all = await docs(), fresh = all.filter((d) => !d.confirmed && now() - d.created < 2 * HOUR).slice(0, 8);
    const [m, pools] = await Promise.all([btc.now(), chain.pools([...all.filter((d) => d.confirmed), ...fresh].map((d) => d.mint)).catch(() => ({}))]);
    for (const d of fresh) await settle(d, pools);
    const live = all.filter((d) => d.confirmed), amms = await Promise.all(live.map((d) => amm(d.mint, pools[d.mint])));
    let rows = live.map((d, i) => coinOut(d, pools[d.mint], m, amms[i]));
    const cap = (r) => (r.market ? r.market.capSol : 0);
    rows = q.sort === "cap" ? rows.sort((a, b) => cap(b) - cap(a)) : q.sort === "curve" ? rows.sort((a, b) => (b.market ? b.market.progress : 0) - (a.market ? a.market.progress : 0)) : rows.sort((a, b) => b.launched - a.launched);
    return json({ coins: rows.slice(0, Math.min(100, Number(q.limit) || 60)), total: rows.length, satsPerSol: m.satsPerSol, tip: m.tip });
  }
  async function coin(mint) {
    if (!isKey(mint)) throw err(404, "no-coin", "Unknown coin.");
    const m = await btc.now();
    let doc = await load(mint);
    if (doc) {
      const p = await chain.pool(mint).catch(() => null);
      if (!doc.confirmed && p) doc = await settle(doc, { [mint]: p });
      if (doc.confirmed) doc = await anchor(doc);
      const rec = await store.get("rec/" + doc.hash + ".json");
      return json({ ...coinOut(doc, p, m, await amm(mint, p)), draft: !doc.confirmed, recordText: rec ? new TextDecoder().decode(rec.bytes) : null, satsPerSol: m.satsPerSol });
    }
    // Not launched here: any other LaunchLab coin can still be read and traded, without a Bitcoin proof.
    const [p, idx] = await Promise.all([chain.pool(mint).catch(() => null), ray.byMints([mint])]);
    const r = idx && idx[mint];
    if (!p && !r) throw err(404, "no-coin", "No LaunchLab coin at this address.");
    return json({ mint, name: r ? r.name : mint.slice(0, 6), symbol: r ? r.symbol : "", image: r ? r.image : "", description: r ? r.description : "", creator: p ? p.creator : r.creator, created: r ? r.created : null, launched: r ? r.created : null,
      poolId: p ? p.poolId : r.poolId, links: r ? { x: r.x, telegram: r.telegram, website: r.website } : {}, here: false, anchor: null, platform: r ? r.platform : null, market: market(p && chain.strip(p), m, await amm(mint, p)), satsPerSol: m.satsPerSol });
  }
  async function verify(mint) {
    const doc = isKey(mint) ? await load(mint) : null;
    if (!doc) throw err(404, "no-coin", "This coin was not launched here, so it has no record to check.");
    const rec = await store.get("rec/" + doc.hash + ".json"), digest = rec ? ots.hex(ots.sha256(rec.bytes)) : null;
    const [meta, proof, head] = await Promise.all([chain.metadataUri(mint).catch(() => null), doc.anchor.ots ? ots.verify(ots.unb64(doc.anchor.ots), doc.hash) : { ok: false, state: "queued" }, doc.born ? ots.header(doc.born.height).catch(() => null) : null]);
    return json({
      mint, hash: doc.hash,
      record: { ok: digest === doc.hash, sha256: digest },
      solana: meta ? { ok: meta.uri.endsWith("/m/" + doc.hash + ".json"), uri: meta.uri, account: meta.account } : { ok: false, uri: null, why: doc.confirmed ? "Solana did not answer." : "The coin is not on Solana yet." },
      // The birth block: the hash the record carries must be the hash Bitcoin has at that height.
      born: !doc.born ? null : !head ? { ok: false, state: "unreachable", height: doc.born.height, hash: doc.born.hash } : { ok: head.hash === doc.born.hash, state: head.hash === doc.born.hash ? "found" : "mismatch", height: doc.born.height, hash: doc.born.hash, time: head.time, source: head.source },
      bitcoin: proof,
    });
  }
  async function file(mint, name) {
    const doc = isKey(mint) ? await load(mint) : null;
    if (!doc) throw err(404, "no-coin", "Unknown coin.");
    if (name === "proof.ots") { if (!doc.anchor.ots) throw err(404, "no-proof", "No calendar has answered for this coin yet."); return { status: 200, type: TYPES.ots, body: ots.unb64(doc.anchor.ots), cache: "no-store", download: doc.symbol + "-" + doc.hash.slice(0, 8) + ".json.ots" }; }
    const rec = await store.get("rec/" + doc.hash + ".json"); if (!rec) throw err(404, "no-record", "Record not found.");
    return { status: 200, type: TYPES.json, body: rec.bytes, cache: "no-store", download: doc.symbol + "-" + doc.hash.slice(0, 8) + ".json" };
  }
  async function history(mint, what, q) {
    if (!isKey(mint)) throw err(404, "no-coin", "Unknown coin.");
    const poolId = chain.poolOf(mint), [m, p] = await Promise.all([btc.now(), poolNow(mint)]), k = m.satsPerSol, a = await amm(mint, p);
    if (what === "trades") {
      const n = Number(q.limit) || 30, [t, u] = await Promise.all([ray.trades(poolId, n), a ? ray.ammTrades(a.id, mint, n).catch(() => null) : null]);
      // After the curve the trades are the pool's; the last trades of the curve follow them.
      const rows = [...(u || []), ...(t || [])].sort((x, y) => y.time - x.time).slice(0, n);
      return json({ trades: rows.map((x) => ({ ...x, sats: k ? x.sol * k : null })), source: u ? "raydium pool, read from geckoterminal" : t ? "raydium" : null });
    }
    const iv = q.interval || "5m", n = Number(q.limit) || 200;
    const [c, g] = await Promise.all([ray.candles(poolId, iv, n), a ? ray.ammCandles(a.id, mint, iv, n).catch(() => null) : null]);
    return json({ candles: joined(c || [], g || []).slice(-n), satsPerSol: k, unit: "SOL per token", source: g ? "raydium launchlab, then raydium pool read from geckoterminal" : c ? "raydium" : null, status: p ? p.status : null });
  }
  // The candles of the curve, then those of the pool. Where both have the same candle, it opens on the curve and closes in the pool.
  function joined(curve, pool) {
    const by = new Map(curve.map((x) => [x.t, x]));
    for (const x of pool) { const h = by.get(x.t); by.set(x.t, h ? { t: x.t, o: h.o, h: Math.max(h.h, x.h), l: Math.min(h.l, x.l), c: x.c } : x); }
    return [...by.values()].sort((x, y) => x.t - y.t);
  }
  // The price right now, and nothing else: what a live chart asks for every few seconds.
  async function price(mint, ip) {
    limit(ip, "price", 90);
    if (!isKey(mint)) throw err(404, "no-coin", "Unknown coin.");
    const [m, p] = await Promise.all([btc.now(), poolNow(mint)]);
    if (!p) throw err(404, "no-coin", "No LaunchLab coin at this address.");
    const a = await amm(mint, p), v = a && a.priceSol > 0 ? a.priceSol : p.priceSol, k = m.satsPerSol;
    return json({ mint, time: now(), status: p.status, priceSol: v, satsPerCoin: k ? v * k : null, satsPerSol: k, progress: p.progress, raisedSol: p.raisedSol, source: a && a.priceSol > 0 ? "raydium pool" : "launchlab curve, read from solana" });
  }
  async function board(q) {
    const [rows, m] = await Promise.all([ray.board(q.sort || "trade", Number(q.limit) || 24), btc.now()]);
    if (!rows) throw err(502, "index-away", "Raydium's LaunchLab index did not answer.");
    const mine = new Set((await docs()).filter((d) => d.confirmed).map((d) => d.mint));
    return json({ coins: rows.map((r) => ({ ...r, here: mine.has(r.mint), capBtc: m.btcUsd ? r.capUsd / m.btcUsd : null })), btcUsd: m.btcUsd, source: "raydium launchlab index" });
  }
  // What just happened: launches and trades of coins launched here, their Bitcoin anchors, and new Bitcoin blocks.
  async function activity() {
    const [all, m] = await Promise.all([docs(), btc.now()]), live = all.filter((d) => d.confirmed).sort((a, b) => b.confirmed - a.confirmed), k = m.satsPerSol, rows = [];
    for (const d of live.slice(0, 30)) {
      rows.push({ kind: "launch", time: Math.round(d.confirmed / 1000), symbol: d.symbol, mint: d.mint, sig: d.sig, born: d.born ? d.born.height : null });
      if (d.anchor.state === "anchored") rows.push({ kind: "anchor", time: d.anchor.blockTime, symbol: d.symbol, mint: d.mint, height: d.anchor.height, blockHash: d.anchor.blockHash });
    }
    const tr = await Promise.all(live.slice(0, 6).map((d) => ray.trades(d.poolId, 8).then((t) => (t || []).map((x) => ({ kind: x.side, time: x.time, symbol: d.symbol, mint: d.mint, sig: x.sig, sol: x.sol, sats: k ? x.sol * k : null }))).catch(() => [])));
    rows.push(...tr.flat());
    for (const b of m.blocks.slice(0, 4)) rows.push({ kind: "block", time: b.time, height: b.height, blockHash: b.hash, txs: b.txs });
    rows.sort((a, b) => b.time - a.time);
    return json({ rows: rows.slice(0, 40), coins: live.length });
  }
  async function tick() {
    const due = (await docs()).filter((d) => d.confirmed && d.anchor.state !== "anchored").slice(0, 8);
    for (const d of due) await anchor(d);
    return json({ checked: due.length, anchored: due.filter((d) => d.anchor.state === "anchored").length });
  }
  async function served(prefix, name) {
    if (!/^[0-9a-f]{64}\.(json|png|jpg|webp|gif)$/.test(name)) throw err(404, "not-found", "Not found.");
    const r = await store.get(prefix + "/" + name); if (!r) throw err(404, "not-found", "Not found.");
    return { status: 200, type: typeOf(name), body: r.bytes, cache: "public, max-age=31536000, immutable" };
  }

  async function route({ method, path, query = {}, body = {}, ip = "" }) {
    const p = path.replace(/\/+$/, "") || "/", seg = p.split("/").filter(Boolean);
    if (method === "GET") {
      if (seg[0] === "m" && seg.length === 2) return served("rec", seg[1]);
      if (seg[0] === "i" && seg.length === 2) return served("img", seg[1]);
      if (p === "/v1/health") return health();
      if (p === "/v1/bitcoin") { const m = await btc.now(); return json({ ...m, calendars: ots.CALENDARS }); }
      if (p === "/v1/coins") return coins(query);
      if (p === "/v1/board") return board(query);
      if (p === "/v1/activity") return activity();
      if (p === "/v1/quote") return quote(query, ip);
      if (p === "/v1/tick") return tick();
      if (p === "/v1/wallet") { if (!isKey(query.owner) || (query.mint && !isKey(query.mint))) throw err(400, "bad-owner", "Unknown wallet."); limit(ip, "wallet", 60); return json(await chain.wallet(query.owner, query.mint || null)); }
      if (seg[0] === "v1" && seg[1] === "tx" && seg.length === 3) { if (!/^[1-9A-HJ-NP-Za-km-z]{64,90}$/.test(seg[2])) throw err(400, "bad-signature", "Not a transaction signature."); return json(await chain.status(seg[2])); }
      if (seg[0] === "v1" && seg[1] === "coins" && seg.length === 3) return coin(seg[2]);
      if (seg[0] === "v1" && seg[1] === "coins" && seg.length === 4) {
        if (seg[3] === "verify") return verify(seg[2]);
        if (seg[3] === "proof.ots" || seg[3] === "record.json") return file(seg[2], seg[3]);
        if (seg[3] === "trades" || seg[3] === "candles") return history(seg[2], seg[3], query);
        if (seg[3] === "price") return price(seg[2], ip);
      }
    }
    if (method === "POST") {
      if (p === "/v1/launch") return launch(body, ip);
      if (p === "/v1/trade") return trade(body, ip);
      if (p === "/v1/send") return send(body, ip);
    }
    throw err(404, "not-found", "No such route.");
  }
  return {
    async handle(req) {
      try { return await route(req); }
      catch (e) {
        if (e.status) return json({ error: { code: e.code, message: e.message, ...(e.field ? { field: e.field } : {}), ...(e.simulation ? { simulation: e.simulation } : {}), ...(e.pool ? { pool: e.pool } : {}) } }, e.status);
        const rate = /429|rate limit/i.test(String(e && e.message));
        return json({ error: { code: rate ? "rpc-busy" : "internal", message: rate ? "Solana's public RPC is busy. Try again in a few seconds." : "Something went wrong on the server." } }, rate ? 503 : 500);
      }
    },
  };
}
