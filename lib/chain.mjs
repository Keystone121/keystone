// Solana and Raydium LaunchLab. Everything that reads the chain or builds a transaction is here.
// Nothing in this file holds a key that can spend: a launch transaction is signed here with the new coin's own mint
// key (created for that one transaction, useless afterwards) and by nobody else. The wallet signs in the browser.
import { Connection, PublicKey, Keypair, VersionedTransaction, LAMPORTS_PER_SOL } from "@solana/web3.js";
import { Raydium, Curve, TxVersion, LAUNCHPAD_PROGRAM, LaunchpadPool, LaunchpadConfig, PlatformConfig, getPdaLaunchpadPoolId } from "@raydium-io/raydium-sdk-v2";
import { getAssociatedTokenAddressSync } from "@solana/spl-token";
import BN from "bn.js";
import { SUPPLY as SUPPLY_TEXT } from "./record.mjs";

export const WSOL = "So11111111111111111111111111111111111111112";
export const SOL_CURVE_CONFIG = "6s1xP3hpbAfFoNtUNF8mfHsjr2Bd97JxFJRWLbL6aHuX"; // LaunchLab's public constant-product curve, quoted in SOL
export const RAYDIUM_PLATFORM = "4Bu96XjU84XjPDSpveTVf6LYGCkfW5FK7SNkREWcEfV4"; // Raydium's own platform, used until this launchpad has one
export const DECIMALS = 6;
// Every coin launched here has bitcoin's supply: 21 million. The curve keeps LaunchLab's usual proportions:
// 79.31 % is sold on the curve, the rest goes to the Raydium pool at graduation, and it graduates at 85 SOL.
export const SUPPLY = Number(SUPPLY_TEXT), CURVE_SALE = 16_655_100, RAISE_SOL = 85;
const NATIVE = new PublicKey(WSOL);
const STATUS = ["curve", "migrating", "graduated"];

export const isKey = (s) => { try { return typeof s === "string" && s.length >= 32 && s.length <= 44 && new PublicKey(s).toBase58() === s; } catch { return false; } };
const text = (bytes) => Buffer.from(bytes).toString("utf8").replace(/\0+$/, "");
const num = (bn, dec) => Number(bn.toString()) / 10 ** dec;

// Public RPC endpoints refuse a caller that asks too fast. Each call goes to the first endpoint that accepts it.
export const PUBLIC_RPC = ["https://api.mainnet-beta.solana.com", "https://solana-rpc.publicnode.com"];
function rotating(urls) {
  let first = 0;
  return async (_url, init) => {
    let last;
    for (let i = 0; i < urls.length * 2; i++) {
      const k = (first + i) % urls.length;
      try {
        const r = await fetch(urls[k], init);
        if (r.status !== 429 && r.status !== 403 && r.status < 500) { first = k; return r; }
        last = r;
      } catch (e) { last = e; }
      if (i >= urls.length - 1) await new Promise((ok) => setTimeout(ok, 350));
    }
    if (last instanceof Response) return last;
    throw last;
  };
}

export function createChain({ rpc, platformId = null, feeWallet = null, shareBps = 0, priorityMicroLamports = 60000 }) {
  const urls = (Array.isArray(rpc) ? rpc : String(rpc || "").split(",")).map((u) => u.trim()).filter(Boolean);
  if (!urls.length) urls.push(...PUBLIC_RPC);
  const conn = new Connection(urls[0], { commitment: "confirmed", fetch: rotating(urls), disableRetryOnRateLimit: true });
  const cache = new Map();
  const memo = async (key, ms, fn) => {
    const hit = cache.get(key);
    if (hit && Date.now() - hit.t < ms) return hit.v;
    const v = await fn(); cache.set(key, { t: Date.now(), v }); return v;
  };
  const sdk = (owner) => Raydium.load({ connection: conn, owner: new PublicKey(owner), cluster: "mainnet", disableLoadToken: true, disableFeatureCheck: true });
  const poolOf = (mint) => getPdaLaunchpadPoolId(LAUNCHPAD_PROGRAM, new PublicKey(mint), NATIVE).publicKey;
  const platformKey = () => new PublicKey(platformId || RAYDIUM_PLATFORM);
  const budget = { units: 420000, microLamports: priorityMicroLamports };
  const share = () => (feeWallet && shareBps > 0 ? { shareFeeReceiver: new PublicKey(feeWallet), shareFeeRate: new BN(shareBps * 100) } : {});

  async function account(key) { return conn.getAccountInfo(new PublicKey(key)); }
  const config = (id) => memo("cfg:" + id, 600000, async () => { const a = await account(id); if (!a) throw new Error("curve config not found"); return LaunchpadConfig.decode(a.data); });
  const platform = (id) => memo("plat:" + id, 300000, async () => {
    const a = await account(id); if (!a) throw new Error("platform not found");
    const p = PlatformConfig.decode(a.data);
    return { raw: p, id: String(id), name: text(p.name), web: text(p.web), feeRate: Number(p.feeRate), creatorFeeRate: Number(p.creatorFeeRate || 0), claimWallet: p.platformClaimFeeWallet.toBase58() };
  });

  // What a pool account says, in plain numbers. Rates are in millionths (2500 = 0.25 %).
  async function describe(poolId, data) {
    const p = LaunchpadPool.decode(data), cfg = await config(p.configId.toBase58());
    const dA = p.mintDecimalsA, dB = p.mintDecimalsB;
    const price = Number(Curve.getPrice({ poolInfo: p, curveType: cfg.curveType, decimalA: dA, decimalB: dB }).toString());
    const supply = num(p.supply, dA), raised = num(p.realB, dB), target = num(p.totalFundRaisingB, dB);
    return {
      raw: p, cfg,
      mint: p.mintA.toBase58(), quoteMint: p.mintB.toBase58(), poolId: String(poolId), status: STATUS[p.status] || "unknown",
      supply, sold: num(p.realA, dA), forSale: num(p.totalSellA, dA), raisedSol: raised, targetSol: target,
      progress: target ? Math.min(1, raised / target) : 0, priceSol: price, capSol: price * supply,
      creator: p.creator.toBase58(), platformId: p.platformId.toBase58(), configId: p.configId.toBase58(), decimals: dA,
    };
  }
  // Pool state of many coins at once. A coin with no pool account yet is simply absent from the result.
  async function pools(mints) {
    const out = {}, ids = mints.map((m) => poolOf(m));
    for (let i = 0; i < ids.length; i += 100) {
      const infos = await conn.getMultipleAccountsInfo(ids.slice(i, i + 100));
      for (let k = 0; k < infos.length; k++) {
        const a = infos[k]; if (!a || !a.owner.equals(LAUNCHPAD_PROGRAM)) continue;
        try { const d = await describe(ids[i + k], a.data); if (d.quoteMint === WSOL) out[mints[i + k]] = d; } catch { /* unreadable pool: skipped */ }
      }
    }
    return out;
  }
  const pool = (mint) => memo("pool:" + mint, 1500, async () => (await pools([mint]))[mint] || null);
  const strip = (p) => { if (!p) return p; const { raw, cfg, ...rest } = p; return rest; };

  async function rates(p) {
    const plat = await platform(p.platformId);
    const s = share();
    return { plat, protocol: Number(p.cfg.tradeFeeRate), platform: plat.feeRate, creator: plat.creatorFeeRate, share: s.shareFeeRate ? Number(s.shareFeeRate) : 0 };
  }
  // Price of a trade, from the curve's own formula. amount is in lamports (buy) or in token base units (sell).
  async function quote({ mint, side, amount }) {
    const p = await pool(mint);
    if (!p) throw Object.assign(new Error("This coin has no LaunchLab pool."), { code: "no-pool" });
    if (p.status !== "curve") throw Object.assign(new Error("This coin left its bonding curve. It trades in its Raydium pool now."), { code: "graduated", pool: strip(p) });
    const r = await rates(p), amt = new BN(String(amount));
    if (amt.lte(new BN(0))) throw Object.assign(new Error("The amount must be above zero."), { code: "bad-amount" });
    const args = { poolInfo: p.raw, protocolFeeRate: p.cfg.tradeFeeRate, platformFeeRate: new BN(r.platform), curveType: p.cfg.curveType, shareFeeRate: new BN(r.share), creatorFeeRate: new BN(r.creator), slot: 0 };
    const fees = (f) => ({ protocol: f.protocolFee.toString(), platform: f.platformFee.toString(), creator: f.creatorFee.toString(), share: f.shareFee.toString() });
    const feeRate = (r.protocol + r.platform + r.creator + r.share) / 1e6;
    if (side === "buy") {
      const c = Curve.buyExactIn({ ...args, amountB: amt });
      const out = c.amountA.amount.sub(c.amountA.fee || new BN(0));
      return { side, mint, in: c.amountB.toString(), inSol: num(c.amountB, 9), out: out.toString(), outTokens: num(out, p.decimals), capped: c.amountB.lt(amt), fees: fees(c.splitFee), feeRate, priceSol: p.priceSol, pool: strip(p) };
    }
    if (side === "sell") {
      const c = Curve.sellExactIn({ ...args, amountA: amt });
      return { side, mint, in: amt.toString(), inTokens: num(amt, p.decimals), out: c.amountB.toString(), outSol: num(c.amountB, 9), fees: fees(c.splitFee), feeRate, priceSol: p.priceSol, pool: strip(p) };
    }
    throw Object.assign(new Error("side must be buy or sell"), { code: "bad-side" });
  }

  // A new coin on LaunchLab: mint, metadata, bonding curve, and the creator's first buy in the same transaction.
  // mintKey: the coin's own key, when this server made it (it signs here). mint: only its address, when the browser
  // made the key and keeps it; the transaction then leaves unsigned and the browser adds that signature itself.
  async function buildLaunch({ creator, name, symbol, uri, buyLamports = 0, slippageBps = 300, mintKey, mint }) {
    const mintA = mintKey ? mintKey.publicKey : new PublicKey(mint), ray = await sdk(creator), configId = new PublicKey(SOL_CURVE_CONFIG);
    const buy = new BN(String(buyLamports));
    const r = await ray.launchpad.createLaunchpad({
      programId: LAUNCHPAD_PROGRAM, mintA, decimals: DECIMALS, name, symbol, uri,
      migrateType: "cpmm", configId, configInfo: await config(SOL_CURVE_CONFIG), mintBDecimals: 9, platformId: platformKey(),
      txVersion: TxVersion.V0, slippage: new BN(slippageBps), buyAmount: buy.isZero() ? new BN(1) : buy, createOnly: buy.isZero(),
      supply: new BN(SUPPLY).mul(new BN(10 ** DECIMALS)), totalSellA: new BN(CURVE_SALE).mul(new BN(10 ** DECIMALS)), totalFundRaisingB: new BN(RAISE_SOL).mul(new BN(LAMPORTS_PER_SOL)),
      extraSigners: mintKey ? [mintKey] : [], computeBudgetConfig: budget, ...(buy.isZero() ? {} : share()),
    });
    if (r.transactions.length !== 1) throw new Error("the launch does not fit in one transaction");
    const tx = r.transactions[0], out = buy.isZero() ? null : r.extInfo.swapInfo;
    return {
      tx, mint: mintA.toBase58(), poolId: poolOf(mintA).toBase58(), mintSigned: !!mintKey,
      firstBuy: out ? { inSol: num(buy, 9), outTokens: Number(out.decimalOutAmount.toString()) / 10 ** DECIMALS, minTokens: Number(out.minDecimalOutAmount.toString()) / 10 ** DECIMALS } : null,
    };
  }
  async function buildTrade({ owner, mint, side, amount, slippageBps = 300 }) {
    const q = await quote({ mint, side, amount }), ray = await sdk(owner), amt = new BN(String(amount));
    const common = { programId: LAUNCHPAD_PROGRAM, mintA: new PublicKey(mint), txVersion: TxVersion.V0, slippage: new BN(slippageBps), computeBudgetConfig: budget, ...share() };
    const p = await pool(mint), known = { poolInfo: p.raw, configInfo: p.cfg, skipCheckMintA: p.raw.mintProgramFlag === 0, skipCheckMintB: true };
    const r = side === "buy" ? await ray.launchpad.buyToken({ ...common, ...known, buyAmount: amt }) : await ray.launchpad.sellToken({ ...common, ...known, sellAmount: amt });
    return { tx: r.transaction, quote: q };
  }

  // Runs a transaction on the current state of the chain without sending it. Signatures are not checked.
  async function simulate(tx, payer) {
    const who = new PublicKey(payer), before = await conn.getBalance(who);
    const s = await conn.simulateTransaction(tx, { sigVerify: false, replaceRecentBlockhash: true, accounts: { encoding: "base64", addresses: [who.toBase58()] } });
    const after = s.value.accounts && s.value.accounts[0] ? s.value.accounts[0].lamports : null, logs = s.value.logs || [];
    let why = null;
    if (s.value.err) {
      const j = JSON.stringify(s.value.err);
      why = before === 0 || /AccountNotFound|InvalidAccountForFee/.test(j) ? "This wallet has no SOL on Solana mainnet."
        : /insufficient lamports|insufficient funds|"Custom":1\b/.test(logs.join(" ") + j) ? "This wallet does not hold enough for this transaction."
        : /ExceededSlippage|slippage/i.test(logs.join(" ")) ? "The price moved past your slippage limit."
        : "Solana refused the transaction in simulation.";
    }
    return { ok: !s.value.err, err: s.value.err || null, why, units: s.value.unitsConsumed || 0, balanceSol: before / LAMPORTS_PER_SOL, costSol: after === null ? null : (before - after) / LAMPORTS_PER_SOL, logs: logs.slice(-6) };
  }
  const encode = (tx) => Buffer.from(tx.serialize()).toString("base64");
  const decode = (b64) => VersionedTransaction.deserialize(Buffer.from(b64, "base64"));
  async function send(b64) {
    const tx = decode(b64);
    if (tx.signatures.some((s) => s.every((b) => b === 0))) throw Object.assign(new Error("The transaction is not fully signed."), { code: "unsigned" });
    return conn.sendRawTransaction(tx.serialize(), { skipPreflight: false, maxRetries: 3 });
  }
  async function status(sig) {
    const r = await conn.getSignatureStatuses([sig], { searchTransactionHistory: true }), s = r.value[0];
    return s ? { found: true, state: s.err ? "failed" : s.confirmationStatus || "processed", err: s.err || null, slot: s.slot } : { found: false, state: "unknown" };
  }
  async function wallet(owner, mint) {
    // One call: the wallet account and its token account for this coin (the standard associated address).
    const who = new PublicKey(owner), keys = [who];
    if (mint) keys.push(getAssociatedTokenAddressSync(new PublicKey(mint), who, true));
    const [a, t] = await conn.getMultipleAccountsInfo(keys), sol = a ? a.lamports : 0;
    const tokens = t && t.data.length >= 72 ? new BN(t.data.subarray(64, 72), "le").toString() : "0";
    return { owner, lamports: String(sol), sol: sol / LAMPORTS_PER_SOL, tokens, tokensUi: Number(tokens) / 10 ** DECIMALS };
  }
  // The address the coin's own metadata account points to, read from Solana. Used to check a record against the chain.
  async function metadataUri(mint) {
    const META = new PublicKey("metaqbxxUerdq28cj1RbAWkYQm3ybzjb6a8bt518x1s");
    const [pda] = PublicKey.findProgramAddressSync([Buffer.from("metadata"), META.toBuffer(), new PublicKey(mint).toBuffer()], META);
    const a = await conn.getAccountInfo(pda); if (!a) return null;
    const d = a.data; let o = 1 + 32 + 32; const str = () => { const n = d.readUInt32LE(o); o += 4; const s = d.subarray(o, o + n).toString("utf8").replace(/\0+$/, ""); o += n; return s; };
    const name = str(), symbol = str(), uri = str();
    return { name, symbol, uri, account: pda.toBase58() };
  }
  const health = async () => ({ slot: await conn.getSlot(), platform: await platform(platformKey().toBase58()).then((p) => ({ id: p.id, name: p.name, feeRate: p.feeRate, creatorFeeRate: p.creatorFeeRate, own: !!platformId })) });

  return { conn, newMint: () => Keypair.generate(), poolOf: (m) => poolOf(m).toBase58(), pools, pool, strip, quote, buildLaunch, buildTrade, simulate, encode, decode, send, status, wallet, metadataUri, health, platform, platformId: platformKey().toBase58(), ownPlatform: !!platformId, shareBps: feeWallet ? shareBps : 0 };
}
