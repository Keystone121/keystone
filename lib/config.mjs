// Settings, all from the environment. Nothing here is secret: this back-end holds no spending key.
//   PAD_PUBLIC_URL    the https address this API is served at. It is written into every coin's Solana metadata,
//                     so without it (local use) transactions are built and simulated but never sent.
//   SOLANA_RPC        one or more RPC addresses, comma-separated. Default: two public endpoints, rate-limited.
//   PAD_PLATFORM_ID   this launchpad's own LaunchLab platform account, once created. Until then coins launch under Raydium's default platform.
//   PAD_FEE_WALLET, PAD_SHARE_BPS   optional referral share on trades routed here (LaunchLab caps it at 1 %).
export function loadConfig(env = process.env, { port } = {}) {
  const url = (env.PAD_PUBLIC_URL || "").trim().replace(/\/+$/, "");
  const online = /^https:\/\/[a-z0-9.-]+(\/[\w./-]*)?$/i.test(url);
  return {
    publicUrl: online ? url : "http://localhost:" + (port || env.PORT || 8797),
    broadcast: online && env.PAD_BROADCAST !== "0",
    rpc: env.SOLANA_RPC || "",
    platformId: env.PAD_PLATFORM_ID || null,
    feeWallet: env.PAD_FEE_WALLET || null,
    shareBps: Math.min(100, Math.max(0, Number(env.PAD_SHARE_BPS) || 0)),
    maxDevBuySol: 20,
    anchorEveryMs: 4 * 60000,
  };
}
