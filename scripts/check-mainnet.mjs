// Dry run against Solana mainnet: builds a launch, a buy and a sell for real LaunchLab pools and runs each one in
// simulation. Nothing is signed by a wallet and nothing is sent. The payer is a large public address, used only so the
// simulation has a balance to spend.   node scripts/check-mainnet.mjs
import { Keypair } from "@solana/web3.js";
import { createChain } from "../lib/chain.mjs";
import { createRaydiumApi } from "../lib/raydium-api.mjs";

const PAYER = "5tzFkiKscXHK5ZXCGbXZxdw7gTjjD1mBwuoFbhUvuAi9";
const chain = createChain({ rpc: process.env.SOLANA_RPC || "" }), ray = createRaydiumApi();
let failed = 0;
const line = (ok, what, more = "") => { if (!ok) failed++; console.log((ok ? "ok   " : "FAIL ") + what + (more ? "  " + more : "")); };
const signed = (tx) => tx.signatures.map((s) => (s.some((b) => b) ? "signed" : "empty")).join(",");

const h = await chain.health();
line(h.slot > 0, "Solana answers", "slot " + h.slot + ", platform " + h.platform.name);

// 1. launch, key kept by the caller: the server leaves both signatures empty
const mine = Keypair.generate();
const a = await chain.buildLaunch({ creator: PAYER, name: "Dry run", symbol: "DRY", uri: "https://example.org/m/" + "0".repeat(64) + ".json", buyLamports: "100000000", mint: mine.publicKey.toBase58() });
line(signed(a.tx) === "empty,empty" && !a.mintSigned, "launch built without any signature", signed(a.tx));
const sa = await chain.simulate(a.tx, PAYER);
line(sa.ok, "launch with a 0.1 SOL first buy passes simulation", "cost " + sa.costSol + " SOL, " + Math.round(a.firstBuy.outTokens).toLocaleString("en-US") + " tokens");
const tx = chain.decode(chain.encode(a.tx)); tx.sign([mine]);
line(signed(tx) === "empty,signed", "the coin's key signs after the fact, the wallet's place stays empty", signed(tx));
let refused = false; try { await chain.send(chain.encode(tx)); } catch (e) { refused = e.code === "unsigned"; }
line(refused, "a transaction the wallet has not signed is not sent");

// 2. launch with no first buy, key made here
const b = await chain.buildLaunch({ creator: PAYER, name: "Dry run", symbol: "DRY", uri: "https://example.org/m/" + "0".repeat(64) + ".json", buyLamports: "0", mintKey: chain.newMint() });
const sb = await chain.simulate(b.tx, PAYER);
line(sb.ok && signed(b.tx) === "empty,signed", "launch with no first buy passes simulation", "cost " + sb.costSol + " SOL");

// 3. a coin that is on its curve right now: quote, buy, and a holder's sell
const rows = (await ray.board("trade", 30)) || [];
let coin = null;
for (const r of rows.filter((r) => !r.graduated && r.progress < 0.9)) { const p = await chain.pool(r.mint); if (p && p.status === "curve") { coin = r; break; } }
line(!!coin, "a live LaunchLab coin on its curve was found", coin ? coin.symbol + " " + coin.mint : "");
if (coin) {
  const q = await chain.quote({ mint: coin.mint, side: "buy", amount: "100000000" });
  line(q.outTokens > 0, "quote: 0.1 SOL buys", Math.round(q.outTokens).toLocaleString("en-US") + " " + coin.symbol + " (fees " + (q.feeRate * 100).toFixed(2) + " %)");
  const buy = await chain.buildTrade({ owner: PAYER, mint: coin.mint, side: "buy", amount: "100000000" });
  const s1 = await chain.simulate(buy.tx, PAYER);
  line(s1.ok, "buy passes simulation", "cost " + s1.costSol + " SOL");
  let sold = false;
  for (const t of ((await ray.trades(coin.poolId, 40)) || []).filter((t) => t.side === "buy")) {
    const w = await chain.wallet(t.owner, coin.mint);
    if (w.tokens === "0" || w.sol < 0.005) continue;
    const sell = await chain.buildTrade({ owner: t.owner, mint: coin.mint, side: "sell", amount: w.tokens });
    const s2 = await chain.simulate(sell.tx, t.owner);
    line(s2.ok, "a holder's sell passes simulation", "returns " + (-s2.costSol).toFixed(6) + " SOL (quote " + sell.quote.outSol.toFixed(6) + ")");
    sold = true; break;
  }
  if (!sold) console.log("skip a holder's sell: no recent buyer still holds this coin");
  const meta = await chain.metadataUri(coin.mint);
  line(!!(meta && meta.uri), "the coin's metadata address is read from Solana", meta ? meta.uri.slice(0, 70) : "");
}
console.log(failed ? failed + " check(s) failed" : "all checks passed, nothing was sent");
process.exit(failed ? 1 : 0);
