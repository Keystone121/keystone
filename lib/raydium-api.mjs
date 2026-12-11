// Raydium's public LaunchLab index: the list of coins, their trades and their candles. Read-only, no key.
// Prices on the curve itself always come from the chain (chain.mjs); this index is used for history and for the
// board of every LaunchLab coin.
// Once a coin has left its curve it trades in a Raydium pool: its price is read from Raydium's pool index, its
// candles and trades from GeckoTerminal's public index (no key, about 30 requests a minute, hence the caches).
const MINT = "https://launch-mint-v1.raydium.io", HIST = "https://launch-history-v1.raydium.io";
const POOLS = "https://api-v3.raydium.io/pools/info/ids", GECKO = "https://api.geckoterminal.com/api/v2/networks/solana/pools/";
const WSOL = "So11111111111111111111111111111111111111112";
const FRAMES = { "1m": ["minute", 1], "5m": ["minute", 5], "15m": ["minute", 15], "1h": ["hour", 1], "4h": ["hour", 4], "1d": ["day", 1] };
async function raw(url, ms = 7000) {
  const c = new AbortController(), t = setTimeout(() => c.abort(), ms);
  try { const r = await fetch(url, { signal: c.signal, headers: { Accept: "application/json" } }); return r.ok ? await r.json() : null; }
  catch { return null; } finally { clearTimeout(t); }
}
async function get(url, ms = 7000) {
  const c = new AbortController(), t = setTimeout(() => c.abort(), ms);
  try { const r = await fetch(url, { signal: c.signal, headers: { Accept: "application/json" } }); if (!r.ok) return null; const j = await r.json(); return j && j.success ? j.data : null; }
  catch { return null; } finally { clearTimeout(t); }
}
const row = (r) => ({
  mint: r.mint, poolId: r.poolId, name: r.name, symbol: r.symbol, description: r.description || "", image: r.imgUrl || "",
  creator: r.creator, created: r.createAt, capUsd: Number(r.marketCap) || 0, volumeUsd: Number(r.volumeU) || 0, progress: Math.min(1, (Number(r.finishingRate) || 0) / 100),
  platform: r.platformInfo ? { id: r.platformInfo.pubKey, name: r.platformInfo.name || "" } : null,
  graduated: !!(r.migrateAmmId || Number(r.finishingRate) >= 100), ammId: r.migrateAmmId || null, quote: r.mintB ? r.mintB.symbol : "", x: r.twitter || "", website: r.website || "", telegram: r.telegram || "",
});
const SORTS = { new: "new", trade: "lastTrade", cap: "marketCap" };

export function createRaydiumApi() {
  const cache = new Map();
  const memo = async (k, ms, fn) => { const h = cache.get(k); if (h && Date.now() - h.t < ms) return h.v; const v = await fn(); if (v) cache.set(k, { t: Date.now(), v }); if (cache.size > 400) cache.delete(cache.keys().next().value); return v; };
  // Like memo, but an index that stops answering gives back what it said last instead of nothing.
  const keep = async (k, ms, fn) => { const h = cache.get(k); if (h && Date.now() - h.t < ms) return h.v; const v = await fn(); if (v) { cache.delete(k); cache.set(k, { t: Date.now(), v }); return v; } return h ? h.v : null; };
  return {
    // The Raydium pool a coin trades in after its curve: SOL per coin, from the pool's two reserves.
    amm: (ammId) => keep("amm:" + ammId, 3000, async () => {
      const d = await get(POOLS + "?ids=" + ammId), p = d && d[0]; if (!p || !p.mintA || !p.mintB) return null;
      const solIsA = p.mintA.address === WSOL, sol = Number(solIsA ? p.mintAmountA : p.mintAmountB), tokens = Number(solIsA ? p.mintAmountB : p.mintAmountA);
      if (!(sol > 0) || !(tokens > 0)) return null;
      return { id: ammId, program: p.programId, priceSol: sol / tokens, solReserve: sol, tokenReserve: tokens, tvlUsd: Number(p.tvl) || null, volumeUsdDay: p.day ? Number(p.day.volume) || 0 : null, feeRate: Number(p.feeRate) || null };
    }),
    ammCandles: (ammId, mint, interval = "5m", limit = 200) => keep("ak:" + ammId + interval + limit, 15000, async () => {
      const [frame, agg] = FRAMES[interval] || FRAMES["5m"];
      const j = await raw(GECKO + ammId + "/ohlcv/" + frame + "?aggregate=" + agg + "&limit=" + Math.min(500, Math.max(1, limit | 0)) + "&currency=token&token=" + mint);
      const rows = j && j.data && j.data.attributes && j.data.attributes.ohlcv_list; if (!Array.isArray(rows)) return null;
      return rows.map((k) => ({ t: k[0], o: k[1], h: k[2], l: k[3], c: k[4] })).filter((k) => k.o > 0 && k.c > 0).reverse();
    }),
    ammTrades: (ammId, mint, limit = 30) => keep("at:" + ammId, 10000, async () => {
      const j = await raw(GECKO + ammId + "/trades"); if (!j || !Array.isArray(j.data)) return null;
      return j.data.map((x) => x.attributes).filter(Boolean).map((t) => {
        const buy = t.to_token_address === mint;
        return { sig: t.tx_hash, owner: t.tx_from_address, time: Math.floor(Date.parse(t.block_timestamp) / 1000), side: buy ? "buy" : "sell", tokens: Number(buy ? t.to_token_amount : t.from_token_amount), sol: Number(buy ? t.from_token_amount : t.to_token_amount) };
      });
    }).then((t) => (t ? t.slice(0, Math.min(100, Math.max(1, limit | 0))) : t)),
    board: (sort = "trade", size = 24) => memo("board:" + sort + size, 8000, async () => {
      const d = await get(MINT + "/get/list?sort=" + (SORTS[sort] || "lastTrade") + "&size=" + Math.min(60, Math.max(1, size | 0)) + "&mintType=default&includeNsfw=false");
      return d ? d.rows.filter((r) => r.mintB && r.mintB.symbol === "WSOL").map(row) : null;
    }),
    byMints: (mints) => memo("mints:" + mints.join(","), 8000, async () => {
      if (!mints.length) return {};
      const d = await get(MINT + "/get/by/mints?ids=" + mints.slice(0, 50).join(","));
      return d ? Object.fromEntries(d.rows.map((r) => [r.mint, row(r)])) : null;
    }),
    trades: (poolId, limit = 30) => memo("tr:" + poolId + limit, 4000, async () => {
      const d = await get(HIST + "/trade?poolId=" + poolId + "&limit=" + Math.min(100, Math.max(1, limit | 0)));
      return d ? d.rows.map((t) => ({ sig: t.txid, owner: t.owner, time: t.blockTime, side: t.side, tokens: t.amountA, sol: t.amountB })) : null;
    }),
    candles: (poolId, interval = "5m", limit = 200) => memo("k:" + poolId + interval + limit, 8000, async () => {
      if (!["1m", "5m", "15m", "1h", "4h", "1d"].includes(interval)) interval = "5m";
      const d = await get(HIST + "/kline?poolId=" + poolId + "&interval=" + interval + "&limit=" + Math.min(500, Math.max(1, limit | 0)));
      return d ? d.rows.map((k) => ({ t: k.t, o: k.o, h: k.h, l: k.l, c: k.c })).reverse() : null;
    }),
  };
}
