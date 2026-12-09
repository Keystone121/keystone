// Raydium's public LaunchLab index: the list of coins, their trades and their candles. Read-only, no key.
// Prices on the curve itself always come from the chain (chain.mjs); this index is used for history and for the
// board of every LaunchLab coin.
const MINT = "https://launch-mint-v1.raydium.io", HIST = "https://launch-history-v1.raydium.io";
async function get(url, ms = 7000) {
  const c = new AbortController(), t = setTimeout(() => c.abort(), ms);
  try { const r = await fetch(url, { signal: c.signal, headers: { Accept: "application/json" } }); if (!r.ok) return null; const j = await r.json(); return j && j.success ? j.data : null; }
  catch { return null; } finally { clearTimeout(t); }
}
const row = (r) => ({
  mint: r.mint, poolId: r.poolId, name: r.name, symbol: r.symbol, description: r.description || "", image: r.imgUrl || "",
  creator: r.creator, created: r.createAt, capUsd: Number(r.marketCap) || 0, volumeUsd: Number(r.volumeU) || 0, progress: Math.min(1, (Number(r.finishingRate) || 0) / 100),
  platform: r.platformInfo ? { id: r.platformInfo.pubKey, name: r.platformInfo.name || "" } : null,
  graduated: !!(r.migrateAmmId || Number(r.finishingRate) >= 100), quote: r.mintB ? r.mintB.symbol : "", x: r.twitter || "", website: r.website || "", telegram: r.telegram || "",
});
const SORTS = { new: "new", trade: "lastTrade", cap: "marketCap" };

export function createRaydiumApi() {
  const cache = new Map();
  const memo = async (k, ms, fn) => { const h = cache.get(k); if (h && Date.now() - h.t < ms) return h.v; const v = await fn(); if (v) cache.set(k, { t: Date.now(), v }); if (cache.size > 400) cache.delete(cache.keys().next().value); return v; };
  return {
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
