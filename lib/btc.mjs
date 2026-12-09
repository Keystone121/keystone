// Bitcoin's own numbers (latest blocks, fee rate) and the two prices used to show Solana amounts in sats.
// Every figure has two public sources; a figure that no source gives is null, never a made-up value.
const UA = { "User-Agent": "launchpad/0.1", Accept: "application/json" };
async function get(url, as = "json", ms = 5000) {
  const c = new AbortController(), t = setTimeout(() => c.abort(), ms);
  try { const r = await fetch(url, { signal: c.signal, headers: UA }); if (!r.ok) return null; return as === "text" ? (await r.text()).trim() : await r.json(); }
  catch { return null; } finally { clearTimeout(t); }
}
const first = async (...fns) => { for (const f of fns) { const v = await f(); if (v !== null && v !== undefined) return v; } return null; };

export function createBtc({ ttl = 20000 } = {}) {
  let cached = null, at = 0, running = null;
  async function read() {
    const [blocks, fee, btcUsd, solUsd] = await Promise.all([
      first(
        async () => { const j = await get("https://mempool.space/api/v1/blocks"); return Array.isArray(j) && j.length ? { source: "mempool.space", rows: j.slice(0, 8).map((b) => ({ height: b.height, hash: b.id, time: b.timestamp, txs: b.tx_count, size: b.size })) } : null; },
        async () => { const j = await get("https://blockstream.info/api/blocks"); return Array.isArray(j) && j.length ? { source: "blockstream.info", rows: j.slice(0, 8).map((b) => ({ height: b.height, hash: b.id, time: b.timestamp, txs: b.tx_count, size: b.size })) } : null; },
      ),
      first(
        async () => { const j = await get("https://mempool.space/api/v1/fees/recommended"); return j && j.fastestFee ? { source: "mempool.space", next: j.fastestFee, hour: j.hourFee } : null; },
        async () => { const j = await get("https://blockstream.info/api/fee-estimates"); return j && j["1"] ? { source: "blockstream.info", next: Math.max(1, Math.round(j["1"] * 100) / 100), hour: Math.max(1, Math.round((j["6"] || j["1"]) * 100) / 100) } : null; },
      ),
      first(
        async () => { const j = await get("https://api.coinbase.com/v2/prices/BTC-USD/spot"); const v = j && j.data && Number(j.data.amount); return v > 0 ? { source: "coinbase", usd: v } : null; },
        async () => { const j = await get("https://mempool.space/api/v1/prices"); return j && j.USD > 0 ? { source: "mempool.space", usd: j.USD } : null; },
      ),
      first(
        async () => { const j = await get("https://api.coinbase.com/v2/prices/SOL-USD/spot"); const v = j && j.data && Number(j.data.amount); return v > 0 ? { source: "coinbase", usd: v } : null; },
        async () => { const j = await get("https://api-v3.raydium.io/mint/price?mints=So11111111111111111111111111111111111111112"); const v = j && j.data && Number(Object.values(j.data)[0]); return v > 0 ? { source: "raydium", usd: v } : null; },
      ),
    ]);
    const tip = blocks ? blocks.rows[0] : null;
    return {
      tip: tip ? { height: tip.height, hash: tip.hash, time: tip.time } : null,
      blocks: blocks ? blocks.rows : [], blocksSource: blocks ? blocks.source : null,
      fee: fee || null,
      btcUsd: btcUsd ? btcUsd.usd : null, solUsd: solUsd ? solUsd.usd : null,
      priceSources: { btc: btcUsd ? btcUsd.source : null, sol: solUsd ? solUsd.source : null },
      satsPerSol: btcUsd && solUsd ? (solUsd.usd / btcUsd.usd) * 1e8 : null,
      at: Date.now(),
    };
  }
  return {
    async now() {
      if (cached && Date.now() - at < ttl) return cached;
      running = running || read().then((v) => { if (v.tip || !cached) { cached = v; at = Date.now(); } return cached; }).finally(() => { running = null; });
      return running;
    },
  };
}
